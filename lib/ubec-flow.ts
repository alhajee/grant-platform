import { componentSections, implementedPillars, type ImplementedPillar } from './beap-pillars';
import { activityLabel, activityWorkstreams, type ActivityWorkstream } from './activity-plans';
import type { Snapshot } from './plan-review';
import { oversightIds, type OversightDepartment } from './ubec';
import { MONEY_SCALE_NUMBER, lineMinor, minorOfNumber, minorToNaira } from './money';

// The UBEC review flow shared by the server and the client (docs/ubec-flow.md, migration 055).

export type ComponentStage = 'director' | 'oversight' | 'chair';
export type ItemDecisionValue = 'accept' | 'reject';
export type DecisionCounts = { accepted: number; rejected: number; undecided: number; total: number };
export type OfficerAssignment = { id: number; officerId: number; officerName: string; assignedByName: string; comment: string; createdAt: string; completedAt: string | null; completionNote: string };
export type OversightReview = { department: OversightDepartment; reviewerName: string; note: string; completedAt: string };
/** An oversight department's Assessment Officer on a component (migration 071): comments on items, never decides. */
export type ObserverAssignment = { id: number; department: OversightDepartment; officerId: number; officerName: string; assignedByName: string; comment: string; createdAt: string; /** UBEC187: the officer's own Observations done */ completedAt: string | null; completionNote: string };
export type FlowComponent = {
  id: number; pillar: ImplementedPillar; department: string; stage: ComponentStage;
  directorComment: string; directorName: string | null; sentToOversightAt: string | null; arrivedAt: string | null; releasedAt: string;
  officers: OfficerAssignment[]; oversight: OversightReview[]; counts: DecisionCounts; amount: number;
  /** Oversight departments' Assessment Officers (migration 071). */
  observers: ObserverAssignment[];
  /** Assessment Officers' Validation Reports (Infrastructure, migration 069). */
  validationReports: ValidationReport[];
};
export type ValidationReport = { id: string; name: string; size: number; officerId: number; officerName: string; createdAt: string };
/** Components whose officers may upload a Validation Report (optional; it never holds Complete assessment). */
export const validationReportPillars: readonly ImplementedPillar[] = ['infrastructure'];
export const needsValidationReport = (pillar: ImplementedPillar) => validationReportPillars.includes(pillar);
export type ItemDecision = { pillar: ImplementedPillar; rowRef: string; decision: ItemDecisionValue; note: string; officerName: string; decidedAt: string;
  /** Client, 25 November 2026: accepted in this earlier submission and unchanged since; locked for the officers. */
  carriedFrom?: number | null;
  /** Client, 4 December 2026: carried forward although its implementation strategy (or target group) changed, e.g. "implementation strategy changed". */
  changedSince?: string };
export type FlowAbilities = {
  /** UBEC BEAP Chair: release the round, and approve/return it once every component has arrived. */
  release: boolean; decide: boolean;
  /** Components the viewer may assign officers to / send for oversight (Director), decide items on (officer), observe (oversight). */
  assign: ImplementedPillar[]; sendOversight: ImplementedPillar[]; assess: ImplementedPillar[]; observe: ImplementedPillar[];
  /** The viewer's own open officer assignments, by component. */
  complete: ImplementedPillar[];
  /** The Director of the component's department: change item decisions and send assessments back (UBEC143). */
  override: ImplementedPillar[];
  /** Oversight Director: assign their department's officers to components with oversight (migration 071; unused since UBEC258). */
  assignObservers: ImplementedPillar[];
  /** UBEC270: Oversight Director assigns their department's officers to the whole plan (app/api/ubec/oversight-officers). */
  assignPlanObservers?: boolean;
  /** UBEC258: Oversight Directors and their officers add observations (comments, no decisions) on released components until their department has finished. */
  comment: ImplementedPillar[];
  /** UBEC187: an oversight officer assigned before UBEC258 records their own Observations done. */
  observerDone?: ImplementedPillar[];
};
/** Active Assessment Officers the viewer may assign (a Director's department; every component department for the Super Admin). */
export type DepartmentOfficer = { id: number; name: string; email: string; open: number; department: string };
export type UbecFlow = {
  releasedAt: string | null; releasedByName: string | null; releaseComment: string;
  components: FlowComponent[]; decisions: ItemDecision[]; previousDecisions: ItemDecision[];
  /** UBEC195: the previous round's rejected items the SUBEB changed before resubmitting, per component (row refs). */
  corrected: Partial<Record<ImplementedPillar, string[]>>;
  abilities: FlowAbilities; officers: DepartmentOfficer[];
  /** Admin default officers per component, pre-ticked in the assign step (only for viewers who assign, among `officers`). */
  defaultOfficers: Partial<Record<ImplementedPillar, number[]>>;
  /** Every released component has reached the BEAP Chair; approval also needs nothing rejected or undecided and no open oversight comments. */
  allArrived: boolean; approvable: boolean;
  /** Open UBEC comments by Audit, Procurement and Finance (Directors and officers) on this round: resolve them before approval. */
  openOversightComments: number;
  /** UBEC205: UBEC Planning's decision on this submission's RAT tool (a rejection holds approval). */
  ratReview?: import('./rat-review').RatReview | null;
  /** The signed-in user, so the page can tell their own Validation Reports apart. */
  viewerId: number;
  /** Super Admin setting (migration 105): the officer must upload a Validation Report before Complete assessment. */
  validationReportRequired: boolean;
  /** Requirements (migration 105): whether open Oversight comments and a rejected RAT hold approval. */
  oversightCommentsHold: boolean; ratRejectionHolds: boolean;
};
/** One component of a plan on the dashboards: where it is in the pipeline. */
export type PipelineComponent = {
  pillar: ImplementedPillar; department: string; stage: ComponentStage | 'unreleased'; amount: number; counts: DecisionCounts;
  officers: { name: string; completed: boolean; mine: boolean }[]; oversightDone: OversightDepartment[];
};

