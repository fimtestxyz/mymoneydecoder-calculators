// Tests for the UX + safety upgrade: comma-formatted inputs (with caret
// preservation), per-page Clear, and the export summary builder.
// app.js is a browser script, so this file stubs the DOM + storage APIs
// it touches at load time, then loads it via require.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeField(value, opts) {
  opts = opts || {};
  const listeners = {};
  const el = {
    value,
    type: opts.type || 'text',
    defaultValue: opts.defaultValue !== undefined ? opts.defaultValue : value,
    selectionStart: opts.selectionStart !== undefined
      ? opts.selectionStart : (value ? value.length : 0),
    selectionEnd: 0,
    setSelectionRange: function (s, e) { el.selectionStart = s; el.selectionEnd = e; },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    _listeners: listeners,
  };
  return el;
}

function loadApp(elements) {
  delete globalThis.MMDApp;
  globalThis.sessionStorage = makeStorage();
  globalThis.localStorage = makeStorage();
  globalThis.document = {
    addEventListener() {},
    getElementById: (id) => elements[id] || null,
    querySelectorAll: () => [],
  };
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve('../app.js')];
  require('../app.js');
  return globalThis.MMDApp;
}

// ---- fmtInput: thousands separators --------------------------------------
test('fmtInput groups thousands, keeps decimals, leaves partial input alone', () => {
  const MMDApp = loadApp({});
  assert.equal(MMDApp.fmtInput(1000), '1,000');
  assert.equal(MMDApp.fmtInput(1250000), '1,250,000');
  assert.equal(MMDApp.fmtInput(50000), '50,000');
  assert.equal(MMDApp.fmtInput(999), '999');
  assert.equal(MMDApp.fmtInput(0), '0');
  assert.equal(MMDApp.fmtInput(5.5), '5.5');
  assert.equal(MMDApp.fmtInput('1000.25'), '1,000.25');
  assert.equal(MMDApp.fmtInput('5.'), '5.');
  assert.equal(MMDApp.fmtInput(''), '');
  assert.equal(MMDApp.fmtInput(null), '');
  assert.equal(MMDApp.fmtInput('-2500'), '-2,500');
  assert.equal(MMDApp.fmtInput('1,000,000'), '1,000,000');
});

// ---- live formatting keeps the caret where the user is typing ------------
test('typing at the end formats live and leaves the caret at the end', () => {
  const el = makeField('60000', { selectionStart: 5 });
  const MMDApp = loadApp({ 'in-expenses': el });
  MMDApp.bindNumber('in-expenses', 'annualExpenses', null);
  assert.equal(el.value, '60,000');
  el.value = '1000000';
  el.selectionStart = 7;
  el._listeners.input();
  assert.equal(el.value, '1,000,000');
  assert.equal(el.selectionStart, 9);
  assert.equal(MMDApp.get('annualExpenses', null), 1000000);
});

test('typing in the middle does not jump the caret to the end', () => {
  const el = makeField('1,000', { selectionStart: 1 });
  const MMDApp = loadApp({ 'in-expenses': el });
  MMDApp.bindNumber('in-expenses', 'annualExpenses', null);
  // User types "2" after the "1": value becomes "12,000", caret at 2.
  el.value = '12,000';
  el.selectionStart = 2;
  el._listeners.input();
  assert.equal(el.value, '12,000');
  assert.equal(el.selectionStart, 2);
  assert.equal(MMDApp.get('annualExpenses', null), 12000);
});

test('deleting a digit reformats and keeps the caret', () => {
  const el = makeField('1,000', { selectionStart: 2 });
  const MMDApp = loadApp({ 'in-expenses': el });
  MMDApp.bindNumber('in-expenses', 'annualExpenses', null);
  // User backspaces the first zero: "1,00", caret at 2.
  el.value = '1,00';
  el.selectionStart = 2;
  el._listeners.input();
  assert.equal(el.value, '100');
  assert.equal(el.selectionStart, 1);
  assert.equal(MMDApp.get('annualExpenses', null), 100);
});

test('decimal rates keep working: 5.5 stays 5.5, 0.25 stays 0.25', () => {
  const el = makeField('5', { selectionStart: 1 });
  const MMDApp = loadApp({ 'in-return': el });
  MMDApp.bindNumber('in-return', 'expectedReturn', null);
  el.value = '5.5';
  el.selectionStart = 3;
  el._listeners.input();
  assert.equal(el.value, '5.5');
  assert.equal(MMDApp.get('expectedReturn', null), 5.5);
});

test('type=number fields (age) are never comma-formatted', () => {
  const el = makeField('35', { type: 'number' });
  const MMDApp = loadApp({ 'in-age': el });
  MMDApp.bindNumber('in-age', 'age', null);
  assert.equal(el.value, '35');
  el.value = '35';
  el._listeners.input();
  assert.equal(el.value, '35');
});

