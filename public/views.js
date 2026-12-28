// The chapters of the guide. Each one is a function that returns a page element.
import { h, api, count, baseName, markdown, HOSTED } from './dom.js';
import { projectMap } from './map.js';
import { mindMap } from './mindmap.js';
import { icon } from './icons.js';

export const HUES = ['#2b3bea', '#07775f', '#d02a40', '#7a4bf0', '#ab5a00', '#c92d7e', '#0a6fb0', '#367c19'];

const ROLE = { screen: 'Screen', server: 'Server', data: 'Data', logic: 'Logic', test: 'Test', style: 'Style', config: 'Settings', other: 'Other' };
export const roleTag = (role) => h('span', { class: `tag role-${role}` }, ROLE[role]);

const section = (title, intro, ...body) => h('section', {}, title && h('h2', {}, title), intro && h('p', { class: 'intro' }, intro), ...body);
const fileButton = (ctx, path, line) => h('button', { type: 'button', class: 'path', onclick: () => ctx.openFile(path, line) }, path);

/** Streams an AI answer into `target`. Returns the finished text. */
export async function streamInto(ctx, target, path, body, signal) {
  target.replaceChildren(h('p', { class: 'thinking' }, 'Reading the code. The first words can take up to a minute…'));
  const res = await api(`projects/${ctx.id}/${path}`, { method: 'POST', body: JSON.stringify(body), signal });
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += value;
    target.replaceChildren(markdown(text, ctx.isFile, ctx.openFile));
  }
  return text;
}

export function aiButton(ctx, label, body) {
  if (!ctx.ai) return null;
  const key = JSON.stringify(body);
  const out = h('div', { class: 'ai-out' });
  const button = h('button', { type: 'button', class: 'primary' }, label);
  const note = h('p', { class: 'fine' }, 'Sends code from this project to Anthropic and uses your API credit.');
  const finish = (text) => { out.replaceChildren(markdown(text, ctx.isFile, ctx.openFile)); button.textContent = 'Write it again'; };
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { ctx.answers.set(key, await streamInto(ctx, out, 'explain', body)); button.textContent = 'Write it again'; }
    catch (e) { out.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message)); }
    button.disabled = false;
  });
  if (ctx.answers.has(key)) finish(ctx.answers.get(key));
  return h('div', { class: 'ai' }, out, button, note);
}

function overview(ctx) {
  const a = ctx.data;
  const c = a.counts;
  return [
    h('div', { class: 'slab' }, h('p', { class: 'lead' }, a.summary), a.description && h('p', {}, 'In the authors’ words: “', a.description, '”')),
    h('dl', { class: 'figures' }, [[c.code, 'code files'], [c.lines, 'lines of code'], [c.links, 'links between files'], [c.tests, 'test files']].map(([n, l], i) => h('div', { style: `--c:${HUES[i]}` }, h('dt', {}, l), h('dd', {}, n.toLocaleString('en'))))),
    aiButton(ctx, 'Explain the whole project with AI', { task: 'overview' }),
    section('Where it starts', a.entries.length ? 'Running code always begins somewhere. In this project, it begins here.' : null,
      a.entries.length ? h('ol', { class: 'rows' }, a.entries.slice(0, 5).map((e) => h('li', {}, fileButton(ctx, e.path), h('p', {}, e.why)))) : h('p', {}, 'Unfold did not find any code it can follow in this project. The folder chapter still shows every file.')),
    a.keyFiles.length > 0 && section('Files that matter most', 'Many other files depend on these, so a change here has the widest effect.',
      h('ul', { class: 'bars' }, a.keyFiles.map((f) => h('li', {}, h('div', {}, fileButton(ctx, f.path), h('span', {}, `used by ${count(f.usedBy, 'file')}`)), h('div', { class: 'bar' }, h('i', { style: `width:${(f.usedBy / a.keyFiles[0].usedBy) * 100}%` })), h('p', {}, f.about))))),
  ];
}

function mind(ctx) {
  return [h('p', { class: 'intro' }, 'Go through the numbered steps in order. Click a box and the next boxes open beside it. Keep clicking to go deeper, down to single files.'), mindMap(ctx)];
}

