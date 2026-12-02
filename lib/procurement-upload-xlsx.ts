import ExcelJS from 'exceljs';
import { cellValue, normalisedWorkbook, SchoolImportError } from './school-register-xlsx';
import { maxItemUploadRows, type RawItemRow } from './procurement-upload';

// Server-only (UBEC278): the Procurement price list template (Items sheet + Guide) and reading a filled one back.

export class ItemUploadError extends Error {}
const headers = ['Item', 'Maker', 'Year', 'Description', 'Amount'] as const;
const normal = (value: string) => value.replace(/\s+/g, ' ').replace(/\(.*?\)|\*|₦/g, '').trim().toLowerCase();
const aliases: Record<keyof Omit<RawItemRow, 'row'>, ReadonlySet<string>> = {
  name: new Set(['item', 'item name', 'items', 'name']),
  maker: new Set(['maker', 'make', 'brand', 'manufacturer']),
  year: new Set(['year', 'model year']),
  description: new Set(['description', 'specification', 'specifications']),
  amount: new Set(['amount', 'unit price', 'price', 'unit cost']),
};

export async function buildItemTemplate(stateName: string): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'BEAPMS';
  const sheet = workbook.addWorksheet('Items', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [{ width: 32 }, { width: 20 }, { width: 10 }, { width: 60 }, { width: 20 }];
  sheet.getColumn(3).numFmt = '0';
  sheet.getColumn(5).numFmt = '#,##0.0000';
  const header = sheet.getRow(1);
  headers.forEach((label, index) => { const cell = header.getCell(index + 1); cell.value = label; cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6B45' } }; });
  sheet.autoFilter = { from: 'A1', to: 'E1' };
  const guide = workbook.addWorksheet('Guide');
  guide.getColumn(1).width = 18; guide.getColumn(2).width = 100;
  const rows: [string, string][] = [
    [`${stateName} · Price list`, 'Procurement price list template'],
    ['How to use', 'Enter one item per row on the Items sheet, under the header row. Keep the header row unchanged'],
    ['Example', 'Desktop computer | HP | 2025 | All in one PC, Intel Core i5, 8GB RAM, 512GB SSD | 950000'],
    ['Item', 'The item\'s name, e.g. Desktop computer. Required, up to 160 characters'],
    ['Maker', 'The maker or brand, e.g. HP. Optional, up to 120 characters'],
    ['Year', 'The model year as four digits, e.g. 2025. Optional: leave it empty when it does not apply'],
    ['Description', 'What the item is: specification, size, model. Required, up to 1,000 characters'],
    ['Amount', 'The price of one item in naira, above ₦0, with at most four decimal places, e.g. 950000 or 1250.0202. Do not type the ₦ sign'],
    ['Repeats', 'An item with the same Item, Maker and Year as one already on the price list, or earlier in the file, is left out'],
    ['Checks', `Before anything is saved you see the items to add and the rows left out with the reason. At most ${maxItemUploadRows.toLocaleString('en-NG')} items per file, 2 MB`],
    ['Approval', 'Items uploaded by Procurement Data Entry wait for the Procurement Director\'s approval; the Director\'s are approved at once'],
  ];
  rows.forEach(([label, value], index) => { const row = guide.getRow(index + 1); row.getCell(1).value = label; row.getCell(2).value = value; row.getCell(1).font = { bold: true }; row.getCell(2).alignment = { wrapText: true, vertical: 'top' }; });
  return await workbook.xlsx.writeBuffer() as ArrayBuffer;
}

/** Reads every filled row (the header may be on any of the first 10 rows; the Items sheet is tried first). */
export async function readItemRows(bytes: ArrayBuffer): Promise<RawItemRow[]> {
  let workbook: ExcelJS.Workbook;
  try { workbook = await normalisedWorkbook(bytes, 'Upload the price list as an Excel (.xlsx) workbook'); }
  catch (cause) { if (cause instanceof SchoolImportError) throw new ItemUploadError(cause.message); throw new ItemUploadError('The file could not be read. Save it as an Excel (.xlsx) workbook and try again'); }
  for (const sheet of [...workbook.worksheets].sort((a, b) => Number(b.name === 'Items') - Number(a.name === 'Items'))) {
    for (let headerRow = 1; headerRow <= Math.min(10, sheet.rowCount); headerRow++) {
      const row = sheet.getRow(headerRow), columns: Partial<Record<keyof typeof aliases, number>> = {};
      for (let column = 1; column <= Math.min(row.cellCount, 40); column++) {
        const label = normal(row.getCell(column).text);
        for (const [field, names] of Object.entries(aliases) as [keyof typeof aliases, ReadonlySet<string>][]) if (!columns[field] && names.has(label)) columns[field] = column;
      }
      if (!columns.name || !columns.description || !columns.amount) continue;
      const read = (data: ExcelJS.Row, column: number | undefined) => column ? cellValue(data.getCell(column)) : undefined;
      const rows: RawItemRow[] = [];
      for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber++) {
        const data = sheet.getRow(rowNumber);
        const raw: RawItemRow = { row: rowNumber, name: read(data, columns.name), maker: read(data, columns.maker), year: read(data, columns.year), description: read(data, columns.description), amount: read(data, columns.amount) };
        if ([raw.name, raw.maker, raw.year, raw.description, raw.amount].every(value => value === undefined || String(value).trim() === '')) continue;
        rows.push(raw);
        if (rows.length > maxItemUploadRows) throw new ItemUploadError(`Upload at most ${maxItemUploadRows.toLocaleString('en-NG')} items at a time`);
      }
      if (!rows.length) throw new ItemUploadError('The file has no items. Fill in the Items sheet under the header row');
      return rows;
    }
  }
  throw new ItemUploadError('The Item, Description and Amount columns were not found. Use the template from this page');
}