// ---- clearPage: reset to defaults, store updated, empty stays empty -----
test('clearPage resets fields to their HTML defaults and updates the store', () => {
  const cash = makeField('99,999', { defaultValue: '50000' });
  const MMDApp = loadApp({ 'in-cash': cash });
  MMDApp.set('cash', 99999);
  let recalculated = 0;
  MMDApp.clearPage([{ id: 'in-cash', key: 'cash' }], () => { recalculated++; });
  assert.equal(cash.value, '50,000');
  assert.equal(MMDApp.get('cash', null), 50000);
  assert.equal(recalculated, 1);
});

test('clearPage empties a field with no default and removes its key, never 0', () => {
  // Another calculator stored 60000 for annualExpenses; the
  // passive-income expenses field has no default, so clearing it must
  // not write 0 over that value's key — the key is removed instead.
  const exp = makeField('60,000', { defaultValue: '' });
  const MMDApp = loadApp({ 'in-expenses': exp });
  MMDApp.set('annualExpenses', 60000);
  MMDApp.clearPage([{ id: 'in-expenses', key: 'annualExpenses' }], null);
  assert.equal(exp.value, '');
  assert.equal(MMDApp.get('annualExpenses', null), null);
});

test('remove deletes a store key', () => {
  const MMDApp = loadApp({});
  MMDApp.set('cash', 100);
  MMDApp.remove('cash');
  assert.equal(MMDApp.get('cash', null), null);
});

// ---- export summary builder ----------------------------------------------
// Brand header first (identical to the native calculators): brand + tagline,
// site URL, blank line, title, date, lines, ---, disclaimer.
test('buildSummaryText carries the brand header, title, date, lines and disclaimer', () => {
  const MMDApp = loadApp({});
  const text = MMDApp.buildSummaryText('FIRE & Freedom Planner', [
    'FIRE number: S$1,250,000',
    'Earliest FIRE age: Age 48',
  ]);
  assert.ok(text.startsWith(
    'MyMoneyDecoder — Decode Money. Design Freedom.\nmymoneydecoder.com\n\n'),
    'must start with the brand line + site URL');
  assert.match(text, /FIRE & Freedom Planner/);
  assert.match(text, /FIRE number: S\$1,250,000/);
  assert.match(text, /Earliest FIRE age: Age 48/);
  assert.match(text, new RegExp(String(new Date().getFullYear())));
  assert.match(text, /educational tools, not financial advice/);
  assert.match(text, /licensed adviser/);
});

test('buildSummaryText orders brand, URL, title, date, divider', () => {
  const MMDApp = loadApp({});
  const text = MMDApp.buildSummaryText('FIRE & Freedom Planner', ['FIRE number: S$1,250,000']);
  const brand = text.indexOf('MyMoneyDecoder — Decode Money. Design Freedom.');
  const url = text.indexOf('mymoneydecoder.com');
  const title = text.indexOf('FIRE & Freedom Planner');
  const date = text.indexOf(new Date().toLocaleDateString('en-SG',
    { day: 'numeric', month: 'long', year: 'numeric' }));
  const divider = text.indexOf('\n---\n');
  const disclaimer = text.indexOf('These calculators are educational tools');
  assert.equal(brand, 0, 'brand line must be first');
  assert.ok(brand < url && url < title && title < date,
    'order must be brand, URL, title, date');
  assert.ok(date < divider && divider < disclaimer, 'divider then disclaimer last');
  assert.ok(!text.includes('MyMoneyDecoder — FIRE & Freedom Planner'),
    'title must not repeat the brand prefix');
});

test('downloadText returns false without a browser (no window)', () => {
  const MMDApp = loadApp({});
  assert.equal(MMDApp.downloadText('x.txt', 'hello'), false);
});

test('copyText resolves false without a browser clipboard', async () => {
  const MMDApp = loadApp({});
  assert.equal(await MMDApp.copyText('hello'), false);
});

test('copyText uses navigator.clipboard when available', async () => {
  const MMDApp = loadApp({});
  // Node's global navigator is getter-only — override via defineProperty.
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let captured = null;
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async (t) => { captured = t; } } },
    configurable: true,
  });
  try {
    assert.equal(await MMDApp.copyText('hello'), true);
    assert.equal(captured, 'hello');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else delete globalThis.navigator;
  }
});

// ---- static checks on the pages ------------------------------------------
const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index.html', 'assessment.html', 'fire.html',
  'passive-income.html', 'net-worth.html', 'report.html'];
const DISCLAIMER_BITS = [
  'These calculators are educational tools, not financial advice.',
  'licensed adviser',
];

