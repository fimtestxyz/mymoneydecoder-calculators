// Clean-URL round (2026-11-29): calculator pages link to each other with
// root-relative clean URLs (/tools/<slug>), and vercel.json maps clean
// URLs to the .html files with 301s from the old .html URLs. Run:
//   node --test test/clean-urls.test.mjs   (from mmd-calc-nav)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFileSync(join(dir, rel), 'utf8');

const PAGES = ['assessment.html', 'fire.html', 'index.html', 'net-worth.html', 'passive-income.html', 'report.html'];
const SLUGS = ['assessment', 'fire', 'net-worth', 'passive-income', 'report'];

test('no href="*.html" tool links remain in any calculator page', () => {
  for (const page of PAGES) {
    const html = src(page);
    assert.doesNotMatch(html, /href="[^"]*\.html"/, `${page} has no .html href`);
    assert.ok(html.includes('href="/tools/'), `${page} links clean tool URLs`);
  }
});

test('export download filenames stay .html (they are files, not links)', () => {
  for (const page of ['assessment.html', 'fire.html', 'net-worth.html', 'passive-income.html', 'report.html']) {
    assert.match(src(page), /filename: '[^']*\.html'/, `${page} keeps export filename`);
  }
});

test('calculators.js registry urls are clean root-relative URLs', () => {
  const js = src('calculators.js');
  for (const slug of ['net-worth', 'passive-income', 'fire']) {
    assert.ok(js.includes(`url: '/tools/${slug}'`), `registry ${slug} is clean`);
  }
  assert.doesNotMatch(js, /url: '[^']*\.html'/);
});

// Minimal Vercel routing trace: redirects first, then rewrites.
function trace(config, path) {
  for (const r of config.redirects || []) {
    if (r.source === path) return { status: r.statusCode, to: r.destination };
  }
  for (const w of config.rewrites || []) {
    if (w.source === path) return { status: 200, to: w.destination, rewritten: true };
  }
  return { status: 200, to: path, native: true };
}

test('vercel.json: .html 301s to clean URLs, clean URLs rewrite to .html files, no loops', () => {
  const config = JSON.parse(src('vercel.json'));
  assert.equal(config.redirects.length, 10);
  for (const r of config.redirects) assert.equal(r.statusCode, 301, `${r.source} is 301`);
  assert.equal(config.rewrites.length, 7);
  for (const slug of SLUGS) {
    // Old URLs redirect to the clean URL…
    assert.equal(trace(config, `/${slug}.html`).to, `/tools/${slug}`);
    assert.equal(trace(config, `/tools/${slug}.html`).to, `/tools/${slug}`);
    // …and the clean URL serves the file.
    const clean = trace(config, `/tools/${slug}`);
    assert.equal(clean.status, 200);
    assert.equal(clean.to, `/${slug}.html`);
  }
  assert.equal(trace(config, '/tools').to, '/index.html');
  // No redirect destination is itself a redirect source (no loops).
  const sources = new Set(config.redirects.map((r) => r.source));
  for (const r of config.redirects) assert.ok(!sources.has(r.destination), `${r.destination} is not a redirect source`);
  // The native calculator page is untouched by every rule.
  const untouched = trace(config, '/tools/freedom-calculator');
  assert.equal(untouched.native, true);
  assert.equal(untouched.to, '/tools/freedom-calculator');
});
