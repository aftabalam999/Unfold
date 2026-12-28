// Starts the page: the home screen, moving between chapters, and the file viewer.
import { h, s, api, getJson, count, HOSTED } from './dom.js';
import { CHAPTERS, aiButton, roleTag } from './views.js';
import { icon } from './icons.js';
import { filesFromDrop, filesFromPicker, prepare } from './folder.js';

const app = document.querySelector('#app');
const viewer = document.querySelector('#viewer');
let ctx = null; // the open project

const logo = () => h('a', { class: 'logo', href: '#/' }, s('svg', { viewBox: '0 0 32 26', width: 34, height: 28, 'aria-hidden': 'true' }, s('path', { d: 'M2 6l9-4v18l-9 4z', fill: '#ff7a59' }), s('path', { d: 'M11 2l10 4v18l-10-4z', fill: '#ffd23f' }), s('path', { d: 'M21 6l9-4v18l-9 4z', fill: '#3ddbb0' })), 'Unfold');

/** The home picture: a bright map folding open, with a route from the first file to the database. */
function picture() {
  const folds = [
    ['M20 92L160 40V400L20 452Z', '#ff7a59', '#ff9275'], ['M160 40L300 92V452L160 400Z', '#ffd23f', '#ffc21a'],
    ['M300 92L440 40V400L300 452Z', '#3ddbb0', '#5be6c1'], ['M440 40L580 92V452L440 400Z', '#58b9ff', '#3da6f5'],
  ];
  const roads = ['M20 190L160 138L300 190L440 138L580 190', 'M20 350L160 298L300 350L440 298L580 350', 'M78 70V430', 'M232 66V426', 'M372 66V426', 'M512 66V426'];
  const blocks = ['M92 215l50-18v62l-50 18z', 'M176 160l42 15v40l-42-15z', 'M246 260l40 15v56l-40-15z', 'M314 200l44-16v60l-44 16z', 'M386 250l40-15v44l-40 15z', 'M456 160l42 15v52l-42-15z', 'M526 260l40 15v44l-40-15z', 'M34 250l30-11v44l-30 11z'];
  const stops = [[92, 372, 'First file', '#ff4d6d'], [232, 210, 'Pages', '#7a4bf0'], [372, 330, 'Server', '#f26a1b'], [506, 170, 'Database', '#07775f']];
  return s('svg', { class: 'picture', viewBox: '0 0 600 480', role: 'img', 'aria-label': 'A colourful map folding open. A dotted route runs from the first file, through pages and the server, to the database.' },
    s('ellipse', { cx: 300, cy: 456, rx: 270, ry: 16, fill: '#5b6aa8', opacity: '.22' }),
    folds.map(([d, fill]) => s('path', { d, fill })),
    blocks.map((d) => s('path', { d, fill: '#fff', opacity: '.38' })),
    roads.map((d) => s('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 7, opacity: '.55', 'stroke-linecap': 'round' })),
    ['M160 40L300 92V452L160 400Z', 'M440 40L580 92V452L440 400Z'].map((d) => s('path', { d, fill: '#141c5c', opacity: '.09' })),
    s('path', { class: 'route', d: 'M92 372C150 372 160 210 232 210S310 330 372 330S430 170 506 170' }),
    stops.map(([x, y, label, color], i) => { const w = label.length * 10.5 + 26; return s('g', { class: 'stop', style: `animation-delay:${i * 0.18}s` },
      s('path', { d: `M${x} ${y}c-7-13-19-20-19-33a19 19 0 0138 0c0 13-12 20-19 33z`, fill: color, stroke: '#fff', 'stroke-width': 3 }), s('circle', { cx: x, cy: y - 33, r: 7, fill: '#fff' }),
      s('rect', { x: x - w / 2, y: y + 9, width: w, height: 32, rx: 16, fill: '#fff' }), s('text', { x, y: y + 31, 'text-anchor': 'middle' }, label)); }));
}

const FEATURES = [
  ['mind', '#7a4bf0', 'A mind map', 'Ten numbered steps. Click one and the next boxes open.'],
  ['folder', '#ab5a00', 'Every folder explained', 'What each folder and file is for, in plain words.'],
  ['flow', '#07775f', 'How the code runs', 'Follow it from the first file to the last.'],
  ['play', '#d02a40', 'How to start it', 'The commands to run and the settings to fill in.'],
];

async function home() {
  ctx = null;
  document.title = 'Unfold';
  const status = h('p', { class: 'status', role: 'status' });
  const link = h('input', { id: 'repo', name: 'url', type: 'text', placeholder: 'https://github.com/owner/project', autocomplete: 'off', spellcheck: 'false' });
  const picker = h('input', { type: 'file', id: 'folder', webkitdirectory: true, multiple: true, hidden: true });
  const go = h('button', { class: 'primary' }, 'Explain it');
  const choose = h('button', { type: 'button', class: 'secondary', onclick: () => picker.click() }, 'Choose a folder');
  const work = async (message, task) => {
    go.disabled = choose.disabled = true;
    status.className = 'status busy'; status.textContent = message;
    try { const { id } = await (await task()).json(); location.hash = `#/${id}/start`; }
    catch (e) { status.className = 'status error'; status.textContent = e.message; }
    go.disabled = choose.disabled = false;
  };
  const send = (items) => work('Reading the folder…', async () => {
    const body = await prepare(await items(), (n, all) => { status.textContent = `Reading files: ${n.toLocaleString('en')} of ${all.toLocaleString('en')}`; });
    status.textContent = 'Working out how the files connect…';
    return api('projects/upload', { method: 'POST', body: JSON.stringify(body) });
  });
  picker.addEventListener('change', () => { if (picker.files.length) send(async () => filesFromPicker(picker)).finally(() => { picker.value = ''; }); });
  const panel = h('div', { class: 'start' },
    h('form', { onsubmit: (e) => { e.preventDefault(); if (link.value.trim()) work('Downloading the repository and reading its code…', () => api('projects/github', { method: 'POST', body: JSON.stringify({ url: link.value }) })); else link.focus(); } },
      h('label', { for: 'repo' }, 'Public GitHub link'), h('div', { class: 'field' }, link, go)),
    h('div', { class: 'or' }, h('p', {}, 'Or use a folder from this computer. You can also drop it here.'), choose, picker), status);
  panel.addEventListener('dragover', (e) => { e.preventDefault(); panel.classList.add('over'); });
  panel.addEventListener('dragleave', () => panel.classList.remove('over'));
  panel.addEventListener('drop', (e) => { e.preventDefault(); panel.classList.remove('over'); if (go.disabled) return; const items = filesFromDrop(e.dataTransfer.items); send(() => items); });
  const recent = h('div', { class: 'recent wrap' });
  const privacy = HOSTED ? 'Folders you choose are read inside your browser and never uploaded. Your projects are saved only in this browser.' : 'Your code stays on this computer unless you turn on AI and use it.';
  app.replaceChildren(h('main', { class: 'home' },
    h('div', { class: 'hero' }, h('div', { class: 'wrap' }, logo(), h('div', { class: 'pitch' },
      h('div', { class: 'words' }, h('h1', {}, 'Understand any codebase, from the first file to the last'), h('p', {}, 'Add a project and get a guided tour: what it does, what it is built with, how the folders fit together and how the code runs.'), panel, h('p', { class: 'fine' }, privacy)), picture()))),
    recent,
    h('div', { class: 'wrap' }, h('h2', {}, 'What you get'), h('ul', { class: 'features' }, FEATURES.map(([name, color, title, text]) => h('li', { style: `--c:${color}` }, h('span', { class: 'tile' }, icon(name)), h('h3', {}, title), h('p', {}, text)))))));
  const projects = await getJson('projects').catch(() => []);
  if (projects.length) {
    const colors = ['#2b3bea', '#07775f', '#d02a40', '#7a4bf0', '#ab5a00', '#c92d7e'];
    recent.append(h('h2', {}, 'Your projects'), h('ul', {}, projects.map((p, i) => {
      const row = h('li', { style: `--c:${colors[i % colors.length]}` }, h('span', { class: 'tile', 'aria-hidden': 'true' }, p.name.slice(0, 1).toUpperCase()), h('a', { href: `#/${p.id}/start` }, h('strong', {}, p.name), h('span', {}, `${p.kind}, ${count(p.files, 'file')}`)), h('span', { class: 'when' }, new Date(p.analyzedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })),
        h('button', { type: 'button', class: 'remove', 'aria-label': `Remove ${p.name}`, onclick: async () => {
          if (!confirm(`Remove ${p.name} from Unfold? Your original code is not touched.`)) return;
          try { await api(`projects/${p.id}`, { method: 'DELETE' }); row.remove(); } catch (e) { alert(e.message); }
        } }, 'Remove'));
      return row;
    })));
  }
}

async function openFile(path, line = 0) {
  const f = ctx.byPath.get(path);
  if (!f) return;
  const code = h('div', { class: 'code' }, h('p', { class: 'fine' }, 'Opening…'));
  const links = (title, paths) => paths.length > 0 && h('details', { class: 'plain', open: paths.length < 7 }, h('summary', {}, `${title} (${paths.length})`), h('div', { class: 'chips files' }, paths.map((p) => h('button', { type: 'button', title: p, onclick: () => openFile(p) }, p))));
  viewer.replaceChildren(
    h('header', {}, h('h2', {}, path), h('button', { type: 'button', class: 'secondary', onclick: () => viewer.close() }, 'Close')),
    h('div', { class: 'viewer-body' }, h('p', { class: 'lead' }, f.about), h('p', { class: 'fine' }, roleTag(f.role), f.language && ` ${f.language}`, f.lines > 0 && `, ${count(f.lines, 'line')}`),
      aiButton(ctx, 'Explain this file with AI', { task: 'file', path }) && f.status === 'read' ? aiButton(ctx, 'Explain this file with AI', { task: 'file', path }) : '',
      f.symbols.length > 0 && h('details', { class: 'plain', open: f.symbols.length < 13 }, h('summary', {}, `Inside this file (${f.symbols.length})`), h('div', { class: 'chips files' }, f.symbols.map((x) => h('button', { type: 'button', onclick: () => jump(x.line) }, x.name)))),
      links('Uses these files', f.uses), links('Used by', f.usedBy), code));
  if (!viewer.open) viewer.showModal();
  viewer.scrollTop = 0;
  const jump = (n) => { const target = code.querySelector(`[data-n="${n}"]`); if (!target) return; code.querySelector('.mark')?.classList.remove('mark'); target.classList.add('mark'); target.scrollIntoView({ block: 'center' }); };
  const project = ctx.id;
  try {
    const { text } = await getJson(`projects/${project}/file?path=${encodeURIComponent(path)}`);
    code.replaceChildren(h('pre', {}, text.split('\n').map((t, i) => h('span', { class: 'line', dataset: { n: i + 1 } }, t + '\n'))));
    if (line > 1) jump(line);
  } catch (e) { code.replaceChildren(h('p', {}, f.status === 'read' ? e.message : f.about)); }
}
viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });

async function project(id, chapterId) {
  if (ctx?.id !== id) {
    app.replaceChildren(h('p', { class: 'loading' }, 'Opening the project…'));
    const [data, status] = await Promise.all([getJson(`projects/${id}`), getJson('status')]);
    const byPath = new Map(data.files.map((f) => [f.path, f]));
    ctx = { id, data, ai: status.ai, byPath, isFile: (p) => byPath.has(p), openFile, answers: new Map(), chat: [] };
  }
  const at = Math.max(0, CHAPTERS.findIndex((c) => c.id === chapterId));
  const chapter = CHAPTERS[at];
  const next = CHAPTERS[at + 1];
  document.title = `${chapter.title}: ${ctx.data.name} | Unfold`;
  const link = ctx.data.source.type === 'github' && h('a', { href: ctx.data.source.url, target: '_blank', rel: 'noreferrer' }, 'Open on GitHub');
  const nav = h('nav', { 'aria-label': 'Chapters' }, CHAPTERS.map((c, i) => h('a', { href: `#/${id}/${c.id}`, 'aria-current': i === at ? 'page' : null, style: `--c:${c.color}` }, h('span', { class: 'tile' }, icon(c.icon)), c.title)));
  app.replaceChildren(h('div', { class: 'guide' },
    h('aside', {}, logo(), h('p', { class: 'project' }, h('strong', {}, ctx.data.name), link), nav),
    h('main', { style: `--c:${chapter.color}` }, h('div', { class: 'top' }, h('span', { class: 'tile big' }, icon(chapter.icon)), h('h1', {}, chapter.heading(ctx.data))), chapter.view(ctx), next && h('a', { class: 'next', href: `#/${id}/${next.id}`, style: `--c:${next.color}` }, h('span', { class: 'tile' }, icon(next.icon)), h('span', {}, 'Next'), h('strong', {}, next.title)))));
  scrollTo(0, 0);
  nav.querySelector('[aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' });
}

async function show() {
  if (viewer.open) viewer.close();
  const [, id, chapter] = location.hash.split('/');
  try { await (id ? project(id, chapter) : home()); }
  catch (e) { ctx = null; app.replaceChildren(h('main', { class: 'home' }, h('div', { class: 'hero' }, h('div', { class: 'wrap words' }, logo(), h('h1', {}, 'This page could not open'), h('p', {}, e.message), h('a', { href: '#/' }, 'Go to the home page'))))); }
}
addEventListener('hashchange', show);
show();
