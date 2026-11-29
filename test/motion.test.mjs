// Tests for subtle motion: the spring tween on headline result figures,
// count-up on scroll for the report, the staggered scroll reveal, and the
// reduced-motion fallback. app.js is a browser script, so this file stubs
// the DOM + rAF + IntersectionObserver + matchMedia APIs it touches at
// load time, then loads it via require.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(dir, '..', p), 'utf8');

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeEl(id) {
  const classes = new Set();
  const el = {
    id: id || '',
    textContent: '',
    innerHTML: '',
    style: {},
    parentNode: null,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    _classes: classes,
    // Fake querySelector for the chart line: returns a persistent fake
    // path element while the markup carries class="chart-line".
    querySelector: function (sel) {
      if (sel === '.chart-line' && typeof el.innerHTML === 'string' &&
        el.innerHTML.indexOf('class="chart-line') !== -1) {
        if (!el._pathEl) {
          const pc = new Set(['chart-line']);
          el._pathEl = {
            classList: {
              add: (c) => pc.add(c),
              remove: (c) => pc.delete(c),
              contains: (c) => pc.has(c),
            },
            _classes: pc,
          };
        }
        return el._pathEl;
      }
      return null;
    },
  };
  return el;
}

function makeParent(children) {
  const parent = { children: children || [] };
  parent.children.forEach((c) => { c.parentNode = parent; });
  return parent;
}

// Controllable rAF: callbacks run only when runRaf steps time forward.
function loadMotionApp(opts) {
  opts = opts || {};
  delete globalThis.MMDApp;
  globalThis.sessionStorage = makeStorage();
  globalThis.localStorage = makeStorage();
  globalThis.matchMedia = (q) => ({
    matches: !!opts.reduced,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  });
  const raf = { now: 0, queue: [], nextId: 1 };
  globalThis.requestAnimationFrame = (fn) => {
    const id = raf.nextId++;
    raf.queue.push({ id, fn });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    raf.queue = raf.queue.filter((e) => e.id !== id);
  };
  const ioInstances = [];
  function FakeObserver(cb, o) {
    this.cb = cb;
    this.opts = o;
    this.targets = [];
    this.disconnected = false;
    ioInstances.push(this);
  }
  FakeObserver.prototype.observe = function (t) { this.targets.push(t); };
  FakeObserver.prototype.unobserve = function (t) {
    this.targets = this.targets.filter((x) => x !== t);
  };
  FakeObserver.prototype.disconnect = function () { this.disconnected = true; };
  globalThis.IntersectionObserver = FakeObserver;
  globalThis.document = {
    addEventListener() {},
    getElementById: (id) => (opts.elements && opts.elements[id]) || null,
    querySelectorAll: (sel) => (opts.query && opts.query[sel]) || [],
  };
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve('../app.js')];
  require('../app.js');
  return { MMDApp: globalThis.MMDApp, raf, ioInstances };
}

function runRaf(raf, totalMs) {
  let guard = 0;
  while (raf.queue.length && raf.now <= totalMs && guard++ < 10000) {
    const job = raf.queue.shift();
    raf.now += 16;
    job.fn(raf.now);
  }
}

function fireIO(inst, target, intersecting) {
  inst.cb([{ target, isIntersecting: intersecting }]);
}

// ---- tweenNumber ----------------------------------------------------------
test('tweenNumber tweens to S$1,500,000 and lands exactly on it', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-fire-number');
  MMDApp.tweenNumber(el, 1000000, MMDApp.fmtSGD);
  assert.equal(el.textContent, 'S$1,000,000');
  MMDApp.tweenNumber(el, 1500000, MMDApp.fmtSGD);
  assert.ok(raf.queue.length > 0, 'tween schedules animation frames');
  runRaf(raf, 2000);
  assert.equal(raf.queue.length, 0, 'tween finishes');
  assert.equal(el.textContent, 'S$1,500,000');
});

