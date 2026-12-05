import type { ImplementedPillar } from './beap-pillars';
import type { UbecRound } from './ubec';
import { addUbecEvent, notifyUbec, type Db } from './ubec-flow-db';

type Round = Pick<UbecRound, 'id' | 'plan_id' | 'number'>;
type Actor = Parameters<typeof addUbecEvent>[1]['actor'];
type Closed = { author_id: number; pillar: ImplementedPillar };

/** The UBEC event behind a "your comments closed" bell entry: one per author, never shown in a plan's trail or Recent activity. */
export const commentsClosedAction = 'comments_closed';
/** The entry's note; it starts with the count, which a later close on the same unread entry adds to. */
export const closedCommentsNote = (count: number, submission: number) =>
  `${count} ${count === 1 ? 'comment' : 'comments'} closed because ${count === 1 ? 'its item was' : 'their items were'} accepted in submission ${submission}. You can still read them under Resolved, and reopen one if needed`;
export const closedCount = (note: string) => Number(/^(\d+)/.exec(note)?.[1] ?? 0);

async function closeThreads(db: Db, round: Round, pillar: ImplementedPillar, rowRefs: readonly string[]): Promise<Closed[]> {
  if (!rowRefs.length) return [];
  return (await db.query<Closed>(`UPDATE plan_comments c SET resolved_at=NOW(), resolved_by_name=$5
    FROM ubec_rounds r WHERE r.id=c.ubec_round_id AND r.plan_id=$1 AND r.number < $2
      AND c.plan_id=$1 AND c.scope='ubec' AND c.parent_id IS NULL AND c.resolved_at IS NULL AND c.shared_at IS NOT NULL
      AND c.pillar=$3 AND c.sheet=$3 AND c.row_ref=ANY($4::text[])
    RETURNING c.author_id, c.pillar`,
  [round.plan_id, round.number, pillar, rowRefs, `UBEC (item accepted in submission ${round.number})`])).rows;
}

/**
 * Client, 4 December 2026 ("how will the person who made it know?"): each author whose comments closed gets one bell entry
 * (and push alert). While that entry is unread, later closes on the same round and component add to its count instead of
 * adding entries, so an officer accepting items one by one never floods the author.
 */
async function notifyAuthors(db: Db, round: Round, actor: Actor, closed: readonly Closed[]) {
  const byAuthor = new Map<number, Closed[]>();
  for (const row of closed) byAuthor.set(row.author_id, [...(byAuthor.get(row.author_id) ?? []), row]);
  for (const [authorId, rows] of byAuthor) {
    if (authorId === actor.id) continue;
    const pillars = [...new Set(rows.map(r => r.pillar))], pillar = pillars.length === 1 ? pillars[0] : null;
    const unread = (await db.query<{ notification: number; event: number; comment: string }>(`SELECT n.id AS notification, e.id AS event, e.comment FROM plan_notifications n JOIN ubec_events e ON e.id=n.ubec_event_id
      WHERE n.user_id=$1 AND n.read_at IS NULL AND e.round_id=$2 AND e.action=$3 AND e.pillar IS NOT DISTINCT FROM $4 ORDER BY n.id DESC LIMIT 1 FOR UPDATE OF n, e`,
    [authorId, round.id, commentsClosedAction, pillar])).rows[0];
    if (unread) {
      await db.query('UPDATE ubec_events SET comment=$1, created_at=NOW() WHERE id=$2', [closedCommentsNote(closedCount(unread.comment) + rows.length, round.number), unread.event]);
      await db.query('UPDATE plan_notifications SET created_at=NOW() WHERE id=$1', [unread.notification]);
      continue;
    }
    const event = await addUbecEvent(db, { roundId: round.id, planId: round.plan_id, action: commentsClosedAction, actor, pillar, comment: closedCommentsNote(rows.length, round.number) });
    await notifyUbec(db, round.plan_id, event, actor.id, { userIds: [authorId] });
  }
}

/**
 * Client, 4 December 2026 (Katsina: about 400 comments from the last round stayed open): a UBEC comment shared with the
 * SUBEB on an earlier round closes by itself once its item is accepted on a later round (decided by an officer or
 * carried forward). Only threads on the component's own sheet, whose rows are the assessed items, are closed, and their
 * authors are told. Returns how many closed.
 */
export async function resolveAcceptedThreads(db: Db, round: Round, pillar: ImplementedPillar, rowRefs: readonly string[], actor: Actor): Promise<number> {
  const closed = await closeThreads(db, round, pillar, rowRefs);
  await notifyAuthors(db, round, actor, closed);
  return closed.length;
}

/** On approval: every item accepted on the round closes the earlier rounds' shared comments on it. */
export async function resolveAcceptedInRound(db: Db, round: Round, actor: Actor): Promise<number> {
  const rows = (await db.query<{ pillar: ImplementedPillar; refs: string[] }>("SELECT pillar, array_agg(row_ref) AS refs FROM ubec_item_decisions WHERE round_id=$1 AND decision='accept' GROUP BY pillar", [round.id])).rows;
  const closed: Closed[] = [];
  for (const row of rows) closed.push(...await closeThreads(db, round, row.pillar, row.refs));
  await notifyAuthors(db, round, actor, closed);
  return closed.length;
}
