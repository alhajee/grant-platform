// Explicit .ts so the Node test scripts can load this file directly.
import { implementedPillars, type ImplementedPillar } from './beap-pillars.ts';
import type { Snapshot } from './plan-review';
import { fromMinor, toMinor } from './money.ts';

// The correction loop after UBEC returns a plan (UBEC189/195/196, 28 October 2026). A rejected item counts as corrected
// once the SUBEB has changed it (any of its figures, details, schools, documents or allocations) or removed it. While a
// component still has rejected items nobody corrected, it is not sent on (to the Director, the BEAP Chair, the Executive
// Chairman or UBEC). On the resubmitted round UBEC sees which rejected items were corrected (shown in yellow).

export type RejectedItem = { pillar: ImplementedPillar; rowRef: string };
type Row = Record<string, unknown>;

// Fields that change on any save, so they do not count as a correction. A line's embedded school record counts only by
// which school it is (25 November 2026): the DNEMIS sync refreshes learners and facilities between submissions.
const volatile = new Set(['updated_at', 'created_at', 'client_key', 'version', 'updatedAt', 'createdAt', 'code']);
// Columns added after earlier rounds were saved (UBEC244, migration 095: Sports lines' price-list item). Empty, they
// equal their absence in an older snapshot, so the new column never counts as a correction. Migration 108 (25 November
// 2026) adds Sports lines' strategy ('' until chosen).
const addedLater = new Set(['price_item_id', 'strategy']);
// Money read back at a different scale is the same amount: rounds returned before migration 093 hold '12.50', the
// working plan '12.5000' (UBEC238). Compared as canonical amounts so widening the columns never counts as a correction.
const moneyKeys = new Set(['unit_cost', 'total_cost', 'unit_price', 'total']);
const canonicalMoney = (value: unknown) => (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) || typeof value === 'number' ? fromMinor(toMinor(value as string | number)) : value;
// UBEC284 (migration 111) renamed two Debate programme components; an earlier round's old name is the same item. Kept in
// step with `renamedDebateSubActivities` in lib/sports.ts (not imported: this file loads in Node tests without a bundler).
const renamedActivities: Readonly<Record<string, string>> = {
  'BESLP Resources and Materials': 'Basic Education School Literacy Program Resources and Materials',
  'Verification, Assessment, Reporting and Administration': 'Verification and Assessment',
};
const canonicalActivity = (value: unknown) => typeof value === 'string' ? renamedActivities[value] ?? value : value;
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Row).filter(([key, v]) => !volatile.has(key) && !(addedLater.has(key) && (v == null || v === ''))).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => [key, moneyKeys.has(key) ? canonicalMoney(v) : key === 'activity_type' ? canonicalActivity(v) : key === 'school' && v && typeof v === 'object' ? (v as Row).id : stable(v)]));
  return value;
}

/** Each item of a component by its row ref, as comparable text. Infrastructure items include their school's documents. */
function itemsOf(snapshot: Snapshot, pillar: ImplementedPillar): Map<string, string> {
  if (pillar === 'infrastructure') return new Map((snapshot.infrastructure ?? []).map(line => [String(line.id), JSON.stringify(stable({
    quantity: line.quantity, unit_cost: canonicalMoney(line.unit_cost), input: line.package?.input, total: canonicalMoney(line.package?.total_cost), quarters: line.quarters, start: line.start_date, due: line.due_date,
    documents: (snapshot.infrastructureDocuments ?? []).filter(d => d.schoolId === line.school.id).map(d => d.id).sort(),
  }))]));
  const lines = (pillar === 'sports' ? snapshot.sports : snapshot[pillar]) as unknown as Row[] | undefined;
  return new Map((lines ?? []).map(line => [String(line.id), JSON.stringify(stable(line))]));
}

/** The rejected items still unchanged in the current working plan, per component (removed items are corrected). */
export function openRejections(returned: Snapshot, current: Snapshot, rejected: readonly RejectedItem[]): Partial<Record<ImplementedPillar, string[]>> {
  const open: Partial<Record<ImplementedPillar, string[]>> = {};
  for (const pillar of implementedPillars) {
    const refs = rejected.filter(r => r.pillar === pillar).map(r => r.rowRef);
    if (!refs.length) continue;
    const before = itemsOf(returned, pillar), now = itemsOf(current, pillar);
    const unchanged = refs.filter(ref => now.has(ref) && now.get(ref) === before.get(ref));
    if (unchanged.length) open[pillar] = unchanged;
  }
  return open;
}

/** Rejected items of the previous round that the SUBEB changed before resubmitting, per component (kept, not removed). */
export function correctedItems(previous: Snapshot, resubmitted: Snapshot, rejected: readonly RejectedItem[]): Partial<Record<ImplementedPillar, string[]>> {
  const corrected: Partial<Record<ImplementedPillar, string[]>> = {};
  for (const pillar of implementedPillars) {
    const refs = rejected.filter(r => r.pillar === pillar).map(r => r.rowRef);
    if (!refs.length) continue;
    const before = itemsOf(previous, pillar), now = itemsOf(resubmitted, pillar);
    const changed = refs.filter(ref => now.has(ref) && now.get(ref) !== before.get(ref));
    if (changed.length) corrected[pillar] = changed;
  }
  return corrected;
}

/** Items of a component that are the same in both snapshots (row refs), e.g. for carrying UBEC decisions into a resubmission. */
export function unchangedItems(previous: Snapshot, resubmitted: Snapshot, pillar: ImplementedPillar): Set<string> {
  const before = itemsOf(previous, pillar), now = itemsOf(resubmitted, pillar);
  return new Set([...now].filter(([ref, text]) => before.get(ref) === text).map(([ref]) => ref));
}

/** Why a component cannot be sent on yet, or null. */
export function rejectionProblem(name: string, open: readonly string[] | undefined): string | null {
  if (!open?.length) return null;
  return `Correct the ${open.length === 1 ? 'item' : `${open.length} items`} UBEC rejected in ${name} first: change or remove ${open.length === 1 ? 'it' : 'them'}. Open the rejected items from the component card`;
}
