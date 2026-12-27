// Pure logic. No DOM, no storage. "today" is always passed in as 'YYYY-MM-DD'.
export const VERSION = 1;
export const SOON_DAYS = 14;
export const MAX_NUMBER = 99999;
export const MAX_NAME = 100;
export const MAX_BYTES = 2_000_000;
const MAX_PRODUCTS = 5000;
const MAX_BATCHES = 20000;

export const emptyState = () => ({ version: VERSION, products: [], batches: [] });

export class FieldError extends Error {
  constructor(field, message) {
    super(message);
    this.field = field;
  }
}

// ---- dates (local calendar days) ----
const pad = (n) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Date.UTC is used only as a calendar day counter, so daylight saving cannot shift the result.
const dayNumber = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);
export const addDays = (s, n) => new Date((dayNumber(s) + n) * 86_400_000).toISOString().slice(0, 10);

export function isDate(s) {
  return typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) && addDays(s, 0) === s;
}

export function expiryStatus(expiry, today) {
  if (!expiry) return { kind: 'none', days: null, label: 'No expiry date' };
  const days = daysBetween(today, expiry);
  if (days < 0) return { kind: 'expired', days, label: 'Expired' };
  if (days === 0) return { kind: 'today', days, label: 'Expires today' };
  if (days <= SOON_DAYS) return { kind: 'soon', days, label: `Expires in ${days} ${days === 1 ? 'day' : 'days'}` };
  return { kind: 'later', days, label: null };
}

// ---- barcodes ----
export function checkDigit(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}
const validCheck = (code) => checkDigit(code.slice(0, -1)) === code.at(-1);

function expandUpcE(code) {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [s, a, b, c, d, e, f, check] = code;
  let body;
  if (f <= '2') body = `${a}${b}${f}0000${c}${d}${e}`;
  else if (f === '3') body = `${a}${b}${c}00000${d}${e}`;
  else if (f === '4') body = `${a}${b}${c}${d}00000${e}`;
  else body = `${a}${b}${c}${d}${e}0000${f}`;
  return s + body + check;
}

// One key per product: UPC-A and UPC-E become the 13 digit EAN-13 form. Returns null if invalid.
export function normalizeBarcode(raw) {
  const code = String(raw).trim();
  if (!/^\d+$/.test(code)) return null;
  if (code.length === 8) {
    const upcA = expandUpcE(code); // tried first, so typed and scanned codes get the same key
    if (upcA && validCheck(upcA)) return `0${upcA}`;
    return validCheck(code) ? code : null;
  }
  if (code.length === 12) return validCheck(code) ? `0${code}` : null;
  if (code.length === 13) return validCheck(code) ? code : null;
  return null;
}

// ---- input ----
const whole = (s) => (/^\d{1,5}$/.test(s) ? Number(s) : null);
const sameName = (a, b) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
export const findByBarcode = (state, code) => (code ? state.products.find((p) => p.barcode === code) : undefined);
export const findByName = (state, name) => state.products.find((p) => sameName(p.name, name));

export function parseTarget(raw) {
  const text = String(raw).trim();
  if (text === '') return 0;
  const n = whole(text);
  if (n === null) throw new FieldError('target', `Type a whole number from 0 to ${MAX_NUMBER}, or leave it empty.`);
  return n;
}

// Takes raw form strings. Returns { errors, value }.
export function parseItem({ name = '', barcode = '', quantity = '', expiry = '', target = '' }) {
  const errors = [];
  const value = { name: name.trim().replace(/\s+/g, ' '), barcode: null, quantity: whole(quantity.trim()), expiry: expiry || null, target: null };
  if (!value.name) errors.push({ field: 'name', message: 'Type a name for the item.' });
  else if (value.name.length > MAX_NAME) errors.push({ field: 'name', message: `Use ${MAX_NAME} letters or fewer.` });
  if (barcode.trim()) {
    value.barcode = normalizeBarcode(barcode.replace(/\s/g, ''));
    if (!value.barcode) {
      errors.push({ field: 'barcode', message: 'That barcode is not right. Use digits only (8, 12 or 13 of them) and check each one, or leave it empty.' });
    }
  }
  if (!value.quantity) errors.push({ field: 'quantity', message: `Type a whole number from 1 to ${MAX_NUMBER}.` });
  if (value.expiry && !isDate(value.expiry)) errors.push({ field: 'expiry', message: 'Pick a real date between 2000 and 2099, or leave it empty.' });
  if (String(target).trim()) {
    try { value.target = parseTarget(target); } catch (e) { errors.push({ field: e.field, message: e.message }); }
  }
  return { errors, value };
}

