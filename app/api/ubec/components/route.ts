import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getWorkspaceState } from '@/lib/workspace-state';
import { getPostgres } from '@/lib/postgres';
import { isSameRequestOrigin } from '@/lib/request-origin';
import { implementedPillars } from '@/lib/beap-pillars';
import { departmentName, isOversightDepartment, oversightIds, ubecRoles, type UbecRound } from '@/lib/ubec';
import { componentItems, componentName, needsValidationReport, superAdminRole } from '@/lib/ubec-flow';
import { readPlatformRules } from '@/lib/platform-rules-db';
import { addUbecEvent, notifyUbec, readActor, readDecisions, type Actor, type Db } from '@/lib/ubec-flow-db';

// Component steps of the UBEC review (docs/ubec-flow.md): the Director assigns Assessment Officers and sends the
// component for oversight; officers complete their assessment; Audit, Procurement and Finance assign their own officers
// (who comment, never decide, migration 071) and finish their observations.
// Locks: the plan row FOR SHARE (serialises with the BEAP Chair's decision), then the round and the component FOR UPDATE.
const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const note = z.string().trim().max(5000).default('');
const base = { roundId: z.number().int().positive(), pillar: z.enum(implementedPillars) };
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('assign_officers'), ...base, officerIds: z.array(z.number().int().positive()).min(1).max(20), comment: note }).strict(),
  z.object({ action: z.literal('unassign_officer'), ...base, assignmentId: z.number().int().positive() }).strict(),
  z.object({ action: z.literal('complete_assessment'), ...base, note }).strict(),
  z.object({ action: z.literal('send_oversight'), ...base, comment: note }).strict(),
  z.object({ action: z.literal('observations_done'), ...base, note }).strict(),
  z.object({ action: z.literal('reopen_assessment'), ...base, assignmentId: z.number().int().positive(), comment: note }).strict(),
  z.object({ action: z.literal('assign_observers'), ...base, officerIds: z.array(z.number().int().positive()).min(1).max(20), comment: note }).strict(),
  z.object({ action: z.literal('unassign_observer'), ...base, assignmentId: z.number().int().positive() }).strict(),
]);
type Command = z.infer<typeof command>;
type ComponentRow = { id: number; pillar: (typeof implementedPillars)[number]; department: string; stage: string };
const roles: Record<Command['action'], string> = { assign_officers: ubecRoles.director, unassign_officer: ubecRoles.director, send_oversight: ubecRoles.director, complete_assessment: ubecRoles.officer, observations_done: ubecRoles.oversight, reopen_assessment: ubecRoles.director, assign_observers: ubecRoles.oversight, unassign_observer: ubecRoles.oversight };
/** The Super Admin may also assign and remove officers on any component, with the Director's rules (migration 056). */
const adminActions: readonly Command['action'][] = ['assign_officers', 'unassign_officer'];
// UBEC187: an oversight Assessment Officer also records their own Observations done.
const mayAct = (role: string, action: Command['action']) => role === roles[action] || (role === superAdminRole && adminActions.includes(action)) || (role === ubecRoles.officer && action === 'observations_done');

