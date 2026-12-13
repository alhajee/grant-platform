// UBEC248: distribution lists from an uploaded template. Each row names a school by its DNEMIS code, which is enough to add
// it (client, 11 November 2026); the name is a check: a name that differs from the School list is shown, and the school is
// still added by its code. Dependency-free so the unit test can import it.

/**
 * The workstreams whose school lists take a template: the three distribution lists, the PHE training and Sports
 * beneficiary schools, and (UBEC294) the schools an ICT item chooses, which live on the item, not in a plan list.
 */
export const uploadListWorkstreams = ['tlm', 'curriculum', 'gscci', 'phe', 'sports', 'ict'] as const;
export type UploadListWorkstream = typeof uploadListWorkstreams[number];
export const uploadListNames: Record<UploadListWorkstream, string> = { tlm: 'TLM distribution list', curriculum: 'Curriculum distribution list', gscci: 'Greening distribution list', phe: 'PHE training schools', sports: 'Sports beneficiary schools', ict: 'ICT item schools' };
/** Lists kept on the item being edited (no plan list): the template and the preview take the item's chosen schools from the request. */
export const itemSchoolLists: readonly UploadListWorkstream[] = ['ict'];
/** The component whose edit rights cover each list. */
export const uploadListComponent = (workstream: UploadListWorkstream) => workstream === 'phe' ? 'sports' as const : workstream;
export const maxUploadRows = 10000;

export type UploadRow = { row: number; code: string; name: string };
export type UploadSchool = { id: number; name: string; code: string | null; lga: string; level: string };
export type UploadMatch = {
  /** The code is in the School list; these are added (a differing name is also listed under `mismatched`). */
  matched: { row: number; school: UploadSchool }[];
  /** Already on the list; nothing to do. */
  listed: { row: number; school: UploadSchool }[];
  /** The code is in the School list but the name in the file differs from it: shown as a check, the school is still added. */
  mismatched: { row: number; code: string; name: string; school: UploadSchool }[];
  /** No school in the state has this code. */
  unknown: { row: number; code: string; name: string }[];
  /** A row without a DNEMIS code. */
  noCode: { row: number; name: string }[];
  /** The same school again (by code) further down the file. */
  duplicates: { row: number; code: string; name: string; firstRow: number }[];
};

/** DNEMIS codes as typed: spaces and a trailing ".0" (a number cell) dropped. */
export const normalCode = (code: string) => code.replace(/\s+/g, '').replace(/\.0+$/, '').toUpperCase();
/** School names compared on letters and digits only: case, spaces and punctuation are ignored, "&" reads "and". */
export const normalName = (name: string) => name.toLowerCase().replace(/&/g, 'and').normalize('NFKD').replace(/[^a-z0-9]/g, '');
export const namesAgree = (typed: string, register: string) => normalName(typed) === normalName(register);

/** Sorts the uploaded rows against the state's schools (with codes) and the schools already on the list. */
export function matchUploadRows(rows: readonly UploadRow[], schools: readonly UploadSchool[], listedIds: ReadonlySet<number>): UploadMatch {
  const byCode = new Map<string, UploadSchool>();
  for (const school of schools) if (school.code) byCode.set(normalCode(school.code), school);
  const result: UploadMatch = { matched: [], listed: [], mismatched: [], unknown: [], noCode: [], duplicates: [] };
  const seen = new Map<string, number>();
  for (const { row, code: rawCode, name: rawName } of rows) {
    const code = normalCode(rawCode), name = rawName.trim();
    if (!code && !name) continue;
    if (!code) { result.noCode.push({ row, name }); continue; }
    const first = seen.get(code);
    if (first !== undefined) { result.duplicates.push({ row, code, name, firstRow: first }); continue; }
    seen.set(code, row);
    const school = byCode.get(code);
    if (!school) result.unknown.push({ row, code, name });
    else {
      if (name && !namesAgree(name, school.name)) result.mismatched.push({ row, code, name, school });
      if (listedIds.has(school.id)) result.listed.push({ row, school });
      else result.matched.push({ row, school });
    }
  }
  return result;
}
