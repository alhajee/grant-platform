// Quality Assurance and ICT (migration 038) and Teacher Development (migration 040): line extras, compulsory
// activities, line schools and line documents. Kept apart from lib/activity-plans.ts, which imports these
// constants into the shared line schema.
import { othersActivityName, teacherActivityNames, teacherDocumentLabel } from './teacher-development.ts';
import { isPriceListActivity } from './procurement.ts';
import { MONEY_SCALE } from './money.ts';

/** Activity lists from the client's Quality Assurance and ICT (DDPA) activity forms, stored by index; the last is Others (specify), migration 047. */
/** Quality Assurance activities, renamed from the client's observations (October 2026, migration 060); 11 was added then and Others moved to 12. */
export const qualityActivityNames = ['Mobility and office equipment', 'Maintenance of motorcycles, vehicles and office equipment', 'Capacity strengthening for principals and headteachers', 'Capacity building of M&E officers on school-based monitoring and evaluation procedures and data entry', 'Literacy and Numeracy Assessment at LGEAs (aligned with HOPE-EDU)', 'Maintenance of E-Quality Assurance platform / M&E', 'Conduct of Continuous School-based Monitoring and Evaluation (CSM&E) for 9 weeks to visit schools for evaluation', 'Transportation and fueling for CSM&E', 'Follow-up evaluation (by UBEC, SUBEB and LGEAs)', 'Daily school monitoring by SUBEB and LGEAs', 'Production of instruments, report writing and harmonization', 'Server renewal and dashboard', othersActivityName] as const;
export const ictActivityNames = ['Procurement of Digital/STEM Equipment', 'Compliance with Data Protection & Cybersecurity Policy (NDPA)', 'Maintenance of Model Smart Schools & DLC', 'Maintenance of UBEC-SUBEB Connect', 'Establishment of DLC (Digital Literacy Centre)/Smart Classrooms', 'Acquisition/Renewal of Internet Subscriptions', 'Development/maintenance of website', 'Provision of digital teaching & learning resources', 'Monitoring and verification', othersActivityName] as const;
/** Planning, EMIS & Data Platform activities (migration 041), stored by index. */
export const planningActivityNames = ['Conduct annual school census', 'Develop State Medium-Term Basic Education Strategic Plans (SMTBESP)', 'Review and track the implementation of SMTBESP', 'Capacity building of EMIS, ICT and PRS Officers at SUBEB & LGEA', 'Procure working tools and ICT resources for PRS Officers', 'Provide technical assistance for planning activities', othersActivityName] as const;
export const qualityIctActivityNames: Record<string, readonly string[]> = { quality: qualityActivityNames, ict: ictActivityNames, teachers: teacherActivityNames, planning: planningActivityNames };

/** Quality Assurance equipment items (activities 0 and 1) are either mobility or office equipment, each with its own types. */
export const equipmentCategories = ['Mobility', 'Office equipment'] as const;
export type EquipmentCategory = typeof equipmentCategories[number];
export const equipmentTypesByCategory: Record<EquipmentCategory, readonly string[]> = {
  Mobility: ['Hilux', 'Sienna', 'Minibus', 'Motorcycle', 'Boat'],
  'Office equipment': ['Laptop', 'Desktop computer', 'Printer', 'Photocopier', 'Scanner', 'Projector', 'Generator', 'Office furniture'],
};
export const subscriptionTypes = ['Starlink', 'MTN', 'Airtel', 'Glo', 'T2', 'Fibre'] as const;
/** Subscription types grouped for display: the mobile networks sit together under "Mobile network (MNO)". */
export const subscriptionGroups: { label: string | null; types: readonly (typeof subscriptionTypes[number])[] }[] = [
  { label: null, types: ['Starlink'] },
  { label: 'Mobile network (MNO)', types: ['MTN', 'Airtel', 'Glo', 'T2'] },
  { label: null, types: ['Fibre'] },
];
export const websiteTypes = ['Maintenance – renewal', 'Maintenance – redesign', 'Development (new)'] as const;
/** Equipment, website and subscription types are suggestions: "Others (specify)" lets the user type one that is not listed. */
export const maxTypeNameLength = 100;

