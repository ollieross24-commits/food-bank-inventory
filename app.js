import * as inv from './inventory.js';
import { cameraMessage, decodePhoto, scanWithCamera, stopCamera } from './scanner.js';

const KEY = 'food-bank-inventory';
const $ = (selector) => document.querySelector(selector);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, label, focus, onclick, className = '') => {
  const b = el('button', { type: 'button', textContent: text, className, onclick });
  b.setAttribute('aria-label', label);
  b.dataset.focus = focus;
  return b;
};

let state = inv.emptyState();
let damaged = null; // raw text of saved data we could not read; never overwritten by normal actions
let askedToPersist = false;

const today = () => inv.localDate();
const newId = () => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, '0')).join('');

function read() {
  const raw = localStorage.getItem(KEY);
  return raw === null ? inv.emptyState() : inv.parseData(raw);
}

function load() {
  try {
    state = read();
    damaged = null;
  } catch (error) {
    state = inv.emptyState();
    try { damaged = localStorage.getItem(KEY) ?? ''; } catch { damaged = ''; }
    $('#damaged-why').textContent = error.message;
  }
  $('#damaged').hidden = damaged === null;
}

function write(next) {
  const text = JSON.stringify(next);
  inv.parseData(text); // never save something we could not load again
  try {
    localStorage.setItem(KEY, text);
  } catch {
    throw new Error('NOT SAVED. This browser has no room or does not allow saving. Nothing was changed.');
  }
  state = next;
  if (!askedToPersist) {
    askedToPersist = true;
    navigator.storage?.persist?.().catch(() => {});
  }
}

// Every change starts from what is saved right now, so another open tab is never overwritten.
function commit(change) {
  if (damaged !== null) throw new Error('NOT SAVED. The saved data could not be read. See the warning at the top.');
  const next = read();
  const result = change(next);
  write(next);
  return result;
}

// ---- messages ----
let undoAction = null;
function say(message, undo = null, isError = false) {
  $('#status-text').textContent = message;
  $('#status').classList.toggle('error', isError);
  $('#status').classList.toggle('empty', !message);
  undoAction = undo;
  $('#undo').hidden = !undo;
}

// Run a change, show the result, keep the keyboard focus somewhere sensible.
function act(change, message, { undo, focus } = {}) {
  let result;
  try {
    result = commit(change);
  } catch (error) {
    load();
    render();
    say(error.message, null, true);
    return;
  }
  render(focus);
  const inverse = undo?.(result);
  say(typeof message === 'function' ? message(result) : message, inverse);
  if (inverse) $('#undo').focus();
}

$('#undo').onclick = () => {
  const action = undoAction;
  if (!action) return;
  try {
    action();
    render();
    say('Undone.');
  } catch (error) {
    load();
    render();
    say(error.message, null, true);
  }
  $('.view:not([hidden]) h2').focus();
};

