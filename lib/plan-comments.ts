import { z } from 'zod';
import type { ImplementedPillar } from './beap-pillars';
import { canWorkOnComponent } from './subeb-access';
import { normalizeDepartments, type DepartmentAccess } from './user-departments';
import { holdsComponent as grantsComponent } from './component-access';
import type { Snapshot } from './plan-review';
import { qualityIctActivityNames } from './activity-extras';

// Google-Sheets-style review comments on the plan workbook (migration 028).
// A thread is a root comment on one cell (column_id set) or a whole row (column_id NULL);
// replies share the root's target. scope 'state' threads belong to the SUBEB review chain; scope 'ubec'
// threads are written at UBEC on a submitted round and reach the state only when the UBEC ES shares them
// on return (migration 029, lib/ubec-comments.ts). scope 'observation' threads are written by UBEC Audit, Procurement and
// Finance on the working plan when the Executive Chairman asks for observations before sending it (migration 075).

export const commentSheets = ['infrastructure', 'sports', 'sbmc', 'tlm', 'distribution', 'monitoring', 'gscci', 'gscciDistribution', 'curriculum', 'curriculumDistribution', 'quality', 'ict', 'teachers', 'planning', 'pheDistribution'] as const;
export type CommentSheet = typeof commentSheets[number];
/** The component each sheet belongs to; each distribution list is part of its component (TLM, GSCCI, Curriculum). */
export const sheetPillar: Record<CommentSheet, ImplementedPillar> = { infrastructure: 'infrastructure', sports: 'sports', sbmc: 'sbmc', tlm: 'tlm', distribution: 'tlm', monitoring: 'monitoring', gscci: 'gscci', gscciDistribution: 'gscci', curriculum: 'curriculum', curriculumDistribution: 'curriculum', quality: 'quality', ict: 'ict', teachers: 'teachers', planning: 'planning', pheDistribution: 'sports' };
export const commentBodyLimit = 2000;
export const commentScopes = ['state', 'ubec', 'observation'] as const;
export type CommentScope = typeof commentScopes[number];
/** Authors of UBEC comments; everyone else writing on a UBEC thread is a SUBEB user replying to it. */
export const ubecAuthorRoles = ['UBEC Executive Secretary', 'UBEC BEAP Chair', 'UBEC Director', 'UBEC Oversight Director', 'UBEC Assessment Officer', 'UBEC Department Reviewer'] as const;

// Column ids and headers mirror components/plan-workbook/sheets.tsx (scripts/test-plan-comments.mjs checks they stay in sync).
const activityColumns = { activity: 'Allowable activity', code: 'Code', description: 'Description' };
const activityTail = { strategy: 'Strategy', target: 'Target group', timeline: 'Timeline', quantity: 'Qty.', unitCost: 'Unit cost', amount: 'Amount' };
export const commentColumns: Record<CommentSheet, Record<string, string>> = {
  infrastructure: { school: 'School', lga: 'LGA', level: 'Level', location: 'Location', type: 'Project type', code: 'Code', target: 'Target group', timeline: 'Timeline', quantity: 'Qty.', unitCost: 'Unit cost', amount: 'Amount', scope: 'Components', learners: 'Learners', strategy: 'Strategy', duration: 'Duration' },
  sports: { item: 'Budget item', code: 'Code', section: 'Section', activity: 'Sport / sub-activity', target: 'Target group', strategy: 'Strategy', timeline: 'Timeline', quantity: 'Qty.', unitCost: 'Unit cost', amount: 'Amount', schools: 'Schools', allocated: 'Allocated qty' },
  sbmc: { ...activityColumns, rationale: 'Rationale', approach: 'Implementation approach', ...activityTail },
  tlm: { ...activityColumns, material: 'Material type', subject: 'Subject', classes: 'Classes', ...activityTail },
  distribution: { school: 'School', lga: 'LGA', level: 'Level', location: 'Location', coordinates: 'Coordinates', learners: 'Learners', quantity: 'Qty.', allocation: 'Allocation' },
  monitoring: { ...activityColumns, frequency: 'Frequency', ...activityTail },
  gscci: { ...activityColumns, item: 'Item', ...activityTail },
  gscciDistribution: { school: 'School', lga: 'LGA', level: 'Level', location: 'Location', coordinates: 'Coordinates', learners: 'Learners', quantity: 'Qty.', allocation: 'Allocation' },
  pheDistribution: { school: 'School', lga: 'LGA', level: 'Level', location: 'Location', coordinates: 'Coordinates', learners: 'Learners' },
  curriculum: { ...activityColumns, share: 'Activity share', ...activityTail },
  curriculumDistribution: { school: 'School', lga: 'LGA', level: 'Level', location: 'Location', coordinates: 'Coordinates', learners: 'Learners', quantity: 'Qty.', allocation: 'Allocation' },
  quality: { ...activityColumns, equipment: 'Equipment', ...activityTail },
  ict: { ...activityColumns, details: 'Details', schools: 'Schools', documents: 'Documents', ...activityTail },
  teachers: { activity: 'Allowable activity', code: 'Code', provider: 'Training provider', participants: 'Target participants', levels: 'School level', days: 'Training days', venue: 'Venue', timeline: 'Timeline', quantity: 'Qty.', unitCost: 'Unit cost', amount: 'Amount' },
  planning: { ...activityColumns, census: 'Census type', ...activityTail },
};

