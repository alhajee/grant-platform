// UBEC189/195: which items UBEC rejected are still uncorrected (unchanged) in the working plan, and which were corrected
// before resubmitting. A change to any figure, detail, school or document, or removing the item, counts as corrected;
// saving without a change (updated_at, client key) does not. Unit test, no server.
// Usage: node scripts/test-ubec-corrections.mjs
import assert from 'node:assert/strict';
import { changeNote, correctedItems, itemComparison, openRejections, rejectionProblem } from '../lib/ubec-corrections.ts';

const line = (id, extra = {}) => ({ id, activity: 0, description: `Item ${id}`, quantity: 1, unit_cost: '100.00', updated_at: '2026-10-01', documents: [], ...extra });
const snapshot = (monitoring, extra = {}) => ({ infrastructure: [], sports: [], monitoring, ...extra });
const returned = snapshot([line(1), line(2), line(3), line(4)]);
const rejected = [1, 2, 3, 4].map(id => ({ pillar: 'monitoring', rowRef: String(id) }));

// 1 untouched, 2 re-saved without a change, 3 changed, 4 removed.
const current = snapshot([line(1), line(2, { updated_at: '2026-10-28', client_key: 'x' }), line(3, { unit_cost: '90.00' })]);
assert.deepEqual(openRejections(returned, current, rejected), { monitoring: ['1', '2'] });
assert.deepEqual(correctedItems(returned, current, rejected), { monitoring: ['3'] });
// A new document counts as a correction too.
assert.deepEqual(openRejections(returned, snapshot([line(1, { documents: [{ id: 'd1', name: 'quote.pdf' }] }), line(2)]), rejected), { monitoring: ['2'] });
assert.match(rejectionProblem('Supervision & Monitoring', ['1', '2']), /^Correct the 2 items UBEC rejected in Supervision & Monitoring first: change or remove them/);
assert.equal(rejectionProblem('Sports', []), null);
// Infrastructure: a package counts as corrected when its input, total or school documents change.
const pkg = (total, docs = []) => snapshot([], { infrastructure: [{ id: -5, quantity: 1, unit_cost: String(total), school: { id: 9 }, package: { input: { lumpSum: total }, total_cost: String(total), updated_at: 'x' } }], infrastructureDocuments: docs });
const infraRejected = [{ pillar: 'infrastructure', rowRef: '-5' }];
assert.deepEqual(openRejections(pkg(1000), pkg(1000), infraRejected), { infrastructure: ['-5'] });
assert.deepEqual(openRejections(pkg(1000), pkg(1000, [{ id: 'b', kind: 'boq', schoolId: 9 }]), infraRejected), {});
assert.deepEqual(correctedItems(pkg(1000), pkg(900), infraRejected), { infrastructure: ['-5'] });
// UBEC238: rounds returned before migration 093 read '100.00', the widened working plan '100.0000': the same amount, not a correction.
assert.deepEqual(openRejections(returned, snapshot([line(1, { unit_cost: '100.0000' }), line(2), line(3), line(4)]), rejected), { monitoring: ['1', '2', '3', '4'] });
assert.deepEqual(openRejections(returned, snapshot([line(1, { unit_cost: '100.0202' })]), rejected), {}, 'a four-decimal change is a correction');
const pkgAt = amount => snapshot([], { infrastructure: [{ id: -5, quantity: 1, unit_cost: amount, school: { id: 9 }, package: { input: { lumpSum: 1000 }, total_cost: amount } }] });
assert.deepEqual(openRejections(pkgAt('1000.00'), pkgAt('1000.0000'), infraRejected), { infrastructure: ['-5'] });
// UBEC244 (migration 095): an empty price-list item on a Sports line equals its absence in an older round; a picked one is a change.
const ball = extra => snapshot([], { sports: [{ id: 7, section: 'equipment', unit_cost: '25.50', quantity: 2, ...extra }] }), sportsRejected = [{ pillar: 'sports', rowRef: '7' }];
assert.deepEqual(openRejections(ball({}), ball({ price_item_id: null }), sportsRejected), { sports: ['7'] });
assert.deepEqual(openRejections(ball({}), ball({ price_item_id: 4 }), sportsRejected), {});
// Client, 4 December 2026 (Katsina): on a resubmission an accepted item whose only change is its implementation strategy,
// or a target group filled in where there was none, keeps its acceptance; any other change, or a changed target group, does not.
const before = snapshot([line(1, { strategy: 'NCB' }), line(2, { strategy: 'NCB', target_group: '' }), line(3, { strategy: 'NCB' }), line(4, { target_group: 'Teachers' }), line(5)]);
const after = snapshot([line(1, { strategy: 'Request for quotation' }), line(2, { strategy: 'Market survey', target_group: 'Schools' }), line(3, { strategy: 'Market survey', quantity: 2 }), line(4, { target_group: 'Schools' }), line(5, { updated_at: 'later' }), line(6)]);
const compared = itemComparison(before, after, 'monitoring');
assert.deepEqual(compared.get('1'), ['implementation strategy']);
assert.deepEqual(compared.get('2'), ['implementation strategy', 'target group']);
assert.equal(compared.has('3'), false, 'a quantity change is a real change');
assert.equal(compared.has('4'), false, 'changing a target group that was already set is a real change');
assert.equal(compared.get('5'), 'same');
assert.equal(compared.has('6'), false, 'a new item is assessed');
assert.equal(changeNote(['implementation strategy']), 'implementation strategy changed');
// Infrastructure: costed items' strategies, the Furniture strategy added later, and `notCosted: false` written on a
// costed-by-default item keep the acceptance; a changed cost does not.
const wsp = (costs, extra = {}) => snapshot([], { infrastructure: [{ id: -8, quantity: 1, unit_cost: '500', school: { id: 9 }, package: { input: { kind: 'whole', packageCosts: costs, ...extra }, total_cost: '500' } }] });
assert.deepEqual(itemComparison(wsp({ toilet: { cost: 500, strategy: 'Request for quotation' } }), wsp({ toilet: { cost: 500, strategy: 'NCB', notCosted: false } }, { furnitureStrategy: 'Request for quotation' }), 'infrastructure').get('-8'), ['implementation strategy']);
assert.equal(itemComparison(wsp({ toilet: { cost: 500 } }), wsp({ toilet: { cost: 500, notCosted: false } }), 'infrastructure').get('-8'), 'same');
assert.equal(itemComparison(wsp({ handwashing: { cost: 0 } }), wsp({ handwashing: { cost: 0, notCosted: false } }), 'infrastructure').has('-8'), false, 'Handwashing costed now: a real change');
assert.equal(itemComparison(wsp({ toilet: { cost: 500, strategy: 'NCB' } }), wsp({ toilet: { cost: 600, strategy: 'NCB' } }), 'infrastructure').has('-8'), false);
console.log('PASS: UBEC corrections (open rejections, corrected items, infrastructure documents, money read at four decimals, Sports price-list items, strategy-only changes keep an acceptance)');