// ---- changes (these edit the state given to them) ----
export function addItem(state, item, newId) {
  let product = findByBarcode(state, item.barcode);
  if (product && !sameName(product.name, item.name)) {
    throw new FieldError('name', `This barcode is already saved as “${product.name}”. Use that name, or clear the barcode.`);
  }
  if (!product) {
    product = findByName(state, item.name);
    if (product && item.barcode && product.barcode && product.barcode !== item.barcode) {
      throw new FieldError('name', `“${product.name}” already has a different barcode. Give this one a different name, for example add the size.`);
    }
  }
  if (!product) {
    product = { id: newId(), name: item.name, target: 0 };
    state.products.push(product);
  }
  if (item.barcode) product.barcode = item.barcode;
  if (item.target !== null) product.target = item.target;

  const batch = state.batches.find((b) => b.productId === product.id && b.expiry === item.expiry);
  if (batch) {
    if (batch.quantity + item.quantity > MAX_NUMBER) throw new FieldError('quantity', `That would make more than ${MAX_NUMBER}.`);
    batch.quantity += item.quantity;
  } else {
    state.batches.push({ id: newId(), productId: product.id, quantity: item.quantity, expiry: item.expiry });
  }
  return product;
}

const must = (thing, message = 'That item is no longer there. It may have been changed in another tab.') => {
  if (!thing) throw new Error(message);
  return thing;
};

export function removeBatch(state, id) {
  const batch = must(state.batches.find((b) => b.id === id));
  state.batches = state.batches.filter((b) => b !== batch);
  return batch;
}

// Returns the removed batch when the count reaches zero, otherwise null.
export function changeQuantity(state, id, by) {
  const batch = must(state.batches.find((b) => b.id === id));
  const next = batch.quantity + by;
  if (next > MAX_NUMBER) throw new Error(`The most you can have is ${MAX_NUMBER}.`);
  if (next < 1) return removeBatch(state, id);
  batch.quantity = next;
  return null;
}

export function restoreBatch(state, batch) {
  must(state.products.some((p) => p.id === batch.productId), 'Cannot undo: the product was deleted.');
  const same = state.batches.find((b) => b.productId === batch.productId && b.expiry === batch.expiry);
  if (same) same.quantity = Math.min(MAX_NUMBER, same.quantity + batch.quantity);
  else state.batches.push({ ...batch });
}

export function setTarget(state, productId, target) {
  must(state.products.find((p) => p.id === productId)).target = target;
}

export function deleteProduct(state, productId) {
  const product = must(state.products.find((p) => p.id === productId));
  const batches = state.batches.filter((b) => b.productId === productId);
  state.products = state.products.filter((p) => p !== product);
  state.batches = state.batches.filter((b) => b.productId !== productId);
  return { product, batches };
}

export function restoreProduct(state, { product, batches }) {
  const clash = findByName(state, product.name) || findByBarcode(state, product.barcode);
  must(!clash, `Cannot undo: “${clash?.name}” has been added since.`);
  state.products.push({ ...product });
  state.batches.push(...batches.map((b) => ({ ...b })));
}

// ---- views ----
export function stockRows(state, query = '') {
  const byId = new Map(state.products.map((p) => [p.id, p]));
  const q = query.trim().toLocaleLowerCase();
  return state.batches
    .map((batch) => ({ batch, product: byId.get(batch.productId) }))
    .filter(({ product }) => !q || product.name.toLocaleLowerCase().includes(q) || product.barcode?.includes(q))
    .sort((a, b) => (a.batch.expiry ?? '9999').localeCompare(b.batch.expiry ?? '9999') || a.product.name.localeCompare(b.product.name));
}

