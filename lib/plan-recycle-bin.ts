import type { QueryResult, QueryResultRow } from 'pg';
import { deletePlan } from './plan-delete';

type Db = { query<R extends QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<R>> };

/** UBEC289 (bug sheet 24, 2 December 2026): deleted plans stay in the recycle bin this long, then are purged. */
export const recycleDays = 30;

// Archives of lines removed by migrations hold plan ids without a foreign key (lib/plan-delete.ts clears them too).
const planIdTables = ['retired_gscci_lines', 'retired_sbmc_lines'];
const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

type Edge = { child: string; column: string; parent: string; parentColumn: string };
export type PlanTable = { table: string; where: string };

/**
 * Every table holding rows of one plan, parents before children, each with its row condition on `$1` (the plan id):
 * action_plans, then every table whose single-column foreign key reaches a table already in the set (several paths are
 * joined with OR; a table's links to itself are left out, its rows come through the other links), plus the archives.
 */
export async function planTables(db: Db): Promise<PlanTable[]> {
  const edges = (await db.query<Edge>(`
    SELECT c.conrelid::regclass::text AS child, a.attname AS column, c.confrelid::regclass::text AS parent, af.attname AS "parentColumn"
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
      JOIN pg_attribute af ON af.attrelid=c.confrelid AND af.attnum=c.confkey[1]
     WHERE c.contype='f' AND cardinality(c.conkey)=1 AND c.connamespace='public'::regnamespace`)).rows
    .map(edge => ({ ...edge, child: edge.child.replaceAll('"', ''), parent: edge.parent.replaceAll('"', '') }))
    .filter(edge => edge.child !== edge.parent && !edge.child.startsWith('plan_recycle'));
  const order: PlanTable[] = [{ table: 'action_plans', where: 'id=$1' }];
  const known = new Map(order.map(item => [item.table, item]));
  // Breadth-first: a table joins once all its parents that hold plan rows are known, so parents come first.
  for (let changed = true; changed;) {
    changed = false;
    for (const child of new Set(edges.map(edge => edge.child))) {
      if (known.has(child)) continue;
      const links = edges.filter(edge => edge.child === child);
      const fromPlan = links.filter(edge => known.has(edge.parent));
      if (!fromPlan.length) continue;
      // Wait while another parent that will hold plan rows is still unknown (it reaches the plan but was not added yet).
      const pending = links.some(edge => !known.has(edge.parent) && edges.some(e => e.child === edge.parent) && reachesPlan(edge.parent, edges, new Set([child])));
      if (pending) continue;
      const where = fromPlan.map(edge => `${ident(edge.column)} IN (SELECT ${ident(edge.parentColumn)} FROM ${ident(edge.parent)} WHERE ${known.get(edge.parent)!.where})`).join(' OR ');
      const item = { table: child, where };
      order.push(item); known.set(child, item); changed = true;
    }
  }
  // Safety net: a table that reaches the plan but waited on a cycle joins through the links it has, so nothing is lost.
  for (const child of new Set(edges.map(edge => edge.child))) {
    if (known.has(child) || !reachesPlan(child, edges, new Set())) continue;
    const fromPlan = edges.filter(edge => edge.child === child && known.has(edge.parent));
    if (!fromPlan.length) continue;
    const item = { table: child, where: fromPlan.map(edge => `${ident(edge.column)} IN (SELECT ${ident(edge.parentColumn)} FROM ${ident(edge.parent)} WHERE ${known.get(edge.parent)!.where})`).join(' OR ') };
    order.push(item); known.set(child, item);
  }
  for (const table of planIdTables) if (!known.has(table)) order.push({ table, where: 'plan_id=$1' });
  return order;
}

function reachesPlan(table: string, edges: readonly Edge[], seen: Set<string>): boolean {
  if (table === 'action_plans') return true;
  if (seen.has(table)) return false;
  seen.add(table);
  return edges.some(edge => edge.child === table && reachesPlan(edge.parent, edges, seen));
}

async function hasIdColumn(db: Db, table: string) {
  return (await db.query('SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND column_name=$3', ['public', table, 'id'])).rowCount! > 0;
}

/**
 * Moves a plan to the recycle bin inside the caller's transaction (the plan row locked FOR UPDATE): every row of the plan
 * is copied as JSON, then the plan is deleted as before (lib/plan-delete.ts). Returns the bin entry's id.
 */