test('tweenNumber lands exactly on a percent value', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-coverage');
  const pct = (v) => MMDApp.fmtPct(v, 0);
  MMDApp.tweenNumber(el, 0.2, pct);
  assert.equal(el.textContent, '20%');
  MMDApp.tweenNumber(el, 0.333, pct);
  runRaf(raf, 2000);
  assert.equal(el.textContent, '33%');
});

// The spring overshoots ~10% past the target; when a retarget jumps
// across orders of magnitude (typing expenses digit by digit swings FIRE
// coverage 33% -> 286% -> 3%) the overshoot past a small target went
// negative — "-81%" was seen live on the FIRE page. A tween between two
// non-negative endpoints must never display a negative intermediate.
test('tweenNumber never shows a negative percent while typing expenses 60k -> 72k', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-coverage');
  const pct = (v) => MMDApp.fmtPct(v, 0);
  const seen = [];
  const step = (n) => {
    for (let i = 0; i < n && raf.queue.length; i++) {
      const job = raf.queue.shift();
      raf.now += 16;
      job.fn(raf.now);
      seen.push(el.textContent);
    }
  };
  // coverage = (portfolio 500k * 4% withdrawal) / annual expenses.
  const cov = (expenses) => (expenses > 0 ? 20000 / expenses : 0);
  MMDApp.tweenNumber(el, cov(60000), pct);
  assert.equal(el.textContent, '33%');
  // Clear the field, then type "72000" digit by digit, a few frames
  // between keystrokes (the live "-81%" path).
  MMDApp.tweenNumber(el, 0, pct);
  step(40);
  for (const exp of [7000, 72000, 720000, 7200000, 72000]) {
    MMDApp.tweenNumber(el, cov(exp), pct);
    step(6);
  }
  step(100);
  assert.equal(el.textContent, '28%', 'lands exactly on the final coverage');
  const negatives = seen.filter((s) => parseFloat(s) < 0);
  assert.deepEqual(negatives, [], 'no negative intermediate, got: ' + negatives.join(', '));
});

test('tweenNumber clamps the spring overshoot at zero for a huge single retarget', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-coverage');
  const pct = (v) => MMDApp.fmtPct(v, 0);
  const seen = [];
  MMDApp.tweenNumber(el, 2.857, pct); // first call: instant "286%"
  assert.equal(el.textContent, '286%');
  MMDApp.tweenNumber(el, 0.0278, pct); // one jump: 286% -> 3%
  while (raf.queue.length) {
    const job = raf.queue.shift();
    raf.now += 16;
    job.fn(raf.now);
    seen.push(el.textContent);
  }
  assert.equal(el.textContent, '3%');
  assert.ok(seen.some((s) => s === '0%'), 'overshoot is clamped at zero, not below it');
  assert.deepEqual(seen.filter((s) => parseFloat(s) < 0), [], 'no negative intermediate');
});

test('tweenNumber first call sets instantly: silence on page load', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-total');
  MMDApp.tweenNumber(el, 780000, MMDApp.fmtSGD);
  assert.equal(el.textContent, 'S$780,000');
  assert.equal(raf.queue.length, 0, 'no animation frames on first set');
});

test('tweenNumber retargets mid-flight and still lands exactly', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-total');
  MMDApp.tweenNumber(el, 1000000, MMDApp.fmtSGD);
  MMDApp.tweenNumber(el, 1500000, MMDApp.fmtSGD);
  runRaf(raf, 100);
  assert.notEqual(el.textContent, 'S$1,500,000', 'still mid-tween');
  MMDApp.tweenNumber(el, 1200000, MMDApp.fmtSGD);
  runRaf(raf, 2000);
  assert.equal(el.textContent, 'S$1,200,000');
});

test('tweenNumber with reduced motion sets the final value instantly', () => {
  const { MMDApp, raf } = loadMotionApp({ reduced: true });
  const el = makeEl('out-total');
  MMDApp.tweenNumber(el, 1000000, MMDApp.fmtSGD);
  MMDApp.tweenNumber(el, 1500000, MMDApp.fmtSGD);
  assert.equal(el.textContent, 'S$1,500,000');
  assert.equal(raf.queue.length, 0, 'no animation frames under reduced motion');
});

