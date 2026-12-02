// Component-specific and plan-wide other funding (UBEC04/05/06, migration 041) and plan detail edits (UBEC33).
// Usage: node scripts/test-funding-sources.mjs [baseUrl]   (needs DATABASE_URL; local only; cleans up)
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { hashSync } from 'bcryptjs';
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

// The project's envelope rules (lib/funding-policy.ts), run without a server.
const requireModule = createRequire(import.meta.url);
function load(path) {
  const loaded = { exports: {} };
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', code)(id => id.startsWith('.') ? load(resolve(dirname(path), id.endsWith('.ts') ? id : `${id}.ts`)) : requireModule(id), loaded, loaded.exports);
  return loaded.exports;
}
const { componentEnvelope, allocatedAmount, defaultAllocation, fundingComponentIds, sharedEnvelope } = load(resolve('lib/funding-policy.ts'));
const { rescaleSplits } = load(resolve('lib/budget-pairs.ts'));

const base = process.argv[2] ?? process.env.TEST_BASE_URL ?? process.env.UBEC_TEST_URL ?? 'http://localhost:5173';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname));
const db = new Client({ connectionString: process.env.DATABASE_URL });
const state = `FS${Date.now()}`, password = crypto.randomUUID(), cookies = {}, ids = [];
const step = name => console.log(`- ${name}`);
async function api(who, path, body, method = body ? 'POST' : 'GET', origin = base) {
  const headers = { Cookie: cookies[who] || '' };
  if (origin) headers.Origin = origin;
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers, ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}) });
  return { status: r.status, data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const setup = { planningYear: 2023, implementationYear: 2023, quarters: [1, 2], stateLodgment: '10000', fundingSources: [{ component: 'sbmc', funder: 'World Bank', amount: '3000' }] };
const workbook = new ExcelJS.Workbook(); workbook.addWorksheet('RAT').addRow(['Funding sources QA']);
const ratFile = new Blob([await workbook.xlsx.writeBuffer()]);
function create(who, input) { const form = new FormData(); form.set('setup', JSON.stringify(input)); form.append('rat', ratFile, 'rat.xlsx'); return api(who, '/api/plans', form); }
const line = { workstream: 'sbmc', entity: 'line', action: 'create', activity: 0, description: 'Community planning session', rationale: 'Improve participation', implementationApproach: 'Workshops', quantity: 1, unitCost: 0, strategy: 'NCB', targetGroup: 'Community level', equipment: '' };
const kobo = v => Math.round(Number(v) * 100);

await db.connect();
try {
  for (const [who, role, department] of [['chair', 'Executive Chairman', null], ['director', 'Director', 'social'], ['social', 'Data Entry Staff', 'social'], ['prs', 'Data Entry Staff', 'planning']]) {
    const email = `${who}.${state.toLowerCase()}@test.local`;
    ids.push((await db.query('INSERT INTO users(full_name,email,role,department,state_code,password_hash) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [`QA ${who}`, email, role, department, state, hashSync(password, 4)])).rows[0].id);
    if (department) await db.query('INSERT INTO user_departments(user_id,department) VALUES($1,$2)', [ids.at(-1), department]);
    const r = await api(who, '/api/auth/login', { email, password }); ok(r); cookies[who] = r.cookie;
  }
  const policy = (await db.query('SELECT allocation FROM funding_policies ORDER BY id DESC LIMIT 1')).rows[0].allocation;
  const sbmcShare = kobo('20000') * policy.shares.sbmc / 10000; // base envelope = 10000 × 2

  step('creation validates sources and rejects spread other funding');
  for (const change of [{ fundingSources: [{ component: 'sbmc', funder: '', amount: '5' }] }, { fundingSources: [{ component: 'sbmc', funder: 'X', amount: '0' }] }, { fundingSources: [{ component: 'roads', funder: 'X', amount: '5' }] }, { otherFunding: '5' }, { stateLodgment: '0', fundingSources: [] }])
    ok(await create('chair', { ...setup, ...change }), 400);
  ok(await create('chair', { ...setup, stateLodgment: '0' }), 201); // a source alone is enough funding
  await db.query('DELETE FROM action_plans WHERE state_code=$1', [state]);
  const created = ok(await create('chair', { ...setup, otherFunding: '0' }), 201).plan;
  assert.equal(created.fundingTotal, '23000.00'); assert.equal(created.otherFunding, '0.00');
  assert.deepEqual(created.fundingSources.map(s => [s.component, s.funder, s.amount]), [['sbmc', 'World Bank', '3000.00']]);

  step('the SBMC ceiling is its policy share plus its own source; other components are unaffected');
  const url = `/api/activities?plan=${created.id}&workstream=sbmc`;
  const ceiling = sbmcShare + kobo('3000');
  ok(await api('social', url, { ...line, unitCost: (ceiling + 1) / 100 }), 400);
  // Timeline Q2 only, so the period edit below (Q1–Q2 → Q2–Q3) keeps every quarter a line uses (migration 050).
  ok(await api('social', url, { ...line, unitCost: (ceiling - 100) / 100, quarters: [2] }));
  const dashboard = ok(await api('chair', '/api/plans'));
  assert.equal(dashboard.plans[0].fundingSources.length, 1); assert.equal(dashboard.plans[0].fundingTotal, '23000.00');

  step('GET setup: permissions, proposed totals and reserved quarters');
  ok(await api('anonymous', `/api/plans/setup?plan=${created.id}`), 401);
  const info = ok(await api('chair', `/api/plans/setup?plan=${created.id}`));
  // Stage-gated visibility: SBMC has not been sent to the Executive Chairman, so its proposed amount is left out for them.
  assert.equal(info.canEdit, true); assert.equal(info.allowed, true); assert.ok(info.proposed.sbmc !== undefined, 'UBEC277: the Executive Chairman sees every component in real time'); assert.deepEqual(info.reserved, []);
  const staffInfo = ok(await api('social', `/api/plans/setup?plan=${created.id}`));
  assert.equal(kobo(staffInfo.proposed.sbmc), ceiling - 100);
  assert.equal(staffInfo.allowed, false); assert.equal(staffInfo.canEdit, false); assert.match(staffInfo.lockedReason, /authorised/);

  step('PATCH guards: origin, permission, version and ceilings');
  const edit = { plan: created.id, version: info.plan.version, planningYear: 2023, implementationYear: 2023, quarters: [1, 2], stateLodgment: '10000', fundingSources: setup.fundingSources };
  ok(await api('chair', '/api/plans/setup', edit, 'PATCH', null), 403);
  ok(await api('director', '/api/plans/setup', edit, 'PATCH'), 403);
  ok(await api('chair', '/api/plans/setup', { ...edit, version: edit.version + 5 }, 'PATCH'), 409);
  ok(await api('chair', '/api/plans/setup', { ...edit, implementationYear: 2022 }, 'PATCH'), 400);
  const short = await api('chair', '/api/plans/setup', { ...edit, fundingSources: [] }, 'PATCH'); ok(short, 409); assert.match(short.data.error, /SBMC would have .* already proposed/);
  // Moving the source to another component leaves SBMC short too.
  ok(await api('chair', '/api/plans/setup', { ...edit, fundingSources: [{ component: 'sports', funder: 'World Bank', amount: '3000' }] }, 'PATCH'), 409);
  assert.equal(ok(await api('chair', '/api/plans/setup', edit, 'PATCH')).changed, false);

  step('PATCH saves period, contribution and sources, renames the plan and records history');
  const other = ok(await create('chair', { ...setup, quarters: [4], fundingSources: [] }), 201).plan;
  ok(await api('chair', '/api/plans/setup', { ...edit, quarters: [3, 4] }, 'PATCH'), 409);
  const saved = ok(await api('chair', '/api/plans/setup', { ...edit, planningYear: 2024, implementationYear: 2025, quarters: [2, 3], stateLodgment: '12000', fundingSources: [...setup.fundingSources, { component: 'tlm', funder: 'UNICEF', amount: '500.50' }] }, 'PATCH'));
  assert.equal(saved.changed, true); assert.equal(saved.plan.startYear, 2024); assert.equal(saved.plan.implementationYear, 2025); assert.deepEqual(saved.plan.fundingQuarters, [2, 3]);
  assert.match(saved.plan.beapName, /-2024-Q2.*Q3-BEAP$/); assert.equal(saved.plan.fundingTotal, '27500.50'); assert.equal(saved.plan.fundingSources.length, 2);
  assert.deepEqual((await db.query('SELECT planning_year,quarter FROM plan_quarters WHERE plan_id=$1 ORDER BY quarter', [created.id])).rows, [{ planning_year: 2024, quarter: 2 }, { planning_year: 2024, quarter: 3 }]);
  const review = ok(await api('chair', `/api/plans/review?plan=${created.id}`));
  const event = review.events.find(e => e.action === 'edit'); assert.ok(event); assert.match(event.comment, /funding year 2023 → 2024/); assert.match(event.comment, /UNICEF/);
  assert.equal(review.snapshot.setup.fundingSources.length, 2);
  // The freed 2023 quarters are available again.
  ok(await create('chair', { ...setup, fundingSources: [] }), 201);

  step('plan-wide sources ("all") join the shared envelope and raise every component by its policy share');
  const withoutWide = { stateLodgment: '10000.00', otherFunding: '0.00', fundingSources: [{ component: 'sbmc', funder: 'World Bank', amount: '1000.00' }] };
  const withWide = { ...withoutWide, fundingSources: [{ component: 'all', funder: 'European Union', amount: '5000.00' }, ...withoutWide.fundingSources] };
  assert.equal(sharedEnvelope(withWide), '25000.00');
  for (const component of fundingComponentIds) {
    const raised = kobo(componentEnvelope(withWide, component)) - kobo(componentEnvelope(withoutWide, component));
    const expected = component === 'tlm' || component === 'infrastructure'
      ? kobo(componentEnvelope({ stateLodgment: '2500.00', otherFunding: '0.00' }, component)) // the 5000 shared like a ₦2,500 contribution (×2)
      : kobo(allocatedAmount('5000.00', defaultAllocation.shares[component]));
    assert.ok(Math.abs(raised - expected) <= 1, `${component} raised by ${raised}, expected ${expected}`);
  }
  for (const change of [[{ component: 'all', funder: '', amount: '5' }], [{ component: 'all', funder: 'EU', amount: '0' }], [{ component: 'everything', funder: 'EU', amount: '5' }]])
    ok(await create('chair', { ...setup, planningYear: 2026, implementationYear: 2026, quarters: [1], fundingSources: change }), 400);
  const wide = ok(await create('chair', { ...setup, planningYear: 2026, implementationYear: 2026, quarters: [1], fundingSources: withWide.fundingSources.map(({ component, funder, amount }) => ({ component, funder, amount: String(Number(amount)) })) }), 201).plan;
  assert.equal(wide.fundingTotal, '26000.00');
  assert.deepEqual(wide.fundingSources.map(s => s.component), ['all', 'sbmc']);
  assert.equal(ok(await api('chair', '/api/plans')).plans.find(p => p.id === wide.id).fundingTotal, '26000.00');
  // Planning gets 2% of ₦25,000 (₦500) instead of 2% of ₦20,000; SBMC gets its share of ₦25,000 plus its own ₦1,000.
  const planningShare = kobo('25000') * policy.shares.planning / 10000, wideSbmc = kobo('25000') * policy.shares.sbmc / 10000 + kobo('1000');
  const prsUrl = `/api/activities?plan=${wide.id}&workstream=planning`, planningLine = { workstream: 'planning', entity: 'line', action: 'create', activity: 2, description: 'SMTBESP', quantity: 1, strategy: 'NCB', targetGroup: 'State level' };
  assert.match(ok(await api('prs', prsUrl, { ...planningLine, unitCost: (planningShare + 1) / 100 }), 400).error, /exceeded the Planning, EMIS & Data Platform allocation/);
  ok(await api('prs', prsUrl, { ...planningLine, unitCost: planningShare / 100 }));
  ok(await api('social', `/api/activities?plan=${wide.id}&workstream=sbmc`, { ...line, unitCost: (wideSbmc + 1) / 100 }), 400);
  ok(await api('social', `/api/activities?plan=${wide.id}&workstream=sbmc`, { ...line, unitCost: (wideSbmc - 100) / 100 }));

  step('editing or removing a plan-wide source is refused when a component would drop below its lines');
  const wideInfo = ok(await api('chair', `/api/plans/setup?plan=${wide.id}`));
  const wideEdit = { plan: wide.id, version: wideInfo.plan.version, planningYear: 2026, implementationYear: 2026, quarters: [1], stateLodgment: '10000', fundingSources: wideInfo.plan.fundingSources.map(({ component, funder, amount }) => ({ component, funder, amount })) };
  const removed = await api('chair', '/api/plans/setup', { ...wideEdit, fundingSources: wideEdit.fundingSources.filter(s => s.component !== 'all') }, 'PATCH'); ok(removed, 409);
  assert.match(removed.data.error, /would have .* already proposed/);
  ok(await api('chair', '/api/plans/setup', { ...wideEdit, fundingSources: wideEdit.fundingSources.map(s => s.component === 'all' ? { ...s, amount: '4000' } : s) }, 'PATCH'), 409);
  // Moving it to one component leaves the others short too.
  ok(await api('chair', '/api/plans/setup', { ...wideEdit, fundingSources: wideEdit.fundingSources.map(s => s.component === 'all' ? { ...s, component: 'sbmc' } : s) }, 'PATCH'), 409);
  const raised = ok(await api('chair', '/api/plans/setup', { ...wideEdit, fundingSources: wideEdit.fundingSources.map(s => s.component === 'all' ? { ...s, amount: '6000' } : s) }, 'PATCH'));
  assert.equal(raised.plan.fundingTotal, '27000.00');
  const wideReview = ok(await api('chair', `/api/plans/review?plan=${wide.id}`));
  assert.match(wideReview.events.find(e => e.action === 'edit').comment, /All components · European Union · ₦6,000\.0000/);
  assert.equal(wideReview.snapshot.setup.fundingSources.find(s => s.component === 'all').amount, '6000.00');

  step('locked while the plan is with UBEC');
  await db.query("UPDATE action_plans SET status='ubec_review' WHERE id=$1", [created.id]);
  const locked = ok(await api('chair', `/api/plans/setup?plan=${created.id}`)); assert.equal(locked.canEdit, false); assert.match(locked.lockedReason, /with UBEC/);
  const blocked = await api('chair', '/api/plans/setup', { ...edit, version: locked.plan.version, planningYear: 2024, implementationYear: 2025, quarters: [2, 3], stateLodgment: '1' }, 'PATCH'); ok(blocked, 409); assert.match(blocked.data.error, /with UBEC/);
  assert.ok(other.id);
  console.log('PASS: component and plan-wide funding sources, ceilings, plan detail edits, history and locks.');

  step('UBEC228 (unit): a changed shared budget keeps each split percentage, rounded to the kobo');
  {
    const before = { stateLodgment: '10000.00', otherFunding: '0.00', ictAllocation: '709.00', tlmAllocation: '6000.00', infrastructureTlmMode: 'split', fundingSources: [] };
    const after = rescaleSplits(before, { ...before, stateLodgment: '5000.00' }, {});
    // Teachers 5% of ₦20,000 = ₦1,000 → ₦500: ICT 70.9% = ₦354.50; pool 75% of ₦20,000 = ₦15,000 → ₦7,500: TLM 40% = ₦3,000.
    assert.equal(after.plan.ictAllocation, '354.50'); assert.equal(after.plan.tlmAllocation, '3000.00'); assert.deepEqual(after.problems, []);
    assert.equal(after.rescaled[0].percent, '70.9%');
    const odd = rescaleSplits({ ...before, ictAllocation: '333.33' }, { ...before, ictAllocation: '333.33', stateLodgment: '7000.00' }, {});
    assert.equal(odd.plan.ictAllocation, '233.33'); // 333.33 × 700/1000 = 233.331
    const shared = rescaleSplits({ ...before, infrastructureTlmMode: 'shared_pool' }, { ...before, infrastructureTlmMode: 'shared_pool', stateLodgment: '5000.00' }, {});
    assert.equal(shared.plan.tlmAllocation, '6000.00'); assert.equal(shared.rescaled.length, 1);
    const blocked = rescaleSplits(before, { ...before, stateLodgment: '5000.00' }, { ict: '400.00', infrastructure: '4600.00' });
    assert.equal(blocked.problems.length, 2); assert.match(blocked.problems[0], /leaves ICT ₦354\.5000, but its lines already propose ₦400\.0000: ₦45\.5000 short/); assert.match(blocked.problems[1], /Infrastructure .*packages/);
    assert.equal(rescaleSplits(before, { ...before, stateLodgment: '20000.00' }, { ict: '700.00' }).problems.length, 0); // raising never blocks
  }

  step('UBEC228 (API): lowering the funding rescales the ICT allocation instead of refusing, and records it');
  {
    const plan = (await db.query('SELECT version FROM action_plans WHERE id=$1', [wide.id])).rows[0];
    // ICT keeps 70.9% of the Teacher Development & ICT budget (the policy's share of ₦25,000).
    const envelope = { ...ok(await api('chair', `/api/plans/setup?plan=${wide.id}`)).plan, ictAllocation: null };
    const sources = envelope.fundingSources.map(({ component, funder, amount }) => ({ component, funder, amount }));
    const ictBefore = (Math.round(kobo(componentEnvelope(envelope, 'teachers')) * 0.709) / 100).toFixed(2);
    await db.query('UPDATE action_plans SET ict_allocation=$2 WHERE id=$1', [wide.id, ictBefore]);
    const expected = rescaleSplits({ ...envelope, ictAllocation: ictBefore }, { ...envelope, ictAllocation: ictBefore, stateLodgment: '5000.00' }, {}).rescaled[0];
    const wideEdit = { plan: wide.id, version: plan.version, planningYear: 2026, implementationYear: 2026, quarters: [1], stateLodgment: '5000', fundingSources: sources };
    // The SBMC and Planning lines would fall short: give them room first.
    await db.query('UPDATE activity_plan_lines SET unit_cost=1 WHERE plan_id=$1', [wide.id]);
    // An ICT line ₦100 above the rescaled ICT part is refused with the amount short.
    await db.query("INSERT INTO activity_plan_lines(plan_id,workstream,activity,description,quantity,unit_cost,strategy,target_group) VALUES($1,'ict',1,'Laptops',1,$2,'NCB','Schools')", [wide.id, (Number(expected.after) + 100).toFixed(2)]);
    const fmt = v => `₦${Number(v).toLocaleString('en-US', { minimumFractionDigits: 4 })}`.replace(/\./g, '\\.');
    const refused = await api('chair', '/api/plans/setup', wideEdit, 'PATCH'); ok(refused, 409);
    assert.match(refused.data.error, new RegExp(`leaves ICT ${fmt(expected.after)}, but its lines already propose ${fmt(Number(expected.after) + 100)}: ₦100\\.0000 short`));
    await db.query("DELETE FROM activity_plan_lines WHERE plan_id=$1 AND workstream='ict'", [wide.id]);
    const saved = ok(await api('chair', '/api/plans/setup', wideEdit, 'PATCH'));
    assert.equal(saved.plan.ictAllocation, expected.after);
    const history = ok(await api('chair', `/api/plans/review?plan=${wide.id}`)).events.find(e => e.action === 'edit');
    assert.match(history.comment, new RegExp(`ICT keeps 70\\.9% of the Teacher Development & ICT budget: ${fmt(ictBefore)} → ${fmt(expected.after)}`));
  }
} finally {
  const plans = (await db.query('SELECT id FROM action_plans WHERE state_code=$1', [state])).rows.map(r => r.id);
  for (const table of ['plan_notifications', 'plan_review_events', 'plan_submissions', 'plan_pillar_reviews', 'activity_plan_lines']) await db.query(`DELETE FROM ${table} WHERE plan_id=ANY($1::int[])`, [plans]);
  await db.query('DELETE FROM action_plans WHERE id=ANY($1::int[])', [plans]);
  await db.query('DELETE FROM sessions WHERE user_id=ANY($1::int[])', [ids]);
  await db.query('DELETE FROM users WHERE id=ANY($1::int[])', [ids]);
  await db.end(); console.log('Removed funding source test records.');
}
