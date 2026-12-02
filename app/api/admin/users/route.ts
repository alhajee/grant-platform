import { NextRequest, NextResponse } from 'next/server';
import { generatePassword } from '@/lib/generated-password';
import { hashSync } from 'bcryptjs';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/workspace-state';
import { getPostgres } from '@/lib/postgres';
import { isSameRequestOrigin } from '@/lib/request-origin';
import { stateDepartments } from '@/lib/subeb-departments';
import { isStateCode } from '@/lib/state-names';
import { holdsUbecChair, isComponentDepartment, ubecRoleDepartments, ubecRoleList, ubecRoles } from '@/lib/ubec';
import { activeUbecChairs, readUbecChairLimit, tooManyChairsMessage } from '@/lib/ubec-chair-limit';
import { officerLimitProblem, pruneDefaultOfficers } from '@/lib/ubec-officer-limits';
import { normalizeDepartments, replaceUserDepartments, userDepartmentsSql } from '@/lib/user-departments';
import { isUbecEmail, maxRoleTitleLength, roleTitleRequiredError, ubecEmailError } from '@/lib/officer-title';
import { hasComponentGrants, normalizeAccess, tokenDepartment } from '@/lib/component-access';
import { deleteUserAccount, deletedMessage } from '@/lib/user-delete';

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const roles = z.enum(['Data Entry Staff', 'Director', 'Executive Chairman', ...ubecRoleList] as [string, ...string[]]);
const profile = z.object({
  name: z.string().trim().min(2).max(120),
  // Assessment Officers only (UBEC150): typed by the Super Admin (UBEC240 undid the automatic numbers of UBEC237).
  roleTitle: z.string().trim().max(maxRoleTitleLength).optional(),
  role: roles,
  stateCode: z.string().trim().toUpperCase().min(2).max(8),
  department: z.string().trim().nullable().optional(),
  departments: z.array(z.string().trim().min(1)).max(32).optional(),
  active: z.boolean(),
  canCreatePlan: z.boolean().optional(),
  canManageSchools: z.boolean().optional(),
  isBeapChair: z.boolean().optional(),
  // UBEC241: a UBEC Director who also holds the UBEC BEAP Chair duty.
  isUbecBeapChair: z.boolean().optional(),
  // UBEC275: the one state a UBEC State Coordinator reads (a state code such as "KN"); none for every other role.
  coordinatorState: z.string().trim().toUpperCase().max(8).nullable().optional(),
});
const create = profile.extend({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
const edit = profile.extend({ id: z.number().int().positive() }).strict();
const reset = z.object({ id: z.number().int().positive(), action: z.literal('reset_password') }).strict();
const fields = `id, full_name AS name, role_title AS "roleTitle", email, role, department, ${userDepartmentsSql('users')} AS departments, state_code AS "stateCode", active, can_create_plan AS "canCreatePlan", can_manage_schools AS "canManageSchools", is_beap_chair AS "isBeapChair", is_ubec_beap_chair AS "isUbecBeapChair", coordinator_state AS "coordinatorState"`;

/** Only Assessment Officers keep a role name, as typed (UBEC240); an edit that leaves it out keeps the stored one. */
/** UBEC275: the coordinated state, stored only for a State Coordinator. */
const coordinatorStateFor = (input: { role: string; coordinatorState?: string | null }) => input.role === ubecRoles.coordinator ? input.coordinatorState ?? null : null;

const roleTitleFor = (input: { role: string; roleTitle?: string }, stored: string | null = '') => input.role === ubecRoles.officer ? input.roleTitle ?? stored ?? '' : '';

async function requireAdmin(request: NextRequest) {
  const actor = await getAuthenticatedUser(request);
  return actor?.role === 'Super Admin' ? actor : null;
}

function validProfile(input: z.infer<typeof profile>) {
  const ubec = input.stateCode === 'UBEC';
  const roleMatchesWorkspace = ubec
    ? (ubecRoleList as readonly string[]).includes(input.role)
    : input.role === 'Data Entry Staff' || input.role === 'Director' || input.role === 'Executive Chairman';
  if (!roleMatchesWorkspace) return 'Choose a role that belongs to this workspace';
  const needsDepartment = ['Data Entry Staff', 'Director'].includes(input.role) || ubecRoleDepartments(input.role).length > 0;
  const allowedDepartments = ubec ? ubecRoleDepartments(input.role) : stateDepartments;
  const raw = input.departments?.length ? input.departments : input.department;
  // SUBEB access may name single components of a department ("academic/sports", lib/component-access.ts).
  const selected = ubec ? normalizeDepartments(raw) : normalizeAccess(raw);
  if (!selected) return 'Choose at least one valid department';
  if (needsDepartment && (!selected.length || selected.some(entry => !allowedDepartments.some(item => item.id === tokenDepartment(entry))))) return 'Choose at least one valid department';
  if (!ubec && input.role !== 'Data Entry Staff' && hasComponentGrants(selected)) return 'Directors are assigned whole departments. Only Data Entry Staff can be given single components.';
  if (ubec && needsDepartment && selected.length !== 1) return `A ${input.role} must have exactly one department`;
  if (!needsDepartment && selected.length) return 'This role is not assigned to a department';
  if (input.isBeapChair && (ubec || input.role !== 'Director')) return 'The BEAP Chair must be a SUBEB Director';
  if (input.isUbecBeapChair && (!ubec || input.role !== ubecRoles.director)) return 'Only a UBEC Director can also be the UBEC BEAP Chair';
  if (input.canManageSchools && ubec) return 'School list access applies to SUBEB accounts only';
  if (input.role === ubecRoles.coordinator ? !isStateCode(input.coordinatorState) : !!input.coordinatorState) return input.role === ubecRoles.coordinator ? 'Choose the state this State Coordinator covers' : 'Only a UBEC State Coordinator covers a state';
  return null;
}

/** The account's departments as stored: SUBEB access tidied by normalizeAccess, UBEC departments as given. */
const accessFor = (input: { stateCode: string; departments?: string[]; department?: string | null }) => {
  const raw = input.departments?.length ? input.departments : input.department;
  return input.stateCode === 'UBEC' ? normalizeDepartments(raw) : normalizeAccess(raw) ?? [];
};

async function mutate(request: NextRequest, creating: boolean) {
  try {
    if (!isSameRequestOrigin(request)) return json({ error: 'This action must come from the portal' }, 403);
    const actor = await requireAdmin(request);
    if (!actor) return json({ error: 'Super-admin access required' }, 403);
    const parsed = (creating ? create : z.union([edit, reset])).safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Enter valid account details' }, 400);
    const input = parsed.data;
    return await getPostgres().transaction(async db => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admin:user-management']);
      const validActor = (await db.query("SELECT id FROM users WHERE id=$1 AND active AND role='Super Admin' AND session_version=$2 FOR SHARE", [actor.userId, actor.sessionVersion])).rows[0];
      if (!validActor) return json({ error: 'Your administrator access has changed. Sign in again.' }, 403);
      const target = 'id' in input ? (await db.query(`SELECT ${fields} FROM users WHERE id=$1 AND role<>'Super Admin' AND deleted_at IS NULL FOR UPDATE`, [input.id])).rows[0] : null;
      if ('id' in input && !target) return json({ error: 'User not found' }, 404);
      const resetting = 'action' in input;
      if (!resetting) {
        const validationError = validProfile(input);
        if (validationError) return json({ error: validationError }, 400);
        const selectedDepartments = accessFor(input);
        if (target && input.stateCode !== target.stateCode) return json({ error: 'A user cannot be moved to another workspace. Create a new account instead.' }, 409);
        if (!target && !(await db.query("SELECT 1 FROM users WHERE state_code=$1 AND role<>'Super Admin' LIMIT 1", [input.stateCode])).rowCount) return json({ error: 'Choose an existing workspace' }, 400);
        const chair = input.isBeapChair ?? target?.isBeapChair ?? false;
        if (chair && (await db.query('SELECT id FROM users WHERE state_code=$1 AND is_beap_chair AND id<>$2', [input.stateCode, target?.id ?? 0])).rowCount) return json({ error: 'This SUBEB already has a BEAP Chair' }, 409);
        // UBEC keeps one Director per component department and one Oversight Director per oversight department (checked when
        // an account takes that place: created, activated, or given the role or department; UBEC241 flags change nothing here).
        const keepsPlace = !!target && target.active && target.role === input.role && target.department === (selectedDepartments[0] ?? null);
        if (input.active && !keepsPlace && [ubecRoles.director, ubecRoles.oversight].includes(input.role as typeof ubecRoles.director) && (await db.query('SELECT 1 FROM users WHERE role=$1 AND active AND department IS NOT DISTINCT FROM $2 AND id<>$3 LIMIT 1', [input.role, selectedDepartments[0], target?.id ?? 0])).rowCount) return json({ error: 'This department already has an active account in this role' }, 409);
        // UBEC241/242: active BEAP Chair holders up to the Super Admin's limit, counting the UBEC BEAP Chair role and Directors given the duty.
        // Migration 101: the Super Admin sets the limit (2 by default). Checked only when an account takes the duty, so
        // editing a holder while over a lowered limit still works.
        const takesChair = input.active && holdsUbecChair({ role: input.role, isUbecBeapChair: input.isUbecBeapChair ?? target?.isUbecBeapChair }) && !(target?.active && holdsUbecChair(target));
        if (takesChair) {
          const { limit } = await readUbecChairLimit(db);
          if ((await activeUbecChairs(db, target?.id ?? 0)).length >= limit) return json({ error: tooManyChairsMessage(limit) }, 409);
        }
        // Assessment Officers per department are capped (migration 056): creating, reactivating, changing the role to
        // officer or moving an officer to another department needs a free place there.
        const officerDepartment = selectedDepartments[0];
        const alreadyCounted = target && target.role === ubecRoles.officer && target.active && target.department === officerDepartment;
        if (input.role === ubecRoles.officer && input.active && isComponentDepartment(officerDepartment) && !alreadyCounted) {
          const full = await officerLimitProblem(db, officerDepartment, target?.id ?? 0);
          if (full) return json({ error: full }, 409);
        }
        if (input.role === 'Director' && !input.isBeapChair && input.active && (await db.query("SELECT u.id FROM users u JOIN user_departments ud ON ud.user_id=u.id WHERE u.state_code=$1 AND ud.department=ANY($2::text[]) AND u.role='Director' AND NOT u.is_beap_chair AND u.active AND u.id<>$3 LIMIT 1", [input.stateCode, selectedDepartments, target?.id ?? 0])).rowCount) return json({ error: 'One or more selected departments already has an active Director' }, 409);
      }
      const password = creating || resetting ? generatePassword() : undefined;
      let id = target?.id;
      if ('email' in input) {
        // New Assessment Officers (UBEC150) need a role name and a UBEC email; earlier accounts keep theirs when edited.
        if (input.role === ubecRoles.officer && (input.roleTitle ?? '').length < 2) return json({ error: roleTitleRequiredError, field: 'roleTitle' }, 400);
        if (input.role === ubecRoles.officer && !isUbecEmail(input.email)) return json({ error: ubecEmailError }, 400);
        if ((await db.query('SELECT id FROM users WHERE email=$1', [input.email])).rowCount) return json({ error: 'An account already uses this email address' }, 409);
        const selectedDepartments = accessFor(input);
        id = (await db.query('INSERT INTO users(full_name,email,password_hash,role,department,state_code,active,can_create_plan,is_beap_chair,can_manage_schools,role_title,is_ubec_beap_chair,coordinator_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id', [input.name, input.email, hashSync(password!, 10), input.role, selectedDepartments[0] || null, input.stateCode, input.active, input.canCreatePlan ?? false, input.isBeapChair ?? false, input.canManageSchools ?? false, roleTitleFor(input), input.role === ubecRoles.director && !!input.isUbecBeapChair, coordinatorStateFor(input)])).rows[0].id;
        await replaceUserDepartments(db, id, selectedDepartments);
      } else if (resetting) {
        await db.query('UPDATE users SET password_hash=$1,session_version=session_version+1 WHERE id=$2', [hashSync(password!, 10), id]);
      } else {
        const selectedDepartments = accessFor(input);
        await db.query('UPDATE users SET full_name=$1,role=$2,department=$3,active=$4,session_version=session_version+1,can_create_plan=$6,is_beap_chair=$7,can_manage_schools=$8,role_title=$9,is_ubec_beap_chair=$10,coordinator_state=$11 WHERE id=$5', [input.name, input.role, selectedDepartments[0] || null, input.active, id, input.canCreatePlan ?? false, input.isBeapChair ?? false, input.canManageSchools ?? target.canManageSchools, roleTitleFor(input, target.roleTitle), input.role === ubecRoles.director && (input.isUbecBeapChair ?? target.isUbecBeapChair), coordinatorStateFor(input)]);
        await replaceUserDepartments(db, id!, selectedDepartments);
        // Default officer choices follow the account: none once it is deactivated, another role or department.
        await pruneDefaultOfficers(db, id!);
      }
      const stateCode = resetting ? target.stateCode : input.stateCode;
      await db.query('INSERT INTO user_management_events(actor_id,target_id,state_code,action,details) VALUES($1,$2,$3,$4,$5::jsonb)', [actor.userId, id, stateCode, creating ? 'create' : resetting ? 'reset_password' : 'update', JSON.stringify(resetting ? {} : { role: input.role, departments: normalizeDepartments(input.departments?.length ? input.departments : input.department), active: input.active, canCreatePlan: input.canCreatePlan ?? false, canManageSchools: input.canManageSchools ?? target?.canManageSchools ?? false, isBeapChair: input.isBeapChair ?? false, isUbecBeapChair: input.role === ubecRoles.director && (input.isUbecBeapChair ?? target?.isUbecBeapChair ?? false), coordinatorState: coordinatorStateFor(input) })]);
      return json({ id, password }, creating ? 201 : 200);
    });
  } catch (cause) {
    if ((cause as { code?: string }).code === '23505') return json({ error: 'A conflicting active account already exists' }, 409);
    console.error('Administrator user management failed', cause);
    return json({ error: 'Changes could not be saved. Please try again.' }, 503);
  }
}

export const POST = (request: NextRequest) => mutate(request, true);
export const PATCH = (request: NextRequest) => mutate(request, false);

const remove = z.object({ id: z.number().int().positive() }).strict();

/** UBEC236: the Super Admin deletes any account but their own and the last Super Admin (lib/user-delete.ts). */
export async function DELETE(request: NextRequest) {
  try {
    if (!isSameRequestOrigin(request)) return json({ error: 'This action must come from the portal' }, 403);
    const actor = await requireAdmin(request);
    if (!actor) return json({ error: 'Super-admin access required' }, 403);
    const parsed = remove.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Choose a user to delete' }, 400);
    return await getPostgres().transaction(async db => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['admin:user-management']);
      const validActor = (await db.query("SELECT id FROM users WHERE id=$1 AND active AND role='Super Admin' AND session_version=$2 FOR SHARE", [actor.userId, actor.sessionVersion])).rows[0];
      if (!validActor) return json({ error: 'Your administrator access has changed. Sign in again.' }, 403);
      if (parsed.data.id === actor.userId) return json({ error: 'You cannot delete your own account' }, 403);
      const target = (await db.query('SELECT id, full_name AS name, email, role, department, state_code AS "stateCode" FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [parsed.data.id])).rows[0];
      if (!target) return json({ error: 'User not found' }, 404);
      if (target.role === 'Super Admin' && !(await db.query("SELECT 1 FROM users WHERE role='Super Admin' AND active AND deleted_at IS NULL AND id<>$1 LIMIT 1", [target.id])).rowCount) return json({ error: 'The last Super Admin cannot be deleted' }, 409);
      const outcome = await deleteUserAccount(db, target, actor.userId);
      return json({ ...outcome, message: deletedMessage(outcome, target.name) });
    });
  } catch (cause) {
    console.error('Administrator user delete failed', cause);
    return json({ error: 'The user could not be deleted. Please try again.' }, 503);
  }
}
