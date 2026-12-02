import type { QueryResult, QueryResultRow } from 'pg';
import { implementedPillars, type ImplementedPillar } from './beap-pillars';
import { holdsComponent } from './component-access';
import { userDepartmentsSql } from './user-departments';

type Db = { query<R extends QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<R>> };

/**
 * UBEC276 (bug sheet 24, client transcript 2 December 2026): "Where the plan is" names who holds each component: the
 * Data Entry Staff and the Director of its department, and the state's BEAP Chair and Executive Chairman. Display names of
 * active accounts only (component Data Entry accounts hold one component; whole-department accounts hold all of them).
 */
export type PlanHolders = {
  components: Partial<Record<ImplementedPillar, { dataEntry: string[]; director: string[] }>>;
  beapChair: string | null;
  executiveChairman: string | null;
};

export async function readPlanHolders(db: Db, stateCode: string): Promise<PlanHolders> {
  const users = (await db.query<{ name: string; role: string; is_beap_chair: boolean; departments: string[] }>(
    `SELECT full_name AS name, role, is_beap_chair, ${userDepartmentsSql('users')} AS departments FROM users
      WHERE state_code=$1 AND active AND deleted_at IS NULL AND role IN ('Data Entry Staff','Director','Executive Chairman') ORDER BY full_name`, [stateCode])).rows;
  const components: PlanHolders['components'] = {};
  for (const pillar of implementedPillars) {
    components[pillar] = {
      dataEntry: users.filter(u => u.role === 'Data Entry Staff' && holdsComponent(u.departments, pillar)).map(u => u.name),
      director: users.filter(u => u.role === 'Director' && !u.is_beap_chair && holdsComponent(u.departments, pillar)).map(u => u.name),
    };
  }
  return {
    components,
    beapChair: users.find(u => u.role === 'Director' && u.is_beap_chair)?.name ?? null,
    executiveChairman: users.find(u => u.role === 'Executive Chairman')?.name ?? null,
  };
}
