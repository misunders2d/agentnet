// What a person can see, measured: contrast, sizes, fit and spacing of
// everything visible on the current screen (CONTRACTS.md, "Theme rules").
// Runs inside the page in any browser engine; theme_check.cjs drives it.
// audit({touch}) returns findings: {rule, what, value, need}.
window.audit = ({ touch = false } = {}) => {
  const root = document.querySelector('#skin').shadowRoot, out = [], seen = new Set();
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }), cache = new Map();
  const rgba = c => { let v = cache.get(c); if (!v) { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255]; cache.set(c, v); } return v; };
  const over = (top, under) => { const a = top[3] + under[3] * (1 - top[3]); return a ? [0, 1, 2].map(i => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a) : [0, 0, 0, 0]; };
  const lum = c => c.slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const css = (() => { const m = new Map(); return el => { let s = m.get(el); if (!s) m.set(el, s = getComputedStyle(el)); return s; }; })();
  const up = el => el.assignedSlot || el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  // The colour behind an element, from its own background outwards. null: a picture or gradient is there.
  const behind = (el, own = true) => { let c = [0, 0, 0, 0]; for (let n = own ? el : up(el); n; n = up(n)) { const s = css(n); if (s.backgroundImage !== 'none' && c[3] < .999) return null; c = over(c, rgba(s.backgroundColor)); if (c[3] > .999) return c; } return over(c, rgba('white')); };
  const fade = el => { let o = 1; for (let n = el; n; n = up(n)) o *= Number(css(n).opacity); return o; };
  const words = el => (el.getAttribute?.('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
  const where = el => { const p = el.closest('[data-part]')?.dataset.part, c = el.closest('button,a,[role^=menuitem],[role=tab],[role=option],h1,h2,h3,label') || el; return (p ? p + ': ' : '') + '“' + words(c) + '”'; };
  const add = (rule, el, value, need, more = '') => { const what = where(el) + more, key = rule + what + need; if (seen.has(key)) return; seen.add(key); out.push({ rule, what, value: typeof value === 'number' ? Math.round(value * 100) / 100 : value, need }); };
  const inView = r => r.width > 1 && r.height > 1 && r.right > 1 && r.bottom > 1 && r.left < innerWidth - 1 && r.top < innerHeight - 1;
  // On top at this point: not covered by a dialog, a menu or a scrolled edge.
  const top = (el, x, y) => { const hit = root.elementFromPoint(Math.min(Math.max(x, 1), innerWidth - 1), Math.min(Math.max(y, 1), innerHeight - 1)); return !!hit && (el.contains(hit) || hit.contains(el)); };
  // Words only a screen reader gets are cut to a dot on purpose.
  const hidden = el => { for (let n = el, i = 0; n && i < 4; n = up(n), i++) { const s = css(n); if (s.position === 'absolute' && (s.clipPath === 'inset(50%)' || s.clip !== 'auto') && n.offsetWidth <= 1) return true; } return false; };
  const shown = (el, r) => inView(r) && !hidden(el) && css(el).visibility === 'visible' && fade(el) > .05 && top(el, r.left + r.width / 2, r.top + r.height / 2);
  const off = el => !!el.closest(':disabled,[aria-disabled=true],[data-disabled]');
  // Entrances and flashes are judged by how they end.
  for (const a of root.getAnimations?.() || []) if (a.effect?.getComputedTiming().endTime !== Infinity) try { a.finish(); } catch {}
  const all = [...root.querySelectorAll('*')].filter(el => !el.closest('style,script,[data-theme-preview],[data-ending-style],[data-starting-style]'));

  // Words: 4.5:1, and 3:1 on a control that is switched off.
  const texts = [];
  for (const el of all) {
    if (el.closest('svg')) continue;
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !/[\p{L}\p{N}]/u.test(node.data)) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      const r = [...range.getClientRects()].find(inView); if (!r || !shown(el, r)) continue;
      const s = css(el), back = behind(el); texts.push([el, r, node]);
      const size = parseFloat(s.fontSize); if (size < 13 && !el.closest('[aria-hidden=true]')) /* initials in a face are a drawing */ add('text size', el, size, 13);
      if (!back) continue;
      const ink = rgba(s.webkitTextFillColor || s.color), f = fade(el), need = off(el) ? 3 : 4.5, v = ratio(over([...ink.slice(0, 3), ink[3] * f], back), back);
      if (v < need - .005) add('text contrast', el, v, need);
    }
  }
  // Most emoji are yellow: one never sits on a yellow it disappears into.
  for (const el of all) for (const node of el.childNodes) {
    if (node.nodeType !== 3 || !/\p{Extended_Pictographic}/u.test(node.data) || /[\p{L}\p{N}]/u.test(node.data)) continue;
    const r = el.getBoundingClientRect(), back = shown(el, r) && behind(el); if (!back) continue;
    const v = Math.round(Math.hypot(back[0] - 255, back[1] - 204, back[2] - 77)); if (v < 90) add('emoji on its own colour', el, v, 90);
  }
  for (const el of all) {
    if (!el.matches('input,textarea') || el.value || !el.placeholder) continue;
    const r = el.getBoundingClientRect(), back = behind(el); if (!shown(el, r) || !back) continue;
    const hint = rgba(getComputedStyle(el, '::placeholder').color); if (!hint[3]) continue; // drawn by the field itself
    const v = ratio(over(hint, back), back); if (v < 4.495) add('text contrast', el, v, 4.5, ' placeholder');
  }
  // Line icons: 3:1.
  for (const el of all) {
    if (el.tagName.toLowerCase() !== 'svg') continue;
    const r = el.getBoundingClientRect(), s = css(el), back = behind(el); if (!back || !shown(el, r)) continue;
    const line = s.stroke !== 'none' ? s.stroke : s.fill; if (line !== s.color) continue; // a drawing with its own colours
    const c = rgba(line), v = ratio(over([...c.slice(0, 3), c[3] * fade(el)], back), back);
    if (v < 2.995) add('icon contrast', el, v, 3);
  }
  // What must stand out from the surface around it, by fill or edge: 3:1.
  const edge = (el, need, rule) => {
    const r = el.getBoundingClientRect(); if (!shown(el, r)) return;
    const around = behind(el, false), fill = behind(el), s = css(el); if (!around || !fill) return;
    const lines = [s.borderTopWidth !== '0px' && s.borderTopColor, s.borderBottomWidth !== '0px' && s.borderBottomColor, s.outlineStyle !== 'none' && s.outlineColor, ...(s.boxShadow.match(/(rgba?|color|oklab|oklch|lab|lch)\([^)]*\)(?=[^,]*inset|\s+0px\s+0px\s+0px)/g) || [])].filter(Boolean);
    const v = Math.max(ratio(fill, around), ...lines.map(c => ratio(over(rgba(c), around), around)), ...lines.map(c => ratio(over(rgba(c), fill), fill)));
    if (v < need - .005) add(rule, el, v, need);
  };
  for (const el of all) {
    if (el.matches('[data-tag=you],[data-part=unread],[role=switch],[role=checkbox],[role=radio]') && !off(el)) edge(el, 3, 'must stand out');
    if (el.matches('[data-part=composer-field],input:not([type=hidden],[type=checkbox],[type=radio],[type=file]),textarea,select') && !el.closest('[data-part=composer-field] *')) {
      let box = el; for (let n = el, i = 0; n && i < 3; n = up(n), i++) if (css(n).borderTopWidth !== '0px' || css(n).boxShadow !== 'none') { box = n; break; }
      edge(box, 3, 'field edge');
    }
  }
  // Your own messages against everyone else's: a clearly different colour.
  const bubble = who => all.find(el => el.matches('[data-from=' + who + '] [data-part=bubble]'));
  const mine = bubble('me'), theirs = bubble('person');
  if (mine && theirs && css(mine).backgroundColor && behind(mine) && behind(theirs)) {
    const [a, b] = [behind(mine), behind(theirs)], d = Math.hypot(...[0, 1, 2].map(i => a[i] - b[i]));
    if (d < 24) add('must stand out', mine, d, 24, ' own message colour');
  }

  // Every message on screen says who wrote it, when, and for your own how far
  // it got, without pointing at it (owner, 2026-12-26). What is missing is not
  // drawn, so these look at the messages, not at what is visible.
  const log = root.querySelector('[data-part=timeline]')?.parentElement, pane = log?.getBoundingClientRect();
  if (log) {
    // A control of the chat drawn over it, not its own parts and not an open window.
    const covered = (el, r) => { const n = root.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), row = el.closest('[data-part=message]'); return !!n && log.contains(n) && !n.contains(el) && !el.contains(n) && !!(n.closest('button,[data-part=message-tools]') && !(row && row.contains(n) && !n.closest('[data-part=message-tools]'))); };
    const seen = el => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.top >= pane.top - 1 && r.bottom <= pane.bottom + 1 && css(el).visibility === 'visible' && fade(el) > .05 && !covered(el, r); };
    const rows = [...log.querySelectorAll('[data-part=message]')].filter(el => el.querySelector('[data-part=bubble]')), author = el => el.dataset.author || el.dataset.from;
    let run = [];
    const judge = () => {
      const visible = run.filter(el => { const b = el.querySelector('[data-part=bubble]').getBoundingClientRect(); return Math.min(b.bottom, pane.bottom) - Math.max(b.top, pane.top) > Math.min(56, b.height - 2); });
      if (visible.length && !(touch && run[0].dataset.from === 'me')) {
        const from = visible[0].getBoundingClientRect().top, to = visible[visible.length - 1].querySelector('[data-part=bubble]').getBoundingClientRect().bottom;
        // The run's face may stand beside the sliver of its next message.
        const top = run[0].getBoundingClientRect().top, end = run[run.length - 1].getBoundingClientRect().bottom;
        const beside = [...log.querySelectorAll('[data-part=message-face]')].filter(el => { const r = el.getBoundingClientRect(); return r.bottom > top && r.top < end; }), faces = [...run.flatMap(el => [...el.querySelectorAll('[data-part=message-name]')]), ...beside];
        // A run tall enough to hold a face has one in view; a name is enough only for a sliver at the edge.
        if (!(to - Math.max(from, pane.top) > 72 && Math.min(to, pane.bottom) - from > 72 ? beside : faces).some(seen)) add('message without its author', visible[0].querySelector('[data-part=bubble]'), 'not on screen', 'name or face');
      }
      for (const el of visible) {
        const bubble = el.querySelector('[data-part=bubble]'), b = bubble.getBoundingClientRect(); if (b.bottom > pane.bottom - 2) continue; // its end is further down
        const times = [...bubble.querySelectorAll('[data-part=message-time] time')].filter(seen);
        if (times.length !== 1) add(times.length ? 'message with two times' : 'message without its time', bubble, times.length || 'not shown', 'one time');
        for (const t of times) {
          const r = t.getBoundingClientRect(), under = [...bubble.querySelectorAll('[data-animated-control]')].some(c => { const o = c.getBoundingClientRect(); return o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top; });
          if (under || r.left < b.left || r.right > b.right) add('message time covered or outside', bubble, Math.round(r.right - b.right), 'inside, clear of playback');
        }
        if (el.dataset.from === 'me' && !el.querySelector('[data-message-deleted]') && !seen(bubble.querySelector('[data-delivery] svg'))) add('own message without its mark', bubble, 'not shown', 'clock, check, checks or warning');
      }
      run = [];
    };
    for (const el of rows) { if (run.length && (author(run[0]) !== author(el) || el.querySelector('[data-part=message-name]'))) judge(); run.push(el); }
    if (run.length) judge();
  }

  const floats = (el, other) => { for (let n = el; n && !n.contains(other); n = up(n)) if (css(n).position !== 'static' && css(n).position !== 'relative') return true; return false; };
  // Targets: 44px on touch, 32px with a mouse, by where a press lands.
  const want = touch ? 44 : 32, press = [];
  for (const el of all) {
    if (!el.matches('button,a[href],[role=button],[role=tab],[role^=menuitem],[role=switch],[role=option],[role=checkbox],[role=radio],select,summary') || off(el)) continue;
    const r = (el.closest('label') || el).getBoundingClientRect(); if (!shown(el, el.getBoundingClientRect())) continue;
    if (el.closest('p,li,[data-markdown]') && css(el).display.startsWith('inline')) continue; // a link inside a sentence
    if (el.closest('[data-part=message-rail],[role=grid],[role=separator]')) continue;
    press.push([el, r]);
    const x = r.left + r.width / 2, y = r.top + r.height / 2, h = want / 2 - 1.5, hits = (dx, dy) => { const n = root.elementFromPoint(x + dx, y + dy); return !!n && (el.contains(n) || n.closest?.('label')?.contains(el) || floats(n, el)); };
    if (r.top - h < 0 || r.bottom + h > innerHeight) continue;
    if (!(r.height >= want - .6 || hits(0, -h) && hits(0, h))) add('target size', el, r.height, want, ' height');
    if (!(r.width >= want - .6 || hits(-h, 0) && hits(h, 0))) add('target size', el, r.width, want, ' width');
  }
  // Nothing to press lies on another, unless a popup or a sticky bar floats over the page.
  const visible = (el, r) => { let [l, t, R, b] = [r.left, r.top, r.right, r.bottom]; for (let n = up(el); n && n !== root.host; n = up(n)) { const s = css(n); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; const c = n.getBoundingClientRect(); l = Math.max(l, c.left); t = Math.max(t, c.top); R = Math.min(R, c.right); b = Math.min(b, c.bottom); } return [l, t, R, b]; };
  const boxes = press.map(([el, r]) => [el, visible(el, r)]);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, p] = boxes[i], [b, q] = boxes[j], w = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), h = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
    if (w > 2 && h > 2 && !a.contains(b) && !b.contains(a) && !floats(a, b) && !floats(b, a)) add('overlap', a, Math.round(w) + '×' + Math.round(h), 0, ' on ' + where(b));
  }
  // Words: whole, or shortened with “…”, never cut; never against the edge of their own box.
  for (const [el, r, node] of texts) {
    if (el.closest('[aria-hidden=true]')) continue; // initials in a face
    const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect();
    let ellipsis = false;
    for (let n = el; n && n !== root.host; n = up(n)) {
      const s = css(n), b = n.getBoundingClientRect(); ellipsis ||= s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' && s.webkitLineClamp !== undefined && s.webkitLineClamp !== '';
      if (s.position === 'fixed') break;
      const x = s.overflowX, y = s.overflowY, scroll = v => v === 'auto' || v === 'scroll';
      if (scroll(x) || scroll(y)) break;
      if (x === 'visible' && y === 'visible') continue;
      if (!ellipsis && x !== 'visible' && (box.right > b.right + 1.5 || box.left < b.left - 1.5)) { add('text cut off', el, Math.round(Math.max(box.right - b.right, b.left - box.left)), 0); break; }
      if (!ellipsis && y !== 'visible' && (r.bottom > b.bottom + r.height / 4 || r.top < b.top - r.height / 4)) { add('text cut off', el, Math.round(Math.max(r.bottom - b.bottom, b.top - r.top)), 0, ' vertically'); break; }
    }
    // Its own drawn box: a filled or outlined chip, button or card.
    for (let n = el, i = 0; n && i < 4 && n !== root.host; n = up(n), i++) {
      const s = css(n), b = n.getBoundingClientRect(), drawn = s.borderLeftWidth !== '0px' && rgba(s.borderLeftColor)[3] > .1 || rgba(s.backgroundColor)[3] > .1;
      if (!drawn || s.display === 'inline') continue;
      const gap = Math.min(r.left - b.left, b.right - r.right); // a full line of text may end anywhere inside
      if (gap > -1 && gap < 3 && b.width > 20 && css(el).textAlign !== 'center') add('touches edge', el, gap, 3);
      break;
    }
  }
  // A tall box keeps 3px above and below its words; a drawn control keeps 4px from words above it.
  for (const [el, r] of texts) for (let n = el, i = 0; n && i < 5 && n !== root.host; n = up(n), i++) {
    const s = css(n), b = n.getBoundingClientRect(); if (b.height < 40 || s.display === 'inline' || !(s.borderBottomWidth !== '0px' || s.borderTopWidth !== '0px')) continue;
    if (/auto|scroll/.test(s.overflowY)) break;
    const gap = Math.min(r.top - b.top, b.bottom - r.bottom); if (gap > -1 && gap < 3) add('touches edge', el, gap, 3, ' vertically'); break;
  }
  for (const [el, b] of press) {
    const s = css(el); if (s.borderTopWidth === '0px' || b.height < 24) continue;
    for (const [t, r] of texts) if (!el.contains(t) && !floats(el, t) && !floats(t, el) && Math.min(b.right, r.right) - Math.max(b.left, r.left) > 8 && b.top - r.bottom > -4 && b.top - r.bottom < 3.5 && !t.closest('button,label')) add('too close', el, b.top - r.bottom, 4, ' under ' + where(t));
  }
  // A drawn control in a strip (a header, bar or banner) keeps clear of the strip's edges, and drawn neighbours are one height.
  const outlined = el => { const s = css(el); return s.borderTopWidth !== '0px' && s.borderLeftWidth !== '0px' && rgba(s.borderTopColor)[3] > .1; };
  for (const [el] of press) if (outlined(el)) {
    const r = el.getBoundingClientRect();
    for (let n = up(el), i = 0; n && i < 3 && n !== root.host; n = up(n), i++) {
      const s = css(n), b = n.getBoundingClientRect(); if (s.borderBottomWidth === '0px' && s.borderTopWidth === '0px') continue;
      const gap = Math.min(r.top - b.top, b.bottom - r.bottom); if (b.height < 80 && gap > -1 && gap < 3) add('touches edge', el, gap, 3, ' of its bar'); break;
    }
    const next = el.nextElementSibling; if (!next || !press.some(([o]) => o === next) || !outlined(next)) continue;
    const o = next.getBoundingClientRect(), d = Math.abs(o.height - r.height); if (o.left >= r.right - 1 && Math.min(o.bottom, r.bottom) > Math.max(o.top, r.top) && d > 2) add('uneven heights', el, r.height, o.height, ' beside ' + where(next));
  }
  // A choice keeps clear of its card's edge; the last line of a card keeps clear of the bottom.
  for (const el of all) if (el.matches('[role=radio],[role=checkbox],[role=switch]')) {
    const r = el.getBoundingClientRect(); let n = up(el); while (n && n !== root.host && css(n).borderRightWidth === '0px') n = up(n);
    if (!n || n === root.host || !shown(el, r)) continue; const b = n.getBoundingClientRect(), gap = Math.min(r.left - b.left, b.right - r.right, r.top - b.top, b.bottom - r.bottom);
    if (gap < 4) add('touches edge', el, gap, 4, ' choice');
  }
  // The name in a settings row stays whole; a menu's rows line up: all with an icon or none.
  for (const el of all) {
    if (el.matches('[data-part=settings-row] .font-semibold') && el.scrollWidth > el.clientWidth + 1) add('text cut off', el, el.scrollWidth - el.clientWidth, 0, ' name');
    if (el.matches('[role=menu]')) { const rows = [...el.querySelectorAll('[role^=menuitem]')], bare = rows.filter(r => !r.querySelector('svg,img')); if (bare.length && bare.length < rows.length) for (const r of bare) add('menu icon missing', r, '', ''); }
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push({ rule: 'fit', what: 'the page scrolls sideways', value: document.documentElement.scrollWidth, need: innerWidth });
  // Gaps and margins come from one short scale.
  const scale = new Set([0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 80, 96]);
  for (const el of all) {
    if (el.closest('svg,[role=switch]') || !el.matches('div,section,header,nav,button,ul,ol,li,form,span,p,label,a')) continue;
    const s = css(el), r = el.getBoundingClientRect(); if (s.display === 'contents' || s.display === 'none' || !inView(r) || s.position === 'fixed') continue;
    for (const k of ['rowGap', 'columnGap', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight']) { const v = parseFloat(s[k]); if (Number.isFinite(v) && !(k === 'paddingLeft' && v > 48) /* lined up under a face */ && !scale.has(Math.round(v * 100) / 100)) add('spacing', el, v, 'scale', ' ' + k); }
  }
  return out;
};
