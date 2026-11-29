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

// ---- HTML export builder -------------------------------------------------
// Same structure as the native calculators' buildExportHtml: brand header
// band, results card, section headings with bullets, disclaimer footer.
// Inline CSS only, no external assets, no scripts.
test('buildSummaryHtml is a self-contained branded page', () => {
  const MMDApp = loadApp({});
  const html = MMDApp.buildSummaryHtml('FIRE & Freedom Planner', [
    'FIRE number: S$1,250,000',
    'Earliest FIRE age: Age 48',
  ]);
  assert.ok(html.startsWith('<!doctype html><html lang="en">'),
    'must start with the doctype');
  assert.match(html, /<title>FIRE &amp; Freedom Planner — MyMoneyDecoder<\/title>/);
  assert.match(html, /<h1>FIRE &amp; Freedom Planner<\/h1>/);
  assert.match(html, /<div class="brand">MyMoneyDecoder<\/div>/);
  assert.match(html, /Decode Money\. Design Freedom\./);
  assert.match(html, /mymoneydecoder\.com/);
  assert.match(html, new RegExp(String(new Date().getFullYear())));
  assert.match(html, /educational tools, not financial advice/);
  assert.match(html, /Generated on .* · mymoneydecoder\.com/);
  assert.ok(!html.includes('<script'), 'no scripts allowed');
  assert.ok(!html.includes('<link'), 'no external assets');
  assert.ok(!html.includes('<img'), 'no images');
  assert.ok(!html.includes('http://') && !html.includes('https://'),
    'no external URLs');
  assert.match(html, /#10233E/, 'navy header band');
  assert.match(html, /#C5A66A/, 'gold accent');
  assert.match(html, /#F7F6F1/, 'ivory body');
});

test('buildSummaryHtml renders results rows, sections and bullets', () => {
  const MMDApp = loadApp({});
  const html = MMDApp.buildSummaryHtml('FIRE & Freedom Planner', [
    'FIRE number: S$1,250,000',
    'Earliest FIRE age: Age 48',
    '',
    'Your inputs:',
    '- Current age: 35',
    '- Annual expenses: S$60,000',
    '',
    'Your assumptions:',
    '- Inflation 3% a year',
  ]);
  assert.match(html, /<div class="row"><span class="label">FIRE number<\/span><span class="value">S\$1,250,000<\/span><\/div>/);
  assert.match(html, /<div class="row"><span class="label">Earliest FIRE age<\/span><span class="value">Age 48<\/span><\/div>/);
  assert.match(html, /<h2>Your inputs<\/h2>/);
  assert.match(html, /<li><strong>Current age:<\/strong> 35<\/li>/);
  assert.match(html, /<li><strong>Annual expenses:<\/strong> S\$60,000<\/li>/);
  assert.match(html, /<h2>Your assumptions<\/h2>/);
  assert.match(html, /<li>Inflation 3% a year<\/li>/,
    'bullet without ": " is plain text, no label split');
});

test('buildSummaryHtml renders plain lines as paragraphs, not rows', () => {
  const MMDApp = loadApp({});
  const html = MMDApp.buildSummaryHtml('Wealth Profile Assessment', [
    'Your profile: The Builder',
    'Steady hands, big plans.',
    '',
    'Your three calculators:',
    '1. FIRE & Freedom Planner (Pillar 03) — Live',
    '2. Net Worth Decoder (Pillar 01) — Live',
  ]);
  assert.match(html, /<div class="row"><span class="label">Your profile<\/span><span class="value">The Builder<\/span><\/div>/);
  assert.match(html, /<p>Steady hands, big plans\.<\/p>/,
    'a line with no ": " in the results block is a paragraph');
  assert.match(html, /<h2>Your three calculators<\/h2>/);
  assert.match(html, /<li>1\. FIRE &amp; Freedom Planner \(Pillar 03\) — Live<\/li>/,
    'numbered lines stay list items under their heading');
  assert.match(html, /<li>2\. Net Worth Decoder \(Pillar 01\) — Live<\/li>/);
});

test('a trailing Assumptions sentence after a separator is its own result row', () => {
  const MMDApp = loadApp({});
  const html = MMDApp.buildSummaryHtml('FIRE & Freedom Planner', [
    'Mode: Traditional FIRE',
    '',
    'Your results:',
    '- FIRE number: S$1,500,000',
    '',
    'Assumptions: the projection assumes the return, savings and withdrawal rate you entered stay constant.',
  ]);
  assert.ok(!html.includes('<h2>Assumptions</h2>'),
    'a line not ending in ":" is not a heading');
  assert.match(html, /<div class="card"><div class="row"><span class="label">Assumptions<\/span><span class="value">the projection assumes the return, savings and withdrawal rate you entered stay constant\.<\/span><\/div><\/div>/,
    'the separator closes the section, so the sentence becomes a result row in its own card');
});

test('buildSummaryHtml escapes HTML in titles, labels and values', () => {
  const MMDApp = loadApp({});
  const html = MMDApp.buildSummaryHtml('Test <b> & "quotes"', [
    'Note: <script>alert(1)</script> & "done"',
    '',
    'Your inputs:',
    '- Label <i>: value with "quotes" & <tags>',
  ]);
  assert.match(html, /<title>Test &lt;b&gt; &amp; &quot;quotes&quot; — MyMoneyDecoder<\/title>/);
  assert.match(html, /<h1>Test &lt;b&gt; &amp; &quot;quotes&quot;<\/h1>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;done&quot;/);
  assert.match(html, /<li><strong>Label &lt;i&gt;:<\/strong> value with &quot;quotes&quot; &amp; &lt;tags&gt;<\/li>/);
  assert.ok(!html.includes('<script>alert'), 'no live script tag from content');
  assert.ok(!html.includes('<b>') && !html.includes('<i>'),
    'no raw tags from content');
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
    assert.ok(html.includes('class="btn secondary" id="export-png"'),
      'missing Download PNG button');
    assert.ok(html.indexOf('id="export-copy"') < html.indexOf('id="export-png"'),
      'PNG button must sit directly after Copy');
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

// ---- inline icons on every actionable button ---------------------------
// Icons are inline SVG (no icon font, no external file): the button's
// inner HTML must hold an aria-hidden svg using currentColor, placed
// before the text label. Removing an icon fails these tests.
function buttonInner(html, id) {
  const m = html.match(
    new RegExp(`<button[^>]*id="${id}"[^>]*>([\\s\\S]*?)</button>`));
  assert.ok(m, 'missing button #' + id);
  return m[1];
}

function assertIcon(inner, label) {
  assert.ok(inner.includes('<svg'), label + ': no icon');
  assert.ok(inner.includes('aria-hidden="true"'), label + ': icon must be aria-hidden');
  assert.ok(inner.includes('stroke="currentColor"'),
    label + ': icon must use currentColor');
  assert.ok(!inner.includes('<img'), label + ': icon must be inline SVG, not an image');
}

const ICON_BUTTONS = [
  ['export-download', 'Download summary', 'M21 15v4'],
  ['export-copy', 'Copy summary', 'M5 15H4'],
  ['export-png', 'Download PNG', '21 15 16 10 5 21'],
];
for (const page of EXPORT_PAGES) {
  test(`${page}: every export button carries its flat icon before the label`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    for (const [id, label, shape] of ICON_BUTTONS) {
      const inner = buttonInner(html, id);
      assertIcon(inner, `${page} #${id}`);
      assert.ok(inner.includes(shape), `${page} #${id}: wrong icon shape`);
      assert.ok(inner.includes(label), `${page} #${id}: label lost`);
      assert.ok(inner.indexOf('<svg') < inner.indexOf(label),
        `${page} #${id}: icon must precede the label`);
    }
  });
}

for (const page of ['fire.html', 'passive-income.html', 'net-worth.html', 'report.html']) {
  test(`${page}: Clear and Clear-my-data buttons carry the reset icon`, () => {
    const html = readFileSync(join(dir, page), 'utf8');
    const clear = buttonInner(html, 'clear-btn');
    assertIcon(clear, page + ' #clear-btn');
    assert.ok(clear.includes('M3.51 15a9 9 0 1 0 2.13-9.36L1 10'),
      page + ' #clear-btn: wrong icon shape');
    assert.ok(clear.includes('Clear'), 'Clear label lost');
    // Note: on report.html the Clear button itself also carries
    // data-clear-data, so exclude it here — it was checked above.
    const mine = [...html.matchAll(
      /<button[^>]*data-clear-data[^>]*>([\s\S]*?)<\/button>/g)]
      .filter((m) => !m[0].includes('id="clear-btn"'))
      .map((m) => m[1]);
    assert.ok(mine.length >= 1, page + ': missing Clear my data button');
    for (const inner of mine) {
      assertIcon(inner, page + ' Clear my data');
      assert.ok(inner.includes('M3.51 15a9 9 0 1 0 2.13-9.36L1 10'),
        page + ' Clear my data: wrong icon shape');
      assert.ok(inner.includes('Clear my data'), 'Clear my data label lost');
    }
  });
}

test('assessment.html: Retake and the Back button carry icons', () => {
  const html = readFileSync(join(dir, 'assessment.html'), 'utf8');
  const retake = buttonInner(html, 'retake');
  assertIcon(retake, 'assessment #retake');
  assert.ok(retake.includes('M3.51 15a9 9 0 1 0 2.13-9.36L1 10'),
    'assessment #retake: wrong icon shape');
  assert.ok(retake.includes('Retake the assessment'), 'Retake label lost');
  // The Back button is built by JS; its template must hold the icon.
  assert.ok(html.includes('id="back-btn"'), 'missing Back button template');
  assert.ok(!html.includes('← Back'), 'text arrow must be replaced by the icon');
  const backTpl = html.match(/id="back-btn">([\s\S]*?)<\/button>/);
  assert.ok(backTpl, 'Back button template not found');
  assertIcon(backTpl[1], 'assessment Back');
  assert.ok(backTpl[1].includes('15 18 9 12 15 6'), 'Back must use the chevron-left icon');
  assert.ok(backTpl[1].includes('Back'), 'Back label lost');
});

test('styles.css aligns icons inside .btn buttons', () => {
  const css = readFileSync(join(dir, 'styles.css'), 'utf8');
  assert.ok(css.includes('.btn svg'), 'missing .btn svg alignment rule');
  assert.ok(css.includes('vertical-align'), 'icon rule must vertically align the svg');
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

// ---- PNG export (Canvas 2D) ------------------------------------------------
// Same summary as buildSummaryHtml, drawn with the same brand tokens.
// Node has no canvas, so tests use a stub ctx that records fillText /
// fillRect and measures text deterministically (0.6em per character) —
// the same stub shape the native harness uses, so the two renderers can
// be compared draw-for-draw.
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function makeFakeCtx() {
  const ctx = {
    _font: '16px sans-serif',
    fillStyle: '',
    globalAlpha: 1,
    fillTextCalls: [],
    fillRectCalls: [],
    set font(v) { this._font = v; },
    get font() { return this._font; },
    measureText(text) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this._font || '');
      const size = m ? parseFloat(m[1]) : 16;
      return { width: String(text).length * size * 0.6 };
    },
    fillText(text, x, y) {
      this.fillTextCalls.push({ text, x, y, font: this._font, fill: this.fillStyle });
    },
    fillRect(x, y, w, h) {
      this.fillRectCalls.push({ x, y, w, h, fill: this.fillStyle });
    },
    scale() {},
  };
  return ctx;
}

function makeFakeCanvas(ctx, opts) {
  opts = opts || {};
  return {
    width: 0,
    height: 0,
    _ctx: ctx,
    _toBlobType: null,
    getContext(kind) {
      if (opts.noContext) return null;
      return kind === '2d' ? this._ctx : null;
    },
    toBlob(cb, type) {
      this._toBlobType = type;
      cb(opts.nullBlob ? null : new Blob([Buffer.from(PNG_SIG)], { type: 'image/png' }));
    },
  };
}

const PNG_LINES = [
  'Your Freedom Score: 47 / 100 — Progressing',
  'Freedom Number: S$2,270,566',
  'Projected Freedom Age: Age 58 · 2042',
  'Freedom Gap: S$1,570,566 short',
  'Passive Income Coverage: 6%',
  'Emergency Liquidity: 6.3 months',
  'Investable Assets: S$700,000',
  'Net Worth: S$1,500,000',
  '',
  'Your inputs:',
  '- Age now: 42; age you would like to be free: 55',
  '- Country: Singapore; household: Married / partnered; dependants: 2; employment: Employed full-time',
  '- Monthly take-home income: S$12,000',
  '',
  'Your assumptions:',
  '- Inflation 3% a year; investment return 6% a year before freedom, 5% a year during freedom',
  '- Plan until age 90',
];

function drawnText(ctx) {
  return ctx.fillTextCalls.map((c) => c.text).join('\n');
}

function assertNoOverflow(ctx) {
  for (const c of ctx.fillTextCalls) {
    const m = /(\d+(?:\.\d+)?)px/.exec(c.font);
    const size = m ? parseFloat(m[1]) : 16;
    const w = c.text.length * size * 0.6;
    assert.ok(w <= 864 + 0.001, 'text overflows the content width: ' + c.text);
    assert.ok(c.x >= 0 && c.x + w <= 912 + 0.001,
      'text crosses the page edge: ' + c.text);
  }
}

test('buildSummaryPng draws every summary line onto a 2x canvas', () => {
  const MMDApp = loadApp({});
  const ctx = makeFakeCtx();
  const canvas = makeFakeCanvas(ctx);
  assert.equal(MMDApp.buildSummaryPng('My Freedom Plan', PNG_LINES, canvas), true);
  assert.equal(canvas.width, 1920, 'logical width 960 at 2x scale');
  assert.ok(canvas.height > 0 && canvas.height % 2 === 0,
    'height is 2x a whole logical height');
  const drawn = drawnText(ctx);
  for (const bit of ['MyMoneyDecoder', 'Decode Money. Design Freedom.',
    'mymoneydecoder.com', 'My Freedom Plan', 'Your Freedom Score', '47 / 100',
    'Freedom Number', 'S$2,270,566', 'Projected Freedom Age', 'Age 58',
    'Your inputs', 'Age now', '42', 'Monthly take-home income', 'S$12,000',
    'Your assumptions', 'Inflation 3%', 'Plan until age 90',
    'These calculators are educational tools', 'Generated on']) {
    assert.ok(drawn.includes(bit), 'missing from canvas: ' + bit);
  }
  assert.ok(ctx.fillRectCalls.some((r) => r.fill === '#10233E' && r.w === 960 && r.h === 150),
    'navy header band');
  assert.ok(ctx.fillRectCalls.some((r) => r.fill === '#C5A66A' && r.w === 6),
    'gold card border');
  assert.ok(ctx.fillRectCalls.some((r) => r.fill === '#F7F6F1' && r.w === 960),
    'ivory page background');
  assertNoOverflow(ctx);
});

test('buildSummaryPng wraps long lines instead of overflowing', () => {
  const MMDApp = loadApp({});
  const longValue = 'word '.repeat(80).trim();
  const ctx = makeFakeCtx();
  const canvas = makeFakeCanvas(ctx);
  assert.equal(MMDApp.buildSummaryPng('Wrap Test', [
    'A very long label that keeps going: ' + longValue,
    '',
    'Notes:',
    '- ' + longValue,
  ], canvas), true);
  const ys = new Set(ctx.fillTextCalls
    .filter((c) => c.text.includes('word')).map((c) => c.y));
  assert.ok(ys.size >= 3, 'long value should wrap onto 3+ lines, got ' + ys.size);
  assertNoOverflow(ctx);
  const ctx2 = makeFakeCtx();
  const canvas2 = makeFakeCanvas(ctx2);
  MMDApp.buildSummaryPng('Wrap Test', ['Short label: ok', '', 'Notes:', '- short'], canvas2);
  assert.ok(ctx.fillTextCalls.length > ctx2.fillTextCalls.length,
    'wrapping must add draw calls');
});

test('downloadSummaryPng downloads a .png blob with the PNG signature', async () => {
  const MMDApp = loadApp({});
  const ctx = makeFakeCtx();
  const canvas = makeFakeCanvas(ctx);
  let capturedBlob = null;
  let anchor = null;
  globalThis.document.createElement = (tag) => {
    if (tag === 'canvas') return canvas;
    anchor = { href: '', download: '', click() {} };
    return anchor;
  };
  globalThis.document.body = { appendChild() {}, removeChild() {} };
  globalThis.window = {
    URL: {
      createObjectURL(blob) { capturedBlob = blob; return 'blob:fake'; },
      revokeObjectURL() {},
    },
    setTimeout: () => 0,
  };
  try {
    const ok = await MMDApp.downloadSummaryPng(
      'FIRE & Freedom Planner', PNG_LINES, 'My FIRE Plan — MyMoneyDecoder.html');
    assert.equal(ok, true);
    assert.equal(canvas._toBlobType, 'image/png');
    assert.ok(anchor, 'anchor not created');
    assert.equal(anchor.download, 'My FIRE Plan — MyMoneyDecoder.png');
    assert.ok(capturedBlob, 'no blob passed to createObjectURL');
    const bytes = new Uint8Array(await capturedBlob.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 8)], PNG_SIG,
      'blob must start with the PNG signature');
  } finally {
    delete globalThis.window;
  }
});

test('buildSummaryPng returns false without a 2D context; downloadSummaryPng returns false on a null blob', async () => {
  const MMDApp = loadApp({});
  const noCtx = makeFakeCanvas(makeFakeCtx(), { noContext: true });
  assert.equal(MMDApp.buildSummaryPng('T', ['A: 1'], noCtx), false);
  assert.equal(MMDApp.buildSummaryPng('T', ['A: 1'], null), false);
  assert.equal(MMDApp.buildSummaryPng('T', ['A: 1'], {}), false);
  const ctx = makeFakeCtx();
  const nullBlob = makeFakeCanvas(ctx, { nullBlob: true });
  globalThis.document.createElement = (tag) => (
    tag === 'canvas' ? nullBlob : { href: '', download: '', click() {} });
  globalThis.document.body = { appendChild() {}, removeChild() {} };
  globalThis.window = {
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    setTimeout: () => 0,
  };
  try {
    assert.equal(await MMDApp.downloadSummaryPng('T', ['A: 1'], 'T.html'), false);
  } finally {
    delete globalThis.window;
  }
});

test('wireExport binds the PNG button and downloads a .png on click', async () => {
  const mkBtn = () => {
    const handlers = {};
    return {
      _handlers: handlers,
      addEventListener: (type, fn) => { handlers[type] = fn; },
    };
  };
  const dl = mkBtn(), cp = mkBtn(), png = mkBtn();
  const note = { textContent: '', classList: { toggle() {} } };
  const MMDApp = loadApp({
    'export-download': dl, 'export-copy': cp, 'export-png': png, 'action-note': note,
  });
  const ctx = makeFakeCtx();
  const canvas = makeFakeCanvas(ctx);
  const anchor = { href: '', download: '', click() {} };
  globalThis.document.createElement = (tag) => (tag === 'canvas' ? canvas : anchor);
  globalThis.document.body = { appendChild() {}, removeChild() {} };
  globalThis.window = {
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    setTimeout: () => 0,
  };
  try {
    MMDApp.wireExport(() => ({
      title: 'FIRE & Freedom Planner',
      filename: 'My FIRE Plan — MyMoneyDecoder.html',
      lines: PNG_LINES,
    }));
    assert.ok(png._handlers.click, 'PNG button must get a click handler');
    png._handlers.click();
    await new Promise((r) => setImmediate(r));
    assert.equal(anchor.download, 'My FIRE Plan — MyMoneyDecoder.png');
    assert.equal(note.textContent, 'Downloaded ✓');
    if (MMDApp.showNote._t) clearTimeout(MMDApp.showNote._t);
  } finally {
    delete globalThis.window;
  }
});
