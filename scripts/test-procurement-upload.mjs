// UBEC278 (bug sheet 24): the Procurement price list from a template. Unit checks of the row parser always run; the API
// checks (template download, preview, save, roles, duplicates, limits) run when a local server and database are given.
// Usage: node --env-file=.env scripts/test-procurement-upload.mjs [baseUrl]   (local only; throwaway states and users; cleans up)
//        node scripts/test-procurement-upload.mjs --unit                      (row parser only, no server or database)
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { itemKey, parseAmount, parseItemRow, parseYear, previewItemRows } from '../lib/procurement-upload.ts';

let passed = 0;
const step = message => { passed++; console.log('✓', message); };

// ---- Unit: the row parser -------------------------------------------------------------------------------------------
assert.equal(parseYear(undefined), null);
assert.equal(parseYear(2025), 2025);
assert.equal(parseYear(' 2025 '), 2025);
assert.equal(parseYear('2025.0'), 2025, 'a number cell read as text');
assert.equal(parseYear('25'), 'invalid');
assert.equal(parseYear('20255'), 'invalid');
assert.equal(parseAmount(undefined), undefined);
assert.equal(parseAmount(' '), undefined);
assert.equal(parseAmount(92000.5), 92000.5);
assert.equal(parseAmount('₦1,250.0202'), 1250.0202);
assert.equal(parseAmount('NGN 950,000'), 950000);
assert.equal(parseAmount(101.20000000000002), 101.2, 'float noise from a formula is dropped');
assert.equal(parseAmount(1.02025), 1.02025, 'a real fifth decimal is kept so the schema refuses it');
assert.equal(parseAmount('ten thousand'), 'invalid');
step('Year takes four digits or nothing; Amount takes numbers or text with ₦, NGN and commas');

const row = (n, name, maker, year, description, amount) => ({ row: n, name, maker, year, description, amount });
const good = parseItemRow(row(2, '  Desktop   computer ', 'HP', 2025, 'All in one PC', '950,000'));
assert.deepEqual(good, { item: { name: 'Desktop computer', maker: 'HP', modelYear: 2025, description: 'All in one PC', unitPrice: 950000 } });
assert.deepEqual(parseItemRow(row(3, 'Swing', undefined, undefined, 'Two-seater', 120000.5)), { item: { name: 'Swing', maker: '', modelYear: null, description: 'Two-seater', unitPrice: 120000.5 } });
const reason = r => parseItemRow(r).reason;
assert.match(reason(row(4, '', 'HP', 2025, 'x', 1)), /Enter the item name/);
assert.match(reason(row(5, 'Chair', '', '', '', 1)), /Enter the description/);
assert.match(reason(row(6, 'Chair', '', '', 'Plastic', undefined)), /Enter the amount/);
assert.match(reason(row(7, 'Chair', '', '', 'Plastic', 'abc')), /amount as a number/);
assert.match(reason(row(8, 'Chair', '', '', 'Plastic', 0)), /above ₦0/);
assert.match(reason(row(9, 'Chair', '', '', 'Plastic', -5)), /above ₦0/);
assert.match(reason(row(10, 'Chair', '', '', 'Plastic', 1.02025)), /four decimal places/);
assert.match(reason(row(11, 'Chair', '', 1949, 'Plastic', 1)), /four digits/);
assert.match(reason(row(12, 'Chair', '', '99', 'Plastic', 1)), /four digits/);
assert.match(reason(row(13, 'x'.repeat(161), '', '', 'Plastic', 1)), /160 characters/);
assert.match(reason(row(14, 'Chair', '', '', 'Plastic', 100_000_000_000)), /below ₦100 billion/);
step('every row is checked with the item schema, with the reason for the first problem');

assert.equal(itemKey({ name: ' Desktop  Computer', maker: 'hp ', modelYear: 2025 }), itemKey({ name: 'desktop computer', maker: 'HP', modelYear: 2025 }));
assert.notEqual(itemKey({ name: 'Desktop computer', maker: 'HP', modelYear: 2025 }), itemKey({ name: 'Desktop computer', maker: 'HP', modelYear: 2024 }));
const preview = previewItemRows([
  row(2, 'Desktop computer', 'HP', 2025, 'All in one', 950000),
  row(3, 'DESKTOP  COMPUTER', 'hp', '2025', 'Again', 1),
  row(4, 'Projector', 'Optoma', '', 'Short throw', 40),
  row(5, 'Chair', '', '', '', 1),
  row(6, 'Projector', 'Epson', '', 'Long throw', 50),
], [{ name: 'projector', maker: 'OPTOMA', modelYear: null }]);
assert.deepEqual(preview.toAdd.map(r => r.row), [2, 6]);
assert.deepEqual(preview.duplicates.map(r => [r.row, r.firstRow]), [[3, 2]]);
assert.deepEqual(preview.listed.map(r => r.row), [4]);
assert.deepEqual(preview.invalid.map(r => [r.row, r.reason]), [[5, 'Enter the description']]);
step('items already on the list (same item, maker and year) and repeats in the file are left out');

