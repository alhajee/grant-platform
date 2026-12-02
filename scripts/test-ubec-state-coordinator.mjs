// UBEC275 (migration 110): a UBEC State Coordinator reads every round and component of their own state's plans sent to
// UBEC (review page, dashboard, comments) and nothing of other states; every workflow step and comment write is 403.
// Runs with the BEAP Chair handoff set to individual_components and UBEC submission set to reviewed_components (and
// full use of allocations and the ECCDE share off), and restores them afterwards.
// Usage: node --env-file=.env scripts/test-ubec-state-coordinator.mjs [baseUrl]   (local only; throwaway states, users and plans; cleans up)
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { hashSync } from 'bcryptjs';
import ExcelJS from 'exceljs';
import { signForUbec } from './test-support/sign-for-ubec.mjs';

const base = process.argv[2] ?? process.env.TEST_BASE_URL ?? process.env.UBEC_TEST_URL ?? 'http://localhost:5173';
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, 'Run this test against a local server only.');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local database only.');
const marker = `SC${randomUUID().slice(0, 8).toUpperCase()}`, password = randomUUID();
const states = [marker, `${marker}B`];
const db = new Client({ connectionString: process.env.DATABASE_URL });
const cookies = {}, ids = {};
let settings;

async function api(who, path, body, method = body ? 'POST' : 'GET') {
  const isForm = body instanceof FormData;
  const response = await fetch(base + path, { method, headers: { Origin: base, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(cookies[who] ? { Cookie: cookies[who] } : {}) }, ...(body ? { body: isForm ? body : JSON.stringify(body) } : {}) });
  const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 200) }; }
  if (path === '/api/auth/login' && response.ok) cookies[who] = response.headers.get('set-cookie').split(';')[0];
  return { status: response.status, data };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
