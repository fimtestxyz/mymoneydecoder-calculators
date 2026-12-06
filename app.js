// MyMoneyDecoder — shared app logic: data store, formatting, charts.
// The store is anonymous by default: nothing is written to localStorage
// unless the user opts in via the "Remember my inputs" toggle.
(function (root) {
  'use strict';

  var DATA_KEY = 'mmd-shared-v1';
  var CONSENT_KEY = 'mmd-consent';

  // The shared model lives in sessionStorage: calculators on different
  // pages pre-fill each other within this tab, and everything vanishes
  // when the tab closes. localStorage is used ONLY when the user opts in
  // ("Remember my inputs"), so numbers persist across visits.
  var memory = {};

  function isConsented() {
    try { return localStorage.getItem(CONSENT_KEY) === 'on'; } catch (e) { return false; }
  }
  function setConsent(on) {
    try {
      localStorage.setItem(CONSENT_KEY, on ? 'on' : 'off');
      if (on) localStorage.setItem(DATA_KEY, JSON.stringify(memory));
      else localStorage.removeItem(DATA_KEY);
    } catch (e) { /* private mode: stay in session */ }
    refreshConsentUI();
  }
  function loadStored() {
    try {
      var raw = sessionStorage.getItem(DATA_KEY);
      if (raw) { memory = JSON.parse(raw) || {}; return; }
    } catch (e) {}
    if (!isConsented()) return;
    try {
      var saved = localStorage.getItem(DATA_KEY);
      if (saved) memory = JSON.parse(saved) || {};
    } catch (e) { memory = {}; }
  }
  function persist() {
    try { sessionStorage.setItem(DATA_KEY, JSON.stringify(memory)); } catch (e) {}
    if (isConsented()) {
      try { localStorage.setItem(DATA_KEY, JSON.stringify(memory)); } catch (e) {}
    }
  }
  function get(key, fallback) {
    var v = memory[key];
    return (v === undefined || v === null || v === '') ? fallback : v;
  }
  function set(key, value) {
    memory[key] = value;
    persist();
  }
  // Remove a key entirely (never write 0 for an empty field — a 0 would
  // wipe a value another calculator stored).
  function remove(key) {
    delete memory[key];
    persist();
  }
  function clearAll() {
    memory = {};
    try {
      sessionStorage.removeItem(DATA_KEY);
      localStorage.removeItem(DATA_KEY);
      localStorage.removeItem(CONSENT_KEY);
    } catch (e) {}
    refreshConsentUI();
  }

  // ---- formatting -------------------------------------------------------
  function fmtSGD(n, decimals) {
    if (!Number.isFinite(n)) return '—';
    return 'S$' + n.toLocaleString('en-SG', {
      minimumFractionDigits: decimals || 0,
      maximumFractionDigits: decimals || 0 });
  }
  function fmtNum(n, decimals) {
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('en-SG', {
      minimumFractionDigits: decimals || 0,
      maximumFractionDigits: decimals === undefined ? 0 : decimals });
  }
  function fmtPct(frac, decimals) {
    if (!Number.isFinite(frac)) return '—';
    return (frac * 100).toFixed(decimals === undefined ? 1 : decimals) + '%';
  }
  function fmtYears(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    if (n >= 60) return '60+ years';
    return n + (n === 1 ? ' year' : ' years');
  }
  function parseMoney(str) {
    if (typeof str === 'number') return str;
    var n = parseFloat(String(str || '').replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  // The one disclaimer, used in every page footer and every export.
  var DISCLAIMER = 'These calculators are educational tools, not financial advice. ' +
    'Figures are estimates based on the assumptions you enter — consider speaking ' +
    'to a licensed adviser before acting on them.';

  // ---- input display formatting -----------------------------------------
  // fmtInput: thousands separators for display, e.g. 1250000 -> "1,250,000".
  // String-based so decimals survive untouched ("5.5" stays "5.5", "5."
  // stays "5.") and empty / partial input is never mangled.
  function fmtInput(v) {
    if (v === null || v === undefined) return '';
    var s = String(v).replace(/,/g, '').trim();
    if (s === '' || s === '-' || s === '.' || s === '-.') return s;
    var m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
    if (!m) return s;
    var intPart = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return m[1] + intPart + (m[3] !== undefined ? '.' + m[3] : '');
  }
  // Canonicalise one field's display: strip anything that is not part of
  // a number, then group the integer part. type="number" fields (age)
  // are left alone — the browser cannot display commas in them.
  function formatInputEl(el) {
    if (!el || el.type === 'number') return;
    var v = String(el.value || '');
    if (v === '') return;
    el.value = fmtInput(v.replace(/[^0-9.\-]/g, ''));
  }
  // Live formatting with caret preservation: reformat as the user types
  // and put the caret back after the same count of typed characters, so
  // editing in the middle of a number does not jump to the end.
  function formatLive(el) {
    if (!el || el.type === 'number') return;
    var oldVal = String(el.value || '');
    if (oldVal === '') return;
    var start = (typeof el.selectionStart === 'number')
      ? el.selectionStart : oldVal.length;
    var clean = oldVal.replace(/[^0-9.\-]/g, '');
    var before = oldVal.slice(0, start).replace(/[^0-9.\-]/g, '');
    var charsBefore = before.length;
    var newVal = fmtInput(clean);
    if (newVal === oldVal) return;
    el.value = newVal;
    var pos = 0, seen = 0;
    while (pos < newVal.length && seen < charsBefore) {
      if (newVal[pos] !== ',') seen++;
      pos++;
    }
    try { el.setSelectionRange(pos, pos); } catch (e) {}
  }

  // Per-field clear (×): a small button inside a money/percent input that
  // empties the field so the user can type their own number instead of
  // the preset worked-example value. Type="number" fields (age) are
  // skipped — their values are tiny, and the × would sit on top of the
  // native spinner. The store key is removed, never written as 0.
  function attachFieldClear(el, key, onChange) {
    if (!el || el.type === 'number') return;
    var parent = el.parentNode;
    if (!parent || !document.createElement) return;
    if (parent.classList && parent.classList.contains &&
        parent.classList.contains('input-wrap')) return;
    var wrap = document.createElement('span');
    wrap.classList.add('input-wrap');
    parent.insertBefore(wrap, el);
    wrap.appendChild(el);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.classList.add('input-clear');
    btn.setAttribute('aria-label', 'Clear this value');
    btn.textContent = '×';
    wrap.appendChild(btn);
    function sync() {
      if (wrap.classList && wrap.classList.toggle) {
        wrap.classList.toggle('has-value', String(el.value || '') !== '');
      }
    }
    btn.addEventListener('click', function () {
      el.value = '';
      remove(key);
      sync();
      if (onChange) onChange();
      if (el.focus) el.focus();
    });
    el.addEventListener('input', sync);
    el.addEventListener('blur', sync);
    sync();
  }

  // Reset a page's bound inputs to their HTML defaults (the value=
  // attributes), update the shared store to match, and recompute.
  // Fields with no default are emptied and their store key removed —
  // never saved as 0, so another calculator's value is not wiped and a
  // cleared value is not resurrected by another page's pre-fill.
  function clearPage(bindings, onChange) {
    bindings.forEach(function (b) {
      var el = document.getElementById(b.id);
      if (!el) return;
      var def = (el.defaultValue !== undefined && el.defaultValue !== null)
        ? String(el.defaultValue) : '';
      el.value = def;
      formatInputEl(el);
      if (def !== '') set(b.key, parseMoney(def));
      else remove(b.key);
    });
    if (onChange) onChange();
  }

  // ---- export ------------------------------------------------------------
  // One shared shape for every downloadable / copyable summary.
  // Brand header first (identical format to the native calculators), then
  // the calculator title, the date, the lines, and the disclaimer.
  function buildSummaryText(title, lines) {
    var date = new Date().toLocaleDateString('en-SG', {
      day: 'numeric', month: 'long', year: 'numeric' });
    return 'MyMoneyDecoder — Decode Money. Design Freedom.\n' +
      'mymoneydecoder.com\n\n' +
      title + '\n' + date + '\n\n' +
      lines.join('\n') + '\n\n---\n' + DISCLAIMER;
  }
  // Escape every piece of content before it goes into HTML, so a value
  // can never break out of the page (e.g. "&" in "FIRE & Freedom").
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  // Inline CSS for the HTML export — deliberately small, print-friendly,
  // and byte-identical to the native calculators' copy in
  // components/CalculatorExport.tsx. No external assets, no scripts.
  var EXPORT_HTML_CSS =
    '*{box-sizing:border-box}\n' +
    'body{margin:0;background:#F7F6F1;color:#10233E;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.6}\n' +
    'header{background:#10233E;color:#fff;padding:28px 0}\n' +
    '.brand{font-size:26px;font-weight:800}\n' +
    '.tagline{font-size:15px;margin-top:2px;opacity:.92}\n' +
    '.site{font-size:13px;margin-top:6px;color:#C5A66A}\n' +
    '.wrap{max-width:680px;margin:0 auto;padding-left:20px;padding-right:20px}\n' +
    'main.wrap{padding-top:28px;padding-bottom:40px}\n' +
    'h1{font-size:26px;line-height:1.25;margin:0 0 4px}\n' +
    '.date{color:#334155;font-size:14px;margin:0 0 20px}\n' +
    '.card{background:#fff;border-left:4px solid #C5A66A;border-radius:8px;padding:8px 20px;margin:0 0 24px}\n' +
    '.card p{margin:10px 0}\n' +
    '.row{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:1px solid #E8E4DA}\n' +
    '.row:last-child{border-bottom:0}\n' +
    '.row .label{font-weight:700}\n' +
    '.row .value{flex:1;min-width:0;text-align:right}\n' +
    'h2{font-size:18px;margin:28px 0 8px}\n' +
    'ul{margin:0 0 8px;padding-left:20px}\n' +
    'li{margin:6px 0}\n' +
    'footer{margin-top:32px;padding-top:16px;border-top:1px solid #DCE9E1;font-size:13px;color:#334155}\n' +
    'footer p{margin:0 0 8px}\n' +
    '@media print{body{background:#fff}header{-webkit-print-color-adjust:exact;print-color-adjust:exact}}';
  function splitLabelValue(line) {
    var idx = line.indexOf(': ');
    if (idx === -1) return null;
    return { label: line.slice(0, idx), value: line.slice(idx + 2) };
  }
  // Parse the export `lines` into blocks. Rules (same as the native
  // calculators' parseExportLines — keep them in sync):
  // - "" separates blocks; the first block is the results block.
  // - A line ending with ":" (and not starting with "- ") opens a section.
  // - A "- " line is a bullet of the current section (label/value split
  //   on the first ": " when present, else plain text).
  // - Any other line is a result row in the results block, or a plain
  //   item of the current section (a numbered line under a heading, or
  //   a trailing "Assumptions: …" sentence).
  function parseSummaryLines(lines) {
    var blocks = [];
    var current = null;
    var i, line, body, split;
    for (i = 0; i < lines.length; i++) {
      line = lines[i];
      if (line === '') { current = null; continue; }
      if (line.slice(-1) === ':' && line.indexOf('- ') !== 0) {
        current = { kind: 'section', heading: line.slice(0, -1), items: [] };
        blocks.push(current);
        continue;
      }
      if (line.indexOf('- ') === 0) {
        body = line.slice(2);
        if (body === '') continue;
        if (!current || current.kind === 'results') {
          current = { kind: 'section', heading: '', items: [] };
          blocks.push(current);
        }
        split = splitLabelValue(body);
        current.items.push(split || { text: body });
        continue;
      }
      split = splitLabelValue(line);
      if (current && current.kind === 'section') {
        current.items.push(split || { text: line });
      } else {
        if (!current || current.kind !== 'results') {
          current = { kind: 'results', rows: [] };
          blocks.push(current);
        }
        current.rows.push(split || { text: line });
      }
    }
    return blocks;
  }
  function renderSummaryBlocks(blocks) {
    var html = '';
    var i, j, block, row, hasRows;
    for (i = 0; i < blocks.length; i++) {
      block = blocks[i];
      if (block.kind === 'results') {
        hasRows = false;
        for (j = 0; j < block.rows.length; j++) {
          if (block.rows[j].label !== undefined) { hasRows = true; break; }
        }
        if (hasRows) {
          html += '<div class="card">';
          for (j = 0; j < block.rows.length; j++) {
            row = block.rows[j];
            if (row.label !== undefined) {
              html += '<div class="row"><span class="label">' + escapeHtml(row.label) +
                '</span><span class="value">' + escapeHtml(row.value) + '</span></div>';
            } else {
              html += '<p>' + escapeHtml(row.text) + '</p>';
            }
          }
          html += '</div>';
        } else {
          for (j = 0; j < block.rows.length; j++) {
            row = block.rows[j];
            if (row.text !== undefined) html += '<p>' + escapeHtml(row.text) + '</p>';
          }
        }
        continue;
      }
      if (block.heading) html += '<h2>' + escapeHtml(block.heading) + '</h2>';
      if (block.items.length > 0) {
        html += '<ul>';
        for (j = 0; j < block.items.length; j++) {
          row = block.items[j];
          if (row.label !== undefined) {
            html += '<li><strong>' + escapeHtml(row.label) + ':</strong> ' +
              escapeHtml(row.value) + '</li>';
          } else {
            html += '<li>' + escapeHtml(row.text) + '</li>';
          }
        }
        html += '</ul>';
      }
    }
    return html;
  }
  // Branded HTML export: a single self-contained page (inline CSS only,
  // no external assets, no scripts) with the user's results and the
  // brand header/footer. Built fresh on every download, like the text.
  // Copy stays plain text (buildSummaryText) so it pastes cleanly.
  function buildSummaryHtml(title, lines) {
    var date = new Date().toLocaleDateString('en-SG', {
      day: 'numeric', month: 'long', year: 'numeric' });
    return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + escapeHtml(title) + ' — MyMoneyDecoder</title>' +
      '<style>' + EXPORT_HTML_CSS + '</style></head><body>' +
      '<header><div class="wrap">' +
      '<div class="brand">MyMoneyDecoder</div>' +
      '<div class="tagline">Decode Money. Design Freedom.</div>' +
      '<div class="site">mymoneydecoder.com</div>' +
      '</div></header>' +
      '<main class="wrap">' +
      '<h1>' + escapeHtml(title) + '</h1>' +
      '<p class="date">' + escapeHtml(date) + '</p>' +
      renderSummaryBlocks(parseSummaryLines(lines)) +
      '<footer><p>' + escapeHtml(DISCLAIMER) + '</p>' +
      '<p>Generated on ' + escapeHtml(date) + ' · mymoneydecoder.com</p>' +
      '</footer></main></body></html>';
  }
  // ---- PNG export (Canvas 2D, no dependencies) -------------------------
  // The same summary as buildSummaryHtml, drawn onto a canvas at 2x
  // scale with the same brand tokens. Layout is a single pass over the
  // parsed blocks: wrapping uses ctx.measureText, ops are collected with
  // absolute positions, the canvas is then sized to the measured height,
  // and the ops are drawn. Reuses parseSummaryLines, so PNG and HTML
  // render identical blocks — keep in sync with the native calculators'
  // renderExportPng in components/CalculatorExport.tsx.
  var PNG_EXPORT_WIDTH = 960;
  var PNG_EXPORT_SCALE = 2;
  var PNG_FONT_FAMILY =
    '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  var PNG_NAVY = '#10233E';
  var PNG_IVORY = '#F7F6F1';
  var PNG_GOLD = '#C5A66A';
  var PNG_SLATE = '#334155';
  var PNG_WHITE = '#FFFFFF';
  var PNG_SEPARATOR = '#E8E4DA';
  var PNG_FOOTER_LINE = '#DCE9E1';
  var PNG_PAD_X = 48;
  var PNG_CONTENT_W = 864;
  var PNG_CONTENT_RIGHT = PNG_PAD_X + PNG_CONTENT_W;
  var PNG_HEADER_H = 150;
  function pngFont(size, bold) {
    return (bold ? '700 ' : '') + size + 'px ' + PNG_FONT_FAMILY;
  }
  function pngMeasure(ctx, text, font) {
    ctx.font = font;
    return ctx.measureText(text).width;
  }
  // Greedy word wrap with bold-aware runs; a single word wider than the
  // line is hard-split by characters so nothing can overflow the canvas.
  function pngWrapRich(ctx, runs, fontSize, maxWidth) {
    var words = [];
    var i, j, run, parts;
    for (i = 0; i < runs.length; i++) {
      run = runs[i];
      parts = run.text.split(/\s+/);
      for (j = 0; j < parts.length; j++) {
        if (parts[j] !== '') words.push({ text: parts[j], bold: run.bold });
      }
    }
    var lines = [];
    var line = [];
    var width = 0;
    var wi = 0;
    while (wi < words.length) {
      var word = words[wi];
      var font = pngFont(fontSize, word.bold);
      var ww = pngMeasure(ctx, word.text, font);
      if (line.length === 0 && ww > maxWidth) {
        var rest = word.text;
        while (rest !== '') {
          var take = 0;
          var k;
          for (k = 1; k <= rest.length; k++) {
            if (pngMeasure(ctx, rest.slice(0, k), font) <= maxWidth) take = k;
            else break;
          }
          if (take === 0) take = 1;
          lines.push([{ text: rest.slice(0, take), bold: word.bold }]);
          rest = rest.slice(take);
        }
        wi++;
        continue;
      }
      var gap = line.length === 0 ? 0 : pngMeasure(ctx, ' ', font);
      if (line.length > 0 && width + gap + ww > maxWidth) {
        lines.push(line);
        line = [];
        width = 0;
        continue;
      }
      line.push(word);
      width += (line.length === 1 ? 0 : gap) + ww;
      wi++;
    }
    if (line.length > 0) lines.push(line);
    return lines;
  }
  // Single-style wrap: one fillText per line.
  function pngWrap(ctx, text, fontSize, bold, maxWidth) {
    var wrapped = pngWrapRich(ctx, [{ text: text, bold: bold }], fontSize, maxWidth);
    var out = [];
    var i, j, line;
    for (i = 0; i < wrapped.length; i++) {
      line = wrapped[i];
      var s = '';
      for (j = 0; j < line.length; j++) s += (s === '' ? '' : ' ') + line[j].text;
      out.push(s);
    }
    return out;
  }
  // Draw one wrapped rich line, grouping same-bold words into one
  // fillText per segment (bold label, then regular value).
  function pngDrawRichLine(ctx, ops, line, x, baselineY, fontSize, fill) {
    var cx = x;
    var i = 0;
    while (i < line.length) {
      var bold = line[i].bold;
      var j = i;
      var text = '';
      while (j < line.length && line[j].bold === bold) {
        text += (text === '' ? '' : ' ') + line[j].text;
        j++;
      }
      var font = pngFont(fontSize, bold);
      if (text !== '') {
        ops.push({ kind: 'text', x: cx, y: baselineY, text: text, font: font, fill: fill });
      }
      cx += pngMeasure(ctx, text, font);
      if (j < line.length) {
        cx += pngMeasure(ctx, ' ', pngFont(fontSize, line[j].bold));
      }
      i = j;
    }
  }
  // Lay out the summary into draw ops (rects + texts with absolute
  // positions) and the total height in logical pixels. The background
  // and header-band rects are prepended once the height is known.
  function buildSummaryPngOps(ctx, title, lines, date) {
    var ops = [];
    var blocks = parseSummaryLines(lines);
    var i, j, r, row, labelLines, valueLines, labelW, valueMaxW, rowH, w;
    var paraLines, runs, wrapped, li, baselineY;
    // Header text (navy band + ivory page rects prepended at the end).
    ops.push({ kind: 'text', x: PNG_PAD_X, y: 62, text: 'MyMoneyDecoder',
      font: pngFont(40, true), fill: PNG_WHITE });
    ops.push({ kind: 'text', x: PNG_PAD_X, y: 94, text: 'Decode Money. Design Freedom.',
      font: pngFont(20, false), fill: PNG_WHITE, alpha: 0.92 });
    ops.push({ kind: 'text', x: PNG_PAD_X, y: 124, text: 'mymoneydecoder.com',
      font: pngFont(17, false), fill: PNG_GOLD });
    var y = PNG_HEADER_H + 36;
    // Title + date.
    ops.push({ kind: 'text', x: PNG_PAD_X, y: y + 34, text: title,
      font: pngFont(34, true), fill: PNG_NAVY });
    y += 46;
    ops.push({ kind: 'text', x: PNG_PAD_X, y: y + 17, text: date,
      font: pngFont(17, false), fill: PNG_SLATE });
    y += 26;
    y += 24;
    for (i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      if (block.kind === 'results') {
        var hasRows = false;
        for (j = 0; j < block.rows.length; j++) {
          if (block.rows[j].label !== undefined) { hasRows = true; break; }
        }
        if (hasRows) {
          var cardTop = y;
          var cardOpIndex = ops.length;
          var innerX = PNG_PAD_X + 24;
          var innerRight = PNG_CONTENT_RIGHT - 24;
          var innerW = innerRight - innerX;
          y += 16;
          for (r = 0; r < block.rows.length; r++) {
            row = block.rows[r];
            if (row.label !== undefined) {
              labelLines = pngWrap(ctx, row.label, 20, true, 408);
              labelW = 0;
              for (j = 0; j < labelLines.length; j++) {
                labelW = Math.max(labelW, pngMeasure(ctx, labelLines[j], pngFont(20, true)));
              }
              valueMaxW = Math.max(200, innerW - labelW - 24);
              valueLines = pngWrap(ctx, row.value, 20, false, valueMaxW);
              rowH = Math.max(labelLines.length, valueLines.length) * 30;
              for (j = 0; j < labelLines.length; j++) {
                if (labelLines[j] !== '') {
                  ops.push({ kind: 'text', x: innerX, y: y + 20 + j * 30,
                    text: labelLines[j], font: pngFont(20, true), fill: PNG_NAVY });
                }
              }
              for (j = 0; j < valueLines.length; j++) {
                if (valueLines[j] !== '') {
                  w = pngMeasure(ctx, valueLines[j], pngFont(20, false));
                  ops.push({ kind: 'text', x: innerRight - w, y: y + 20 + j * 30,
                    text: valueLines[j], font: pngFont(20, false), fill: PNG_NAVY });
                }
              }
              y += rowH;
            } else {
              paraLines = pngWrap(ctx, row.text, 20, false, innerW);
              for (j = 0; j < paraLines.length; j++) {
                if (paraLines[j] !== '') {
                  ops.push({ kind: 'text', x: innerX, y: y + 20 + j * 30,
                    text: paraLines[j], font: pngFont(20, false), fill: PNG_NAVY });
                }
              }
              y += paraLines.length * 30;
            }
            if (r < block.rows.length - 1) {
              y += 8;
              ops.push({ kind: 'rect', x: innerX, y: y, w: innerW, h: 1, fill: PNG_SEPARATOR });
              y += 8;
            }
          }
          y += 16;
          ops.splice(cardOpIndex, 0,
            { kind: 'rect', x: PNG_PAD_X, y: cardTop, w: PNG_CONTENT_W, h: y - cardTop, fill: PNG_WHITE },
            { kind: 'rect', x: PNG_PAD_X, y: cardTop, w: 6, h: y - cardTop, fill: PNG_GOLD });
          y += 28;
        } else {
          for (j = 0; j < block.rows.length; j++) {
            row = block.rows[j];
            if (row.text === undefined || row.text === '') continue;
            paraLines = pngWrap(ctx, row.text, 20, false, PNG_CONTENT_W);
            for (var p = 0; p < paraLines.length; p++) {
              if (paraLines[p] !== '') {
                ops.push({ kind: 'text', x: PNG_PAD_X, y: y + 20 + p * 30,
                  text: paraLines[p], font: pngFont(20, false), fill: PNG_NAVY });
              }
            }
            y += paraLines.length * 30 + 6;
          }
          y += 28;
        }
        continue;
      }
      // Section.
      if (block.heading) {
        y += 12;
        ops.push({ kind: 'text', x: PNG_PAD_X, y: y + 24, text: block.heading,
          font: pngFont(24, true), fill: PNG_NAVY });
        y += 34;
      }
      for (j = 0; j < block.items.length; j++) {
        var item = block.items[j];
        runs = item.label !== undefined
          ? [{ text: item.label + ':', bold: true }, { text: ' ' + item.value, bold: false }]
          : [{ text: item.text, bold: false }];
        wrapped = pngWrapRich(ctx, runs, 19, PNG_CONTENT_W - 24);
        for (li = 0; li < wrapped.length; li++) {
          baselineY = y + 19 + li * 28;
          if (li === 0) {
            ops.push({ kind: 'text', x: PNG_PAD_X, y: baselineY, text: '•',
              font: pngFont(19, false), fill: PNG_NAVY });
          }
          pngDrawRichLine(ctx, ops, wrapped[li], PNG_PAD_X + 24, baselineY, 19, PNG_NAVY);
        }
        y += wrapped.length * 28 + 8;
      }
      y += 20;
    }
    // Footer.
    y += 32;
    ops.push({ kind: 'rect', x: PNG_PAD_X, y: y, w: PNG_CONTENT_W, h: 1, fill: PNG_FOOTER_LINE });
    y += 20;
    var disclaimerLines = pngWrap(ctx, DISCLAIMER, 16, false, PNG_CONTENT_W);
    for (i = 0; i < disclaimerLines.length; i++) {
      if (disclaimerLines[i] !== '') {
        ops.push({ kind: 'text', x: PNG_PAD_X, y: y + 16 + i * 24,
          text: disclaimerLines[i], font: pngFont(16, false), fill: PNG_SLATE });
      }
    }
    y += disclaimerLines.length * 24;
    y += 10;
    ops.push({ kind: 'text', x: PNG_PAD_X, y: y + 16,
      text: 'Generated on ' + date + ' · mymoneydecoder.com',
      font: pngFont(16, false), fill: PNG_SLATE });
    y += 16;
    y += 40;
    ops.unshift(
      { kind: 'rect', x: 0, y: 0, w: PNG_EXPORT_WIDTH, h: y, fill: PNG_IVORY },
      { kind: 'rect', x: 0, y: 0, w: PNG_EXPORT_WIDTH, h: PNG_HEADER_H, fill: PNG_NAVY });
    return { ops: ops, height: y };
  }
  // Render the summary onto a caller-supplied canvas at 2x scale.
  // Returns false (never throws) when there is no 2D context.
  function buildSummaryPng(title, lines, canvas) {
    try {
      if (!canvas || typeof canvas.getContext !== 'function') return false;
      var measureCtx = canvas.getContext('2d');
      if (!measureCtx) return false;
      var date = new Date().toLocaleDateString('en-SG', {
        day: 'numeric', month: 'long', year: 'numeric' });
      var laid = buildSummaryPngOps(measureCtx, title, lines, date);
      canvas.width = PNG_EXPORT_WIDTH * PNG_EXPORT_SCALE;
      canvas.height = Math.ceil(laid.height) * PNG_EXPORT_SCALE;
      var ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.scale(PNG_EXPORT_SCALE, PNG_EXPORT_SCALE);
      var i, op;
      for (i = 0; i < laid.ops.length; i++) {
        op = laid.ops[i];
        if (op.kind === 'rect') {
          ctx.fillStyle = op.fill;
          ctx.fillRect(op.x, op.y, op.w, op.h);
        } else {
          ctx.font = op.font;
          ctx.fillStyle = op.fill;
          ctx.globalAlpha = op.alpha !== undefined ? op.alpha : 1;
          ctx.fillText(op.text, op.x, op.y);
          ctx.globalAlpha = 1;
        }
      }
      return true;
    } catch (e) { return false; }
  }
  // Download the summary as a PNG file (same Blob + anchor pattern as
  // downloadText). The filename is the HTML filename with .html → .png.
  function downloadSummaryPng(title, lines, filename) {
    return new Promise(function (resolve) {
      try {
        if (typeof document === 'undefined' || typeof Blob === 'undefined') {
          resolve(false); return;
        }
        var canvas = document.createElement('canvas');
        if (!buildSummaryPng(title, lines, canvas)) { resolve(false); return; }
        if (typeof canvas.toBlob !== 'function') { resolve(false); return; }
        canvas.toBlob(function (blob) {
          try {
            if (!blob) { resolve(false); return; }
            if (typeof window === 'undefined') { resolve(false); return; }
            var pngName = filename.replace(/\.html$/, '.png');
            var url = window.URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = pngName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(function () { window.URL.revokeObjectURL(url); }, 500);
            resolve(true);
          } catch (e) { resolve(false); }
        }, 'image/png');
      } catch (e) { resolve(false); }
    });
  }
  // Plain static-page download: build the text in JS, Blob + temp anchor.
  function downloadText(filename, text, mime) {
    try {
      if (typeof Blob === 'undefined') return false;
      if (typeof window === 'undefined' || !document ||
        !document.createElement || !document.body) return false;
      var blob = new Blob([text],
        { type: mime || 'text/plain;charset=utf-8' });
      var url = window.URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { window.URL.revokeObjectURL(url); }, 500);
      return true;
    } catch (e) { return false; }
  }
  function copyText(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard &&
      navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(
        function () { return true; }, function () { return false; });
    }
    try {
      if (typeof document === 'undefined' || !document.createElement ||
        !document.body) return Promise.resolve(false);
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return Promise.resolve(!!ok);
    } catch (e) { return Promise.resolve(false); }
  }
  // Small inline confirmation next to the actions (no alert()).
  function showNote(el, msg, isError) {
    var node = typeof el === 'string' ? document.getElementById(el) : el;
    if (!node) return;
    node.textContent = msg;
    if (node.classList) node.classList.toggle('error', !!isError);
    if (showNote._t) clearTimeout(showNote._t);
    showNote._t = setTimeout(function () {
      node.textContent = '';
      if (node.classList) node.classList.remove('error');
    }, 3500);
  }
  // Wire a page's Download / Copy buttons to a builder that returns
  // { title, filename, lines }. buildExport runs on every click, so the
  // summary always reflects the numbers on screen right now.
  function wireExport(buildExport) {
    var dl = document.getElementById('export-download');
    var cp = document.getElementById('export-copy');
    var note = document.getElementById('action-note');
    if (dl) dl.addEventListener('click', function () {
      var ex = buildExport();
      if (!ex) return;
      var html = buildSummaryHtml(ex.title, ex.lines);
      if (downloadText(ex.filename, html, 'text/html;charset=utf-8')) showNote(note, 'Downloaded ✓');
      else showNote(note, 'Download did not start — try Copy instead.', true);
    });
    if (cp) cp.addEventListener('click', function () {
      var ex = buildExport();
      if (!ex) return;
      var text = buildSummaryText(ex.title, ex.lines);
      copyText(text).then(function (ok) {
        showNote(note, ok ? 'Copied ✓' : 'Copy failed — select the text manually.', !ok);
      });
    });
    var png = document.getElementById('export-png');
    if (png) png.addEventListener('click', function () {
      var ex = buildExport();
      if (!ex) return;
      downloadSummaryPng(ex.title, ex.lines, ex.filename).then(function (ok) {
        showNote(note, ok ? 'Downloaded ✓' : 'Download did not start — try Download instead.', !ok);
      });
    });
  }

  // ---- input binding -----------------------------------------------------
  // Wire a number input to the store: pre-fill from store, save on change,
  // and call onChange() after every edit.
  function bindNumber(id, key, onChange) {
    var el = document.getElementById(id);
    if (!el) return null;
    var stored = get(key, null);
    if (stored !== null && stored !== undefined && stored !== '') {
      el.value = stored;
    }
    // Show thousands separators in the field (money/percent inputs are
    // type="text"; type="number" fields such as age are left alone).
    // parseMoney strips commas, so the store still gets the raw number.
    formatInputEl(el);
    // Save what the calculator shows right now (stored value, or the
    // page default) so the shared model reflects it even before the user
    // types. Without this the Wealth Report says "no numbers yet" for a
    // calculator the user only looked at. Empty inputs are left alone:
    // saving a 0 would wipe a value another calculator already stored
    // (e.g. the expenses field on passive-income.html has no default).
    if (el.value !== '' && el.value !== null && el.value !== undefined) {
      set(key, parseMoney(el.value));
    }
    el.addEventListener('input', function () {
      set(key, parseMoney(el.value));
      formatLive(el);
      if (onChange) onChange();
    });
    el.addEventListener('blur', function () { formatInputEl(el); });
    attachFieldClear(el, key, onChange);
    return el;
  }
  function readNumber(id) {
    var el = document.getElementById(id);
    return el ? parseMoney(el.value) : 0;
  }

  // ---- charts ------------------------------------------------------------
  var PALETTE = ['#16233a', '#b98a2e', '#0e6b4a', '#7a8aa5', '#c96f4a', '#5b7fa6'];
  function donut(el, segments) {
    if (!el) return;
    var total = segments.reduce(function (s, x) { return s + Math.max(0, x.value); }, 0);
    if (total <= 0) { el.innerHTML = '<p class="empty-note">Enter values to see the breakdown.</p>'; return; }
    var stops = [], acc = 0;
    segments.forEach(function (seg, i) {
      var frac = Math.max(0, seg.value) / total;
      var color = seg.color || PALETTE[i % PALETTE.length];
      stops.push(color + ' ' + (acc * 100).toFixed(1) + '% ' + ((acc + frac) * 100).toFixed(1) + '%');
      acc += frac;
    });
    var legend = segments.map(function (seg, i) {
      var color = seg.color || PALETTE[i % PALETTE.length];
      var frac = Math.max(0, seg.value) / total;
      return '<li><span class="swatch" style="background:' + color + '"></span>' +
        seg.label + ' — ' + fmtSGD(seg.value) + ' (' + fmtPct(frac) + ')</li>';
    }).join('');
    el.innerHTML = '<div class="donut-wrap"><div class="donut" style="background:conic-gradient(' +
      stops.join(', ') + ')"></div><ul class="legend">' + legend + '</ul></div>';
  }
  function barRows(el, rows, maxValue) {
    if (!el) return;
    var max = maxValue || Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
    el.innerHTML = rows.map(function (r) {
      var pct = max > 0 ? Math.max(0, r.value) / max * 100 : 0;
      return '<div class="bar-row"><span>' + r.label + '</span>' +
        '<div class="bar-track"><div class="bar-fill ' + (r.cls || '') +
        '" style="width:' + pct.toFixed(1) + '%"></div></div>' +
        '<span style="text-align:right;font-weight:700">' + r.text + '</span></div>';
    }).join('');
  }
  // Simple SVG line chart. points: [{x, y}], targetY: optional dashed line.
  // Draw-in: on the FIRST render the main line draws itself once
  // (~800ms, CSS stroke-dashoffset) when the chart scrolls into view —
  // the same pattern as the main site's calculator charts (FireChart /
  // FreedomChart). The line is rendered with pathLength="1" and the
  // .chart-line class, which hides it (dashoffset 1); an
  // IntersectionObserver adds .is-drawn the first time the chart is
  // visible, and el._mmdChartDrawn remembers it. Every later re-render
  // (inputs re-render the chart on each change) draws the line fully,
  // with no dash attributes and no animation — re-drawing on every
  // keystroke would be constant motion. Reduced motion, or no
  // IntersectionObserver, renders the line fully drawn immediately.
  // Only the main line animates: the red dashed target line, end dot
  // and axis labels are static. stroke-dashoffset is paint-only (no
  // layout), the one exception to the transform/opacity-only rule, named
  // explicitly by the brief.
  function lineChart(el, points, opts) {
    if (!el || !points.length) return;
    opts = opts || {};
    var W = 640, H = 260, padL = 8, padR = 8, padT = 14, padB = 26;
    var maxX = Math.max.apply(null, points.map(function (p) { return p.x; }));
    var maxY = Math.max.apply(null, points.map(function (p) { return p.y; })
      .concat(opts.targetY ? [opts.targetY] : [0]));
    var minY = 0;
    function X(x) { return padL + (x / Math.max(1, maxX)) * (W - padL - padR); }
    function Y(y) { return H - padB - ((y - minY) / Math.max(1, maxY - minY)) * (H - padT - padB); }
    var line = points.map(function (p, i) {
      return (i === 0 ? 'M' : 'L') + X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1);
    }).join(' ');
    var target = '';
    if (opts.targetY) {
      target = '<line x1="' + padL + '" y1="' + Y(opts.targetY) + '" x2="' + (W - padR) +
        '" y2="' + Y(opts.targetY) + '" stroke="#a93226" stroke-width="1.5" stroke-dasharray="5,4"/>' +
        '<text x="' + (W - padR) + '" y="' + (Y(opts.targetY) - 5) + '" font-size="11" fill="#a93226" text-anchor="end">' +
        (opts.targetLabel || '') + '</text>';
    }
    var end = points[points.length - 1];
    var animate = el._mmdChartDrawn !== true &&
      !prefersReducedMotion() && typeof IntersectionObserver !== 'undefined';
    var lineAttrs = animate ? ' pathLength="1" class="chart-line"' : '';
    el.innerHTML = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img">' +
      target +
      '<path d="' + line + '" fill="none" stroke="#0e6b4a" stroke-width="2.5"' + lineAttrs + '/>' +
      '<circle cx="' + X(end.x) + '" cy="' + Y(end.y) + '" r="4" fill="#0e6b4a"/>' +
      '<text x="' + padL + '" y="' + (H - 8) + '" font-size="11" fill="#6b7688">' + (opts.xLabelStart || '') + '</text>' +
      '<text x="' + (W - padR) + '" y="' + (H - 8) + '" font-size="11" fill="#6b7688" text-anchor="end">' + (opts.xLabelEnd || '') + '</text>' +
      '</svg>';
    if (!animate) {
      el._mmdChartDrawn = true;
      return;
    }
    // Disconnect a stale observer from an earlier render of this chart
    // (input changes re-render while the chart is still below the fold).
    if (el._mmdChartObs && typeof el._mmdChartObs.disconnect === 'function') {
      el._mmdChartObs.disconnect();
    }
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && el._mmdChartObs === obs &&
          el._mmdChartDrawn !== true) {
          el._mmdChartDrawn = true;
          obs.disconnect();
          var path = el.querySelector ? el.querySelector('.chart-line') : null;
          if (path) path.classList.add('is-drawn');
        }
      });
    }, { threshold: 0.2 });
    el._mmdChartObs = obs;
    obs.observe(el);
  }

  // ---- subtle motion: confirmation, not decoration -----------------------
  // The site should feel like a knowledgeable advisor leaning in, not a
  // brochure sitting still. Rules, from the brief: animate ONLY transform
  // and opacity; micro-interactions 100-200ms, reveals 300-500ms,
  // count-ups <=900ms; nothing moves until the user engages; max one
  // motion event per viewport at a time; full prefers-reduced-motion
  // fallback. No new dependency — IntersectionObserver + CSS transitions
  // + requestAnimationFrame only.
  //
  // Chart-line draw: the brief prescribes SVG stroke-dashoffset for
  // the chart line explicitly, and stroke-dashoffset is paint-only (no
  // layout), so it is the one exception to the transform/opacity-only
  // rule. See lineChart above: the line draws once on first view, and
  // later re-renders are fully drawn with no animation. The assessment
  // quiz has no numeric score to tween (persona text only), so its
  // result panel gets a reveal on show instead. There is no Calculate
  // button on these pages (results update live), so the spring tween
  // below IS the confirmation — no skeleton shimmer.
  var TWEEN_MS = 600;
  function prefersReducedMotion() {
    return typeof root.matchMedia === 'function' &&
      root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  // easeOutBack: the spring overshoot of cubic-bezier(0.34, 1.56, 0.64, 1).
  // Rises a touch past the target, then settles — the result feels
  // responsive without ever spinning.
  function easeOutBack(t) {
    var c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
  function cancelTween(el) {
    if (el._mmdTweenRaf !== undefined && el._mmdTweenRaf !== null &&
      typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(el._mmdTweenRaf);
    }
    el._mmdTweenRaf = null;
  }
  // Core tween: from -> to over TWEEN_MS, formatted with formatFn on
  // every frame. The FINAL frame always writes format(to) exactly, so
  // the displayed figure can never drift from the computed one.
  function tweenFromTo(el, from, to, formatFn) {
    cancelTween(el);
    if (typeof requestAnimationFrame !== 'function') {
      el.textContent = formatFn(to);
      el._mmdTweenValue = to;
      return;
    }
    var start = null;
    function frame(ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / TWEEN_MS);
      var v = from + (to - from) * easeOutBack(p);
      // The spring overshoots ~10% past the target; when both endpoints
      // are non-negative (every tweened figure on these pages: money,
      // percents, years) an intermediate below zero is impossible — it
      // only ever shows when a retarget jumps across orders of magnitude
      // (typing expenses 60k -> 72k digit by digit swings FIRE coverage
      // 33% -> 286% -> 3%, and the overshoot past the small target went
      // negative: "-81%" was seen live). Clamp the frame to zero so the
      // display can never show a negative figure; the final frame still
      // lands exactly on `to`.
      if (from >= 0 && to >= 0 && v < 0) v = 0;
      el._mmdTweenValue = v;
      el.textContent = formatFn(v);
      if (p < 1) {
        el._mmdTweenRaf = requestAnimationFrame(frame);
      } else {
        el._mmdTweenRaf = null;
        el._mmdTweenValue = to;
        el.textContent = formatFn(to);
      }
    }
    el._mmdTweenRaf = requestAnimationFrame(frame);
  }
  // tweenNumber: the live-update path. The FIRST call per element sets
  // the value instantly (page load stays silent); later calls tween from
  // the currently displayed value, so rapid typing retargets smoothly
  // instead of restarting from the old target. Reduced motion, or a
  // non-finite target, sets the final value instantly.
  function tweenNumber(el, to, formatFn) {
    if (!el) return;
    var format = formatFn || fmtSGD;
    if (!Number.isFinite(to) || prefersReducedMotion()) {
      cancelTween(el);
      el.textContent = format(to);
      delete el._mmdTweenValue;
      return;
    }
    var from = (typeof el._mmdTweenValue === 'number' &&
      Number.isFinite(el._mmdTweenValue)) ? el._mmdTweenValue : to;
    if (from === to) {
      el.textContent = format(to);
      el._mmdTweenValue = to;
      return;
    }
    tweenFromTo(el, from, to, format);
  }
  // countUpOnView: the report's headline figures. Starts at format(0)
  // and counts up to the computed value the first time the element
  // scrolls into view (40% visible); never re-runs. Reduced motion, or
  // no IntersectionObserver, shows the final value immediately.
  function countUpOnView(el, to, formatFn) {
    if (!el || !Number.isFinite(to)) return;
    var format = formatFn || fmtSGD;
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      el.textContent = format(to);
      return;
    }
    el.textContent = format(0);
    var done = false;
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && !done) {
          done = true;
          obs.disconnect();
          tweenFromTo(el, 0, to, format);
        }
      });
    }, { threshold: 0.4 });
    obs.observe(el);
  }
  // initReveal: staggered fade-and-rise on scroll. Elements are tagged
  // with .reveal by JS (never in markup, so no-JS still shows content),
  // then .reveal-visible is added ONCE when the block enters the
  // viewport — never removed on scroll-up. Siblings in one parent get a
  // 40ms stagger. The first section.card on a page is the input form and
  // is left alone; the navbar and headers are never tagged. Reduced
  // motion, or no IntersectionObserver, reveals everything instantly.
  function initReveal() {
    var grids = document.querySelectorAll('.wrap .grid .card');
    var sections = document.querySelectorAll('.wrap section.card');
    var els = [];
    grids.forEach(function (el) { els.push(el); });
    sections.forEach(function (el, i) { if (i > 0) els.push(el); });
    if (!els.length) return;
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      els.forEach(function (el) { el.classList.add('reveal-visible'); });
      return;
    }
    els.forEach(function (el) { el.classList.add('reveal'); });
    // Stagger: 40ms per block within each parent group, so cards in one
    // row rise one after another instead of all at once.
    var byParent = [];
    els.forEach(function (el) {
      if (!el.parentNode) return;
      var g = null;
      for (var i = 0; i < byParent.length; i++) {
        if (byParent[i].parent === el.parentNode) { g = byParent[i]; break; }
      }
      if (!g) { g = { parent: el.parentNode, items: [] }; byParent.push(g); }
      g.items.push(el);
    });
    byParent.forEach(function (g) {
      g.items.forEach(function (el, i) {
        if (i > 0) el.style.transitionDelay = (i * 40) + 'ms';
      });
    });
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('reveal-visible');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15 });
    els.forEach(function (el) { obs.observe(el); });
  }
  // revealNow: for panels shown by a user action (the assessment result).
  // Adds .reveal, then .reveal-visible on the next frame so the 400ms
  // fade-rise actually transitions. Instant under reduced motion.
  function revealNow(el) {
    if (!el) return;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      el.classList.add('reveal-visible');
      return;
    }
    el.classList.add('reveal');
    requestAnimationFrame(function () { el.classList.add('reveal-visible'); });
  }

  // ---- site nav (mirrors the main site navbar) ---------------------------
  // Dropdowns (Pillars, Tools): click toggles, Escape closes, a click
  // outside closes. Mobile menu: the Menu button toggles the panel.
  function initNav() {
    function closePanels() {
      document.querySelectorAll('.nav-panel').forEach(function (p) { p.hidden = true; });
      document.querySelectorAll('[data-nav-dropdown]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    }
    document.querySelectorAll('[data-nav-dropdown]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var panel = btn.parentElement.querySelector('.nav-panel');
        var wasOpen = !panel.hidden;
        closePanels();
        if (!wasOpen) {
          panel.hidden = false;
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });
    document.addEventListener('click', closePanels);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closePanels();
        var m = document.querySelector('[data-nav-mobile]');
        if (m) m.hidden = true;
        var mb = document.querySelector('[data-nav-menu]');
        if (mb) { mb.setAttribute('aria-expanded', 'false'); mb.textContent = 'Menu'; }
      }
    });
    var menuBtn = document.querySelector('[data-nav-menu]');
    if (menuBtn) {
      menuBtn.addEventListener('click', function () {
        var m = document.querySelector('[data-nav-mobile]');
        var opening = m.hidden;
        m.hidden = !opening;
        menuBtn.setAttribute('aria-expanded', String(opening));
        menuBtn.textContent = opening ? 'Close' : 'Menu';
      });
    }
  }

  // ---- tooltips (shared explainer pattern, mirrors the main site) ------
  // A term gets a "?" button (.tip) followed by its explanation
  // (.tip-pop, role="tooltip"). Opens on hover/focus, toggles on tap or
  // click, closes on Escape or when focus leaves. Closed by default, so
  // the explanation never clutters the page until the reader asks for it.
  function initTips() {
    document.querySelectorAll('.tip').forEach(function (btn) {
      var pop = btn.nextElementSibling;
      if (!pop || !pop.classList.contains('tip-pop')) return;
      if (!pop.id) pop.id = 'tip-' + Math.random().toString(36).slice(2, 8);
      function setOpen(open) {
        pop.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        if (open) btn.setAttribute('aria-describedby', pop.id);
        else btn.removeAttribute('aria-describedby');
      }
      btn.addEventListener('click', function () { setOpen(pop.hidden); });
      btn.addEventListener('mouseenter', function () { setOpen(true); });
      btn.addEventListener('mouseleave', function () { setOpen(false); });
      btn.addEventListener('focus', function () { setOpen(true); });
      btn.addEventListener('blur', function () { setOpen(false); });
      btn.addEventListener('keydown', function (e) { if (e.key === 'Escape') setOpen(false); });
    });
  }

  // ---- progress bars (shared "how far along" figure) -------------------
  // barEl is the [role="progressbar"] wrapper (the existing .bar-track);
  // its .bar-fill child is sized to the ratio (a fraction, capped at
  // 100%). A null ratio hides the bar — a missing figure is never shown
  // as 0%. The percentage itself stays in the stat text next to it.
  function setProgress(barEl, ratio) {
    if (!barEl) return;
    if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) {
      barEl.hidden = true;
      return;
    }
    barEl.hidden = false;
    var pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
    var fill = barEl.querySelector('.bar-fill');
    if (fill) fill.style.width = pct + '%';
    barEl.setAttribute('aria-valuenow', String(pct));
  }

  // ---- consent UI --------------------------------------------------------
  function refreshConsentUI() {
    var on = isConsented();
    document.querySelectorAll('[data-consent-pill]').forEach(function (b) {
      b.classList.toggle('on', on);
      b.textContent = on ? '✓ Remembering inputs on this device' : 'Remember my inputs';
    });
    document.querySelectorAll('[data-consent-state]').forEach(function (el) {
      el.textContent = on
        ? 'On — your inputs are saved in this browser only, and never sent anywhere.'
        : 'Off — your numbers are shared between calculators in this tab only, and disappear when you close it.';
    });
  }
  function wireConsentUI() {
    document.querySelectorAll('[data-consent-pill]').forEach(function (b) {
      b.addEventListener('click', function () { setConsent(!isConsented()); });
    });
    document.querySelectorAll('[data-clear-data]').forEach(function (b) {
      b.addEventListener('click', function () {
        clearAll();
        location.reload();
      });
    });
  }

  loadStored();
  document.addEventListener('DOMContentLoaded', function () {
    refreshConsentUI();
    wireConsentUI();
    initNav();
    initReveal();
    initTips();
  });

  root.MMDApp = { get: get, set: set, remove: remove, clearAll: clearAll,
    isConsented: isConsented, setConsent: setConsent,
    fmtSGD: fmtSGD, fmtNum: fmtNum, fmtPct: fmtPct, fmtYears: fmtYears,
    fmtInput: fmtInput, formatInputEl: formatInputEl, formatLive: formatLive,
    parseMoney: parseMoney, bindNumber: bindNumber, readNumber: readNumber,
    attachFieldClear: attachFieldClear,
    clearPage: clearPage, DISCLAIMER: DISCLAIMER,
    buildSummaryText: buildSummaryText, buildSummaryHtml: buildSummaryHtml,
    buildSummaryPng: buildSummaryPng, downloadSummaryPng: downloadSummaryPng,
    downloadText: downloadText,
    copyText: copyText, showNote: showNote, wireExport: wireExport,
    donut: donut, barRows: barRows, lineChart: lineChart,
    tweenNumber: tweenNumber, countUpOnView: countUpOnView,
    initReveal: initReveal, revealNow: revealNow,
    initTips: initTips, setProgress: setProgress,
    prefersReducedMotion: prefersReducedMotion };
})(typeof window !== 'undefined' ? window : globalThis);
