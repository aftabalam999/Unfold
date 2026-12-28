// Decides what the mind map says: up to ten numbered steps, each opening into smaller boxes.
// A box is { title, note, file?, line?, kids? } where kids() returns the boxes that open next.
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const base = (path) => path.split('/').pop();

export function buildSteps(a) {
  const byPath = new Map(a.files.map((f) => [f.path, f]));

  /** A file opens into the files it uses. `trail` stops circular links from going on forever. */
  const fileBox = (path, note, trail = [], line) => {
    const f = byPath.get(path);
    const next = f.uses.filter((u) => !trail.includes(u) && u !== path && !['style', 'other'].includes(byPath.get(u).role));
    return { title: base(path), full: path, note: note ?? f.about, file: path, line, more: next.length ? `uses ${plural(next.length, 'file')}` : null,
      kids: next.length ? () => next.map((u) => fileBox(u, null, [...trail, path])) : null };
  };

  const dirs = new Map([['', { dirs: [], files: [] }]]);
  for (const path of Object.keys(a.folders)) dirs.set(path, { dirs: [], files: [] });
  const parent = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  for (const path of Object.keys(a.folders)) dirs.get(parent(path)).dirs.push(path);
  for (const f of a.files) dirs.get(parent(f.path)).files.push(f.path);
  const plainFile = (path) => ({ title: base(path), full: path, note: byPath.get(path).about, file: path });
  const inside = (path) => [
    ...dirs.get(path).dirs.sort((x, y) => a.folders[y].files - a.folders[x].files).map((d) => ({ title: base(d) + '/', full: d, note: a.folders[d].about, more: plural(a.folders[d].files, 'file'), kids: () => inside(d) })),
    ...dirs.get(path).files.map(plainFile),
  ];

  const area = (x, trail = []) => {
    const next = a.map.edges.filter((e) => e.from === x.key && !trail.includes(e.to)).sort((p, q) => q.count - p.count).map((e) => a.map.areas.find((y) => y.key === e.to));
    const files = { title: 'Files in this part', note: plural(x.files, 'file'), kids: () => x.paths.map(plainFile) };
    return { title: x.name, full: x.label, note: x.about, more: next.length ? `uses ${plural(next.length, 'part')}` : plural(x.files, 'file'), kids: () => [...next.map((y) => area(y, [...trail, x.key])), files] };
  };

  const pages = a.routes.filter((r) => r.kind === 'page');
  const apis = Object.entries(Object.groupBy(a.routes.filter((r) => r.kind === 'api'), (r) => r.file));
  const verbs = { GET: 'Reads data', POST: 'Sends or creates data', PUT: 'Replaces data', PATCH: 'Changes data', DELETE: 'Removes data' };
  const top = Math.min(...a.map.areas.map((x) => x.level ?? Infinity));
  const starts = a.map.areas.filter((x) => (Number.isFinite(top) ? x.level === top : true));

  return [
    { title: 'What is this project?', note: `A ${a.kind}.`, kids: () => [
      { title: 'In short', note: a.summary },
      a.description && { title: 'In the authors’ words', note: a.description },
      { title: 'How big it is', note: `${plural(a.counts.code, 'code file')}, ${plural(a.counts.lines, 'line')} of code and ${plural(a.counts.tests, 'test file')}.` },
    ].filter(Boolean) },
    a.tech.groups.length && { title: 'What is it built with?', note: 'Libraries, by the job they do.', kids: () => a.tech.groups.map((g) => ({ title: g.category, note: g.items.slice(0, 3).map((t) => t.label).join(', '), more: plural(g.items.length, 'library', 'libraries'), kids: () => g.items.map((t) => ({ title: t.label, note: t.about })) })) },
    { title: 'How are the folders organised?', note: 'What each folder is for.', kids: () => inside('') },
    a.entries.length && { title: 'Where does it start?', note: 'The first files that run, and what they use.', kids: () => a.entries.slice(0, 5).map((e) => fileBox(e.path, e.why)) },
    starts.length && { title: 'What are the main parts?', note: 'Each part opens into the parts it uses.', kids: () => starts.map((x) => area(x)) },
    pages.length && { title: 'Which pages can people visit?', note: plural(pages.length, 'page'), kids: () => pages.map((r) => ({ ...fileBox(r.file, byPath.get(r.file).about, [], r.line), title: r.path })) },
    apis.length && { title: 'Which requests does it answer?', note: 'API routes, grouped by file.', kids: () => apis.map(([file, items]) => ({ title: base(file), full: file, note: byPath.get(file).about, file, more: plural(items.length, 'route'), kids: () => items.map((r) => ({ title: `${r.method} ${r.path}`, note: verbs[r.method] ?? 'Answers this address', file, line: r.line })) })) },
    a.models.length && { title: 'What data does it store?', note: plural(a.models.length, 'kind of data', 'kinds of data'), kids: () => a.models.map((m) => ({ title: m.name, note: m.fields.length ? `Keeps ${m.fields.slice(0, 5).join(', ')}${m.fields.length > 5 ? ' and more' : ''}.` : `Described in ${base(m.file)}.`, file: m.file, line: m.line })) },
    a.run.steps.length && { title: 'How do I run it?', note: 'Do these in order.', ordered: true, kids: () => a.run.steps.map((x) => ({ title: x.title, code: x.command, note: x.note })) },
    a.readingOrder.length && { title: 'What should I read first?', note: 'The backbone of the project, in order.', ordered: true, kids: () => a.readingOrder.map((x) => ({ ...plainFile(x.path), note: x.why })) },
  ].filter(Boolean);
}