/**
 * Greening (GSCCI) items: every line names its item (migration 062). The activities with a SUBEB procurement list
 * (client's "New Improvement", October 2026) offer it plus "Others (specify)"; the rest (rearing of small animals,
 * supervision and monitoring, Others) take a typed item. Activity 7 is the client's "Environmental & Social Safeguard".
 */
export const gscciItemsByActivity: Partial<Record<number, readonly string[]>> = {
  0: ['Tree seedlings', 'Tree guards', 'Nursery polybags', 'Garden tool set', 'Rainwater harvesting kit', 'Handwashing station'],
  1: ['Vegetable seeds', 'Livestock production', 'Organic manure', 'Manual sewing machine', 'Weighing scale', 'Enterprise record kit'],
  2: ['Teacher green-skills manual', 'Wall chart and poster set', 'Activity card pack', 'Flipchart stand and paper', 'Tablet with power bank'],
  3: ['Community tree seedlings', 'Sanitation kit', 'Megaphone', 'IEC materials', 'Improved cookstove demo units'],
  4: ['Trophies and plaques', 'Certificates', 'Prize items', 'Art materials kit', 'Exhibition banners and canopies'],
  5: ['Club T-shirts and caps', 'Eco-patrol reflective vests and badges', 'Club logbooks', 'Seedling trays', 'Club banner'],
  7: ['Waste bins', 'Protective gear (PPE)', 'First aid kit', 'Covered waste drums', 'Fire extinguisher', 'Safety signage'],
};
export const lineHasItem = (workstream: string) => workstream === 'gscci';

/** Planning "Conduct annual school census" (activity 0) lines name the type of census (migration 064). */
export const censusTypes = ['Annual School Census', 'NPA'] as const;
export const censusActivity = 0;
export const needsCensusType = (workstream: string, activity: number) => workstream === 'planning' && activity === censusActivity;

/**
 * Supervision & Monitoring "Allowances for monitoring officers" (activity 2) records the number of visits (UBEC164,
 * migration 078): amount = officers × visits × unit cost. The line's quantity is officers × visits.
 */
export const frequencyActivity = 2;
export const needsFrequency = (workstream: string, activity: number) => workstream === 'monitoring' && activity === frequencyActivity;
export const maxFrequency = 10000;
/** "50 officers × 50 visits". */
export const frequencyLabel = (quantity: number, frequency: number) => `${(quantity / frequency).toLocaleString('en-NG')} ${quantity / frequency === 1 ? 'officer' : 'officers'} × ${frequency.toLocaleString('en-NG')} ${frequency === 1 ? 'visit' : 'visits'}`;

/** QA activities whose items record an equipment category and type: Mobility and office equipment, and its maintenance. */
export const qualityEquipmentActivities = [0, 1] as const;
export const isQualityEquipmentActivity = (workstream: string, activity: number) => workstream === 'quality' && (qualityEquipmentActivities as readonly number[]).includes(activity);
/** ICT activities whose lines record their subscription types and website type. */
export const ictSubscriptionActivity = 5;
export const ictWebsiteActivity = 6;
/** ICT Maintenance of Model Smart Schools & DLC: all its lines together are capped at ₦30,000,000. */
export const ictModelSchoolsActivity = 2;
export const ictModelSchoolsCapMinor = BigInt(30_000_000) * MONEY_SCALE;

/** Activities that must have at least one budget line before the component can be sent on. Teacher Development has none yet. */
export const compulsoryActivities: Partial<Record<string, readonly number[]>> = {
  quality: [2, 3, 6, 7, 8, 9, 10],
  ict: [1, 2, 3, 5, 6],
  teachers: [],
  planning: [0, 2, 3, 5],
  // UBEC227: SBMC "Monitoring, tracking and accountability" (client's 5 November 2026 document).
  sbmc: [12],
};
/** ICT "Maintenance of UBEC-SUBEB Connect": waived when the state already has Connect (migration 070, UBEC123). */
export const ictConnectActivity = 3;
type CompulsorySetup = { ictConnect?: 'has' | 'needs' | null } | null | undefined;
/** The compulsory activities on this plan: ICT drops Connect maintenance when the state has Connect. */
export const compulsoryFor = (workstream: string, setup?: CompulsorySetup) => (compulsoryActivities[workstream] ?? []).filter(activity => !(workstream === 'ict' && activity === ictConnectActivity && setup?.ictConnect === 'has'));
export const isCompulsory = (workstream: string, activity: number, setup?: CompulsorySetup) => compulsoryFor(workstream, setup).includes(activity);
/**
 * Activities kept only so earlier lines still read: no new lines, and a component with lines on them cannot be sent
 * until they are moved to a listed activity or removed. Quality Assurance follows the client's observations
 * (October 2026) exactly: "Maintenance of E-Quality Assurance platform / M&E" (5) is not in it. QA Others (12) was
 * retired with it and offered again on 11 December 2026 (UBEC291): no share of its own, it takes from the QA allocation.
 */