// Stock that has not expired. Food expiring today still counts.
export function usableStock(state, productId, today) {
  return state.batches
    .filter((b) => b.productId === productId && (!b.expiry || b.expiry >= today))
    .reduce((sum, b) => sum + b.quantity, 0);
}

export function mostNeeded(state, today) {
  return state.products
    .map((product) => {
      const have = usableStock(state, product.id, today);
      return { product, have, target: product.target, need: product.target - have };
    })
    .filter((row) => row.target > 0 && row.need > 0)
    .sort((a, b) => b.need / b.target - a.need / a.target || b.need - a.need || a.product.name.localeCompare(b.product.name));
}

const csvCell = (value) => {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheets running it as a formula
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function toCsv(rows) {
  const table = [['Item', 'Have', 'Keep in stock', 'Need'], ...rows.map((r) => [r.product.name, r.have, r.target, r.need])];
  return `\uFEFF${table.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// ---- saved data and backups ----
// Throws with a plain message unless the text is a complete, correct inventory.
export function parseData(text) {
  const bad = (why) => { throw new Error(why); };
  if (new TextEncoder().encode(text).length > MAX_BYTES) bad('The file is too big.');
  let data;
  try { data = JSON.parse(text); } catch { bad('The file is not readable JSON.'); }
  const only = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k));
  const int = (n, min) => Number.isInteger(n) && n >= min && n <= MAX_NUMBER;
  const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(s);

  if (!only(data, ['version', 'products', 'batches'])) bad('This is not a food bank backup.');
  if (data.version !== VERSION) bad('This file is from a different version of the app.');
  if (!Array.isArray(data.products) || !Array.isArray(data.batches)) bad('The list of products or batches is missing.');
  if (data.products.length > MAX_PRODUCTS || data.batches.length > MAX_BATCHES) bad('There are too many entries.');

  const ids = new Set();
  const names = new Set();
  const codes = new Set();
  const productIds = new Set();
  for (const p of data.products) {
    if (!only(p, ['id', 'name', 'barcode', 'target']) || !isId(p.id) || ids.has(p.id)) bad('A product has a bad or repeated id or unknown fields.');
    if (typeof p.name !== 'string' || !p.name || p.name !== p.name.trim() || p.name.length > MAX_NAME) bad('A product has a bad name.');
    if (names.has(p.name.toLocaleLowerCase())) bad(`Two products are both called “${p.name}”.`);
    if (p.barcode !== undefined && (normalizeBarcode(p.barcode) !== p.barcode || codes.has(p.barcode))) bad(`“${p.name}” has a bad or repeated barcode.`);
    if (!int(p.target, 0)) bad(`“${p.name}” has a bad target number.`);
    ids.add(p.id);
    productIds.add(p.id);
    names.add(p.name.toLocaleLowerCase());
    if (p.barcode) codes.add(p.barcode);
  }
  for (const b of data.batches) {
    if (!only(b, ['id', 'productId', 'quantity', 'expiry']) || !isId(b.id) || ids.has(b.id)) bad('A batch has a bad or repeated id or unknown fields.');
    if (!productIds.has(b.productId)) bad('A batch belongs to a product that is not in the file.');
    if (!int(b.quantity, 1)) bad('A batch has a bad quantity.');
    if (b.expiry !== null && !isDate(b.expiry)) bad('A batch has a date that does not exist.');
    ids.add(b.id);
  }
  return data;
}

// Made-up items. Barcodes use the in-store range (starting 20).
export function sampleData(today, newId) {
  const state = emptyState();
  const items = [
    ['Canned beans', 14, 200, 40], ['Rice (1 kg bag)', 3, 120, 25], ['Pasta', 22, 9, 30], ['Peanut butter', 0, 0, 12],
    ['Oat cereal', 6, -3, 15], ['Canned tomatoes', 31, 400, 24], ['Shelf-stable milk', 5, 2, 20], ['Canned soup', 18, null, 0],
  ];
  items.forEach(([name, quantity, days, target], i) => {
    const body = `2000000000${String(i + 1).padStart(2, '0')}`;
    const product = { id: newId(), name, barcode: body + checkDigit(body), target };
    state.products.push(product);
    if (quantity) state.batches.push({ id: newId(), productId: product.id, quantity, expiry: days === null ? null : addDays(today, days) });
  });
  return state;
}