export async function POST(request: NextRequest) {
  try {
    const session = await getWorkspaceState(request);
    if (!session) return error('Sign in to continue', 401);
    if (!isSameRequestOrigin(request)) return error('This action must come from the portal', 403);
    const parsed = command.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return error('Invalid review request');
    const input = parsed.data, planId = request.nextUrl.searchParams.get('plan');
    if (!planId || !/^[1-9]\d{0,9}$/.test(planId)) return error('Choose a valid plan');
    return await getPostgres().transaction(async db => {
      const actor = await readActor(db, session);
      if (!actor) return error('Session expired', 401);
      if (!mayAct(actor.role, input.action)) return error(actor.role === ubecRoles.es || actor.role === ubecRoles.coordinator ? `The ${actor.role} oversees the review and does not take workflow actions` : actor.role === ubecRoles.oversight ? 'Oversight Directors cannot assign a component’s Assessment Officers, accept or reject; they assign their own officers, comment and record observations' : 'You do not have permission for this action', 403);
      if (!(await db.query('SELECT 1 FROM action_plans WHERE id=$1 FOR SHARE', [planId])).rowCount) return error('Plan not found', 404);
      const round = (await db.query<UbecRound>('SELECT * FROM ubec_rounds WHERE id=$1 AND plan_id=$2 FOR UPDATE', [input.roundId, planId])).rows[0];
      const latest = (await db.query<{ id: number }>('SELECT id FROM ubec_rounds WHERE plan_id=$1 ORDER BY number DESC LIMIT 1', [planId])).rows[0];
      if (!round) return error('Submission not found', 404);
      if (latest?.id !== round.id || round.status !== 'reviewing') return error('This submission is no longer open for review', 409);
      const component = (await db.query<ComponentRow>('SELECT id,pillar,department,stage FROM ubec_round_components WHERE round_id=$1 AND pillar=$2 FOR UPDATE', [round.id, input.pillar])).rows[0];
      if (!component) return error('This component was not forwarded for review', 404);
      return run(db, input, actor, round, component, planId);
    });
  } catch (cause) {
    if ((cause as { code?: string }).code === '23505') return error('This was already recorded. Refresh to see it.', 409);
    console.error('UBEC component step failed', cause); return error('Unable to save this action. Refresh and try again.', 503);
  }
}

