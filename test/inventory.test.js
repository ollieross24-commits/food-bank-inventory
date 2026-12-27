process.env.TZ = 'America/Halifax'; // a zone with daylight saving
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as inv from '../inventory.js';

const TODAY = '2026-06-10';
let n = 0;
const id = () => `id-${++n}`;
const item = (over) => inv.parseItem({ name: 'Rice', quantity: '2', ...over }).value;
const add = (state, over) => inv.addItem(state, item(over), id);

test('day labels', () => {
  const label = (d) => inv.expiryStatus(d, TODAY).label;
  assert.equal(label('2026-06-09'), 'Expired');
  assert.equal(label('2026-06-10'), 'Expires today');
  assert.equal(label('2026-06-11'), 'Expires in 1 day');
  assert.equal(label('2026-06-24'), 'Expires in 14 days');
  assert.equal(label('2026-06-25'), null);
  assert.equal(label(null), 'No expiry date');
});

test('local dates and daylight saving', () => {
  assert.equal(inv.localDate(new Date(2026, 2, 7, 23, 59)), '2026-03-07');
  assert.equal(inv.daysBetween('2026-03-07', '2026-03-09'), 2);
  assert.equal(inv.daysBetween('2026-10-31', '2026-11-02'), 2);
  assert.equal(inv.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(inv.isDate('2026-02-29'), false);
  assert.equal(inv.isDate('1999-01-01'), false);
});

test('stock sorts by soonest expiry, no date last', () => {
  const s = inv.emptyState();
  add(s, { name: 'C' });
  add(s, { name: 'B', expiry: '2027-01-01' });
  add(s, { name: 'A', expiry: '2026-01-01' });
  assert.deepEqual(inv.stockRows(s).map((r) => r.product.name), ['A', 'B', 'C']);
  assert.deepEqual(inv.stockRows(s, ' b ').map((r) => r.product.name), ['B']);
});

test('same product and expiry merge; empty target keeps the old one', () => {
  const s = inv.emptyState();
  add(s, { target: '10' });
  add(s, { name: '  rICE ' });
  add(s, { expiry: '2027-01-01' });
  assert.equal(s.products.length, 1);
  assert.equal(s.products[0].target, 10);
  assert.deepEqual(s.batches.map((b) => b.quantity), [4, 2]);
  assert.throws(() => add(s, { quantity: '99999' }), /more than 99999/);
});

test('barcode matching and conflicts', () => {
  const s = inv.emptyState();
  add(s, {});
  add(s, { barcode: '036000291452' }); // attaches to the product found by name
  add(s, { barcode: '0036000291452' });
  assert.equal(s.products.length, 1);
  assert.throws(() => add(s, { name: 'Pasta', barcode: '036000291452' }), /already saved as “Rice”/);
  assert.throws(() => add(s, { barcode: '4006381333931' }), /different barcode/);
  add(s, {}); // no barcode: matched by name
  assert.equal(s.batches[0].quantity, 8);
});

test('barcode check digits and UPC/EAN forms', () => {
  assert.equal(inv.normalizeBarcode('036000291452'), '0036000291452');
  assert.equal(inv.normalizeBarcode('0036000291452'), '0036000291452');
  assert.equal(inv.normalizeBarcode('04252614'), '0042100005264'); // UPC-E
  assert.equal(inv.normalizeBarcode('042100005264'), '0042100005264');
  assert.equal(inv.normalizeBarcode('96385074'), '96385074'); // EAN-8
  assert.equal(inv.normalizeBarcode('4006381333931'), '4006381333931');
  for (const bad of ['4006381333932', '123', 'abcdefgh', '12345678901234', '']) assert.equal(inv.normalizeBarcode(bad), null);
});

test('form input rules', () => {
  const fields = (over) => inv.parseItem({ name: 'x', quantity: '1', ...over }).errors.map((e) => e.field);
  assert.deepEqual(fields({}), []);
  assert.deepEqual(fields({ name: ' ', quantity: '0', barcode: '12', expiry: '2026-13-01', target: '-1' }), ['name', 'barcode', 'quantity', 'expiry', 'target']);
  assert.deepEqual(fields({ quantity: '1.5' }), ['quantity']);
  assert.deepEqual(fields({ quantity: '100000' }), ['quantity']);
});

test('most needed: ranking and expired stock excluded', () => {
  const s = inv.emptyState();
  add(s, { name: 'Half short', quantity: '5', target: '10' });
  add(s, { name: 'Big half', quantity: '50', target: '100' });
  add(s, { name: 'All expired', quantity: '9', target: '4', expiry: '2026-06-09' });
  add(s, { name: 'Today counts', quantity: '4', target: '4', expiry: TODAY });
  add(s, { name: 'No target', quantity: '1' });
  add(s, { name: 'Apple', quantity: '5', target: '10' });
  assert.deepEqual(inv.mostNeeded(s, TODAY).map((r) => [r.product.name, r.have, r.need]), [
    ['All expired', 0, 4], ['Big half', 50, 50], ['Apple', 5, 5], ['Half short', 5, 5],
  ]);
});

test('remove, undo, delete, and zero-stock products stay', () => {
  const s = inv.emptyState();
  add(s, { quantity: '1', target: '3' });
  const gone = inv.changeQuantity(s, s.batches[0].id, -1);
  assert.equal(s.batches.length, 0);
  assert.equal(inv.mostNeeded(s, TODAY).length, 1);
  inv.restoreBatch(s, gone);
  const deleted = inv.deleteProduct(s, s.products[0].id);
  assert.deepEqual([s.products.length, s.batches.length], [0, 0]);
  add(s, {});
  assert.throws(() => inv.restoreProduct(s, deleted), /added since/);
});

test('CSV quoting and formula injection', () => {
  const rows = ['a,"b"', '=1+1', '+x', '-x', '@x', '\tx', '\rx', 'two\nlines'].map((name) => ({ product: { name }, have: 0, target: 1, need: 1 }));
  const csv = inv.toCsv(rows);
  assert.ok(csv.startsWith('\uFEFFItem,Have,Keep in stock,Need\r\n'));
  for (const part of ['"a,""b""",0,1,1', "'=1+1,", "'+x,", "'-x,", "'@x,", "'\tx,", `"'\rx",`, '"two\nlines"']) assert.ok(csv.includes(part), part);
});

test('backup validation', () => {
  const good = inv.sampleData(TODAY, id);
  assert.deepEqual(inv.parseData(JSON.stringify(good)), good);
  const breakIt = [
    (d) => { d.version = 2; }, (d) => { d.extra = 1; }, (d) => { d.products = null; },
    (d) => { d.products[1].id = d.products[0].id; }, (d) => { d.products[1].name = d.products[0].name.toUpperCase(); },
    (d) => { d.products[0].name = ''; }, (d) => { d.products[0].barcode = '123'; }, (d) => { d.products[1].barcode = d.products[0].barcode; },
    (d) => { d.products[0].target = -1; }, (d) => { d.batches[0].quantity = 0; }, (d) => { d.batches[0].quantity = '3'; },
    (d) => { d.batches[0].expiry = '2026-02-30'; }, (d) => { d.batches[0].productId = 'nobody'; }, (d) => { delete d.batches[0].expiry; },
    (d) => { d.batches[0].id = d.products[0].id; }, (d) => { d.products.push(null); },
  ];
  for (const damage of breakIt) {
    const data = structuredClone(good);
    damage(data);
    assert.throws(() => inv.parseData(JSON.stringify(data)), damage.toString());
  }
  for (const text of ['', 'nope', 'null', '[]', ' '.repeat(inv.MAX_BYTES + 1)]) assert.throws(() => inv.parseData(text));
});

test('sample data has valid made-up barcodes', () => {
  for (const p of inv.sampleData(TODAY, id).products) {
    assert.match(p.barcode, /^20/);
    assert.equal(inv.normalizeBarcode(p.barcode), p.barcode);
  }
});
