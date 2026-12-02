import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getWorkspaceState } from '@/lib/workspace-state';
import { getPostgres } from '@/lib/postgres';
import { isSameRequestOrigin } from '@/lib/request-origin';
import { userDepartmentsSql } from '@/lib/user-departments';
import { isProcurement, isProcurementDirector } from '@/lib/procurement';
import { procurementItemSchema } from '@/lib/procurement-item';
import { itemKey, maxItemUploadBytes, maxItemUploadRows, previewItemRows } from '@/lib/procurement-upload';
import { buildItemTemplate, ItemUploadError, readItemRows } from '@/lib/procurement-upload-xlsx';
import { stateDisplayName } from '@/lib/state-names';

// UBEC278: the Procurement price list template and upload. GET downloads the template; POST with a file reads it and
// returns the preview (nothing is saved); POST { action: 'save', items } saves the confirmed items in one transaction,
// with the rules of an item added by hand: Data Entry's wait for the Procurement Director, the Director's are approved at
// once. Items already on the list (same Item, Maker and Year) are skipped, so a repeated save adds nothing twice.
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const saveCommand = z.object({ action: z.literal('save'), items: z.array(procurementItemSchema).min(1, 'Choose the items to add').max(maxItemUploadRows, `Add at most ${maxItemUploadRows.toLocaleString('en-NG')} items at a time`) }).strict();
type Actor = { full_name: string; role: string; department: string | null; departments: string[] };

async function procurementUser(request: NextRequest) {
  const user = await getWorkspaceState(request);
  if (!user) return { problem: json({ error: 'Sign in to continue' }, 401) };
  if (!isProcurement(user)) return { problem: json({ error: 'Only the Procurement department keeps the price list' }, 403) };
  return { user };
}

export async function GET(request: NextRequest) {
  try {
    const found = await procurementUser(request);
    if ('problem' in found) return found.problem;
    const bytes = await buildItemTemplate(stateDisplayName(found.user.stateCode));
    return new Response(bytes, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="Price-list-template.xlsx"', 'Cache-Control': 'no-store' } });
  } catch (cause) { console.error('Price list template failed', cause); return json({ error: 'The template could not be prepared. Please try again' }, 503); }
}

async function uploadedBytes(request: NextRequest): Promise<ArrayBuffer> {
  if (Number(request.headers.get('content-length')) > maxItemUploadBytes + 64 * 1024) throw new ItemUploadError('The file must be no larger than 2 MB');
  let form: FormData;
  try { form = await request.formData(); } catch { throw new ItemUploadError('The upload could not be read. Choose the file again'); }
  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.size) throw new ItemUploadError('Attach the filled price list template');
  if (file.size > maxItemUploadBytes) throw new ItemUploadError('The file must be no larger than 2 MB');
  if (!/\.xlsx$/i.test(file.name)) throw new ItemUploadError('Upload the price list as an Excel (.xlsx) file');
  const bytes = await file.arrayBuffer();
  // An .xlsx is a zip archive: "PK\x03\x04".
  if (new Uint8Array(bytes.slice(0, 4)).join(',') !== '80,75,3,4') throw new ItemUploadError('Upload the price list as an Excel (.xlsx) file');
  return bytes;
}

type ItemKeyRow = { name: string; maker: string; model_year: number | null };
const liveItems = 'SELECT name,maker,model_year FROM procurement_items WHERE state_code=$1 AND status<>\'archived\'';

export async function POST(request: NextRequest) {
  try {
    if (!isSameRequestOrigin(request)) return json({ error: 'This action must come from the portal' }, 403);
    const found = await procurementUser(request);
    if ('problem' in found) return found.problem;
    const { user } = found, db = getPostgres();

    if (request.headers.get('content-type')?.startsWith('multipart/form-data;')) {
      const rows = await readItemRows(await uploadedBytes(request));
      const existing = (await db.query<ItemKeyRow>(liveItems, [user.stateCode])).rows.map(r => ({ name: r.name, maker: r.maker, modelYear: r.model_year }));
      return json({ rows: rows.length, ...previewItemRows(rows, existing) });
    }

    const parsed = saveCommand.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Choose the items to add' }, 400);
    const result = await db.transaction(async client => {
      // Re-read the actor: still active, same session, same state, still holding Procurement.
      const actor = (await client.query<Actor>(`SELECT full_name,role,department,${userDepartmentsSql('users')} AS departments FROM users WHERE id=$1 AND active AND session_version=$2 AND state_code=$3 FOR SHARE`, [user.userId, user.sessionVersion, user.stateCode])).rows[0];
      if (!actor || !isProcurement(actor)) return { status: 403 as const };
      // One upload at a time per state, so two uploads of the same file cannot both add an item.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`beapms:price-list:${user.stateCode}`]);
      const seen = new Set((await client.query<ItemKeyRow>(liveItems, [user.stateCode])).rows.map(r => itemKey({ name: r.name, maker: r.maker, modelYear: r.model_year })));
      const director = isProcurementDirector(actor), now = new Date();
      const fresh = parsed.data.items.filter(item => { const key = itemKey(item); if (seen.has(key)) return false; seen.add(key); return true; });
      if (fresh.length) await client.query(`INSERT INTO procurement_items(state_code,name,maker,model_year,description,unit_price,status,created_by,created_by_name,updated_by_name,approved_by_name,approved_at)
        SELECT $1,i.name,i.maker,i.model_year,i.description,i.unit_price,$2,$3,$4,$4,$5,$6
        FROM unnest($7::text[],$8::text[],$9::int[],$10::text[],$11::numeric[]) WITH ORDINALITY AS i(name,maker,model_year,description,unit_price,n) ORDER BY i.n`,
      [user.stateCode, director ? 'approved' : 'pending', user.userId, actor.full_name, director ? actor.full_name : null, director ? now : null,
        fresh.map(i => i.name), fresh.map(i => i.maker), fresh.map(i => i.modelYear), fresh.map(i => i.description), fresh.map(i => i.unitPrice.toFixed(4))]);
      const added = fresh.length, skipped = parsed.data.items.length - fresh.length;
      return { status: 200 as const, added, skipped, approved: director };
    });
    if (result.status === 403) return json({ error: 'Only the Procurement department keeps the price list' }, 403);
    return json({ added: result.added, skipped: result.skipped, approved: result.approved });
  } catch (cause) {
    if (cause instanceof ItemUploadError) return json({ error: cause.message }, 400);
    console.error('Price list upload failed', cause);
    return json({ error: 'The price list could not be uploaded. Please try again' }, 503);
  }
}