/** The Super Admin may assign and remove officers on any released component (alongside the Director). */
export const superAdminRole = 'Super Admin';
/** Who and why on an assignment made by the release from the Admin defaults (migration 056). */
export const defaultAssignerName = 'Default (Admin)';
export const defaultAssignmentComment = 'Assigned by default (Admin)';

export const stageLabels: Record<PipelineComponent['stage'], string> = { unreleased: 'With UBEC BEAP Chair', director: 'Department assessment', oversight: 'Waiting for oversight', chair: 'Ready for BEAP Chair' };
export const componentName = (pillar: string) => componentSections[pillar as ImplementedPillar]?.[0]?.name ?? pillar;
export const isPillar = (value: string): value is ImplementedPillar => (implementedPillars as readonly string[]).includes(value);

export type ComponentItem = { rowRef: string; title: string; detail: string; code: string; quantity: number; unitCost: number; amount: number };
const amountOf = (unitCost: string, quantity: number) => minorToNaira(lineMinor(unitCost, quantity));
/** The items (lines) of a component in a round snapshot: what officers accept or reject. Row refs are the workbook row ids. */
export function componentItems(snapshot: Snapshot, pillar: ImplementedPillar): ComponentItem[] {
  if (pillar === 'infrastructure') return snapshot.infrastructure.map(line => ({ rowRef: String(line.id), title: line.construction?.name || 'Infrastructure project', detail: `${line.school.name} · ${line.school.lga}`, code: line.code ?? '', quantity: line.quantity, unitCost: Number(line.unit_cost), amount: amountOf(line.unit_cost, line.quantity) }));
  if (pillar === 'sports') return snapshot.sports.map(line => ({ rowRef: String(line.id), title: line.description || line.activity_type, detail: `${line.activity_type} · ${line.section}`, code: line.code ?? '', quantity: line.quantity, unitCost: Number(line.unit_cost), amount: amountOf(line.unit_cost, line.quantity) }));
  const lines = snapshot[pillar] ?? [];
  return lines.map(line => {
    const activity = (activityWorkstreams as readonly string[]).includes(pillar) ? activityLabel(pillar as ActivityWorkstream, line.activity, line.custom_activity ?? '') : '';
    return { rowRef: String(line.id), title: activity || line.description || `Line ${line.id}`, detail: line.description && line.description !== activity ? line.description : '', code: line.code ?? '', quantity: line.quantity, unitCost: Number(line.unit_cost), amount: amountOf(line.unit_cost, line.quantity) };
  });
}
export const componentAmount = (snapshot: Snapshot, pillar: ImplementedPillar) => componentItems(snapshot, pillar).reduce((sum, item) => sum + minorOfNumber(item.amount), 0) / MONEY_SCALE_NUMBER;

export function decisionCounts(items: readonly { rowRef: string }[], decisions: readonly { rowRef: string; decision: ItemDecisionValue }[]): DecisionCounts {
  const byRow = new Map(decisions.map(d => [d.rowRef, d.decision]));
  const accepted = items.filter(i => byRow.get(i.rowRef) === 'accept').length, rejected = items.filter(i => byRow.get(i.rowRef) === 'reject').length;
  return { accepted, rejected, undecided: items.length - accepted - rejected, total: items.length };
}
/** Oversight departments that have not finished their observations on a component yet. */
export const oversightPending = (done: readonly string[]) => oversightIds.filter(id => !done.includes(id));

/** The SUBEB's view of a decided round (app/api/ubec/results). */
export type UbecResults = {
  round: { number: number; status: string; decision: string; decidedAt: string | null } | null;
  /** UBEC205: UBEC Planning's decision on the RAT tool of that submission, and whether a new RAT was uploaded since. */
  rat?: { review: import('./rat-review').RatReview; replacedSince: boolean } | null;
  components: { pillar: string; counts: { accepted: number; rejected: number; undecided: number; total: number }; directorComment: string; directorName: string | null;
    oversight: { department: string; reviewerName: string; note: string }[]; officers: { name: string; note: string }[];
    items: { rowRef: string; title: string; detail: string; amount: number; decision: 'accept' | 'reject' | null; note: string; /** Who decided (UBEC232: named on the rejection alert in the editors). */ by?: string }[] }[];
};