/**
 * Durable row references: the workbook's row.id for each sheet. All are database ids that the
 * editors update in place (they never delete and recreate a line on save):
 * infrastructure = negative infrastructure_packages.id (see lib/plan-snapshot.ts), sports = sports_budget_lines.id,
 * sbmc/tlm/monitoring/gscci/curriculum/quality/ict/teachers/planning = activity_plan_lines.id, distribution/gscciDistribution/curriculumDistribution = schools.id on the
 * plan's tlm_distribution list for that workstream.
 */
export function sheetRows(snapshot: Snapshot, sheet: CommentSheet): Map<string, string> {
  const pairs: [string, string][] =
    sheet === 'infrastructure' ? snapshot.infrastructure.map(line => [String(line.id), line.school.name]) :
    sheet === 'sports' ? snapshot.sports.map(line => [String(line.id), line.description]) :
    sheet === 'distribution' ? (snapshot.tlmDistribution ?? []).map(school => [String(school.id), school.name]) :
    sheet === 'gscciDistribution' ? (snapshot.gscciDistribution ?? []).map(school => [String(school.id), school.name]) :
    sheet === 'curriculumDistribution' ? (snapshot.curriculumDistribution ?? []).map(school => [String(school.id), school.name]) :
    sheet === 'pheDistribution' ? (snapshot.pheDistribution ?? []).map(school => [String(school.id), school.name]) :
    // Teacher Development descriptions are optional, so its rows fall back to the activity name.
    (snapshot[sheet] ?? []).map(line => [String(line.id), line.description || line.custom_activity || qualityIctActivityNames[sheet]?.[line.activity] || `Line ${line.id}`]);
  return new Map(pairs);
}
export const targetLabel = (sheet: CommentSheet, columnId: string | null, rowLabel: string) =>
  `${columnId ? commentColumns[sheet][columnId] : 'Row'} · ${rowLabel}`.slice(0, 300);

type Viewer = { role: string; department?: string | null; departments?: DepartmentAccess; isBeapChair?: boolean };
const departments = (user: Viewer) => user.departments ?? user.department;
export const isStateReviewer = (user: Viewer) => user.role === 'Director' || user.role === 'Executive Chairman';

/** The reviewer who currently holds the component and may start new threads on it. */
export function holdsComponent(user: Viewer, pillar: ImplementedPillar, status: string) {
  if (status === 'director_review') return user.role === 'Director' && !user.isBeapChair && grantsComponent(departments(user), pillar);
  if (status === 'beap_review') return user.role === 'Director' && user.isBeapChair === true;
  if (status === 'chairman_ready') return user.role === 'Executive Chairman';
  return false;
}
export type CommentAbilities = { start: boolean; reply: boolean; resolveAny: boolean; reopen: boolean; /** UBEC210: edit one's own comments on open threads (UBEC and observation threads) */ edit?: boolean };
/** What a viewer may do on a component's threads at its current review stage (the plan must also be open). */
export function commentAbilities(user: Viewer, pillar: ImplementedPillar, status: string): CommentAbilities {
  // UBEC217: support departments read every component but never comment on the ones they take no part in.
  const view = canWorkOnComponent({ role: user.role, departments: normalizeDepartments(departments(user)), isBeapChair: user.isBeapChair }, pillar);
  const holder = view && holdsComponent(user, pillar, status);
  // UBEC286 (bug sheet 24): a comment is resolved only by the person who made it (`resolveAny` is never granted).
  return { start: holder, reply: view, resolveAny: false, reopen: view && isStateReviewer(user) };
}
/**
 * What a SUBEB user may do on a shared UBEC thread or a sent-back observation: anyone who can view the component
 * replies (the plan must be open); nobody at the state starts, resolves or reopens them. UBEC and its Oversight
 * Departments resolve their own comments (UBEC193).
 */