for (const page of PAGES) {
  test(`${page}: footer carries the unified disclaimer`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    for (const bit of DISCLAIMER_BITS) assert.ok(html.includes(bit), `${page} missing: ${bit}`);
  });

  test(`${page}: no duplicated element ids`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepEqual(dupes, [], `${page} duplicated ids: ${dupes.join(', ')}`);
  });
}

const EXPORT_PAGES = ['assessment.html', 'fire.html', 'passive-income.html',
  'net-worth.html', 'report.html'];
for (const page of EXPORT_PAGES) {
  test(`${page}: export buttons wired to the shared builder`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    assert.ok(html.includes('id="export-download"'), 'missing Download button');
    assert.ok(html.includes('id="export-copy"'), 'missing Copy button');
    assert.ok(html.includes('id="action-note"'), 'missing action note');
    assert.ok(html.includes('MMDApp.wireExport(buildExport)'), 'wireExport not called');
  });

  test(`${page}: friendly export prompt sits above the action row`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    assert.ok(html.includes('Take your results with you'), 'missing prompt heading');
    assert.ok(html.includes("It's made right here in your browser."), 'missing prompt line');
    assert.ok(html.indexOf('Take your results with you') < html.indexOf('class="action-row"'),
      'prompt must sit above the action row');
  });
}

for (const page of ['fire.html', 'passive-income.html', 'net-worth.html', 'report.html']) {
  test(`${page}: Clear button present in the shared action row`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    assert.ok(html.includes('id="clear-btn"'), 'missing Clear button');
    assert.ok(html.includes('class="action-row"'), 'missing action row');
  });
}

test('assessment.html: no Clear button — Retake is its reset', () => {
  const html = readFileSync(join(dir, 'assessment.html'), 'utf8');
  assert.ok(!html.includes('id="clear-btn"'));
  assert.ok(html.includes('id="retake"'));
});

test('money and percent inputs are text with decimal keyboards', () => {
  const checks = [
    ['fire.html', ['in-expenses', 'in-portfolio', 'in-savings', 'in-return',
      'in-parttime', 'in-target-income', 'in-wr']],
    ['net-worth.html', ['in-cash', 'in-investments', 'in-cpf', 'in-property',
      'in-mortgage', 'in-other']],
    ['passive-income.html', ['in-portfolio', 'in-yield', 'in-roc', 'in-reinvest',
      'in-growth', 'in-expenses']],
  ];
  for (const [page, ids] of checks) {
    const html = readFileSync(join(dir, page), 'utf8');
    for (const id of ids) {
      const m = html.match(new RegExp(`id="${id}"[^>]*`));
      assert.ok(m, `${page}: #${id} missing`);
      assert.ok(m[0].includes('type="text"'), `${page}: #${id} must be type=text`);
      assert.ok(m[0].includes('inputmode="decimal"'), `${page}: #${id} needs inputmode=decimal`);
    }
  }
  // Age fields keep native number inputs (never reach 1,000).
  const fire = readFileSync(join(dir, 'fire.html'), 'utf8');
  assert.ok(/id="in-age" type="number"/.test(fire));
  assert.ok(/id="in-target-age" type="number"/.test(fire));
});

test('calculator pages call clearPage with their bindings', () => {
  for (const page of ['fire.html', 'passive-income.html', 'net-worth.html']) {
    const html = readFileSync(join(dir, page), 'utf8');
    assert.ok(html.includes('MMDApp.clearPage(CLEAR_BINDINGS'), `${page}: clearPage not wired`);
  }
  const report = readFileSync(join(dir, 'report.html'), 'utf8');
  assert.ok(report.includes('data-clear-data'), 'report Clear must use the clearAll path');
});

// ---- per-field × clear ----------------------------------------------------
// A small × inside each money/percent input empties that field so the user
// can type their own number instead of the preset value. Needs a richer
// DOM stub than the tests above: createElement, parent nodes, classList.
function makeClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    toggle: (c, force) => {
      if (force === undefined) { if (set.has(c)) set.delete(c); else set.add(c); }
      else if (force) set.add(c); else set.delete(c);
      return set.has(c);
    },
    contains: (c) => set.has(c),
  };
}