// UBEC227: SBMC "Community-based data collection and reporting" (13) is not in the client's 5 November 2026 document.
export const retiredActivities: Partial<Record<string, readonly number[]>> = { quality: [5], sbmc: [13] };
export const isRetiredActivity = (workstream: string, activity: number) => (retiredActivities[workstream] ?? []).includes(activity);

/** Activities whose lines choose schools from the state's School list (at least one per line). */
// ICT 0 Procurement of Digital/STEM Equipment joined on 17 October 2026: its items name the schools that receive them.
export const lineSchoolActivities: Partial<Record<string, readonly number[]>> = { ict: [0, 2, 4, 8] };
/**
 * ICT "Procurement of Digital/STEM Equipment" (activity 0) names its beneficiaries (UBEC160, migration 080): School,
 * SUBEB or LGA. Only School lines choose schools, and they share the line's quantity across them.
 */
export const beneficiaryActivity = 0;
export const beneficiaryTypes = ['school', 'subeb', 'lga'] as const;
export type Beneficiary = typeof beneficiaryTypes[number];
export const beneficiaryLabels: Record<Beneficiary, string> = { school: 'Schools', subeb: 'SUBEB', lga: 'LGA' };
export const needsBeneficiary = (workstream: string, activity: number) => workstream === 'ict' && activity === beneficiaryActivity;
/** Whether a line chooses schools: the listed activities, except ICT procurement for SUBEB or an LGA. */
export const hasLineSchools = (workstream: string, activity: number, beneficiary?: string | null) => (lineSchoolActivities[workstream] ?? []).includes(activity) && !(needsBeneficiary(workstream, activity) && beneficiary && beneficiary !== 'school');
/** Lines whose chosen schools each get a quantity that adds up to the line's quantity (UBEC160). */
export const allocatesToSchools = (workstream: string, activity: number, beneficiary?: string | null) => needsBeneficiary(workstream, activity) && beneficiary === 'school';
/**
 * Activities whose quantity is the number of schools chosen (ICT 4 Establishment of DLC, UBEC89; since UBEC223 every
 * activity that chooses schools: ICT 2 Model Smart Schools & DLC and 8 Monitoring and verification too). ICT 0 for
 * schools is the exception: its quantity is the items given to the schools added up (`quantityFromSchoolItems`).
 */
export const quantityFromSchoolsActivities: Partial<Record<string, readonly number[]>> = { ict: [2, 4, 8] };
export const quantityFromSchools = (workstream: string, activity: number) => (quantityFromSchoolsActivities[workstream] ?? []).includes(activity);
export const maxLineSchools = 2000;
/** UBEC223: on ICT procurement for schools the quantity follows the items given to each school, added up. */
export const quantityFromSchoolItems = (workstream: string, activity: number, beneficiary?: string | null) => allocatesToSchools(workstream, activity, beneficiary);
/** The quantity a line's schools give it, or null when the quantity is typed: the schools chosen, or their items added up. */
export function schoolDrivenQuantity(workstream: string, activity: number, beneficiary: string | null | undefined, schoolIds: readonly number[], schoolQuantities: Readonly<Record<string, number>>): number | null {
  if (quantityFromSchools(workstream, activity)) return schoolIds.length;
  if (quantityFromSchoolItems(workstream, activity, beneficiary)) return schoolIds.reduce((sum, id) => sum + (Number(schoolQuantities[String(id)]) || 0), 0);
  return null;
}

