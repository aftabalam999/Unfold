// Starts the page: the home screen, moving between chapters, and the file viewer.
import { h, s, api, getJson, count, HOSTED } from './dom.js';
import { CHAPTERS, aiButton, roleTag } from './views.js';
import { filesFromDrop, filesFromPicker, prepare } from './folder.js';

const app = document.querySelector('#app');
const viewer = document.querySelector('#viewer');
let ctx = null; // the open project

const logo = () => h('a', { class: 'logo', href: '#/' }, s('svg', { viewBox: '0 0 32 24', width: 32, height: 24, 'aria-hidden': 'true' }, s('path', { d: 'M2 5l9-4v18l-9 4z' }), s('path', { d: 'M11 1l10 4v18l-10-4z', class: 'light' }), s('path', { d: 'M21 5l9-4v18l-9 4z' })), 'Unfold');

function picture() {
  const x = [0, 250, 500, 750, 1000], y = [50, 14, 50, 14, 50];
  const stops = [[125, 122, 'You run it', 'start'], [375, 236, 'Pages', 'screen'], [625, 128, 'Server', 'server'], [875, 246, 'Database', 'data']];
  return s('svg', { class: 'picture', viewBox: '0 0 1000 380', role: 'img', 'aria-label': 'A folded map opening out. A line runs from “You run it” through pages and the server to the database.' },
    [0, 1, 2, 3].map((i) => s('path', { class: i % 2 ? 'fold shade' : 'fold', d: `M${x[i]} ${y[i]}L${x[i + 1]} ${y[i + 1]}V${y[i + 1] + 316}L${x[i]} ${y[i] + 316}Z` })),
    [[40, 270, 90], [70, 300, 60], [290, 90, 110], [290, 120, 70], [545, 260, 120], [545, 290, 80], [790, 90, 100], [790, 120, 140]].map(([a, b, w]) => s('path', { class: 'ghost', d: `M${a} ${b}h${w}` })),
    s('path', { class: 'route', d: 'M125 122C230 122 260 236 375 236S520 128 625 128S770 246 875 246' }),
    stops.map(([a, b, label, role]) => s('g', { class: `stop role-${role}` }, s('circle', { cx: a, cy: b, r: 17 }), s('text', { x: a, y: b + 56, 'text-anchor': 'middle' }, label))));
}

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
  const recent = h('div', { class: 'recent' });
  app.replaceChildren(h('main', { class: 'home' }, h('div', { class: 'hero' }, logo(), h('h1', {}, 'Understand any codebase, from the first file to the last'), h('p', {}, 'Add a project and get a guided tour: what it does, what it is built with, how the folders fit together and how the code runs.'), panel, h('p', { class: 'fine' }, HOSTED ? 'Folders you choose are read inside your browser and never uploaded. Your projects are saved only in this browser.' : 'Your code stays on this computer unless you turn on AI and use it.')), picture(), recent));
  const projects = await getJson('projects').catch(() => []);
  if (projects.length) {
    recent.append(h('h2', {}, 'Your projects'), h('ul', {}, projects.map((p) => {
      const row = h('li', {}, h('a', { href: `#/${p.id}/start` }, h('strong', {}, p.name), h('span', {}, `${p.kind}, ${count(p.files, 'file')}`)), h('span', { class: 'when' }, new Date(p.analyzedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })),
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
  const nav = h('nav', { 'aria-label': 'Chapters' }, CHAPTERS.map((c, i) => h('a', { href: `#/${id}/${c.id}`, 'aria-current': i === at ? 'page' : null }, c.title)));
  app.replaceChildren(h('div', { class: 'guide' },
    h('aside', {}, logo(), h('p', { class: 'project' }, h('strong', {}, ctx.data.name), link), nav),
    h('main', {}, h('h1', { tabindex: '-1' }, chapter.heading(ctx.data)), chapter.view(ctx), next && h('a', { class: 'next', href: `#/${id}/${next.id}` }, h('span', {}, 'Next'), h('strong', {}, next.title)))));
  scrollTo(0, 0);
  nav.querySelector('[aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' });
}

async function show() {
  if (viewer.open) viewer.close();
  const [, id, chapter] = location.hash.split('/');
  try { await (id ? project(id, chapter) : home()); }
  catch (e) { ctx = null; app.replaceChildren(h('main', { class: 'home' }, h('div', { class: 'hero' }, logo(), h('h1', {}, 'This page could not open'), h('p', {}, e.message), h('a', { href: '#/' }, 'Go to the home page')))); }
}
addEventListener('hashchange', show);
show();
