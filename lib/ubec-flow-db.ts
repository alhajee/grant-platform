import type { QueryResult, QueryResultRow } from 'pg';
import { readRatReview } from './rat-review-db';
import { readCorrections } from './ubec-corrections-db';
import { implementedPillars, type ImplementedPillar } from './beap-pillars';
import type { Snapshot } from './plan-review';
import { activePillars, componentDepartments, holdsUbecChair, readsOnlyUbec, ubecChairSql, isComponentDepartment, isOversightDepartment, oversightIds, pillarDepartments, ubecRoles, type UbecRound, oversightList } from './ubec';
import { componentAmount, componentItems, decisionCounts, superAdminRole, type FlowAbilities, type FlowComponent, type ItemDecision, type ObserverAssignment, type OfficerAssignment, type OversightReview, type UbecFlow } from './ubec-flow';
import { readDefaultOfficers } from './ubec-officer-limits';
import { readPlatformRules } from './platform-rules-db';

// Server-side reads and helpers for the UBEC review flow (docs/ubec-flow.md, migration 055).

export type Db = { query<R extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<R>> };
/** `chair`: holds the UBEC BEAP Chair duty (the role, or a Director flagged by the Super Admin, UBEC241). */
export type UbecViewer = { id: number; role: string; department: string | null; chair?: boolean };
export const openRoundStatuses = ['received', 'reviewing'];

/** The viewer sees every component of every round (read-only for the ES). */
export const seesEverything = (viewer: { role: string; chair?: boolean }) => viewer.role === ubecRoles.es || holdsUbecChair(viewer) || viewer.role === superAdminRole;

/**
 * UBEC275: SQL condition: the user `userId` is an active UBEC State Coordinator of the state whose plan round `round`
 * belongs to. They then see every component of every round of that state's plans, read-only (like the ES, one state).
 */
export const coordinatorSeesSql = (round: string, userId: string) =>
  `EXISTS(SELECT 1 FROM users su JOIN action_plans sp ON sp.state_code=su.coordinator_state JOIN ubec_rounds sr ON sr.plan_id=sp.id
    WHERE su.id=${userId} AND su.active AND su.role='${ubecRoles.coordinator}' AND sr.id=${round}.id)`;

/**
 * SQL condition: the UBEC viewer may see component `pillar` (SQL expression; NULL = any component) of round `r`.
 * Parameters: role, user id and department placeholders (e.g. '$4', '$5', '$6').
 * UBEC149 (client, 29 October 2026): every UBEC unit sees every released component and may leave observative comments
 * that never hold the process up. `wide` (default) adds that for component Directors and their Assessment Officers;
 * `wide: false` is their own work only (their department's components, their assignments), used by the dashboards.
 */
