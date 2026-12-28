// Small helpers for building pages safely. Text from a project is always added as text, never as HTML.
const SVG = 'http://www.w3.org/2000/svg';

function build(el, props, children) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
export const h = (tag, props, ...children) => build(document.createElement(tag), props, children);
export const s = (tag, props, ...children) => build(document.createElementNS(SVG, tag), props, children);
export const count = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export const baseName = (path) => path.split('/').pop();

/** On your own computer a small server does the work. On the website, the browser does it. */
export const HOSTED = !['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).has('hosted');

export async function api(path, options = {}) {
  let res;
  try {
    if (HOSTED) res = await (await import('./hosted.js')).handle(path, options);
    else res = await fetch('/api/' + path, { ...options, headers: options.body ? { 'Content-Type': 'application/json' } : {} });
  } catch (error) {
    if (HOSTED || error.name === 'AbortError') throw error;
    throw new Error('Unfold is not running. Start it again in the terminal, then retry.');
  }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Something went wrong. Try again.');
  return res;
}
export const getJson = async (path) => (await api(path)).json();

/** Turns the AI's Markdown into page elements. Paths of real files become buttons. */
export function markdown(text, isFile, openFile) {
  const inline = (line) => line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((bit) => {
    if (/^`[^`]+`$/.test(bit)) {
      const code = bit.slice(1, -1);
      const [, path, at] = /^(.+?)(?::(\d+))?$/.exec(code);
      return isFile(path) ? h('button', { class: 'path', type: 'button', onclick: () => openFile(path, Number(at) || 0) }, code) : h('code', {}, code);
    }
    return /^\*\*[^*]+\*\*$/.test(bit) ? h('strong', {}, bit.slice(2, -2)) : bit;
  });
  const out = h('div', { class: 'prose' });
  const lines = text.split('\n');
  let list = null, para = [];
  const flush = () => { if (para.length) out.append(h('p', {}, inline(para.join(' ')))); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (/^\s*```/.test(line)) {
      flush(); list = null;
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.append(h('pre', {}, code.join('\n')));
    } else if ((m = /^(#{1,6})\s+(.*)/.exec(line))) { flush(); list = null; out.append(h(m[1].length < 3 ? 'h3' : 'h4', {}, inline(m[2]))); }
    else if ((m = /^(\s*)([-*]|\d+[.)])\s+(.*)/.exec(line))) {
      flush();
      const tag = /\d/.test(m[2]) ? 'ol' : 'ul';
      const item = h('li', {}, inline(m[3]));
      if (m[1].length >= 2 && list?.lastElementChild) {
        const last = list.lastElementChild;
        if (!last.querySelector(':scope > ul, :scope > ol')) last.append(h(tag));
        last.querySelector(':scope > ul, :scope > ol').append(item);
      } else {
        if (!list || list.localName !== tag) { list = h(tag, tag === 'ol' ? { start: parseInt(m[2], 10) } : {}); out.append(list); }
        list.append(item);
      }
    } else if (!line.trim()) { flush(); if (!/^\s*([-*]|\d+[.)])\s|^\s{2,}\S/.test(lines[i + 1] ?? '')) list = null; }
    else if (list && /^\s{2,}/.test(line)) list.lastElementChild.append(' ', ...inline(line.trim()));
    else { list = null; para.push(line.trim()); }
  }
  flush();
  return out;
}