// ---- views ----
function show(name) {
  cancelScan();
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== `view-${name}`;
  for (const tab of document.querySelectorAll('nav button')) {
    if (tab.dataset.view === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  $(`#view-${name} h2`).focus();
}
for (const tab of document.querySelectorAll('nav button')) tab.onclick = () => show(tab.dataset.view);

const niceDate = (s) => new Date(`${s}T12:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function stockItem({ batch, product }) {
  const status = inv.expiryStatus(batch.expiry, today());
  const name = batch.expiry ? `${product.name}, ${niceDate(batch.expiry)}` : product.name;
  const step = (by) => () => act(
    (s) => inv.changeQuantity(s, batch.id, by),
    (removed) => (removed ? `Removed ${product.name}.` : `${product.name}: ${batch.quantity + by} now.`),
    { undo: (removed) => removed && (() => commit((s) => inv.restoreBatch(s, removed))) },
  );
  return el('li', { className: `card ${status.kind}` },
    el('h3', { textContent: product.name }),
    el('p', { className: 'stamp', textContent: status.label ?? niceDate(batch.expiry) }),
    el('p', { textContent: batch.expiry && status.label ? `Date: ${niceDate(batch.expiry)}` : '' }),
    el('p', { className: 'count', textContent: `Quantity: ${batch.quantity}` }),
    el('div', { className: 'row' },
      button('− 1', `− 1, take one away: ${name}`, `minus:${batch.id}`, step(-1)),
      button('+ 1', `+ 1, add one: ${name}`, `plus:${batch.id}`, step(1)),
      button('Remove', `Remove ${name}`, `remove:${batch.id}`, () => act(
        (s) => inv.removeBatch(s, batch.id),
        `Removed ${product.name}.`,
        { undo: (removed) => () => commit((s) => inv.restoreBatch(s, removed)) },
      ), 'quiet'),
    ),
  );
}

function targetForm(product, where) {
  const id = `target-${where}-${product.id}`;
  const input = el('input', { id, type: 'text', inputMode: 'numeric', autocomplete: 'off', value: product.target || '' });
  input.dataset.focus = id;
  const error = el('p', { id: `${id}-error`, className: 'field-error', hidden: true });
  input.setAttribute('aria-describedby', error.id);
  const save = el('button', { type: 'submit', textContent: 'Save' });
  save.setAttribute('aria-label', `Save target for ${product.name}`);
  save.dataset.focus = `save-${id}`;
  const label = el('label', { htmlFor: id }, 'Keep in stock', el('span', { className: 'sr-only', textContent: `: ${product.name}` }));
  const form = el('form', { className: 'target', noValidate: true }, label, el('div', { className: 'row' }, input, save), error);
  form.onsubmit = (event) => {
    event.preventDefault();
    let target;
    try {
      target = inv.parseTarget(input.value);
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    act((s) => inv.setTarget(s, product.id, target), `Saved target for ${product.name}.`, { focus: save.dataset.focus });
  };
  return form;
}

let renderedOn = null;
function render(focus) {
  renderedOn = today();
  const active = focus ?? document.activeElement?.dataset?.focus;
  const empty = !state.products.length;

  $('#sample').hidden = !empty || damaged !== null;
  $('#names').replaceChildren(...state.products.map((p) => el('option', { value: p.name })));

  const query = $('#search').value;
  const rows = inv.stockRows(state, query);
  $('#stock-list').replaceChildren(...rows.map(stockItem));
  $('#stock-empty').textContent = rows.length ? '' : query ? 'Nothing matches that search.' : 'No stock yet. Use “Add” to put food on the shelf.';

  const products = [...state.products].sort((a, b) => a.name.localeCompare(b.name));
  $('#product-list').replaceChildren(...products.map((product) => el('li', { className: 'card' },
    el('h3', { textContent: product.name }),
    el('p', { textContent: `In date: ${inv.usableStock(state, product.id, today())}${product.barcode ? ` · Barcode ${product.barcode}` : ''}` }),
    targetForm(product, 'all'),
    button('Delete product', `Delete product ${product.name}`, `delete:${product.id}`, () => act(
      (s) => inv.deleteProduct(s, product.id),
      `Deleted ${product.name} and its stock.`,
      { undo: (gone) => () => commit((s) => inv.restoreProduct(s, gone)) },
    ), 'quiet'),
  )));

  const needed = inv.mostNeeded(state, today());
  $('#needed-list').replaceChildren(...needed.map(({ product, have, target, need }) => el('li', { className: 'card' },
    el('h3', { textContent: product.name }),
    el('p', { className: 'count', textContent: `Have ${have} · Keep ${target} · Need ${need}` }),
    targetForm(product, 'needed'),
  )));
  $('#needed-empty').textContent = needed.length ? '' : 'Nothing is short. Items appear here when they are below the number you want to keep.';
  $('#download-csv').disabled = $('#print').disabled = !needed.length;
  $('#print-date').textContent = niceDate(today());

  if (active) {
    const target = document.querySelector(`.view:not([hidden]) [data-focus="${CSS.escape(active)}"]`);
    if (target) target.focus();
    else if (document.activeElement === document.body) $('.view:not([hidden]) h2').focus();
  }
}
$('#search').oninput = () => render();

// ---- add form ----
const form = $('#add-form');
const fields = ['name', 'barcode', 'quantity', 'expiry', 'target'];
let filledName = null; // name the app filled in from a barcode

function clearErrors() {
  for (const field of fields) {
    $(`#${field}`).removeAttribute('aria-invalid');
    $(`#${field}-error`).hidden = true;
  }
}

function showErrors(errors) {
  clearErrors();
  for (const { field, message } of errors) {
    $(`#${field}`).setAttribute('aria-invalid', 'true');
    $(`#${field}-error`).textContent = message;
    $(`#${field}-error`).hidden = false;
  }
  $(`#${errors[0].field}`).focus();
  say('Not saved yet. Please fix the marked box.', null, true);
}

function fillName(code) {
  const known = inv.findByBarcode(state, code);
  const name = $('#name');
  if (known && (!name.value.trim() || name.value === filledName)) name.value = filledName = known.name;
  else if (!known && filledName !== null && name.value === filledName) {
    name.value = '';
    filledName = null;
  }
  return known;
}
$('#barcode').onchange = () => fillName(inv.normalizeBarcode($('#barcode').value.replace(/\s/g, '')));

form.onsubmit = (event) => {
  event.preventDefault();
  const raw = Object.fromEntries(fields.map((f) => [f, $(`#${f}`).value]));
  const { errors, value } = inv.parseItem(raw);
  if ($('#expiry').validity.badInput) errors.push({ field: 'expiry', message: 'Finish the date, or clear it.' });
  if (errors.length) return showErrors(errors);
  let product;
  try {
    product = commit((s) => inv.addItem(s, value, newId));
  } catch (error) {
    if (error.field) return showErrors([error]);
    return say(error.message, null, true);
  }
  clearErrors();
  form.reset();
  filledName = null;
  render();
  say(`Added ${value.quantity} × ${product.name}.`);
  $('#scan').focus();
};

// ---- scanning ----
function found(code) {
  $('#barcode').value = code;
  const known = fillName(code);
  say(known ? `Barcode found: ${known.name}.` : 'Barcode found. This one is new, so type its name.');
  $(known ? '#quantity' : '#name').focus();
}

function cancelScan() {
  stopCamera($('#video'));
  $('#camera').hidden = true;
}

$('#scan').onclick = async () => {
  say('');
  $('#camera').hidden = false;
  $('#cancel-scan').focus();
  try {
    const code = await scanWithCamera($('#video'));
    if (!code) return;
    $('#camera').hidden = true;
    found(code);
  } catch (error) {
    cancelScan();
    say(cameraMessage(error), null, true);
    $('#photo').focus();
  }
};
$('#cancel-scan').onclick = () => {
  cancelScan();
  $('#scan').focus();
};
addEventListener('pagehide', cancelScan);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelScan();
  else if (renderedOn !== today()) render(); // redraw only for a new day, so typing is not lost
});