async function run(db: Db, input: Command, actor: Actor, round: UbecRound, component: ComponentRow, planId: string) {
  const name = componentName(component.pillar);
  const event = (action: string, comment = '') => addUbecEvent(db, { roundId: round.id, planId, action, actor, comment, pillar: component.pillar });
  const live = async () => (await db.query<{ id: number; officer_id: number; officer_name: string; completed_at: Date | null }>('SELECT id,officer_id,officer_name,completed_at FROM ubec_officer_assignments WHERE round_component_id=$1 AND removed_at IS NULL ORDER BY id', [component.id])).rows;
  if (input.action === 'assign_observers' || input.action === 'unassign_observer') return observers(db, input, actor, component, event, name, planId);
  if (input.action === 'observations_done') {
    if (!isOversightDepartment(actor.department)) return error('Your account has no oversight department', 403);
    // Bug sheet 24: the Oversight Departments finish any time from release until the component reaches the chair.
    if (component.stage === 'chair') return error(`${name} has already reached the UBEC BEAP Chair.`, 409);
    if ((await db.query('SELECT 1 FROM ubec_oversight_reviews WHERE round_component_id=$1 AND department=$2', [component.id, actor.department])).rowCount) return error('Your department has already finished its observations on this component', 409);
    if (actor.role === ubecRoles.officer) {
      // UBEC187: the officer's own Observations done; their Oversight Director is told but never waits for it. An
      // officer nobody assigned (they all comment since UBEC258) gets a row of their own to record it on.
      const mine = (await db.query<{ id: number; completed_at: Date | null }>('SELECT id,completed_at FROM ubec_oversight_assignments WHERE round_component_id=$1 AND department=$2 AND officer_id=$3 AND removed_at IS NULL FOR UPDATE', [component.id, actor.department, actor.id])).rows[0];
      if (mine?.completed_at) return error('You have already finished your observations on this component', 409);
      if (mine) await db.query('UPDATE ubec_oversight_assignments SET completed_at=NOW(),completion_note=$1 WHERE id=$2', [input.note, mine.id]);
      else await db.query('INSERT INTO ubec_oversight_assignments(round_component_id,department,officer_id,officer_name,assigned_by_id,assigned_by_name,comment,completed_at,completion_note) VALUES($1,$2,$3,$4,$3,$4,$5,NOW(),$6)', [component.id, actor.department, actor.id, actor.full_name, 'Recorded their own observations', input.note]);
      const id = await event('observer_done', input.note);
      await notifyUbec(db, planId, id, actor.id, { role: ubecRoles.oversight, departments: [actor.department] });
      return NextResponse.json({ stage: component.stage, officerDone: true });
    }
    await db.query('INSERT INTO ubec_oversight_reviews(round_component_id,department,reviewer_id,reviewer_name,note) VALUES($1,$2,$3,$4,$5)', [component.id, actor.department, actor.id, actor.full_name, input.note]);
    const id = await event('observations_done', input.note);
    await notifyUbec(db, planId, id, actor.id, { role: ubecRoles.director, departments: [component.department] });
    const pending = await oversightPending(db, component.id);
    if (component.stage === 'oversight' && !pending.length) return toChair(db, component, event, planId, actor);
    return NextResponse.json({ stage: component.stage, pending });
  }
  if (component.stage !== 'director') return error(`${name} has already been sent to the UBEC BEAP Chair.`, 409);
  if (input.action === 'complete_assessment') {
    const mine = (await live()).find(a => a.officer_id === actor.id);
    if (!mine) return error('This component is not assigned to you', 403);
    if (mine.completed_at) return error('You have already completed this assessment', 409);
    const decided = new Set((await readDecisions(db, round.id)).filter(d => d.pillar === component.pillar).map(d => d.rowRef));
    const undecided = componentItems(round.snapshot, component.pillar).filter(item => !decided.has(item.rowRef)).length;
    if (undecided) return error(`Accept or reject every item first (${undecided} still undecided)`, 409);
    // Infrastructure: the officer's Validation Report, while the Super Admin setting requires it (migration 105).
    if (needsValidationReport(component.pillar) && (await readPlatformRules(db)).validationReportRequired && !(await db.query('SELECT 1 FROM ubec_validation_reports WHERE round_component_id=$1 AND officer_id=$2 AND removed_at IS NULL', [component.id, actor.id])).rowCount) return error(`Upload your Validation Report for ${name} before completing the assessment`, 409);
    await db.query('UPDATE ubec_officer_assignments SET completed_at=NOW(),completion_note=$1 WHERE id=$2', [input.note, mine.id]);
    const id = await event('complete_assessment', input.note);
    await notifyUbec(db, planId, id, actor.id, { role: ubecRoles.director, departments: [component.department] });
    return NextResponse.json({ completed: true });
  }
  // Director steps: only the Director of the component's department (or the Super Admin for assignments).
  const admin = actor.role === superAdminRole;
  if (!admin && actor.department !== component.department) return error('This component belongs to another department', 403);
  if (input.action === 'reopen_assessment') {
    // UBEC143: the Director sends a completed assessment back to its officer, who can change decisions and complete again.
    if (admin) return error('Only the component Director sends an assessment back', 403);
    if (!input.comment) return error('Say what the officer should look at again');
    const assignment = (await live()).find(a => a.id === input.assignmentId);
    if (!assignment) return error('That officer is no longer on this component', 404);
    if (!assignment.completed_at) return error(`${assignment.officer_name} has not completed the assessment yet`, 409);
    await db.query("UPDATE ubec_officer_assignments SET completed_at=NULL,completion_note='' WHERE id=$1", [assignment.id]);
    const id = await event('reopen_assessment', input.comment);
    await notifyUbec(db, planId, id, actor.id, { userIds: [assignment.officer_id] });
    return NextResponse.json({ reopened: true });
  }
  if (input.action === 'assign_officers') {
    if (!input.comment) return error('Add a comment for the Assessment Officer before assigning');
    const officers = (await db.query<{ id: number; full_name: string }>('SELECT id,display_name AS full_name FROM users WHERE id=ANY($1::int[]) AND role=$2 AND department=$3 AND active', [input.officerIds, ubecRoles.officer, component.department])).rows;
    if (officers.length !== new Set(input.officerIds).size) return error(admin ? `Choose active Assessment Officers of ${departmentName(component.department)}.` : 'Choose active Assessment Officers of your department');
    const current = await live();
    const fresh = officers.filter(o => !current.some(a => a.officer_id === o.id));
    if (!fresh.length) return error('These officers are already assigned to this component', 409);
    for (const officer of fresh) {
      await db.query('INSERT INTO ubec_officer_assignments(round_component_id,officer_id,officer_name,assigned_by_id,assigned_by_name,comment) VALUES($1,$2,$3,$4,$5,$6)', [component.id, officer.id, officer.full_name, actor.id, actor.full_name, input.comment]);
    }
    const id = await event('assign_officer', `${fresh.map(o => o.full_name).join(', ')}: ${input.comment}`);
    // An assignment by the Super Admin is also announced to the department's Director.
    await notifyUbec(db, planId, id, actor.id, { userIds: fresh.map(o => o.id) }, ...(admin ? [{ role: ubecRoles.director, departments: [component.department] }] : []));
    return NextResponse.json({ assigned: fresh.map(o => o.id) });
  }
  if (input.action === 'unassign_officer') {
    const assignment = (await live()).find(a => a.id === input.assignmentId);
    if (!assignment) return error('Assignment not found', 404);
    if (assignment.completed_at) return error('A completed assessment cannot be removed', 409);
    await db.query('UPDATE ubec_officer_assignments SET removed_at=NOW() WHERE id=$1', [assignment.id]);
    await event('unassign_officer', admin ? `${assignment.officer_name} (removed by the Super Admin)` : assignment.officer_name);
    return NextResponse.json({ removed: assignment.id });
  }
  // send_oversight, shown as "Send to BEAP Chair" (bug sheet 24): the Director's assessment is final. The component
  // reaches the chair now if every staffed Oversight Department has finished, else when the last one does.
  if (!input.comment) return error('Add your comment before sending to the UBEC BEAP Chair');
  const assignments = await live();
  if (!assignments.length) return error('Assign an Assessment Officer first', 409);
  // UBEC259: one completed assessment with every item decided is enough. An officer who never finished (on KT and BE,
  // a default account nobody used) no longer holds the component: they are taken off it, and the trail says so.
  const unfinished = assignments.filter(a => !a.completed_at);
  if (unfinished.length === assignments.length) return error(`Wait for an Assessment Officer to complete their assessment (${unfinished.length} still working)`, 409);
  const decidedRefs = new Set((await readDecisions(db, round.id)).filter(d => d.pillar === component.pillar).map(d => d.rowRef));
  const undecided = componentItems(round.snapshot, component.pillar).filter(item => !decidedRefs.has(item.rowRef)).length;
  if (undecided) return error(`Accept or reject every item first (${undecided} still undecided)`, 409);
  for (const a of unfinished) {
    await db.query('UPDATE ubec_officer_assignments SET removed_at=NOW() WHERE id=$1', [a.id]);
    await event('unassign_officer', `${a.officer_name} (had not completed; sent on without them)`);
  }
  await db.query("UPDATE ubec_round_components SET stage='oversight',sent_to_oversight_at=NOW(),director_comment=$1,director_name=$2 WHERE id=$3", [input.comment, actor.full_name, component.id]);
  const sent = await event('send_oversight', input.comment);
  const pending = await oversightPending(db, component.id);
  if (!pending.length) return toChair(db, component, event, planId, actor);
  // The Oversight Departments still to finish are reminded; the component waits for their Observations done.
  await notifyUbec(db, planId, sent, actor.id, { role: ubecRoles.oversight, departments: pending });
  return NextResponse.json({ stage: 'oversight', pending });
}