test('tweenNumber with a non-finite target shows — and never tweens', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('out-total');
  MMDApp.tweenNumber(el, NaN, MMDApp.fmtSGD);
  assert.equal(el.textContent, '—');
  assert.equal(raf.queue.length, 0);
});

// ---- countUpOnView --------------------------------------------------------
test('countUpOnView starts at S$0, counts up once on scroll into view', () => {
  const { MMDApp, raf, ioInstances } = loadMotionApp({});
  const el = makeEl('tween');
  MMDApp.countUpOnView(el, 160000, MMDApp.fmtSGD);
  assert.equal(el.textContent, 'S$0');
  assert.equal(ioInstances.length, 1, 'one observer watches the element');
  fireIO(ioInstances[0], el, true);
  runRaf(raf, 2000);
  assert.equal(el.textContent, 'S$160,000');
  assert.equal(ioInstances[0].disconnected, true, 'observer disconnects after firing');
  fireIO(ioInstances[0], el, true);
  assert.equal(raf.queue.length, 0, 'never re-runs');
  assert.equal(el.textContent, 'S$160,000');
});

test('countUpOnView with reduced motion shows the final value immediately', () => {
  const { MMDApp, raf, ioInstances } = loadMotionApp({ reduced: true });
  const el = makeEl('tween');
  MMDApp.countUpOnView(el, 160000, MMDApp.fmtSGD);
  assert.equal(el.textContent, 'S$160,000');
  assert.equal(ioInstances.length, 0, 'no observer under reduced motion');
  assert.equal(raf.queue.length, 0);
});

// ---- reveal ---------------------------------------------------------------
test('initReveal tags cards, staggers siblings, reveals once, never re-hides', () => {
  const cards = [makeEl('c1'), makeEl('c2'), makeEl('c3')];
  makeParent(cards);
  const sections = [makeEl('s1'), makeEl('s2')];
  makeParent(sections);
  const { MMDApp, ioInstances } = loadMotionApp({
    query: {
      '.wrap .grid .card': cards,
      '.wrap section.card': sections,
    },
  });
  MMDApp.initReveal();
  cards.forEach((c) => assert.ok(c._classes.has('reveal'), 'hub card tagged'));
  assert.equal(cards[0].style.transitionDelay, undefined);
  assert.equal(cards[1].style.transitionDelay, '40ms');
  assert.equal(cards[2].style.transitionDelay, '80ms');
  assert.ok(!sections[0]._classes.has('reveal'), 'first section (the form) left alone');
  assert.ok(sections[1]._classes.has('reveal'), 'later section tagged');
  assert.equal(ioInstances.length, 1, 'one shared observer');
  fireIO(ioInstances[0], cards[0], true);
  assert.ok(cards[0]._classes.has('reveal-visible'), 'visible once in view');
  fireIO(ioInstances[0], cards[0], false);
  assert.ok(cards[0]._classes.has('reveal-visible'), 'scroll-up never re-hides');
  fireIO(ioInstances[0], cards[0], true);
  assert.ok(cards[0]._classes.has('reveal-visible'), 're-trigger is a no-op');
});

test('initReveal with reduced motion reveals everything instantly', () => {
  const cards = [makeEl('c1'), makeEl('c2')];
  makeParent(cards);
  const { MMDApp, ioInstances } = loadMotionApp({
    reduced: true,
    query: { '.wrap .grid .card': cards, '.wrap section.card': [] },
  });
  MMDApp.initReveal();
  cards.forEach((c) => assert.ok(c._classes.has('reveal-visible')));
  assert.equal(ioInstances.length, 0, 'no observer under reduced motion');
});

test('revealNow fades a panel in on the next frame', () => {
  const { MMDApp, raf } = loadMotionApp({});
  const el = makeEl('result');
  MMDApp.revealNow(el);
  assert.ok(el._classes.has('reveal'));
  assert.ok(!el._classes.has('reveal-visible'), 'not visible until the next frame');
  runRaf(raf, 100);
  assert.ok(el._classes.has('reveal-visible'));
});