/** Activities whose lines take uploaded documents (PDF or Excel), and what they are called. Required before sending only while the Super Admin setting is on (migration 052). */
export const lineDocumentLabels: Partial<Record<string, Record<number, string>>> = {
  ict: { 0: 'Specification document', 3: 'Supporting document', 4: 'Bill of Quantities' },
};
/** Components where every line needs documents, whatever the activity (Teacher Development). */
const everyLineDocumentLabels: Partial<Record<string, string>> = { teachers: teacherDocumentLabel };
/** The documents the Supporting documents setting governs (ICT 0/3/4, Teacher Development), or null. */
export const requiredLineDocumentLabel = (workstream: string, activity: number) => everyLineDocumentLabels[workstream] ?? lineDocumentLabels[workstream]?.[activity] ?? null;
/**
 * Components whose other lines take optional supporting documents (migration 057): never required, whatever the
 * Supporting documents setting, and never checked at a send step. Sports and Greening (GSCCI) take none.
 */
export const supportingDocumentWorkstreams = ['sbmc', 'monitoring', 'curriculum', 'quality', 'ict', 'planning'] as const;
export const supportingDocumentLabel = 'Supporting documents';
/** What ICT's supporting documents are for (UBEC75): shown when hovering the field's info icon. */
export const ictSupportingDocumentHelp = 'Attach Previous School Year, Attach Smart Schools Maintenance and other supporting document';
const takesSupportingDocuments = (workstream: string) => (supportingDocumentWorkstreams as readonly string[]).includes(workstream);
/** True when this line's documents are the optional supporting documents rather than ones the setting governs. */
export const isSupportingDocumentLine = (workstream: string, activity: number) => !requiredLineDocumentLabel(workstream, activity) && takesSupportingDocuments(workstream);
/** What a line's documents are called, or null when the line takes none. */
export const lineDocumentLabel = (workstream: string, activity: number) => requiredLineDocumentLabel(workstream, activity) ?? (takesSupportingDocuments(workstream) ? supportingDocumentLabel : null);
/** Components whose lines can carry documents (activity_line_documents.component). */
export const lineDocumentWorkstreams = ['sbmc', 'tlm', 'monitoring', 'curriculum', 'quality', 'ict', 'teachers', 'planning'] as const;
export type LineDocumentWorkstream = typeof lineDocumentWorkstreams[number];
/** The governed documents are PDF or Excel; optional supporting documents also take Word and photos. */
export const lineDocumentAccept = '.pdf,.xls,.xlsx';
export const supportingDocumentAccept = '.pdf,.xls,.xlsx,.docx,.png,.jpg,.jpeg';
export const lineDocumentAcceptFor = (workstream: string, activity: number) => isSupportingDocumentLine(workstream, activity) ? supportingDocumentAccept : lineDocumentAccept;
/**
 * The upload slots of a line. TLM items (migration 065) take a BOQ and a sample of the item, both governed by the
 * Supporting documents setting; Teacher Development lines (UBEC209, migration 086) take a Budget Breakdown and a Training
 * List of Participants, always required (`always`), each with a template to download, beside their supporting documents;
 * every other line has at most one slot, kind 'document' (governed or supporting).
 */
export type LineDocumentSlot = { kind: 'document' | 'boq' | 'sample' | 'budget' | 'participants' | 'proforma'; label: string; governed: boolean; accept: string; hint: string;
  /** Required before sending whatever the Supporting documents setting (UBEC209). */ always?: boolean;
  /** The Requirements switch that can turn `always` off (migration 105); then the slot follows the Supporting documents setting. */ rule?: 'teacherDocumentsRequired' | 'proformaRequired';
  /** A template to fill in before uploading. */ template?: { href: string; name: string } };
