// The project map: each box is an area of the code, each line means "uses".
import { h, s, count, baseName } from './dom.js';

export function projectMap(map, { openFile }) {
  const { areas, edges } = map;
  const levels = [];
  for (const a of areas) if (a.level !== null) (levels[a.level] ??= []).push(a);
  const loose = areas.filter((a) => a.level === null);
  const rows = [...levels.filter(Boolean).map((items) => ({ items })), ...(loose.length ? [{ items: loose, loose: true }] : [])];
  // Put each box near the boxes that use it, so lines cross less.
  const place = new Map();
  for (const row of rows) {
    const pull = (a) => { const from = edges.filter((e) => e.to === a.key && place.has(e.from)).map((e) => place.get(e.from)); return from.length ? from.reduce((x, y) => x + y, 0) / from.length : 0.5; };
    row.items = row.items.map((a) => [pull(a), a]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
    row.items.forEach((a, i) => place.set(a.key, (i + 0.5) / row.items.length));
  }

  const boxes = new Map();
  const lines = s('svg', { class: 'map-lines', 'aria-hidden': 'true' });
  const detail = h('div', { class: 'map-detail', 'aria-live': 'polite' });
  const board = h('div', { class: 'map-board' }, lines, rows.map((row, i) => h('div', { class: 'map-row' + (row.loose ? ' loose' : '') },
    h('p', { class: 'map-step' }, row.loose ? 'Not linked from the start' : i === 0 ? 'Starts here' : i === 1 ? 'Which uses' : 'Then'),
    h('div', { class: 'map-boxes' }, row.items.map((a) => {
      const box = h('button', { type: 'button', class: `box role-${a.role}`, title: a.label, onclick: () => select(a.key) }, a.parent && h('span', { class: 'parent' }, a.parent), h('strong', {}, a.name), a.files > 1 && h('span', {}, count(a.files, 'file')));
      boxes.set(a.key, box);
      return box;
    })))));

  let selected = map.main ?? areas.find((a) => a.start)?.key ?? areas[0]?.key;
  function draw() {
    const size = board.getBoundingClientRect();
    if (!size.width) return;
    lines.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    const spot = (key) => { const r = boxes.get(key).getBoundingClientRect(); return { x: r.left - size.left + r.width / 2, top: r.top - size.top, bottom: r.bottom - size.top, left: r.left - size.left, right: r.right - size.left }; };
    const on = (e) => e.from === selected || e.to === selected;
    lines.replaceChildren(...[...edges].sort((a, b) => on(a) - on(b)).map((e) => {
      const a = spot(e.from), b = spot(e.to);
      let d;
      if (b.top >= a.bottom) { const mid = (b.top - a.bottom) / 2; d = `M${a.x} ${a.bottom}C${a.x} ${a.bottom + mid} ${b.x} ${b.top - mid} ${b.x} ${b.top}`; }
      else if (a.top >= b.bottom) { const mid = (a.top - b.bottom) / 2; d = `M${a.x} ${a.top}C${a.x} ${a.top - mid} ${b.x} ${b.bottom + mid} ${b.x} ${b.bottom}`; }
      else d = `M${a.x} ${a.bottom}C${a.x} ${a.bottom + 26} ${b.x} ${b.bottom + 26} ${b.x} ${b.bottom}`;
      return s('path', { d, class: on(e) ? (e.from === selected ? 'out' : 'in') : '', 'stroke-width': Math.min(1.5 + Math.log2(e.count), 4) });
    }));
  }
  function select(key) {
    selected = key;
    const area = areas.find((a) => a.key === key);
    const uses = edges.filter((e) => e.from === key).sort((a, b) => b.count - a.count);
    const usedBy = edges.filter((e) => e.to === key).sort((a, b) => b.count - a.count);
    const near = new Set([key, ...uses.map((e) => e.to), ...usedBy.map((e) => e.from)]);
    for (const [k, box] of boxes) { box.setAttribute('aria-pressed', k === key); box.classList.toggle('far', !near.has(k)); }
    const links = (title, items, side) => items.length > 0 && h('div', {}, h('h4', {}, title), h('div', { class: 'chips' }, items.map((e) => h('button', { type: 'button', onclick: () => select(e[side]) }, areas.find((a) => a.key === e[side]).label))));
    detail.replaceChildren(
      h('h3', {}, area.label), h('p', {}, area.about),
      ...[links('Uses', uses, 'to'), links('Used by', usedBy, 'from')].filter(Boolean),
      h('div', {}, h('h4', {}, 'Files'), h('div', { class: 'chips files' }, area.paths.slice(0, 24).map((p) => h('button', { type: 'button', title: p, onclick: () => openFile(p) }, baseName(p))), area.files > 24 && h('span', {}, `and ${area.files - 24} more`))),
    );
    draw();
  }
  const watcher = new ResizeObserver(draw);
  watcher.observe(board);
  if (selected !== undefined) select(selected);
  return h('div', { class: 'map' }, board, detail);
}