/** Staffed Oversight Departments (an active Oversight Director) that have not recorded Observations done (UBEC183). */
async function oversightPending(db: Db, componentId: number) {
  const done = (await db.query<{ department: string }>('SELECT department FROM ubec_oversight_reviews WHERE round_component_id=$1', [componentId])).rows.map(r => r.department);
  const staffed = (await db.query<{ department: string }>('SELECT DISTINCT department FROM users WHERE role=$1 AND active AND deleted_at IS NULL AND department=ANY($2::text[])', [ubecRoles.oversight, oversightIds])).rows.map(r => r.department);
  return oversightIds.filter(d => staffed.includes(d) && !done.includes(d));
}

/** The component reaches the UBEC BEAP Chair: its Director has sent it and every Oversight Department has finished. */
async function toChair(db: Db, component: ComponentRow, event: (action: string, comment?: string) => Promise<number>, planId: string, actor: Actor) {
  await db.query("UPDATE ubec_round_components SET stage='chair',arrived_at=NOW() WHERE id=$1", [component.id]);
  const ready = await event('ready_for_chair');
  await notifyUbec(db, planId, ready, actor.id, { role: ubecRoles.chair }, { role: ubecRoles.director, departments: [component.department] });
  return NextResponse.json({ stage: 'chair' });
}