export async function recyclePlan(db: Db, planId: number, deletedBy: string): Promise<number> {
  const plan = (await db.query<{ state_code: string; start_year: number | null; status: string }>('SELECT state_code, start_year, status FROM action_plans WHERE id=$1', [planId])).rows[0];
  if (!plan) throw new Error(`Plan ${planId} not found`);
  const bin = (await db.query<{ id: string }>(
    `INSERT INTO plan_recycle_bin(plan_id, state_code, start_year, status, label, deleted_by_name, expires_at)
     VALUES($1,$2,$3,$4,$5,$6, NOW() + make_interval(days => $7)) RETURNING id`,
    [planId, plan.state_code, plan.start_year, plan.status, `${plan.state_code} ${plan.start_year ?? ''} BEAP`.trim(), deletedBy, recycleDays])).rows[0];
  let rows = 0;
  const tables = await planTables(db);
  for (const [position, { table, where }] of tables.entries()) {
    const exists = (await db.query('SELECT to_regclass($1) AS t', [`public.${table}`])).rows[0].t;
    if (!exists) continue;
    const orderBy = await hasIdColumn(db, table) ? ' ORDER BY t.id' : '';
    const copied = await db.query(`INSERT INTO plan_recycle_rows(bin_id, position, table_name, row) SELECT $2, $3, $4, to_jsonb(t) FROM ${ident(table)} t WHERE ${where}${orderBy}`, [planId, bin.id, position, table]);
    rows += copied.rowCount ?? 0;
  }
  await db.query('UPDATE plan_recycle_bin SET row_count=$1 WHERE id=$2', [rows, bin.id]);
  await deletePlan(db, planId);
  return Number(bin.id);
}

export type RestoreResult = { planId: number } | { error: string; status: number };
/** Thrown by callers to roll the restore's transaction back with the reason. */
export class RestoreError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** Puts a plan back from the bin exactly as it was (same ids), inside the caller's transaction, and empties the entry. */
export async function restorePlan(db: Db, binId: number): Promise<RestoreResult> {
  const bin = (await db.query<{ plan_id: number }>('SELECT plan_id FROM plan_recycle_bin WHERE id=$1 AND expires_at > NOW() FOR UPDATE', [binId])).rows[0];
  if (!bin) return { error: 'This plan is no longer in the recycle bin', status: 404 };
  if ((await db.query('SELECT 1 FROM action_plans WHERE id=$1', [bin.plan_id])).rowCount) return { error: 'A plan with this number exists already', status: 409 };
  const tables = (await db.query<{ table_name: string; position: number }>('SELECT table_name, min(position) AS position FROM plan_recycle_rows WHERE bin_id=$1 GROUP BY table_name ORDER BY 2', [binId])).rows;
  for (const { table_name: table } of tables) {
    // Columns the table has now (generated ones are left for the database), so a column added since the delete takes its default.
    const columns = (await db.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND is_generated='NEVER' ORDER BY ordinal_position", [table])).rows.map(c => ident(c.column_name));
    if (!columns.length) return { error: `The plan's ${table} data cannot be restored any more`, status: 409 };
    const list = columns.join(','), fromRow = columns.map(column => `x.${column}`).join(',');
    try {
      await db.query('SAVEPOINT restore_table');
      await db.query(`INSERT INTO ${ident(table)} (${list}) SELECT ${fromRow} FROM plan_recycle_rows r CROSS JOIN LATERAL jsonb_populate_record(NULL::${ident(table)}, r.row) x WHERE r.bin_id=$1 AND r.table_name=$2 ORDER BY r.id`, [binId, table]);
      await db.query('RELEASE SAVEPOINT restore_table');
    } catch (cause) {
      await db.query('ROLLBACK TO SAVEPOINT restore_table');
      console.error(`Plan restore failed on ${table}`, cause);
      return { error: 'The plan could not be restored: something it refers to (a user or school) no longer exists', status: 409 };
    }
  }
  await db.query('DELETE FROM plan_recycle_bin WHERE id=$1', [binId]);
  return { planId: bin.plan_id };
}

/** Empties bin entries older than the retention period. */
export async function purgeRecycleBin(db: Db): Promise<number> {
  return (await db.query('DELETE FROM plan_recycle_bin WHERE expires_at <= NOW()')).rowCount ?? 0;
}