function makeDomEl(tag) {
  const listeners = {};
  const el = {
    tagName: tag,
    children: [],
    className: '',
    classList: makeClassList(),
    attributes: {},
    textContent: '',
    value: '',
    type: 'text',
    parentNode: null,
    setAttribute: (k, v) => { el.attributes[k] = v; },
    getAttribute: (k) => el.attributes[k],
    appendChild: (child) => {
      if (child.parentNode && child.parentNode.children) {
        const i = child.parentNode.children.indexOf(child);
        if (i >= 0) child.parentNode.children.splice(i, 1);
      }
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore: (node, ref) => {
      if (node.parentNode && node.parentNode.children) {
        const i = node.parentNode.children.indexOf(node);
        if (i >= 0) node.parentNode.children.splice(i, 1);
      }
      const at = ref ? el.children.indexOf(ref) : -1;
      if (at >= 0) el.children.splice(at, 0, node);
      else el.children.push(node);
      node.parentNode = el;
      return node;
    },
    addEventListener: (type, fn) => {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    fire: (type) => { (listeners[type] || []).forEach((fn) => fn()); },
    _listeners: listeners,
    focus: () => { el._focused = true; },
  };
  return el;
}

function makeDomField(value, opts) {
  opts = opts || {};
  const parent = makeDomEl('div');
  const el = makeDomEl('input');
  el.value = value;
  el.type = opts.type || 'text';
  el.defaultValue = opts.defaultValue !== undefined ? opts.defaultValue : value;
  el.selectionStart = value ? value.length : 0;
  el.selectionEnd = 0;
  el.setSelectionRange = function (s, e) { el.selectionStart = s; el.selectionEnd = e; };
  parent.appendChild(el);
  return { parent, el };
}

function loadAppDom(elements) {
  delete globalThis.MMDApp;
  globalThis.sessionStorage = makeStorage();
  globalThis.localStorage = makeStorage();
  globalThis.document = {
    addEventListener() {},
    getElementById: (id) => elements[id] || null,
    querySelectorAll: () => [],
    createElement: (tag) => makeDomEl(tag),
  };
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve('../app.js')];
  require('../app.js');
  return globalThis.MMDApp;
}

function fieldClearButton(field) {
  const wrap = field.el.parentNode;
  assert.ok(wrap, 'input must be wrapped');
  assert.ok(wrap.classList.contains('input-wrap'), 'wrapper must have .input-wrap');
  const btn = wrap.children.find((c) => c.tagName === 'button');
  return { wrap, btn };
}

test('× button is attached inside money/percent inputs, shown only with a value', () => {
  const { el } = makeDomField('60000');
  const MMDApp = loadAppDom({ 'in-expenses': el });
  MMDApp.bindNumber('in-expenses', 'annualExpenses', null);
  const { wrap, btn } = fieldClearButton({ el });
  assert.ok(btn, 'no × button attached');
  assert.equal(btn.textContent, '×');
  assert.equal(btn.type, 'button');
  assert.equal(btn.getAttribute('aria-label'), 'Clear this value');
  assert.ok(wrap.classList.contains('has-value'), '× must show for a pre-filled field');
  el.value = '';
  el.fire('input');
  assert.ok(!wrap.classList.contains('has-value'), '× must hide once the field is empty');
  el.value = '75000';
  el.fire('input');
  assert.ok(wrap.classList.contains('has-value'), '× must reappear when the user types');
});

test('clicking × empties the field, removes the store key (never 0), refocuses', () => {
  const { el } = makeDomField('60000');
  const MMDApp = loadAppDom({ 'in-expenses': el });
  MMDApp.set('annualExpenses', 42000);
  let recalcs = 0;
  MMDApp.bindNumber('in-expenses', 'annualExpenses', () => { recalcs++; });
  assert.equal(el.value, '42,000');
  const { wrap, btn } = fieldClearButton({ el });
  btn.fire('click');
  assert.equal(el.value, '');
  assert.equal(MMDApp.get('annualExpenses', null), null);
  assert.ok(!wrap.classList.contains('has-value'));
  assert.equal(recalcs, 1, 'recalc must run after clearing');
  assert.ok(el._focused, 'field must be focused so the user can type straight away');
  // The cleared field takes a new value normally.
  el.value = '75000';
  el.fire('input');
  assert.equal(el.value, '75,000');
  assert.equal(MMDApp.get('annualExpenses', null), 75000);
});

test('age (number-type) inputs get no × button', () => {
  const { parent, el } = makeDomField('35', { type: 'number' });
  const MMDApp = loadAppDom({ 'in-age': el });
  MMDApp.bindNumber('in-age', 'age', null);
  assert.equal(el.parentNode, parent, 'number input must not be re-wrapped');
  assert.equal(parent.children.length, 1, 'no × button may be added to an age field');
});

test('styles.css defines the per-field × rules', () => {
  const css = readFileSync(join(dir, 'styles.css'), 'utf8');
  assert.ok(css.includes('.input-wrap'), 'missing .input-wrap');
  assert.ok(css.includes('.input-clear'), 'missing .input-clear');
  assert.ok(css.includes('.input-wrap.has-value .input-clear'), '× must show only with a value');
  assert.ok(css.includes('padding-right: 36px'), 'input needs room for the ×');
});