test('revealNow with reduced motion shows the panel instantly', () => {
  const { MMDApp, raf } = loadMotionApp({ reduced: true });
  const el = makeEl('result');
  MMDApp.revealNow(el);
  assert.ok(el._classes.has('reveal-visible'));
  assert.equal(raf.queue.length, 0);
});

// ---- chart line draw-in ---------------------------------------------------
test('lineChart arms the draw on first render and draws once in view', () => {
  const { MMDApp, ioInstances } = loadMotionApp({});
  const el = makeEl('chart');
  MMDApp.lineChart(el, [{ x: 0, y: 0 }, { x: 1, y: 100 }, { x: 2, y: 200 }], {});
  assert.match(el.innerHTML, /<path[^>]*pathLength="1" class="chart-line"/,
    'first render carries the draw attributes');
  const path = el.querySelector('.chart-line');
  assert.ok(path, 'path found');
  assert.ok(!path.classList.contains('is-drawn'), 'hidden until in view');
  assert.equal(ioInstances.length, 1, 'one observer watches the chart');
  fireIO(ioInstances[0], el, true);
  assert.ok(path.classList.contains('is-drawn'), 'draws when in view');
  assert.equal(ioInstances[0].disconnected, true, 'observer disconnects after firing');
  // A second render (input change) shows the line fully drawn, no animation.
  MMDApp.lineChart(el, [{ x: 0, y: 0 }, { x: 1, y: 100 }, { x: 2, y: 300 }], {});
  assert.doesNotMatch(el.innerHTML, /chart-line/);
  assert.doesNotMatch(el.innerHTML, /pathLength/);
  assert.match(el.innerHTML, /<path d="M[^"]*" fill="none" stroke="#0e6b4a" stroke-width="2.5"\/>/,
    'line is fully drawn, markup otherwise unchanged');
  assert.equal(ioInstances.length, 1, 'no new observer on re-render');
});

test('lineChart waits below the fold; a re-render before view re-arms cleanly', () => {
  const { MMDApp, ioInstances } = loadMotionApp({});
  const el = makeEl('chart');
  MMDApp.lineChart(el, [{ x: 0, y: 0 }, { x: 1, y: 100 }], {});
  fireIO(ioInstances[0], el, false);
  assert.ok(!el.querySelector('.chart-line').classList.contains('is-drawn'),
    'not drawn while out of view');
  // Input change re-renders while still below the fold.
  MMDApp.lineChart(el, [{ x: 0, y: 0 }, { x: 1, y: 150 }], {});
  assert.equal(ioInstances.length, 2, 'second render creates a fresh observer');
  assert.equal(ioInstances[0].disconnected, true, 'stale observer disconnected');
  assert.match(el.innerHTML, /class="chart-line"/, 'still armed, not drawn');
  // The stale observer firing late must not draw the new line.
  fireIO(ioInstances[0], el, true);
  assert.ok(!el.querySelector('.chart-line').classList.contains('is-drawn'),
    'stale observer is a no-op');
  fireIO(ioInstances[1], el, true);
  assert.ok(el.querySelector('.chart-line').classList.contains('is-drawn'),
    'fresh observer draws');
});

test('lineChart with reduced motion renders the line fully drawn immediately', () => {
  const { MMDApp, ioInstances } = loadMotionApp({ reduced: true });
  const el = makeEl('chart');
  MMDApp.lineChart(el, [{ x: 0, y: 0 }, { x: 1, y: 100 }], { targetY: 150, targetLabel: 'FIRE number S$150,000' });
  assert.doesNotMatch(el.innerHTML, /chart-line/);
  assert.doesNotMatch(el.innerHTML, /pathLength/);
  assert.match(el.innerHTML, /<path d="M[^"]*" fill="none" stroke="#0e6b4a" stroke-width="2.5"\/>/,
    'line fully drawn');
  assert.match(el.innerHTML, /stroke-dasharray="5,4"/, 'red target line untouched');
  assert.match(el.innerHTML, /<circle[^>]*fill="#0e6b4a"/, 'end dot untouched');
  assert.equal(ioInstances.length, 0, 'no observer under reduced motion');
});