function builtWith(ctx) {
  const a = ctx.data;
  const langs = a.languages.filter((l) => l.percent >= 1).slice(0, 8);
  return [
    section('Languages', 'How the lines are split between languages.', h('ul', { class: 'bars' }, langs.map((l, i) => h('li', { style: `--c:${HUES[i % HUES.length]}` }, h('div', {}, h('strong', {}, l.name), h('span', {}, `${l.percent}%`)), h('div', { class: 'bar' }, h('i', { style: `width:${l.percent}%` })))))),
    ...a.tech.groups.map((g, i) => section(g.category, null, h('ul', { class: 'cards', style: `--c:${HUES[i % HUES.length]}` }, g.items.map((t) => h('li', {}, h('span', { class: 'tile', 'aria-hidden': 'true' }, t.label.slice(0, 1).toUpperCase()), h('h3', {}, t.label), h('p', {}, t.about), t.usedIn > 0 && h('p', { class: 'fine' }, `Used in ${count(t.usedIn, 'file')}`)))))),
    a.tech.other.length > 0 && section('Other libraries', 'Listed by the project, but not in Unfold’s dictionary yet.', h('p', { class: 'names' }, a.tech.other.join(', '))),
    !a.tech.groups.length && !a.tech.other.length && section('Libraries', null, h('p', {}, 'This project does not list any outside libraries.')),
  ];
}

function folders(ctx) {
  const a = ctx.data;
  const root = { dirs: new Map(), files: [] };
  for (const f of a.files) {
    let node = root;
    const parts = f.path.split('/');
    for (let i = 0; i < parts.length - 1; i++) {
      if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [] });
      node = node.dirs.get(parts[i]);
    }
    node.files.push(f);
  }
  const draw = (node) => h('ul', { class: 'tree' },
    [...node.dirs].map(([name, dir]) => {
      const info = a.folders[dir.path];
      const box = h('details', {}, h('summary', {}, icon('folder'), h('strong', {}, name + '/'), h('span', { class: 'fine' }, count(info.files, 'file')), h('span', { class: 'about' }, info.about)));
      box.addEventListener('toggle', () => { if (box.open && box.children.length === 1) box.append(draw(dir)); });
      return h('li', {}, box);
    }),
    node.files.map((f) => h('li', {}, h('button', { type: 'button', class: `file role-${f.role}`, onclick: () => ctx.openFile(f.path) }, icon('file'), h('span', { class: 'path' }, baseName(f.path)), h('span', { class: 'about' }, f.about)))));
  const results = h('div');
  const tree = draw(root);
  results.append(tree);
  const search = h('input', { type: 'search', id: 'file-search', placeholder: 'Find a file by name', 'aria-label': 'Find a file by name', oninput: () => {
    const q = search.value.trim().toLowerCase();
    if (!q) return results.replaceChildren(tree);
    const hits = a.files.filter((f) => f.path.toLowerCase().includes(q));
    results.replaceChildren(hits.length ? h('ul', { class: 'rows' }, hits.slice(0, 80).map((f) => h('li', {}, fileButton(ctx, f.path), h('p', {}, f.about)))) : h('p', {}, 'No file has that in its name.'), hits.length > 80 ? h('p', { class: 'fine' }, `Showing 80 of ${hits.length}. Type more to narrow it down.`) : '');
  } });
  return [
    h('p', { class: 'intro' }, 'Open a folder to see inside it. Every folder and file says what it is for. Click a file to read it.'),
    a.skipped > 0 && h('p', { class: 'warn' }, `This project is very large, so ${a.skipped.toLocaleString('en')} files were left out.`),
    search, results,
    h('p', { class: 'fine' }, 'Downloaded libraries and build output (such as node_modules and dist) are left out.'),
    aiButton(ctx, 'Explain the folder structure with AI', { task: 'folders' }),
  ];
}