/**
 * Oversight Directors put their own Assessment Officers on a component while it is with oversight and their department
 * has not finished (migration 071). The officers comment on items; they never accept or reject.
 */
async function observers(db: Db, input: Extract<Command, { action: 'assign_observers' | 'unassign_observer' }>, actor: Actor, component: ComponentRow, event: (action: string, comment?: string) => Promise<number>, name: string, planId: string) {
  const department = actor.department;
  if (!isOversightDepartment(department)) return error('Your account has no oversight department', 403);
  if (component.stage === 'chair') return error(`${name} has already reached the UBEC BEAP Chair.`, 409);
  if ((await db.query('SELECT 1 FROM ubec_oversight_reviews WHERE round_component_id=$1 AND department=$2', [component.id, department])).rowCount) return error('Your department has already finished its observations on this component', 409);
  const live = (await db.query<{ id: number; officer_id: number; officer_name: string }>('SELECT id,officer_id,officer_name FROM ubec_oversight_assignments WHERE round_component_id=$1 AND department=$2 AND removed_at IS NULL ORDER BY id', [component.id, department])).rows;
  if (input.action === 'unassign_observer') {
    const assignment = live.find(a => a.id === input.assignmentId);
    if (!assignment) return error('Assignment not found', 404);
    await db.query('UPDATE ubec_oversight_assignments SET removed_at=NOW() WHERE id=$1', [assignment.id]);
    await event('unassign_observer', assignment.officer_name);
    return NextResponse.json({ removed: assignment.id });
  }
  if (!input.comment) return error('Add a comment for the Assessment Officer before assigning');
  const officers = (await db.query<{ id: number; full_name: string }>('SELECT id,display_name AS full_name FROM users WHERE id=ANY($1::int[]) AND role=$2 AND department=$3 AND active', [input.officerIds, ubecRoles.officer, department])).rows;
  if (officers.length !== new Set(input.officerIds).size) return error(`Choose active Assessment Officers of ${departmentName(department)}`);
  const fresh = officers.filter(o => !live.some(a => a.officer_id === o.id));
  if (!fresh.length) return error('These officers are already assigned to this component', 409);
  for (const officer of fresh) {
    await db.query('INSERT INTO ubec_oversight_assignments(round_component_id,department,officer_id,officer_name,assigned_by_id,assigned_by_name,comment) VALUES($1,$2,$3,$4,$5,$6,$7)', [component.id, department, officer.id, officer.full_name, actor.id, actor.full_name, input.comment]);
  }
  const id = await event('assign_observer', `${fresh.map(o => o.full_name).join(', ')}: ${input.comment}`);
  await notifyUbec(db, planId, id, actor.id, { userIds: fresh.map(o => o.id) });
  return NextResponse.json({ assigned: fresh.map(o => o.id) });
}