const tlmDocumentSlots: readonly LineDocumentSlot[] = [
  { kind: 'boq', label: 'BOQ', governed: true, accept: lineDocumentAccept, hint: 'The Bill of Quantities for this item. PDF or Excel' },
  { kind: 'sample', label: 'Sample of the item', governed: true, accept: supportingDocumentAccept, hint: 'A sample of what is supplied, such as photos or a specimen. PDF, Excel, Word or images' },
];
const teacherDocumentSlots: readonly LineDocumentSlot[] = [
  { kind: 'budget', label: 'Budget Breakdown', governed: true, always: true, rule: 'teacherDocumentsRequired', accept: lineDocumentAccept, hint: 'The training budget filled in from the template (Literacy, ECCDE or Curriculum). PDF or Excel', template: { href: '/templates/teacher-development-budget-template.xlsx', name: 'BEAPMS Training Budget Template.xlsx' } },
  { kind: 'participants', label: 'Training List of Participants', governed: true, always: true, rule: 'teacherDocumentsRequired', accept: lineDocumentAccept, hint: 'The teachers selected for the training, filled in from the template. PDF or Excel', template: { href: '/templates/training-participants-template.xlsx', name: 'Template for Selection of Teachers Training.xlsx' } },
  { kind: 'document', label: teacherDocumentLabel, governed: true, accept: lineDocumentAccept, hint: 'Other supporting documents, such as the MOU with the training provider. PDF or Excel only' },
];
/**
 * UBEC229 (client, 5 November 2026: "any activity procurement should have an upload proforma invoice"): every item on an
 * activity that buys goods (the Procurement price-list activities: QA 0, ICT 0, Monitoring 0-1, Curriculum 0, Planning 4,
 * SBMC 15; TLM since UBEC250 and Curriculum since UBEC257 take none) needs the supplier's proforma invoice before the component is sent, whatever the Supporting
 * documents setting (migration 090).
 */
export const proformaSlot: LineDocumentSlot = { kind: 'proforma', label: 'Proforma invoice', governed: true, always: true, rule: 'proformaRequired', accept: supportingDocumentAccept, hint: 'The supplier’s proforma invoice for this item. PDF, Excel, Word or images' };
/** UBEC250 (bug sheet 16, 10 November 2026): TLM items take their BOQ and Sample of the item, not a proforma invoice; UBEC257
 *  (bug sheet 18, 11 November 2026): Curriculum items take none either. */
const withoutProforma = new Set(['tlm', 'curriculum']);
export const needsProforma = (workstream: string, activity: number) => !withoutProforma.has(workstream) && isPriceListActivity(workstream, activity);
function baseDocumentSlots(workstream: string, activity: number): readonly LineDocumentSlot[] {
  if (workstream === 'tlm') return tlmDocumentSlots;
  if (workstream === 'teachers') return teacherDocumentSlots;
  const label = lineDocumentLabel(workstream, activity);
  if (!label) return [];
  const supporting = isSupportingDocumentLine(workstream, activity);
  return [{ kind: 'document', label, governed: !supporting, accept: supporting ? supportingDocumentAccept : lineDocumentAccept, hint: supporting ? 'PDF, Excel, Word or images' : 'PDF or Excel only' }];
}
export function lineDocumentSlots(workstream: string, activity: number): readonly LineDocumentSlot[] {
  const slots = baseDocumentSlots(workstream, activity);
  return needsProforma(workstream, activity) ? [proformaSlot, ...slots] : slots;
}
/** The Requirements switches a slot reads (lib/platform-rules.ts); absent = on. */
export type SlotRules = Partial<Record<NonNullable<LineDocumentSlot['rule']>, boolean>>;
/** Whether a slot must hold a document before sending: always-required slots (unless their Requirements switch is off), and governed ones while the setting is on. */
export const slotRequired = (slot: LineDocumentSlot, documentsRequired: boolean, rules?: SlotRules) =>
  (!!slot.always && (!slot.rule || rules?.[slot.rule] !== false)) || (slot.governed && documentsRequired);
/** The first required slot of a line with no document yet, or null. */
export const missingLineDocument = (workstream: string, activity: number, documents: readonly { kind?: string }[] | undefined, documentsRequired: boolean, rules?: SlotRules) =>
  lineDocumentSlots(workstream, activity).find(slot => slotRequired(slot, documentsRequired, rules) && !(documents ?? []).some(d => (d.kind ?? 'document') === slot.kind)) ?? null;
export const maxLineDocumentBytes = 5 * 1024 * 1024;

/** `quantity`: the items for this school, on ICT procurement lines for schools (UBEC160); otherwise absent. */
export type LineSchool = { id: number; name: string; lga: string; level: string; quantity?: number | null };
export type LineDocument = { id: string; name: string; size: number; /** Which slot (migration 065); 'document' for all but TLM. */ kind?: string };