function flow(ctx) {
  const a = ctx.data;
  const byPath = ctx.byPath;
  const branch = (path, trail) => {
    const f = byPath.get(path);
    const uses = f.uses.filter((u) => !['style', 'other'].includes(byPath.get(u).role));
    const row = [h('span', { class: 'path' }, path), roleTag(f.role)];
    const about = h('span', { class: 'about' }, f.about);
    const read = h('button', { type: 'button', class: 'read', onclick: () => ctx.openFile(path) }, 'Read file');
    if (trail.includes(path)) return h('li', {}, h('div', { class: 'leaf' }, h('span', { class: 'path' }, path), h('span', { class: 'about' }, 'Links back to a file above.')));
    if (!uses.length) return h('li', {}, h('div', { class: 'leaf' }, row, about), read);
    const box = h('details', {}, h('summary', {}, row, h('span', { class: 'fine' }, `uses ${count(uses.length, 'file')}`), about));
    const fill = () => { if (box.open && box.children.length === 1) box.append(h('ul', { class: 'tree' }, uses.map((u) => branch(u, [...trail, path])))); };
    box.addEventListener('toggle', fill);
    if (!trail.length && a.entries.some((e) => e.path === path)) { box.open = true; fill(); }
    return h('li', {}, box, read);
  };
  const starts = a.entries.filter((e) => byPath.get(e.path).uses.length).slice(0, 4);
  return [
    a.map.areas.length > 0 && section('The map', 'Each box is an area of the code. A line means the upper one uses the lower one. Click a box to see what it does and what it connects to.', projectMap(a.map, ctx)),
    section('Follow it from the start', starts.length ? 'Open each file to see which files it uses, one step at a time.' : null,
      starts.length ? h('ul', { class: 'tree trace' }, starts.map((e) => branch(e.path, []))) : h('p', {}, 'The starting file does not use any other files that Unfold can trace.')),
    a.openedByUrl.length > 0 && section('Opened by a URL', 'No other file calls these directly. The framework opens each one when its address is visited.', h('ul', { class: 'tree trace' }, a.openedByUrl.slice(0, 40).map((path) => branch(path, []))), a.openedByUrl.length > 40 && h('p', { class: 'fine' }, `Showing 40 of ${a.openedByUrl.length}. The Pages and data chapter lists them all.`)),
    h('p', { class: 'fine' }, 'Lines come from import statements in the code. Links that a framework makes by itself, or that are decided while running, may be missing.'),
    aiButton(ctx, 'Explain the workflow with AI', { task: 'flow' }),
  ];
}

function urls(ctx) {
  const a = ctx.data;
  const table = (items) => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Address', 'Type', 'Code'].map((t) => h('th', {}, t)))), h('tbody', {}, items.map((r) => h('tr', {}, h('td', {}, h('code', {}, r.path)), h('td', {}, r.kind === 'page' ? 'Page' : r.method === 'ANY' ? 'Any request' : r.method), h('td', {}, fileButton(ctx, r.file, r.line)))))));
  const pages = a.routes.filter((r) => r.kind === 'page'), apis = a.routes.filter((r) => r.kind === 'api');
  return [
    pages.length > 0 && section('Pages', 'The screens people can visit.', table(pages)),
    apis.length > 0 && section('API routes', 'Addresses that code calls to read or change data. GET reads; POST, PUT and PATCH save; DELETE removes. Some addresses may have a prefix added elsewhere in the code.', table(apis)),
    a.models.length > 0 && section('Stored data', 'The kinds of information this project keeps.', h('ul', { class: 'cards' }, a.models.map((m) => h('li', {}, h('h3', {}, m.name), m.fields.length > 0 && h('p', {}, m.fields.join(', ')), fileButton(ctx, m.file, m.line))))),
    !a.routes.length && !a.models.length && h('p', { class: 'intro' }, 'Unfold did not find any page addresses, API routes or stored data. That is normal for libraries and command-line tools.'),
  ];
}

