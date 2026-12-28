// Line icons, drawn on a 24 by 24 grid.
import { s } from './dom.js';
const PATHS = {
  flag: 'M5 21V4M5 4h12l-2.5 4L17 12H5',
  mind: 'M4 12h4M8 12c4 0 2-6 6-6M8 12h6M8 12c4 0 2 6 6 6M14 4h6v4h-6zM14 10h6v4h-6zM14 16h6v4h-6z',
  layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5',
  folder: 'M3 6.5A1.5 1.5 0 014.5 5H9l2.5 3h8A1.5 1.5 0 0121 9.5v8a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 17.5z',
  flow: 'M6 3h5v5H6zM13 16h5v5h-5zM8.5 8v5.5a5 5 0 005 5M15.5 16v-4a4 4 0 00-4-4',
  page: 'M3 5h18v14H3zM3 9.5h18M6 7.2h.01M8.5 7.2h.01',
  play: 'M7 4.5l12 7.5-12 7.5z',
  book: 'M12 6.5C10 5 7 4.5 3.5 4.5v13c3.500 0 6.500.5 8.500 2 2-1.500 5-2 8.500-2v-13C17 4.500 14 5 12 6.500zM12 6.500v13',
  chat: 'M4 5h16v11h-8.500L7 20v-4H4zM8 9.500h8M8 12.500h5',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
};
export const icon = (name) => s('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: PATHS[name] }));
