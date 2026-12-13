import { componentEnvelope, infrastructurePoolEnvelope, isSplitMode, toMinor, type EnvelopePlan } from './funding-policy';
import { formatMinor } from './money-format';
import { MONEY_SCALE, lineMinor } from './money';
import { activityNames, activityShareCaps, activityShareGroups, activityTitles, capActivities, isAdvisoryShare, isOtherActivity, type ActivityWorkstream } from './activity-plans';
import { activityCapMinor } from './activity-budget';
import { isChosen, planSelection } from './activity-selection';
import { debateMinor, sportsSectionBudgets, subActivityBudget, sportsSubActivities } from './sports';
import type { ImplementedPillar } from './beap-pillars';
import type { Snapshot } from './plan-review';

// Full use of allocations (UBEC79, client 26 October 2026: "all must be exhausted both ways"). A component is sent (to the
// Director, the BEAP Chair, the Executive Chairman or UBEC) only once its items use its whole allocation, and every capped
// part of it uses its whole share too: the activity shares (the required Quality Assurance activities; SBMC monitoring lost its 5% share in UBEC227; Curriculum’s
// and the optional QA ones are guides since UBEC162/173), the Sports
// sections and the Sports Competitions sub-activities. Fixed naira caps (ICT Model Smart Schools ₦30M) are ceilings, not
// shares, and are not required in full. In shared-pool mode Infrastructure and TLM together must use the whole pool.
// Governed by the Super Admin setting state_workflow_settings.full_allocation_required (migration 076, default on).

type Costed = { quantity: number; unit_cost: string };
/**
 * UBEC172 (client, 28 October 2026: "maybe expect some instance of decimal point"): a balance under ₦1 still counts as
 * used in full, so naira prices that cannot divide an allocation to the kobo never block a send. In minor units (lib/money.ts): ₦1.
 */
export const fullUseTolerance = MONEY_SCALE;
const shortOf = (used: bigint, cap: bigint) => cap - used >= fullUseTolerance;
const minor = (lines: readonly Costed[]) => lines.reduce((sum, l) => sum + lineMinor(l.unit_cost, l.quantity), BigInt(0));
/** A share inside the component (an activity, a Sports section or sub-activity) not used in full. */
const short = (what: string, cap: bigint, used: bigint) => `${what} must use all of its ${formatMinor(cap)} before sending. Its items come to ${formatMinor(used)}, so ${formatMinor(cap - used)} is left`;
/** The component (or shared budget) not used in full. */
const shortWhole = (what: string, cap: bigint, used: bigint) => `Use the whole ${what} (${formatMinor(cap)}) before sending. The items come to ${formatMinor(used)}, so ${formatMinor(cap - used)} is left`;
const activityWorkstreams = ['sbmc', 'tlm', 'monitoring', 'gscci', 'curriculum', 'quality', 'ict', 'teachers', 'planning'] as const;

/** Each activity share (or shared group) that is not used in full, as a message, or null. Unchosen QA activities have no share. */
function activitySharesProblem(workstream: ActivityWorkstream, lines: readonly (Costed & { activity: number })[], envelope: bigint, plan: EnvelopePlan): { problem: string | null; caps: number } {
  const selection = planSelection(workstream, plan as { qualityActivities?: readonly number[] | null });
  // UBEC291: Others has no share and takes from the allocation, so once it has items the shares (which already come to
  // the whole allocation) cannot all be used in full; they stay ceilings and only the whole allocation must be used.
  if (lines.some(l => isOtherActivity(workstream, l.activity))) return { problem: null, caps: 0 };
  const firsts = [...Object.keys(activityShareCaps[workstream] ?? {}).map(Number), ...(activityShareGroups[workstream] ?? []).map(g => g.activities[0])];
  let caps = 0;
  for (const activity of firsts) {
    const group = capActivities(workstream, activity);
    if (!group.some(a => isChosen(workstream, selection, a))) continue;
    if (isAdvisoryShare(workstream, activity)) continue; // UBEC162/173: guides, not required in full
    caps++;
    const cap = activityCapMinor(workstream, envelope, activity, selection), used = minor(lines.filter(l => group.includes(l.activity)));
    if (shortOf(used, cap)) return { problem: short(group.map(a => `‘${activityNames[workstream][a]}’`).join(' and '), cap, used), caps };
  }
  return { problem: null, caps };
}

/** Why `pillar` does not yet use its whole allocation (and every share inside it), or null. Nothing is checked before the plan has funding or the split is set. */
export function allocationUseProblem(pillar: ImplementedPillar, snapshot: Snapshot): string | null {
  const plan = snapshot.setup;
  if (!plan || plan.stateLodgment == null) return null;
  // Shared pool: Infrastructure and TLM use the pool together.
  if ((pillar === 'infrastructure' || pillar === 'tlm') && !isSplitMode(plan)) {
    const pool = infrastructurePoolEnvelope(plan), used = minor(snapshot.infrastructure ?? []) + minor(snapshot.tlm ?? []);
    return pool != null && shortOf(used, toMinor(pool)) ? shortWhole('shared Infrastructure & TLM budget', toMinor(pool), used) : null;
  }
  const envelope = componentEnvelope(plan, pillar);
  if (envelope == null) return null;
  const whole = toMinor(envelope);
  const name = pillar === 'infrastructure' ? 'Infrastructure' : pillar === 'sports' ? 'Sports, Quiz & Debate' : activityTitles[pillar as ActivityWorkstream];
  if (pillar === 'sports') {
    const lines = (snapshot.sports ?? []).map(l => ({ section: l.section, activityType: l.activity_type, minor: lineMinor(l.unit_cost, l.quantity) }));
    // UBEC167: the Debate amount is used in full too, and the other sections' shares apply to the rest.
    const debate = debateMinor(plan);
    for (const { section, proposed, cap } of sportsSectionBudgets(lines, whole, debate)) {
      if (cap != null && shortOf(proposed, cap)) return short(`‘${section.label}’`, cap, proposed);
      // V2 UBEC07: Debate's programme components have ranges, not shares to use in full; only the Debate amount is.
      if (section.id === 'debate') continue;
      for (const sub of (sportsSubActivities as Record<string, readonly { name: string; share?: number }[]>)[section.id] ?? []) {
        const budget = sub.share ? subActivityBudget(lines, whole, section.id, sub.name, debate) : null;
        if (budget && shortOf(budget.proposed, budget.cap)) return short(`‘${sub.name}’`, budget.cap, budget.proposed);
      }
    }
    const used = lines.reduce((sum, l) => sum + l.minor, BigInt(0));
    // Section caps are rounded to the kobo, so a few kobo may stay unassigned once every section is used in full.
    return shortOf(used, whole) ? shortWhole('Sports allocation', whole, used) : null;
  }
  if (pillar === 'infrastructure') { const used = minor(snapshot.infrastructure ?? []); return shortOf(used, whole) ? shortWhole(`${name} allocation`, whole, used) : null; }
  if (!(activityWorkstreams as readonly string[]).includes(pillar)) return null;
  const lines = snapshot[pillar as ActivityWorkstream] ?? [];
  const shares = activitySharesProblem(pillar as ActivityWorkstream, lines, whole, plan);
  if (shares.problem) return shares.problem;
  const used = minor(lines);
  return shortOf(used, whole) ? shortWhole(`${name} allocation`, whole, used) : null;
}