function copyButton(text) {
  const b = h('button', { type: 'button', class: 'copy', onclick: async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy'; } setTimeout(() => { b.textContent = 'Copy'; }, 1500); } }, 'Copy');
  return b;
}
function run(ctx) {
  const r = ctx.data.run;
  return [
    h('p', { class: 'warn' }, 'These commands are worked out from the project’s files and have not been run. Only run code from people you trust.'),
    r.steps.length ? h('ol', { class: 'steps' }, r.steps.map((x) => h('li', {}, h('h3', {}, x.title), x.command && h('div', { class: 'command' }, h('code', {}, x.command), copyButton(x.command)), h('p', {}, x.note)))) : h('p', { class: 'intro' }, 'Unfold could not work out how to run this project. The README may explain it.'),
    ctx.data.settings.length > 0 && section('Settings it reads', 'Values the project expects from outside the code, usually in a .env file.', h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Used in'].map((t) => h('th', {}, t)))), h('tbody', {}, ctx.data.settings.map((x) => h('tr', {}, h('td', {}, h('code', {}, x.name)), h('td', {}, x.files.length ? x.files.slice(0, 3).map((f) => fileButton(ctx, f)) : 'Only in the example file'))))))),
    r.commands.length > 0 && section('All project commands', null, r.commands.map((c) => h('details', { class: 'plain' }, h('summary', {}, c.file), h('dl', { class: 'scripts' }, c.scripts.map((x) => [h('dt', {}, x.name), h('dd', {}, h('code', {}, x.line))]))))),
  ];
}

function reading(ctx) {
  return [
    h('p', { class: 'intro' }, 'You do not need to read everything. Read these files in this order and you will understand the backbone of the project.'),
    h('ol', { class: 'steps' }, ctx.data.readingOrder.map((x) => h('li', {}, h('h3', {}, fileButton(ctx, x.path)), h('p', {}, x.why), h('p', { class: 'fine' }, x.about)))),
  ];
}

function ask(ctx) {
  if (HOSTED) {
    return [
      h('p', { class: 'intro' }, 'Questions are answered by AI, which works only when you run Unfold on your own computer with your own API key. Everything else in this guide works here.'),
      h('p', {}, h('a', { href: 'https://github.com/aftabalam999/Unfold#readme', target: '_blank', rel: 'noreferrer' }, 'See how to run Unfold on your computer')),
    ];
  }
  if (!ctx.ai) {
    return [
      h('p', { class: 'intro' }, 'Everything else in this guide works without AI. Add an API key to also get written explanations and ask your own questions.'),
      h('ol', { class: 'steps' },
        h('li', {}, h('h3', {}, 'Get an API key'), h('p', {}, 'Create one at platform.claude.com. AI answers cost money, charged to that account.')),
        h('li', {}, h('h3', {}, 'Save it'), h('p', {}, 'In Unfold’s own folder, copy .env.example to a new file named .env. Paste the key after ANTHROPIC_API_KEY=')),
        h('li', {}, h('h3', {}, 'Restart Unfold'), h('p', {}, 'Stop it in the terminal with Control+C, run npm start again, then reload this page.'))),
      h('p', { class: 'fine' }, 'With AI on, code is sent to Anthropic only when you press an AI button or ask a question. Private files such as .env are never sent.'),
    ];
  }
  const log = h('div', { class: 'chat' });
  const show = (m) => log.append(m.role === 'user' ? h('p', { class: 'question' }, m.content) : markdown(m.content, ctx.isFile, ctx.openFile));
  ctx.chat.forEach(show);
  const box = h('textarea', { id: 'question', rows: 2, maxlength: 4000, placeholder: 'For example: what happens when a user signs in?', 'aria-label': 'Your question' });
  const send = h('button', { class: 'primary' }, 'Ask');
  const form = h('form', { class: 'ask', onsubmit: async (e) => {
    e.preventDefault();
    const question = box.value.trim();
    if (!question || send.disabled) return;
    send.disabled = true; box.value = ''; ideas.remove();
    show({ role: 'user', content: question });
    const out = h('div');
    log.append(out);
    out.scrollIntoView({ block: 'center' });
    try {
      const text = await streamInto(ctx, out, 'ask', { question, history: ctx.chat });
      ctx.chat.push({ role: 'user', content: question }, { role: 'assistant', content: text });
    } catch (err) { out.replaceChildren(h('p', { class: 'error', role: 'alert' }, err.message)); if (!box.value) box.value = question; }
    send.disabled = false; box.focus();
  } }, box, send);
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  const starters = ['What does this project do, in simple words?', ctx.data.routes.length ? `What happens when someone opens ${ctx.data.routes[0].path}?` : 'What happens when I start it?', 'Where would I add a new feature?'];
  const ideas = h('div', { class: 'chips' }, starters.map((q) => h('button', { type: 'button', onclick: () => { box.value = q; form.requestSubmit(); } }, q)));
  return [h('p', { class: 'intro' }, 'Ask anything about this code. Answers name the files they are based on, so you can check them.'), log, !ctx.chat.length && ideas, form, h('p', { class: 'fine' }, 'Each question sends code from this project to Anthropic and uses your API credit. AI can make mistakes.')];
}

export const CHAPTERS = [
  { id: 'start', color: '#2b3bea', icon: 'flag', title: 'Start here', heading: (a) => a.name, view: overview },
  { id: 'mind-map', color: '#7a4bf0', icon: 'mind', title: 'Mind map', heading: () => 'The project, step by step', view: mind },
  { id: 'built-with', color: '#c92d7e', icon: 'layers', title: 'Built with', heading: () => 'What it is built with', view: builtWith },
  { id: 'folders', color: '#ab5a00', icon: 'folder', title: 'Folders', heading: () => 'How the folders are organised', view: folders },
  { id: 'flow', color: '#07775f', icon: 'flow', title: 'How it works', heading: () => 'How it works, from the start', view: flow },
  { id: 'urls', color: '#0a6fb0', icon: 'page', title: 'Pages and data', heading: () => 'Pages, API routes and data', view: urls },
  { id: 'run', color: '#d02a40', icon: 'play', title: 'Run it', heading: () => 'How to run it', view: run },
  { id: 'read', color: '#367c19', icon: 'book', title: 'Read the code', heading: () => 'What to read first', view: reading },
  { id: 'ask', color: '#6a45d8', icon: 'chat', title: 'Ask a question', heading: () => 'Ask about this code', view: ask },
];