export function ubecSeesPillarSql(round: string, pillar: string, role: string, userId: string, department: string, { wide = true } = {}) {
  const match = `(${pillar} IS NULL OR rc.pillar=${pillar})`;
  const units = componentDepartments.map(d => `'${d.id}'`).join(',');
  const released = `EXISTS(SELECT 1 FROM ubec_round_components rc WHERE rc.round_id=${round}.id AND ${match})`;
  const oversightUnits = oversightIds.map(d => `'${d}'`).join(',');
  // UBEC258: the Oversight Departments (Directors and every one of their officers, no assignment needed) see every
  // component as soon as the BEAP Chair releases it, in real time, and comment on it.
  const anyUnit = wide ? `
    OR (${role} IN ('${ubecRoles.director}','${ubecRoles.officer}') AND ${department} IN (${units}) AND ${released})
    OR (${role} IN ('${ubecRoles.oversight}','${ubecRoles.officer}') AND ${department} IN (${oversightUnits}) AND ${released})` : '';
  // UBEC241: a Director flagged as UBEC BEAP Chair sees everything, like the chair.
  return `(${role} IN ('${ubecRoles.es}','${ubecRoles.chair}')
    OR EXISTS(SELECT 1 FROM users cu WHERE cu.id=${userId} AND cu.active AND ${ubecChairSql('cu')})${anyUnit}
    OR (${role}='${ubecRoles.coordinator}' AND ${coordinatorSeesSql(round, userId)})
    OR (${role}='${ubecRoles.director}' AND (EXISTS(SELECT 1 FROM ubec_round_components rc WHERE rc.round_id=${round}.id AND ${match} AND rc.department=${department})
      OR EXISTS(SELECT 1 FROM ubec_assignments la WHERE la.round_id=${round}.id AND (${pillar} IS NULL OR la.pillar=${pillar}) AND la.department=${department})))
    OR (${role} IN ('${ubecRoles.oversight}','${ubecRoles.officer}') AND ${department} IN (${oversightUnits}) AND ${released})
    OR (${role}='${ubecRoles.officer}' AND EXISTS(SELECT 1 FROM ubec_round_components rc JOIN ubec_officer_assignments oa ON oa.round_component_id=rc.id AND oa.removed_at IS NULL WHERE rc.round_id=${round}.id AND ${match} AND oa.officer_id=${userId}))
    OR (${role}='${ubecRoles.officer}' AND EXISTS(SELECT 1 FROM ubec_round_components rc JOIN ubec_oversight_assignments xa ON xa.round_component_id=rc.id AND xa.removed_at IS NULL WHERE rc.round_id=${round}.id AND ${match} AND xa.officer_id=${userId})))`;
}

/** Rounds of a plan the viewer can open (at least one visible component), newest first. */
export async function readViewerRounds(db: Db, planId: number | string, viewer: UbecViewer) {
  return (await db.query<UbecRound>(`SELECT r.* FROM ubec_rounds r WHERE r.plan_id=$1 AND ${ubecSeesPillarSql('r', 'NULL::text', '$2::text', '$3::int', '$4::text')} ORDER BY r.number DESC`, [planId, viewer.role, viewer.id, viewer.department])).rows;
}

/** Components of `round` the viewer sees (stage-gated). */
export async function viewerPillars(db: Db, round: UbecRound, viewer: UbecViewer, { wide = true } = {}): Promise<ImplementedPillar[]> {
  if (seesEverything(viewer)) return activePillars(round.snapshot);
  // UBEC275: a State Coordinator sees the whole round of their own state's plan, nothing of other states.
  if (viewer.role === ubecRoles.coordinator) return (await db.query(`SELECT 1 FROM (SELECT $1::int AS id) AS r WHERE ${coordinatorSeesSql('r', '$2::int')}`, [round.id, viewer.id])).rowCount ? activePillars(round.snapshot) : [];
  const rows = (await db.query<{ pillar: ImplementedPillar }>(`SELECT p.pillar FROM unnest($5::text[]) AS p(pillar), (SELECT $1::int AS id) AS r WHERE ${ubecSeesPillarSql('r', 'p.pillar', '$2::text', '$3::int', '$4::text', { wide })}`, [round.id, viewer.role, viewer.id, viewer.department, implementedPillars])).rows;
  return implementedPillars.filter(pillar => rows.some(row => row.pillar === pillar));
}