async function user(who, role, departments, state = marker, { chair = false, coordinates = null } = {}) {
  const email = `${who}.${marker}@coordinator.test`.toLowerCase();
  ids[who] = (await db.query('INSERT INTO users(email,full_name,role,department,state_code,password_hash,is_beap_chair,coordinator_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [email, `QA ${who}`, role, departments[0] ?? null, state, hashSync(password, 4), chair, coordinates])).rows[0].id;
  for (const department of departments) await db.query('INSERT INTO user_departments(user_id,department) VALUES($1,$2)', [ids[who], department]);
  ok(await api(who, '/api/auth/login', { email, password }));
}
async function createPlan(who) {
  const rat = new ExcelJS.Workbook(); rat.addWorksheet('RAT').addRow(['State Coordinator QA']);
  const form = new FormData();
  form.set('setup', JSON.stringify({ planningYear: 2025, implementationYear: 2025, quarters: [1, 2, 3, 4], stateLodgment: '100000000', fundingSources: [] }));
  form.append('rat', new Blob([await rat.xlsx.writeBuffer()]), 'rat.xlsx');
  const id = ok(await api(who, '/api/plans', form), 201).plan.id;
  await db.query('UPDATE action_plans SET debate_allocation=0 WHERE id=$1', [id]);
  return id;
}

await db.connect();
const savedDefaults = (await db.query('SELECT * FROM ubec_default_officers')).rows;
await db.query('DELETE FROM ubec_default_officers');
try {
  settings = (await db.query("SELECT beap_chair_submission_mode, ubec_submission_mode, full_allocation_required, eccde_share_required FROM state_workflow_settings WHERE state_code='GLOBAL'")).rows[0];
  assert.ok(settings, 'The GLOBAL workflow settings row is missing.');
  await db.query("UPDATE state_workflow_settings SET beap_chair_submission_mode='individual_components', ubec_submission_mode='reviewed_components', full_allocation_required=FALSE, eccde_share_required=FALSE WHERE state_code='GLOBAL'");

  // The DB keeps the coordinated state exactly on State Coordinators.
  await assert.rejects(db.query("INSERT INTO users(email,full_name,role,state_code,password_hash) VALUES($1,'QA','UBEC State Coordinator','UBEC','x')", [`none.${marker}@coordinator.test`.toLowerCase()]), /users_coordinator_state_check/);
  await assert.rejects(db.query("INSERT INTO users(email,full_name,role,state_code,password_hash,coordinator_state) VALUES($1,'QA','UBEC Executive Secretary','UBEC','x','KN')", [`es.${marker}@coordinator.test`.toLowerCase()]), /users_coordinator_state_check/);

  await user('desA', 'Data Entry Staff', ['academic']); await user('dirA', 'Director', ['academic']);
  await user('chair', 'Director', ['physical'], marker, { chair: true }); await user('ec', 'Executive Chairman', []);
  await user('ecB', 'Executive Chairman', [], states[1]);
  await user('ubecChair', 'UBEC BEAP Chair', [], 'UBEC'); await user('dacs', 'UBEC Director', ['academic'], 'UBEC'); await user('academic', 'UBEC Assessment Officer', ['academic'], 'UBEC');
  await user('coordA', 'UBEC State Coordinator', [], 'UBEC', { coordinates: states[0] });
  await user('coordB', 'UBEC State Coordinator', [], 'UBEC', { coordinates: states[1] });
  await user('coordA2', 'UBEC State Coordinator', [], 'UBEC', { coordinates: states[0] }); // several per state

  // Plan A goes to UBEC through the state chain; plan B gets a round with the same snapshot.
  const planA = await createPlan('ec'), planB = await createPlan('ecB');
  const q = `?plan=${planA}`, path = `/api/ubec/review${q}`, statePath = `/api/plans/review${q}`, sports = `/api/sports${q}`;
  const school = (await db.query("INSERT INTO schools(name,lga,level,location,state_code) VALUES($1,'QA','Primary','Urban',$1) RETURNING id", [marker])).rows[0].id;
  const lineId = ok(await api('desA', sports, { entity: 'budget', action: 'create', targetGroup: 'Schools', strategy: 'Request for quotation', section: 'equipment', activityType: 'Football', description: 'QA equipment', quantity: 5, unitCost: 100 }), 201).id;
  ok(await api('desA', sports, { entity: 'allocation', action: 'create', lineId, schoolId: school, quantity: 5 }), 201);
  const stateStep = async (who, action) => ok(await api(who, statePath, { action, pillar: 'sports', version: ok(await api('ec', statePath)).plan.version, comment: '' }));
  await stateStep('desA', 'submit'); await stateStep('dirA', 'endorse'); await stateStep('chair', 'forward');
  await signForUbec(db, planA);
  const act = async (who, action, extra = {}, plan = planA) => { const p = `/api/ubec/review?plan=${plan}`; const current = ok(await api('ubecChair', p)); return api(who, p, { action, version: current.plan.version, roundId: current.round.id, ...extra }); };
  ok(await api('ec', path, { action: 'submit', version: ok(await api('ec', path)).plan.version, comment: '' }));
  await db.query("INSERT INTO ubec_rounds(plan_id,number,state_submission,snapshot,status,submitted_by,submitted_at) SELECT $1,1,1,snapshot,'received',$2,NOW() FROM ubec_rounds WHERE plan_id=$3", [planB, ids.ecB, planA]);

  // Own state: every round and component, before release too; read-only abilities.
  const seen = ok(await api('coordA', path));
  assert.equal(seen.round.status, 'received'); assert.equal(seen.round.snapshot.sports.length, 1);
  assert.equal(seen.flow.abilities.release, false); assert.deepEqual(seen.flow.abilities.assign, []); assert.deepEqual(seen.flow.abilities.comment, []);
  assert.equal(seen.user.coordinatorState, states[0]);
  assert.equal(ok(await api('coordA2', path)).round.snapshot.sports.length, 1, 'several coordinators per state');
  // Other states: nothing.
  assert.equal((await api('coordA', `/api/ubec/review?plan=${planB}`)).status, 404, 'another state’s plan is hidden');
  assert.equal((await api('coordB', path)).status, 404);
  assert.equal(ok(await api('coordB', `/api/ubec/review?plan=${planB}`)).round.snapshot.sports.length, 1);
  const dashboard = ok(await api('coordA', '/api/ubec/dashboard'));
  assert.ok(dashboard.items.some(i => i.planId === planA), 'own state’s plan on the dashboard');
  assert.ok(dashboard.items.every(i => i.stateCode === states[0]), 'only own state on the dashboard');
  assert.equal(dashboard.items.find(i => i.planId === planA).budget, 500);
  assert.equal((await api('coordA', `/api/ubec/comments?plan=${planB}`)).status, 404);

  // Every write is refused.
  assert.equal((await act('coordA', 'release', { comment: 'x' })).status, 403);
  ok(await act('ubecChair', 'release', { comment: 'Released for assessment.' }));
  const roundId = ok(await api('coordA', path)).round.id;
  assert.equal((await api('coordA', `/api/ubec/components${q}`, { action: 'assign_officers', roundId, pillar: 'sports', officerIds: [ids.academic], comment: 'x' })).status, 403);
  assert.equal((await api('coordA', `/api/ubec/components${q}`, { action: 'observations_done', roundId, pillar: 'sports' })).status, 403);
  assert.equal((await api('coordA', `/api/ubec/decisions${q}`, { roundId, pillar: 'sports', rowRef: String(lineId), decision: 'accept', note: '' }, 'PUT')).status, 403);
  assert.equal((await api('coordA', `/api/ubec/comments${q}`, { sheet: 'sports', rowRef: String(lineId), columnId: 'amount', body: 'Coordinator note' })).status, 403);
  for (const action of ['approve', 'return']) assert.equal((await act('coordA', action, { comment: 'x' })).status, 403);
  assert.equal((await api('coordA', '/api/ubec/officers')).status, 403);
  assert.equal((await api('coordA', '/api/ubec/rat-tools')).status, 403);
  // Comments are readable (and the abilities say read-only).
  ok(await api('ubecChair', `/api/ubec/comments${q}`, { sheet: 'sports', rowRef: String(lineId), columnId: 'amount', body: 'Check the unit cost' }), 201);
  const comments = ok(await api('coordA', `/api/ubec/comments${q}`));
  assert.ok(JSON.stringify(comments).includes('Check the unit cost'), 'the coordinator reads UBEC comments');
  assert.ok(Object.values(comments.abilities ?? {}).every(a => !a.start && !a.reply), 'no comment writes');
  console.log('PASS: State Coordinator reads own state’s rounds, dashboard and comments; other states 404; every write 403');
} finally {
  for (const r of savedDefaults) await db.query('INSERT INTO ubec_default_officers(pillar,officer_id,updated_by_name,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [r.pillar, r.officer_id, r.updated_by_name, r.updated_at]).catch(() => undefined);
  if (settings) await db.query("UPDATE state_workflow_settings SET beap_chair_submission_mode=$1, ubec_submission_mode=$2, full_allocation_required=$3, eccde_share_required=$4 WHERE state_code='GLOBAL'", [settings.beap_chair_submission_mode, settings.ubec_submission_mode, settings.full_allocation_required, settings.eccde_share_required]);
  const plans = 'SELECT id FROM action_plans WHERE state_code = ANY($1::text[])';
  await db.query(`DELETE FROM plan_comments WHERE plan_id IN (${plans})`, [states]);
  await db.query(`DELETE FROM plan_notifications WHERE plan_id IN (${plans})`, [states]);
  await db.query(`DELETE FROM ubec_events WHERE plan_id IN (${plans})`, [states]);
  await db.query(`DELETE FROM ubec_assignments WHERE round_id IN (SELECT id FROM ubec_rounds WHERE plan_id IN (${plans}))`, [states]);
  for (const table of ['ubec_rounds', 'plan_review_events', 'plan_submissions', 'plan_pillar_reviews', 'activity_plan_lines']) await db.query(`DELETE FROM ${table} WHERE plan_id IN (${plans})`, [states]);
  await db.query('DELETE FROM sports_allocations WHERE line_id IN (SELECT id FROM sports_budget_lines WHERE state_code=ANY($1::text[]))', [states]);
  await db.query(`DELETE FROM tlm_distribution WHERE plan_id IN (${plans})`, [states]);
  for (const table of ['sports_budget_lines', 'action_plans', 'schools']) await db.query(`DELETE FROM ${table} WHERE state_code=ANY($1::text[])`, [states]);
  const userIds = Object.values(ids);
  if (userIds.length) {
    await db.query('DELETE FROM plan_notifications WHERE user_id=ANY($1::int[])', [userIds]);
    await db.query('DELETE FROM sessions WHERE user_id=ANY($1::int[])', [userIds]);
    await db.query('DELETE FROM user_departments WHERE user_id=ANY($1::int[])', [userIds]);
    await db.query('DELETE FROM users WHERE id=ANY($1::int[])', [userIds]);
  }
  await db.end();
}