// ---- CSS ------------------------------------------------------------------
test('styles.css: chart line draws in 800ms, fully drawn when reduced motion', () => {
  const css = read('styles.css');
  assert.match(css, /\.chart-line\s*\{[^}]*stroke-dasharray:\s*1;[^}]*stroke-dashoffset:\s*1;[^}]*transition:\s*stroke-dashoffset 800ms ease-out/s,
    'line starts hidden, draws over 800ms');
  assert.match(css, /\.chart-line\.is-drawn\s*\{[^}]*stroke-dashoffset:\s*0;/,
    'drawn state is fully drawn');
  assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.chart-line\s*\{[^}]*transition:\s*none;/,
    'reduced motion disables the draw transition');
});

test('styles.css: press state, reveal, link draw, reduced-motion fallback', () => {
  const css = read('styles.css');
  assert.match(css, /\.btn:active[^{]*\{[^}]*transform:\s*scale\(0\.97\)/,
    'buttons press in 150ms');
  assert.match(css, /transition:\s*transform 150ms ease-out/,
    'press transition is 150ms');
  assert.match(css, /\.reveal\s*\{[^}]*opacity:\s*0;[^}]*transform:\s*translateY\(8px\)/,
    'reveal starts 8px down and transparent');
  assert.match(css, /\.reveal\s*\{[^}]*transition:\s*opacity 400ms ease-out,\s*transform 400ms ease-out/,
    'reveal is 400ms');
  assert.match(css, /::after\s*\{[^}]*transform:\s*scaleX\(0\)[^}]*transition:\s*transform 300ms ease-out/,
    'link underline draws in 300ms via scaleX');
  assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.reveal\s*\{[^}]*opacity:\s*1;[^}]*transition:\s*none;/s,
    'reduced motion makes reveals instantly visible');
});

// ---- wiring ---------------------------------------------------------------
test('calculator pages wire their headline figures through tweenNumber', () => {
  const fire = read('fire.html');
  assert.match(fire, /tweenNumber\(document\.getElementById\('out-fire-number'\), r\.fireNumber/);
  assert.match(fire, /tweenNumber\(document\.getElementById\('out-gap'\), r\.freedomGap/);
  assert.match(fire, /tweenNumber\(document\.getElementById\('out-coast'\), r\.coastNumber/);
  assert.match(fire, /tweenNumber\(cov, r\.coverage/);
  const passive = read('passive-income.html');
  assert.match(passive, /tweenNumber\(document\.getElementById\('out-genuine'\), r\.genuineAnnual/);
  assert.match(passive, /tweenNumber\(document\.getElementById\('out-genuine-head'\), r\.genuineAnnual/);
  assert.match(passive, /tweenNumber\(document\.getElementById\('out-annual'\), r\.annualDist/);
  const nw = read('net-worth.html');
  assert.match(nw, /tweenNumber\(document\.getElementById\('out-total'\), r\.total/);
  assert.match(nw, /tweenNumber\(document\.getElementById\('out-investable'\), r\.investable/);
  assert.match(nw, /tweenNumber\(dtaEl, r\.debtToAsset/);
  const report = read('report.html');
  assert.equal((report.match(/countUpOnView\(/g) || []).length, 3,
    'report counts up all three headline figures');
  assert.equal((report.match(/<span data-tween>/g) || []).length, 3,
    'report wraps each headline figure for the count-up');
  const assess = read('assessment.html');
  assert.match(assess, /MMDApp\.revealNow\(document\.getElementById\('result'\)\)/);
});

test('export builders are untouched by the motion work', () => {
  const app = read('app.js');
  assert.match(app, /function buildSummaryHtml/);
  assert.match(app, /function buildSummaryPng/);
  assert.match(app, /function parseSummaryLines/);
});