if (process.argv.includes('--unit') || !process.env.DATABASE_URL) {
  console.log(`\nPASS: ${passed} price list upload checks (unit only${process.env.DATABASE_URL ? '' : ': DATABASE_URL not set'})`);
  process.exit(0);
}

// ---- API ------------------------------------------------------------------------------------------------------------
const { Client } = await import('pg');
const { hashSync } = await import('bcryptjs');
const ExcelJS = (await import('exceljs')).default;
const base = process.argv[2] ?? process.env.TEST_BASE_URL ?? process.env.UBEC_TEST_URL ?? 'http://localhost:5173';
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, 'Run this test against a local server only.');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local database only.');
const state = `PU${randomUUID().slice(0, 6).toUpperCase()}`, other = `${state}B`, password = randomUUID();
const db = new Client({ connectionString: process.env.DATABASE_URL });
const cookies = {}, users = {};
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function call(who, path, { body, form, origin = base, method } = {}) {
  const headers = { ...(origin ? { Origin: origin } : {}), ...(cookies[who] ? { Cookie: cookies[who] } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  const response = await fetch(base + path, { method: method ?? (body || form ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : form });
  if (path === '/api/auth/login' && response.ok) cookies[who] = response.headers.get('set-cookie').split(';')[0];
  return response;
}
const data = async response => ({ status: response.status, data: await response.json().catch(() => ({})) });
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const fails = (r, status, pattern) => { assert.equal(r.status, status, JSON.stringify(r.data)); if (pattern) assert.match(r.data.error ?? '', pattern); return r.data; };
async function user(who, role, departments, code = state) {
  const email = `${who}.${state}@upload.test`.toLowerCase();
  users[who] = (await db.query('INSERT INTO users(email,full_name,role,department,state_code,password_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [email, `QA ${who}`, role, departments[0] ?? null, code, hashSync(password, 4)])).rows[0].id;
  for (const department of departments) await db.query('INSERT INTO user_departments(user_id,department) VALUES($1,$2)', [users[who], department]);
  ok(await data(await call(who, '/api/auth/login', { body: { email, password } })));
}
async function workbook(rows, sheetName = 'Items') {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet(sheetName);
  sheet.addRow(['Item', 'Maker', 'Year', 'Description', 'Amount']);
  for (const r of rows) sheet.addRow(r);
  return Buffer.from(await book.xlsx.writeBuffer());
}
const upload = async (who, bytes, name = 'price-list.xlsx', origin) => {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: xlsx }), name);
  return data(await call(who, '/api/procurement/upload', { form, origin }));
};
const save = async (who, items, origin) => data(await call(who, '/api/procurement/upload', { body: { action: 'save', items }, origin }));

await db.connect();
try {
  await user('procDes', 'Data Entry Staff', ['procurement']); await user('procDirector', 'Director', ['procurement']);
  await user('tlmDes', 'Data Entry Staff', ['academic']); await user('foreignProc', 'Director', ['procurement'], other);

  const template = await call('procDes', '/api/procurement/upload');
  assert.equal(template.status, 200);
  assert.equal(template.headers.get('content-type'), xlsx);
  const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(await template.arrayBuffer()));
  assert.deepEqual(book.getWorksheet('Items').getRow(1).values.slice(1), ['Item', 'Maker', 'Year', 'Description', 'Amount']);
  assert.ok(book.getWorksheet('Guide'), 'the template has a Guide sheet');
  assert.equal((await call('tlmDes', '/api/procurement/upload')).status, 403, 'only Procurement downloads the template');
  step('Procurement downloads the template (Items sheet with the five columns, and a Guide)');

  // An item already on the list (pending counts too), and another state's identical item, which does not.
  ok(await data(await call('procDes', '/api/procurement/items', { body: { action: 'create', name: 'Projector', maker: 'Optoma', modelYear: null, description: 'Short throw', unitPrice: 40 } })), 201);
  ok(await data(await call('foreignProc', '/api/procurement/items', { body: { action: 'create', name: 'Desktop computer', maker: 'HP', modelYear: 2025, description: 'x', unitPrice: 1 } })), 201);
  const file = await workbook([
    ['Desktop computer', 'HP', 2025, 'All in one PC', 950000],
    ['desktop  computer', 'hp', '2025', 'Again', 1],
    ['PROJECTOR', 'optoma', null, 'Short throw', 41],
    ['Chair', null, null, null, 15000],
    ['Chalk', null, null, 'White, box of 100', 1.0202],
    ['Bad year', null, 99, 'x', 1],
  ]);
  const before = Number((await db.query('SELECT count(*) FROM procurement_items WHERE state_code=$1', [state])).rows[0].count);
  const preview = ok(await upload('procDes', file));
  assert.equal(preview.rows, 6);
  assert.deepEqual(preview.toAdd.map(r => r.item.name), ['Desktop computer', 'Chalk']);
  assert.deepEqual(preview.duplicates.map(r => [r.row, r.firstRow]), [[3, 2]]);
  assert.deepEqual(preview.listed.map(r => r.row), [4]);
  assert.deepEqual(preview.invalid.map(r => [r.row, r.reason]), [[5, 'Enter the description'], [7, 'Enter the year as four digits, e.g. 2025, or leave it empty']]);
  assert.equal(Number((await db.query('SELECT count(*) FROM procurement_items WHERE state_code=$1', [state])).rows[0].count), before, 'the preview saves nothing');
  step('the upload is previewed: items to add, repeats, items already listed, and rows to correct with the reason; nothing saved');

  fails(await upload('tlmDes', file), 403, /Procurement/);
  fails(await upload('procDes', file, 'price-list.xlsx', 'http://evil.example'), 403); // refused by the framework or the route
  fails(await upload('procDes', file, 'price-list.xlsx', null), 403);
  fails(await upload('procDes', Buffer.from('Item,Amount\nChair,1'), 'price-list.xlsx'), 400, /\.xlsx/);
  fails(await upload('procDes', file, 'price-list.csv'), 400, /\.xlsx/);
  fails(await upload('procDes', Buffer.alloc(2 * 1024 * 1024 + 10, 1)), 400, /2 MB/);
  fails(await upload('procDes', await workbook(Array.from({ length: 2001 }, (_, i) => [`Item ${i}`, '', '', 'x', 1]))), 400, /at most 2,000/);
  fails(await upload('procDes', await workbook([]), 'empty.xlsx'), 400, /no items/);
  const noColumns = new ExcelJS.Workbook(); noColumns.addWorksheet('Sheet1').addRow(['Name', 'Cost']);
  fails(await upload('procDes', Buffer.from(await noColumns.xlsx.writeBuffer())), 400, /columns were not found/);
  step('only Procurement uploads, from the portal, an .xlsx of at most 2 MB and 2,000 items with the template columns');

  fails(await save('tlmDes', preview.toAdd.map(r => r.item)), 403);
  fails(await save('procDes', preview.toAdd.map(r => r.item), 'http://evil.example'), 403);
  fails(await save('procDes', [{ ...preview.toAdd[0].item, unitPrice: 1.02025 }]), 400, /four decimal places/);
  fails(await save('procDes', [{ ...preview.toAdd[0].item, description: ' ' }]), 400, /Enter the description/);
  fails(await save('procDes', []), 400);
  const saved = ok(await save('procDes', preview.toAdd.map(r => r.item)));
  assert.deepEqual(saved, { added: 2, skipped: 0, approved: false });
  const rows = (await db.query("SELECT name,unit_price::text AS price,status,created_by,created_by_name,approved_by_name FROM procurement_items WHERE state_code=$1 AND name IN ('Desktop computer','Chalk') ORDER BY id", [state])).rows;
  assert.deepEqual(rows.map(r => [r.name, r.price, r.status, r.created_by, r.approved_by_name]), [['Desktop computer', '950000.0000', 'pending', users.procDes, null], ['Chalk', '1.0202', 'pending', users.procDes, null]]);
  assert.deepEqual(ok(await save('procDes', preview.toAdd.map(r => r.item))), { added: 0, skipped: 2, approved: false }, 'saving again adds nothing twice');
  step('Data Entry saves the confirmed items in one go; they wait for approval; a repeated save adds nothing');

  const director = ok(await save('procDirector', [{ name: 'Football', maker: 'Mikasa', modelYear: null, description: 'Size 5', unitPrice: 25.5 }]));
  assert.deepEqual(director, { added: 1, skipped: 0, approved: true });
  const ball = (await db.query("SELECT status,approved_by_name,approved_at FROM procurement_items WHERE state_code=$1 AND name='Football'", [state])).rows[0];
  assert.equal(ball.status, 'approved'); assert.equal(ball.approved_by_name, 'QA procDirector'); assert.ok(ball.approved_at);
  assert.equal(ok(await data(await call('foreignProc', '/api/procurement/items'))).items.filter(i => i.name === 'Football').length, 0, 'another state does not get them');
  await db.query('UPDATE users SET active=FALSE WHERE id=$1', [users.procDes]);
  assert.ok([401, 403].includes((await save('procDes', [{ name: 'Late', maker: '', modelYear: null, description: 'x', unitPrice: 1 }])).status), 'a deactivated account cannot save');
  step('the Director’s items are approved at once; the list stays the state’s own; the actor is re-read');
  console.log(`\nPASS: ${passed} price list upload checks`);
} finally {
  await db.query('DELETE FROM procurement_items WHERE state_code=ANY($1::text[])', [[state, other]]);
  const ids = Object.values(users);
  if (ids.length) { await db.query('DELETE FROM sessions WHERE user_id=ANY($1::int[])', [ids]); await db.query('DELETE FROM user_departments WHERE user_id=ANY($1::int[])', [ids]); await db.query('DELETE FROM users WHERE id=ANY($1::int[])', [ids]); }
  await db.end();
}