/** The round snapshot with only the given components (every key present, empty when hidden). */
export function ubecVisibleSnapshot(snapshot: Snapshot, visible: readonly ImplementedPillar[]): Snapshot {
  const can = (pillar: ImplementedPillar) => visible.includes(pillar);
  return {
    setup: snapshot.setup,
    infrastructure: can('infrastructure') ? snapshot.infrastructure : [], infrastructureDocuments: can('infrastructure') ? snapshot.infrastructureDocuments : undefined,
    sports: can('sports') ? snapshot.sports : [], ...(snapshot.pheDistribution ? { pheDistribution: can('sports') ? snapshot.pheDistribution : [] } : {}), sbmc: can('sbmc') ? snapshot.sbmc ?? [] : [],
    tlm: can('tlm') ? snapshot.tlm ?? [] : [], tlmDistribution: can('tlm') ? snapshot.tlmDistribution ?? [] : [],
    monitoring: can('monitoring') ? snapshot.monitoring ?? [] : [], gscci: can('gscci') ? snapshot.gscci ?? [] : [], gscciDistribution: can('gscci') ? snapshot.gscciDistribution ?? [] : [],
    curriculum: can('curriculum') ? snapshot.curriculum ?? [] : [], curriculumDistribution: can('curriculum') ? snapshot.curriculumDistribution ?? [] : [],
    quality: can('quality') ? snapshot.quality ?? [] : [], teachers: can('teachers') ? snapshot.teachers ?? [] : [], ict: can('ict') ? snapshot.ict ?? [] : [], planning: can('planning') ? snapshot.planning ?? [] : [],
    componentDocuments: (snapshot.componentDocuments ?? []).filter(d => can(d.component)),
    ...(snapshot.distributionAllocations ? { distributionAllocations: true } : {}),
  };
}

type ComponentRow = { id: number; pillar: ImplementedPillar; department: string; stage: FlowComponent['stage']; director_comment: string; director_name: string | null; sent_to_oversight_at: Date | null; arrived_at: Date | null; released_at: Date };
const iso = (value: Date | string | null) => value === null ? null : value instanceof Date ? value.toISOString() : value;

/** Released components of a round, with their officers and oversight reviews (all components; callers filter). */
export async function readRoundComponents(db: Db, round: Pick<UbecRound, 'id' | 'snapshot'>, decisions: readonly ItemDecision[] = []) {
  const components = (await db.query<ComponentRow>('SELECT * FROM ubec_round_components WHERE round_id=$1 ORDER BY id', [round.id])).rows;
  if (!components.length) return [] as FlowComponent[];
  const ids = components.map(c => c.id);
  const officers = (await db.query<{ id: number; round_component_id: number; officer_id: number; officer_name: string; assigned_by_name: string; comment: string; created_at: Date; completed_at: Date | null; completion_note: string }>('SELECT * FROM ubec_officer_assignments WHERE round_component_id=ANY($1::int[]) AND removed_at IS NULL ORDER BY id', [ids])).rows;
  const reports = (await db.query<{ id: string; round_component_id: number; name: string; size: number; officer_id: number; officer_name: string; created_at: Date }>('SELECT id,round_component_id,name,size,officer_id,officer_name,created_at FROM ubec_validation_reports WHERE round_component_id=ANY($1::int[]) AND removed_at IS NULL ORDER BY created_at', [ids])).rows;
  const oversight = (await db.query<{ round_component_id: number; department: OversightReview['department']; reviewer_name: string; note: string; completed_at: Date }>('SELECT * FROM ubec_oversight_reviews WHERE round_component_id=ANY($1::int[]) ORDER BY id', [ids])).rows;
  const observers = (await db.query<{ id: number; round_component_id: number; department: ObserverAssignment['department']; officer_id: number; officer_name: string; assigned_by_name: string; comment: string; created_at: Date; completed_at: Date | null; completion_note: string }>('SELECT * FROM ubec_oversight_assignments WHERE round_component_id=ANY($1::int[]) AND removed_at IS NULL ORDER BY id', [ids])).rows;
  return components.map((c): FlowComponent => {
    const items = componentItems(round.snapshot, c.pillar);
    return {
      id: c.id, pillar: c.pillar, department: c.department, stage: c.stage, directorComment: c.director_comment, directorName: c.director_name,
      sentToOversightAt: iso(c.sent_to_oversight_at), arrivedAt: iso(c.arrived_at), releasedAt: iso(c.released_at)!,
      officers: officers.filter(o => o.round_component_id === c.id).map((o): OfficerAssignment => ({ id: o.id, officerId: o.officer_id, officerName: o.officer_name, assignedByName: o.assigned_by_name, comment: o.comment, createdAt: iso(o.created_at)!, completedAt: iso(o.completed_at), completionNote: o.completion_note })),
      oversight: oversight.filter(o => o.round_component_id === c.id).map(o => ({ department: o.department, reviewerName: o.reviewer_name, note: o.note, completedAt: iso(o.completed_at)! })),
      counts: decisionCounts(items, decisions.filter(d => d.pillar === c.pillar)), amount: componentAmount(round.snapshot, c.pillar),
      validationReports: reports.filter(r => r.round_component_id === c.id).map(r => ({ id: r.id, name: r.name, size: r.size, officerId: r.officer_id, officerName: r.officer_name, createdAt: iso(r.created_at)! })),
      observers: observers.filter(o => o.round_component_id === c.id).map(o => ({ id: o.id, department: o.department, officerId: o.officer_id, officerName: o.officer_name, assignedByName: o.assigned_by_name, comment: o.comment, createdAt: iso(o.created_at)!, completedAt: iso(o.completed_at), completionNote: o.completion_note })),
    };
  });
}

