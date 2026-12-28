// Draws the mind map: click a box and the next boxes open beside it.
import { h, s } from './dom.js';
import { buildSteps } from './mindtree.js';

const HUES = ['#2b3bea', '#c92d7e', '#ab5a00', '#07775f', '#7a4bf0', '#0a6fb0', '#d02a40', '#367c19', '#b5480d', '#5b4bd6'];
const PAGE = 4; // boxes shown before "Show more"

export function mindMap(ctx) {
  // The open boxes are remembered while you visit other chapters.
  const state = ctx.mind ??= { steps: buildSteps(ctx.data).map((x) => ({ ...x, step: true })), seen: new Set() };
  const { steps, seen } = state;
  const lines = s('svg', { class: 'mind-lines', 'aria-hidden': 'true' });
  const tree = h('div', { class: 'mind-tree' });
  const inner = h('div', { class: 'mind-inner' }, lines, tree);
  const board = h('div', { class: 'mind-board', tabindex: 0, role: 'group', 'aria-label': 'Mind map' }, inner);
  const progress = h('p', { class: 'fine', role: 'status' });
  const next = h('button', { type: 'button', class: 'primary', onclick: openNext });
  let links = [];
  const boxes = new Map();

  const kidsOf = (node) => (node.list ??= node.kids());
  function toggle(node) {
    node.open = !node.open;
    if (node.open && node.step) seen.add(node.title);
    render(node);
  }
  function openNext() {
    const node = steps.find((x) => !seen.has(x.title)) ?? steps[0];
    if (seen.size >= steps.length) seen.clear();
    for (const x of steps) x.open = false;
    toggle(node);
  }

  function draw(node, from, number) {
    const box = h('div', { class: `mind-box${node.step ? ' step' : ''}${node.open ? ' open' : ''}${node.step && seen.has(node.title) ? ' seen' : ''}` });
    const words = [number && h('b', { class: 'num' }, number), h('span', { class: 'words' }, h('strong', {}, node.title), node.code && h('code', {}, node.code), node.note && h('span', {}, node.note), node.more && h('em', {}, node.more))];
    let main;
    if (node.kids) main = h('button', { type: 'button', class: 'mind-main', title: node.full, 'aria-expanded': String(Boolean(node.open)), onclick: () => toggle(node) }, words, h('i', { 'aria-hidden': 'true' }, node.open ? '−' : '+'));
    else if (node.file) main = h('button', { type: 'button', class: 'mind-main', title: node.full, onclick: () => ctx.openFile(node.file, node.line) }, words);
    else main = h('div', { class: 'mind-main' }, words);
    box.append(main);
    if (node.file) box.append(h('button', { type: 'button', class: 'mind-read', 'aria-label': `Read ${node.file}`, onclick: () => ctx.openFile(node.file, node.line) }, 'Read file'));
    boxes.set(node, { box, main });
    if (from) links.push([from, box]);
    return h('div', { class: 'mind-node', style: node.step ? `--c:${HUES[steps.indexOf(node) % HUES.length]}` : null }, box, node.open && node.kids && column(node, kidsOf(node), box));
  }
  function column(owner, items, from) {
    const shown = owner.shown ?? PAGE;
    const rest = items.length - shown;
    const col = h('div', { class: 'mind-kids' }, items.slice(0, shown).map((x, i) => draw(x, from, owner.ordered ? i + 1 : null)));
    if (rest > 0) {
      const more = h('button', { type: 'button', class: 'mind-more', onclick: () => { owner.shown = shown + 8; render(items[shown]); } }, `Show ${Math.min(rest, 8)} more of ${rest}`);
      links.push([from, more]);
      col.append(more);
    }
    return col;
  }

  function connect() {
    const at = inner.getBoundingClientRect();
    if (!at.width) return;
    lines.setAttribute('viewBox', `0 0 ${at.width} ${at.height}`);
    lines.replaceChildren(...links.map(([a, b]) => {
      const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
      const x1 = p.right - at.left, y1 = p.top - at.top + Math.min(p.height / 2, 34), x2 = q.left - at.left, y2 = q.top - at.top + Math.min(q.height / 2, 34), mid = (x1 + x2) / 2;
      // Lines from one box share a single trunk, so many of them still look like one tidy branch.
      const r = Math.min(10, Math.abs(y2 - y1) / 2), way = Math.sign(y2 - y1);
      const hue = getComputedStyle(b).getPropertyValue('--c');
      return s('path', { style: `stroke:${hue}`, d: `M${x1} ${y1}H${mid - r}Q${mid} ${y1} ${mid} ${y1 + way * r}V${y2 - way * r}Q${mid} ${y2} ${mid + r} ${y2}H${x2}` });
    }));
  }

  function render(focus) {
    links = []; boxes.clear();
    const root = h('div', { class: 'mind-box root' }, h('div', { class: 'mind-main' }, h('strong', {}, ctx.data.name)));
    tree.replaceChildren(h('div', { class: 'mind-node' }, root, h('div', { class: 'mind-kids' }, steps.map((x, i) => draw(x, root, i + 1)))));
    const upcoming = steps.findIndex((x) => !seen.has(x.title));
    next.textContent = upcoming < 0 ? 'Start again from step 1' : seen.size ? `Next: step ${upcoming + 1}` : 'Start with step 1';
    progress.textContent = upcoming < 0 ? 'You have opened every step.' : `${seen.size} of ${steps.length} steps opened`;
    connect();
    const target = focus && boxes.get(focus);
    if (!target) return;
    if (focus.open) target.box.nextElementSibling?.classList.add('fresh');
    target.main.focus({ preventScroll: true });
    // Slide sideways just far enough to show the boxes that opened, keeping the clicked box in view.
    const view = board.getBoundingClientRect(), box = target.box.getBoundingClientRect();
    const kids = target.box.nextElementSibling;
    const right = (kids ?? target.box).getBoundingClientRect().right;
    const move = Math.min(right - view.right + 24, box.left - view.left - 12);
    const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (move > 0 || box.left < view.left) board.scrollBy({ left: move, behavior: smooth });
    if (box.top < 0 || box.top > innerHeight - 120) target.box.scrollIntoView({ block: 'center', inline: 'nearest', behavior: smooth });
  }

  const watcher = new ResizeObserver(connect);
  watcher.observe(inner);
  render();
  const closeAll = h('button', { type: 'button', class: 'secondary', onclick: () => {
    const shut = (items) => { for (const x of items) { x.open = false; x.shown = undefined; if (x.list) shut(x.list); } };
    shut(steps); render(); board.scrollTo({ left: 0 });
  } }, 'Close all boxes');
  return h('div', { class: 'mind' }, h('div', { class: 'mind-bar' }, next, closeAll, progress), board);
}
