import type { ActionPlan } from './action-plans';
/** `finance_submit`: the Finance department submitted the plan's Finance documents to the BEAP Chair (migration 073). */
/** `observation_request` / `observation_return`: the Executive Chairman asked UBEC Audit, Procurement or Finance for observations; a department sent them back (migration 075). */
export type ReviewAction = 'submit' | 'request_changes' | 'endorse' | 'forward' | 'approve' | 'edit' | 'finance_submit' | 'observation_request' | 'observation_return';
export const reviewActionLabels: Record<ReviewAction, string> = { submit: 'Sent to department Director', endorse: 'Sent to BEAP Chair', forward: 'Sent to Executive Chairman', request_changes: 'Changes requested', approve: 'Review completed', edit: 'Plan details updated', finance_submit: 'Finance documents submitted to the BEAP Chair', observation_request: 'Observations requested from UBEC', observation_return: 'UBEC observations sent back' };
export type ReviewEvent = { id: number; action: ReviewAction; actorName: string; actorRole: string; comment: string; scope: string; submissionNumber: number; createdAt: string };
type School = { id?: number; name: string; lga: string; level: string; location: string };
export type Snapshot = {
  infrastructureDocuments?: import('./infrastructure-model').InfraDocument[];
  sbmc?: import('./activity-plans').ActivitySnapshotLine[];
  tlm?: import('./activity-plans').ActivitySnapshotLine[];
  tlmDistribution?: import('./activity-plans').DistributionSchool[];
  monitoring?: import('./activity-plans').ActivitySnapshotLine[];
  gscci?: import('./activity-plans').ActivitySnapshotLine[];
  gscciDistribution?: import('./activity-plans').DistributionSchool[];
  /** UBEC161/163 (1 November 2026): the items for schools are shared out by quantity in their lines' schools. */
  distributionAllocations?: boolean;
  /** UBEC74: the schools of the PHE officer training (migration 079). */
  pheDistribution?: import('./activity-plans').DistributionSchool[];
  curriculum?: import('./activity-plans').ActivitySnapshotLine[];
  curriculumDistribution?: import('./activity-plans').DistributionSchool[];
  /** Quality Assurance and ICT lines carry their chosen schools and documents (migration 038); SBMC, TLM, Monitoring, Curriculum and Planning lines carry their supporting documents (migration 057). */
  quality?: import('./activity-plans').ActivitySnapshotLine[];
  ict?: import('./activity-plans').ActivitySnapshotLine[];
  /** Teacher Development lines carry their training details and documents (migration 040). */
  teachers?: import('./activity-plans').ActivitySnapshotLine[];
  /** Planning, EMIS & Data Platform lines (migration 041). */
  planning?: import('./activity-plans').ActivitySnapshotLine[];
  /** Component documents (component_documents): the Supervision & Monitoring proforma invoices. */
  componentDocuments?: import('./activity-plans').ComponentDocument[];
  setup?: import('./plan-setup').PlanSetup;
  infrastructure: { id: number; code: string; quantity: number; unit_cost: string; duration: number; rationale: string; strategy: string; longitude: string; latitude: string; school: School; construction: { name: string }; package?: import('./infrastructure-model').InfrastructurePackage;
    /** Timeline (migration 050); submissions saved before it have none. */
    quarters?: number[]; start_date?: string | null; due_date?: string | null;
    /** UBEC254 (migration 099): the package's target groups, joined; absent on earlier snapshots, '' on packages saved before. */
    target_group?: string }[];
  sports: { id: number; code: string; section: string; activity_type: string; description: string; /** UBEC219 (migration 091); absent on earlier snapshots. */ target_group?: string; /** Migration 108; absent on earlier snapshots. */ strategy?: string; quantity: number; unit_cost: string; quarters?: number[]; start_date?: string | null; due_date?: string | null; allocations: { id: number; quantity: number; longitude: string; latitude: string; school: School }[] }[];
};
export type PlanReview = { /** UBEC276: who holds each component ("Where the plan is"). */ holders?: import('./plan-holders').PlanHolders; /** The Super Admin's Requirements (migration 105). */ rules?: import('./platform-rules').PlatformRules; /** UBEC189: rejected items not yet corrected, per component (working plan). */ ubecOpenRejections?: Partial<Record<import('./beap-pillars').ImplementedPillar, string[]>>; visiblePillars: import('./beap-pillars').ImplementedPillar[]; /** UBEC239: components the budget split gives ₦0 with no items: nothing to plan, review or send. */ unfundedPillars?: import('./beap-pillars').ImplementedPillar[]; plan: ActionPlan; role: string; department: string | null; departments: string[]; isBeapChair: boolean; beapChairSubmissionMode: import('./workflow-settings').BeapChairSubmissionMode; ubecSubmissionMode: import('./workflow-settings').UbecSubmissionMode; /** Whether supporting documents (ICT, Teacher Development, Infrastructure except land documents) are required before sending (migration 052). */ documentsRequired: boolean; snapshot: Snapshot; pillarReviews: import('./pillar-review').PillarReview[]; readyForExecutiveChairman: boolean; /** Why the complete plan cannot go to the Executive Chairman yet (BEAP Chair only) */ executiveChairmanProblem?: string | null; readyForUbec: boolean; /** Every component must use its whole allocation before it is sent (UBEC79, migration 076). */ fullAllocation?: boolean; /** UBEC231: the working plan's ECCDE share while the 15% rule is on (whole-state viewers). */ eccdeShare?: (import('./eccde-share').EccdeShare & { problem: string | null }) | null; /** UBEC293: the ECCDE rule is on for this working plan, so Data Entry and Directors are reminded of it when they send. */ eccdeRequired?: boolean; /** UBEC231: why the BEAP Chair cannot send to the Executive Chairman yet (ECCDE below 15%). */ eccdeShareProblem?: string | null; /** UBEC217: why the plan cannot go to UBEC until SUBEB Finance uploads the three Finance documents. */ financeProblem?: string | null; /** UBEC205: a RAT tool UBEC rejected and nobody replaced. */ ratProblem?: string | null; selectedSubmission: number | null; submissions: { number: number; createdAt: string }[]; events: ReviewEvent[] };
