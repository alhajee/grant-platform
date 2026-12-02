import { procurementItemSchema, type ProcurementItemInput } from './procurement-item.ts';

// UBEC278: the Procurement price list from an uploaded template (Item, Maker, Year, Description, Amount). Each row is
// checked with the same schema as an item added by hand; an item already on the list (same Item, Maker and Year, case
// and spaces ignored) or repeated in the file is left out. Server-free so the unit test can import it.

export const maxItemUploadRows = 2000;
export const maxItemUploadBytes = 2 * 1024 * 1024;

type Cell = string | number | undefined;
/** One filled row of the sheet as read (cells as entered: text or numbers). */
export type RawItemRow = { row: number; name: Cell; maker: Cell; year: Cell; description: Cell; amount: Cell };
export type UploadItem = ProcurementItemInput;
export type ItemUploadPreview = {
  /** Rows that pass every check; these are added on confirmation. */
  toAdd: { row: number; item: UploadItem }[];
  /** Rows that fail a check, with the reason. */
  invalid: { row: number; name: string; reason: string }[];
  /** The same Item, Maker and Year is already on the state's list (waiting or approved). */
  listed: { row: number; item: UploadItem }[];
  /** The same Item, Maker and Year appears earlier in the file. */
  duplicates: { row: number; item: UploadItem; firstRow: number }[];
};

const text = (cell: Cell): string => (cell === undefined ? '' : String(cell)).replace(/\s+/g, ' ').trim();
const normal = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();
/** The key that makes two items the same: Item, Maker and Year, case and spaces ignored. */
export const itemKey = (item: { name: string; maker: string; modelYear: number | null }): string =>
  [normal(item.name), normal(item.maker), item.modelYear ?? ''].join('|');

/** Year cell: empty = none; four digits (a number cell, or text like "2025"); anything else is refused. */
export function parseYear(cell: Cell): number | null | 'invalid' {
  const value = text(cell).replace(/\.0+$/, '');
  if (!value) return null;
  return /^\d{4}$/.test(value) ? Number(value) : 'invalid';
}

/**
 * Amount cell: a number cell as is (a few billionths of float noise from a formula are dropped, a real fifth decimal is
 * kept so the schema refuses it), or text with ₦, NGN, commas and spaces ignored.
 */
export function parseAmount(cell: Cell): number | 'invalid' | undefined {
  if (cell === undefined) return undefined;
  let value: number;
  if (typeof cell === 'number') value = cell;
  else {
    const cleaned = cell.replace(/₦|NGN|N(?=\s*\d)|,|\s/gi, '');
    if (!cleaned) return undefined;
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return 'invalid';
    value = Number(cleaned);
  }
  if (!Number.isFinite(value)) return 'invalid';
  const rounded = Math.round(value * 10_000) / 10_000;
  return Math.abs(value - rounded) < 1e-7 ? rounded : value;
}

/** Checks one row with the item schema; returns the item or the first reason it cannot be added. */
export function parseItemRow(raw: RawItemRow): { item: UploadItem } | { reason: string } {
  const year = parseYear(raw.year);
  if (year === 'invalid') return { reason: 'Enter the year as four digits, e.g. 2025, or leave it empty' };
  const amount = parseAmount(raw.amount);
  if (amount === undefined) return { reason: 'Enter the amount' };
  if (amount === 'invalid') return { reason: 'Enter the amount as a number, e.g. 92000.50' };
  const parsed = procurementItemSchema.safeParse({ name: text(raw.name), maker: text(raw.maker), modelYear: year, description: text(raw.description), unitPrice: amount });
  if (!parsed.success) return { reason: parsed.error.issues[0]?.message ?? 'Check this row' };
  return { item: parsed.data };
}

/** Sorts the rows of an upload against the items already on the state's list. */
export function previewItemRows(rows: readonly RawItemRow[], existing: readonly { name: string; maker: string; modelYear: number | null }[]): ItemUploadPreview {
  const onList = new Set(existing.map(itemKey));
  const seen = new Map<string, number>();
  const preview: ItemUploadPreview = { toAdd: [], invalid: [], listed: [], duplicates: [] };
  for (const raw of rows) {
    const checked = parseItemRow(raw);
    if ('reason' in checked) { preview.invalid.push({ row: raw.row, name: text(raw.name), reason: checked.reason }); continue; }
    const key = itemKey(checked.item), first = seen.get(key);
    if (first !== undefined) preview.duplicates.push({ row: raw.row, item: checked.item, firstRow: first });
    else {
      seen.set(key, raw.row);
      if (onList.has(key)) preview.listed.push({ row: raw.row, item: checked.item });
      else preview.toAdd.push({ row: raw.row, item: checked.item });
    }
  }
  return preview;
}