$('#photo').onchange = async () => {
  const [file] = $('#photo').files;
  if (!file) return;
  cancelScan();
  say('Reading the photo…');
  try {
    const code = await decodePhoto(file);
    if (code) found(code);
    else say('No barcode was found in that photo. Try again closer and in good light, or type the number.', null, true);
  } catch {
    say('That photo could not be read. Try another one, or type the number.', null, true);
  }
  $('#photo').value = '';
};

// ---- files ----
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

$('#download-csv').onclick = () => download(`food-bank-most-needed-${today()}.csv`, inv.toCsv(inv.mostNeeded(state, today())), 'text/csv;charset=utf-8');
$('#print').onclick = () => print();
$('#save-backup').onclick = () => {
  if (damaged !== null) return say('No backup made. The saved data could not be read. Press “Download the saved data” at the top instead.', null, true);
  download(`food-bank-backup-${today()}.json`, JSON.stringify(state, null, 2), 'application/json');
  say('Backup file made. Look in your downloads, and keep a copy somewhere safe.');
};
$('#save-backup-damaged').onclick = () => download(`food-bank-damaged-data-${today()}.txt`, damaged, 'text/plain');

let pending = null;
const count = (data) => `${data.products.length} products and ${data.batches.length} batches`;
function closeRestore() {
  pending = null;
  $('#confirm').hidden = true;
  $('#restore').value = '';
}

$('#restore').onchange = async () => {
  const [file] = $('#restore').files;
  if (!file) return;
  pending = null;
  $('#confirm').hidden = true;
  try {
    if (file.size > inv.MAX_BYTES) throw new Error('The file is too big.');
    pending = inv.parseData(await file.text());
  } catch (error) {
    closeRestore();
    say(`That file was not restored. ${error.message} Nothing was changed.`, null, true);
    return;
  }
  say('');
  $('#confirm-text').textContent = `This will replace ${damaged === null ? `what is on this device now (${count(state)})` : 'the saved data that could not be read'} with ${count(pending)} from the file.`;
  $('#confirm').hidden = false;
  $('#confirm-yes').focus();
};
$('#confirm-no').onclick = () => {
  closeRestore();
  say('Restore cancelled. Nothing was changed.');
  $('#restore').focus();
};
$('#confirm-yes').onclick = () => {
  if (!pending) return;
  let previous;
  try {
    previous = localStorage.getItem(KEY);
    write(pending);
  } catch (error) {
    say(error.message, null, true);
    return;
  }
  const restored = localStorage.getItem(KEY);
  const wasDamaged = damaged !== null;
  closeRestore();
  load();
  render();
  say('Backup restored.', wasDamaged ? null : () => {
    if (localStorage.getItem(KEY) !== restored) throw new Error('Cannot undo: there have been changes since the restore.');
    if (previous === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, previous);
    load();
  });
  $('#view-backup h2').focus();
};

$('#load-sample').onclick = () => {
  act((s) => {
    if (s.products.length) throw new Error('There is already stock here, so sample data was not added.');
    Object.assign(s, inv.sampleData(today(), newId));
  }, 'Sample data added. It is all made up.');
  $('#view-add h2').focus();
};

addEventListener('storage', (event) => {
  if (event.key !== KEY && event.key !== null) return;
  load();
  render();
});

load();
render();
navigator.serviceWorker?.register('./sw.js').catch(() => {});
