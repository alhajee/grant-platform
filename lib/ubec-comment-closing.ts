import type { ImplementedPillar } from './beap-pillars';
import type { UbecRound } from './ubec';
import type { Db } from './ubec-flow-db';

/**
 * Client, 4 December 2026 (Katsina: about 400 comments from the last round stayed open): a UBEC comment shared with the
 * SUBEB on an earlier round closes by itself once its item is accepted on a later round (decided by an officer or
 * carried forward). Only threads on the component's own sheet, whose rows are the assessed items, are closed.
 * Returns how many closed.
 */
export async function resolveAcceptedThreads(db: Db, round: Pick<UbecRound, 'id' | 'plan_id' | 'number'>, pillar: ImplementedPillar, rowRefs: readonly string[]): Promise<number> {
  if (!rowRefs.length) return 0;
  return (await db.query(`UPDATE plan_comments c SET resolved_at=NOW(), resolved_by_name=$5
    FROM ubec_rounds r WHERE r.id=c.ubec_round_id AND r.plan_id=$1 AND r.number < $2
      AND c.plan_id=$1 AND c.scope='ubec' AND c.parent_id IS NULL AND c.resolved_at IS NULL AND c.shared_at IS NOT NULL
      AND c.pillar=$3 AND c.sheet=$3 AND c.row_ref=ANY($4::text[])`,
  [round.plan_id, round.number, pillar, rowRefs, `UBEC (item accepted in submission ${round.number})`])).rowCount ?? 0;
}

/** On approval: every item accepted on the round closes the earlier rounds' shared comments on it. */
export async function resolveAcceptedInRound(db: Db, round: Pick<UbecRound, 'id' | 'plan_id' | 'number'>): Promise<number> {
  const rows = (await db.query<{ pillar: ImplementedPillar; refs: string[] }>("SELECT pillar, array_agg(row_ref) AS refs FROM ubec_item_decisions WHERE round_id=$1 AND decision='accept' GROUP BY pillar", [round.id])).rows;
  let closed = 0;
  for (const row of rows) closed += await resolveAcceptedThreads(db, round, row.pillar, row.refs);
  return closed;
}