export async function readDecisions(db: Db, roundId: number): Promise<ItemDecision[]> {
  return (await db.query<{ pillar: ImplementedPillar; row_ref: string; decision: ItemDecision['decision']; note: string; officer_name: string; decided_at: Date; carried_from: number | null; changed_since: string }>('SELECT pillar,row_ref,decision,note,officer_name,decided_at,carried_from,changed_since FROM ubec_item_decisions WHERE round_id=$1 ORDER BY id', [roundId])).rows
    .map(d => ({ pillar: d.pillar, rowRef: d.row_ref, decision: d.decision, note: d.note, officerName: d.officer_name, decidedAt: iso(d.decided_at)!, carriedFrom: d.carried_from, changedSince: d.changed_since || undefined }));
}

/**
 * Open UBEC root comments on this round by Audit, Procurement and Finance (their Oversight Directors and Assessment
 * Officers, migration 071). The UBEC BEAP Chair cannot approve until they are resolved, unless marked for implementation
 * (migration 108).
 */
export async function openOversightCommentCount(db: Db, roundId: number): Promise<number> {
  return (await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM plan_comments c JOIN users u ON u.id=c.author_id
    WHERE c.scope='ubec' AND c.ubec_round_id=$1 AND c.parent_id IS NULL AND c.resolved_at IS NULL AND c.for_implementation_at IS NULL AND u.role=ANY($2::text[]) AND u.department=ANY($3::text[])`,
    [roundId, [ubecRoles.oversight, ubecRoles.officer], oversightIds])).rows[0]?.n ?? 0;
}
export const oversightCommentsMessage = (n: number) => `Resolve the ${n} open ${n === 1 ? 'comment' : 'comments'} from ${oversightList()} before approving`;

/**
 * Oversight comments (roots by Oversight Directors and their officers) the viewer may mark for implementation: their own,
 * or, for an Oversight Director, any of their department's (migration 108).
 */
export async function implementationMarkable(db: Db, ids: readonly number[], viewer: { id: number; role: string; department: string | null }): Promise<Set<number>> {
  if (!ids.length || ![ubecRoles.oversight, ubecRoles.officer].includes(viewer.role as never) || !viewer.department || !oversightIds.includes(viewer.department as never)) return new Set();
  const rows = (await db.query<{ id: number }>(`SELECT c.id FROM plan_comments c JOIN users u ON u.id=c.author_id WHERE c.id=ANY($1::bigint[]) AND c.parent_id IS NULL
    AND u.role=ANY($2::text[]) AND u.department=$3 AND (c.author_id=$4 OR $5::text=$6::text)`, [ids, [ubecRoles.oversight, ubecRoles.officer], viewer.department, viewer.id, viewer.role, ubecRoles.oversight])).rows;
  return new Set(rows.map(r => Number(r.id)));
}

/**
 * Root UBEC comments among `ids` the viewer may resolve: their own (UBEC286), and an Oversight Director also those of
 * their department's officers (client, 4 December 2026: one Oversight Director had about 400 to close).
 */
export async function resolvableComments(db: Db, ids: readonly number[], viewer: { id: number; role: string; department: string | null }): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const director = viewer.role === ubecRoles.oversight && !!viewer.department && oversightIds.includes(viewer.department as never);
  const rows = (await db.query<{ id: number }>(`SELECT c.id FROM plan_comments c LEFT JOIN users u ON u.id=c.author_id WHERE c.id=ANY($1::bigint[]) AND c.parent_id IS NULL
    AND (c.author_id=$2 OR ($3 AND u.role=ANY($4::text[]) AND u.department=$5))`, [ids, viewer.id, director, [ubecRoles.oversight, ubecRoles.officer], viewer.department])).rows;
  return new Set(rows.map(r => Number(r.id)));
}

/** Every item of every released component is decided and none is rejected. */
export const approvableComponents = (components: readonly FlowComponent[]) => components.length > 0 && components.every(c => c.stage === 'chair' && c.counts.rejected === 0 && c.counts.undecided === 0);

/** What the viewer may do on this round now (the round must be the plan's latest). */
export function flowAbilities(viewer: UbecViewer, round: Pick<UbecRound, 'status'>, latest: boolean, components: readonly FlowComponent[]): FlowAbilities {
  const reviewing = latest && round.status === 'reviewing', chair = holdsUbecChair(viewer);
  // The Super Admin assigns and removes officers on any component (sendOversight stays with the Director).
  const assigns = (c: FlowComponent) => viewer.role === superAdminRole || (viewer.role === ubecRoles.director && c.department === viewer.department);
  const ownDepartment = (c: FlowComponent) => viewer.role === ubecRoles.director && c.department === viewer.department;
  const mine = (c: FlowComponent) => viewer.role === ubecRoles.officer && c.officers.some(o => o.officerId === viewer.id && !o.completedAt);
  const atDirector = components.filter(c => reviewing && c.stage === 'director');
  // Oversight: components with oversight that the viewer's department has not finished yet.
  // Bug sheet 24: the Oversight Departments finish from release (no Send to Oversight step); the component reaches the
  // UBEC BEAP Chair once its Director has sent it and every staffed Oversight Department has recorded Observations done.
  const withOversight = components.filter(c => reviewing && (c.stage === 'director' || c.stage === 'oversight') && isOversightDepartment(viewer.department) && !c.oversight.some(o => o.department === viewer.department));
  // UBEC258: from release until their department has finished, Oversight Directors and all their officers add observations.
  const oversightPerson = isOversightDepartment(viewer.department) && (viewer.role === ubecRoles.oversight || viewer.role === ubecRoles.officer);
  const doneSelf = (c: FlowComponent) => c.observers.some(o => o.officerId === viewer.id && !!o.completedAt);
  const observable = components.filter(c => reviewing && oversightPerson && (c.stage === 'director' || c.stage === 'oversight') && !c.oversight.some(o => o.department === viewer.department) && !doneSelf(c));
  return {
    release: chair && latest && round.status === 'received',
    decide: chair && reviewing && components.length > 0 && components.every(c => c.stage === 'chair'),
    assign: atDirector.filter(assigns).map(c => c.pillar),
    // UBEC259: one completed assessment and every item decided; officers who never finished do not hold the component.
    // Bug sheet 24: the step reads "Send to BEAP Chair" (the Oversight Departments already see the component).
    sendOversight: atDirector.filter(c => ownDepartment(c) && c.officers.some(o => o.completedAt) && c.counts.undecided === 0).map(c => c.pillar),
    assess: atDirector.filter(mine).map(c => c.pillar),
    complete: atDirector.filter(mine).map(c => c.pillar),
    override: atDirector.filter(ownDepartment).map(c => c.pillar),
    observe: withOversight.filter(() => viewer.role === ubecRoles.oversight).map(c => c.pillar),
    // UBEC258: officers no longer need assigning (they all see and comment); earlier assignments stay readable.
    assignObservers: [],
    assignPlanObservers: reviewing && viewer.role === ubecRoles.oversight && isOversightDepartment(viewer.department) && components.some(c => c.stage !== 'chair' && !c.oversight.some(o => o.department === viewer.department)),
    comment: observable.map(c => c.pillar),
    // Bug sheet 24: every oversight officer records their own Observations done, assigned or not.
    observerDone: withOversight.filter(c => viewer.role === ubecRoles.officer && !doneSelf(c)).map(c => c.pillar),
  };
}

/** The full flow of one round as this viewer may see it. */
export async function readFlow(db: Db, round: UbecRound, latest: boolean, viewer: UbecViewer, visible: readonly ImplementedPillar[]): Promise<UbecFlow> {
  const allDecisions = await readDecisions(db, round.id);
  const all = await readRoundComponents(db, round, allDecisions);
  const components = all.filter(c => visible.includes(c.pillar));
  const previous = (await db.query<{ id: number }>('SELECT id FROM ubec_rounds WHERE plan_id=$1 AND number<$2 ORDER BY number DESC LIMIT 1', [round.plan_id, round.number])).rows[0];
  const previousDecisions = previous ? (await readDecisions(db, previous.id)).filter(d => visible.includes(d.pillar)) : [];
  const overseer = viewer.role === ubecRoles.oversight && isOversightDepartment(viewer.department);
  const officerDepartments = viewer.role === superAdminRole ? [...new Set(components.map(c => c.department))] : (viewer.role === ubecRoles.director && isComponentDepartment(viewer.department)) || overseer ? [viewer.department!] : [];
  // Open work: component assessments for component officers, live components with oversight for oversight officers.
  const departmentOfficers = officerDepartments.length
    ? (await db.query<{ id: number; name: string; email: string; open: number; department: string }>(`SELECT u.id, u.display_name AS name, u.email, u.department,
        (SELECT COUNT(*)::int FROM ubec_officer_assignments oa JOIN ubec_round_components rc ON rc.id=oa.round_component_id JOIN ubec_rounds r ON r.id=rc.round_id
          WHERE oa.officer_id=u.id AND oa.removed_at IS NULL AND oa.completed_at IS NULL AND r.status='reviewing')
        + (SELECT COUNT(*)::int FROM ubec_oversight_assignments xa JOIN ubec_round_components rc ON rc.id=xa.round_component_id JOIN ubec_rounds r ON r.id=rc.round_id
          WHERE xa.officer_id=u.id AND xa.removed_at IS NULL AND rc.stage IN ('director','oversight') AND r.status='reviewing') AS open
        FROM users u WHERE u.role=$1 AND u.department=ANY($2::text[]) AND u.active ORDER BY u.full_name`, [ubecRoles.officer, officerDepartments])).rows
    : [];
  const available = new Set(departmentOfficers.map(o => o.id));
  const defaults = available.size && !overseer ? await readDefaultOfficers(db) : new Map<ImplementedPillar, { id: number }[]>();
  // An oversight department with a single officer has them ticked by default ("one per unit", UBEC56).
  const defaultOfficers = overseer
    ? Object.fromEntries(departmentOfficers.length === 1 ? components.map(c => [c.pillar, [departmentOfficers[0].id]]) : [])
    : Object.fromEntries(components.map(c => [c.pillar, (defaults.get(c.pillar) ?? []).map(o => o.id).filter(officerId => available.has(officerId))]).filter(([, ids]) => ids.length));
  const rules = await readPlatformRules(db);
  // Both holds follow the Super Admin's Requirements (migration 105); with a hold off its count still shows, but never blocks.
  const openOversightComments = await openOversightCommentCount(db, round.id);
  const ratReview = await readRatReview(db, round.id);
  const allCorrected = await readCorrections(db, round);
  const corrected = Object.fromEntries(Object.entries(allCorrected).filter(([pillar]) => visible.includes(pillar as ImplementedPillar)));
  return {
    releasedAt: iso(round.released_at ?? null), releasedByName: round.released_by_name ?? null, releaseComment: round.release_comment ?? '',
    components, decisions: allDecisions.filter(d => visible.includes(d.pillar)), previousDecisions, corrected,
    abilities: readsOnlyUbec(viewer.role) ? flowAbilities({ ...viewer, role: '' }, round, latest, components) : flowAbilities(viewer, round, latest, all.filter(c => visible.includes(c.pillar))),
    officers: departmentOfficers, defaultOfficers, viewerId: viewer.id, validationReportRequired: rules.validationReportRequired, oversightCommentsHold: rules.oversightCommentsHoldApproval, ratRejectionHolds: rules.ratRejectionHoldsApproval,
    allArrived: all.length > 0 && all.every(c => c.stage === 'chair'), approvable: approvableComponents(all) && !(rules.oversightCommentsHoldApproval && openOversightComments) && !(rules.ratRejectionHoldsApproval && ratReview?.decision === 'reject'), openOversightComments, ratReview,
  };
}

// --- writes ---------------------------------------------------------------------------------------------

export type Actor = { id: number; role: string; department: string | null; full_name: string; email: string; /** UBEC241 */ chair: boolean };
/** The acting user, re-read under a share lock (a changed role or signed-out session is refused). */
export async function readActor(db: Db, session: { userId: number; sessionVersion: number }) {
  return (await db.query<Actor>(`SELECT id, role, department, display_name AS full_name, email, ${ubecChairSql()} AS chair FROM users WHERE id=$1 AND active AND session_version=$2 FOR SHARE`, [session.userId, session.sessionVersion])).rows[0];
}

export async function addUbecEvent(db: Db, event: { roundId: number; planId: number | string; action: string; actor: Actor; comment?: string; pillar?: ImplementedPillar | null }) {
  return (await db.query<{ id: number }>('INSERT INTO ubec_events(round_id,plan_id,action,actor,actor_id,comment,pillar) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [event.roundId, event.planId, event.action, event.actor.full_name, event.actor.id, event.comment ?? '', event.pillar ?? null])).rows[0].id;
}
type Recipients = { role: string; departments?: readonly string[] } | { userIds: readonly number[] };
/** Bell notifications for UBEC users (never the actor themselves). The chair role also reaches flagged Directors (UBEC241). */
export async function notifyUbec(db: Db, planId: number | string, eventId: number, actorId: number, ...targets: Recipients[]) {
  for (const target of targets) {
    if ('userIds' in target) { if (target.userIds.length) await db.query('INSERT INTO plan_notifications(plan_id,user_id,ubec_event_id) SELECT $1,id,$2 FROM users WHERE id=ANY($3::int[]) AND active AND id<>$4 ON CONFLICT DO NOTHING', [planId, eventId, target.userIds, actorId]); continue; }
    await db.query(`INSERT INTO plan_notifications(plan_id,user_id,ubec_event_id) SELECT $1,id,$2 FROM users WHERE ${target.role === ubecRoles.chair ? `($3::text IS NOT NULL AND ${ubecChairSql()})` : 'role=$3'} AND active AND id<>$4 ${target.departments ? 'AND department=ANY($5::text[])' : ''} ON CONFLICT DO NOTHING`,
      target.departments ? [planId, eventId, target.role, actorId, target.departments] : [planId, eventId, target.role, actorId]);
  }
}

/** Released components for a round: one per populated component, owned by its UBEC department. */
export const releaseRows = (snapshot: Snapshot) => activePillars(snapshot).map(pillar => ({ pillar, department: pillarDepartments[pillar] }));
export { oversightIds };