export function sharedUbecAbilities(user: Viewer, pillar: ImplementedPillar, status: string): CommentAbilities {
  return { start: false, reply: commentAbilities(user, pillar, status).reply, resolveAny: false, reopen: false };
}
/** UBEC abilities on one visible component of an open round. The UBEC ES is supervisory and read-only. */
export function ubecAbilities(visible: boolean, open: boolean, role = ''): CommentAbilities {
  // UBEC275: the State Coordinator reads too, like the ES. UBEC286: only the comment's author resolves it.
  const can = visible && open && role !== 'UBEC Executive Secretary' && role !== 'UBEC State Coordinator';
  return { start: can, reply: can, resolveAny: false, reopen: can };
}
export const displayRole = (role: string, isBeapChair?: boolean) => role === 'Director' && isBeapChair ? 'BEAP Chair' : role;

const body = z.string().trim().min(1, 'Write a comment first').max(commentBodyLimit, `Keep comments to ${commentBodyLimit.toLocaleString()} characters or fewer`);
export const createCommentSchema = z.union([
  z.object({ sheet: z.enum(commentSheets), rowRef: z.string().regex(/^-?[1-9]\d{0,17}$/, 'Choose a row in the workbook'), columnId: z.string().regex(/^[a-zA-Z]{1,40}$/).nullable(), body }).strict(),
  z.object({ parentId: z.number().int().positive(), body }).strict(),
]);
export const updateCommentSchema = z.object({ id: z.number().int().positive(), action: z.enum(['resolve', 'reopen']) }).strict();
/** UBEC210: an observer corrects their own comment (UBEC and observation threads) before finishing their observations. */
export const editCommentSchema = z.object({ id: z.number().int().positive(), action: z.literal('edit'), body }).strict();
/** Client, 25 November 2026: an Oversight Department marks its observation for implementation (or needed now). */
export const implementationCommentSchema = z.object({ id: z.number().int().positive(), action: z.literal('implementation'), value: z.boolean() }).strict();
/** Client, 4 December 2026: resolve all of one's own open comments (an Oversight Director: their department's) on the plan, or on one sheet. */
export const resolveAllCommentsSchema = z.object({ action: z.literal('resolve_all'), sheet: z.enum(commentSheets).optional() }).strict();
export const commentPatchSchema = z.union([updateCommentSchema, editCommentSchema, implementationCommentSchema, resolveAllCommentsSchema]);
/** UBEC threads the UBEC BEAP Chair ticks in the return dialog (app/api/ubec/review/route.ts). */
export const shareCommentIdsSchema = z.array(z.number().int().positive()).max(500).refine(ids => new Set(ids).size === ids.length, 'Choose each comment once');

export type PlanCommentReply = { id: number; body: string; authorName: string; authorRole: string; createdAt: string; mine: boolean; /** UBEC210 */ editedAt?: string | null };
export type PlanCommentThread = PlanCommentReply & {
  pillar: ImplementedPillar; sheet: CommentSheet; rowRef: string; columnId: string | null; targetLabel: string; submissionNumber: number;
  resolvedAt: string | null; resolvedByName: string | null; orphaned: boolean; replies: PlanCommentReply[];
  scope: CommentScope;
  /** UBEC threads only: whether (and by whom) the ES shared it with the SUBEB, and the UBEC submission it was written on. */
  sharedAt?: string | null; sharedByName?: string | null; roundNumber?: number;
  /** Client, 25 November 2026: an Oversight Department's observation kept for implementation (never holds approval). */
  forImplementation?: { at: string; by: string }; canMarkImplementation?: boolean;
  /** UBEC threads: the viewer may resolve it (its author, or the Oversight Director of the author's department). */
  canResolve?: boolean;
  /** Observation threads only (migration 075): the UBEC department (audit, procurement, finance) that wrote it. */
  department?: string;
};
export type PlanCommentsResponse = {
  threads: PlanCommentThread[]; locked: boolean; abilities: Partial<Record<ImplementedPillar, CommentAbilities>>;
  /** Abilities on the other scope's threads (state view: shared UBEC threads). */
  otherAbilities?: Partial<Record<ImplementedPillar, CommentAbilities>>;
  scope?: CommentScope;
};
export const threadKey = (thread: { rowRef: string; columnId: string | null }) => `${thread.rowRef}:${thread.columnId ?? ''}`;
