// Builds elements from data. Text always goes in as text nodes, so names from
// players or feeds can never become markup.
const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : value;
    else if (key === 'on') for (const [type, fn] of Object.entries(value)) el.addEventListener(type, fn);
    else if (key === 'vars') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key === 'data') Object.assign(el.dataset, value);
    else if (key === 'value') el.value = value;
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const child of [children].flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function fill(el, ...children) {
  el.replaceChildren();
  return append(el, children);
}

const ICONS = {
  home: 'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10',
  predict: 'M4 5h10M4 12h7M4 19h7M15 16l2.5 2.5L22 13',
  picks: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 7M19 15c2 .8 3 2.800 3 6',
  live: 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM8 16a5.500 5.500 0 0 1 0-8M16 8a5.500 5.500 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14',
  standings: 'M9 21V4h6v17M9 10H3v11h18v-7h-6',
  more: 'M4 6h16M4 12h16M4 18h16',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  rules: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7',
  history: 'M4 12a8 8 0 1 0 2.500-5.800M4 4v4h4M12 8v5l3 2',
  admin: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4.500 3.500-7 8-7s8 2.500 8 7',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  signout: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  install: 'M12 3v12M7 10l5 5 5-5M4 20h16',
  chevron: 'M9 5l7 7-7 7',
  check: 'M5 13l4 4L19 7',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v6M12 7.500v.5',
  lock: 'M6 11h12v10H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  play: 'M8 5l11 7-11 7z',
  chart: 'M3 17l5-6 4 3 8-10',
  // The pictures of the browser's own buttons, for the installation guide.
  pagemenu: 'M4 7h16M4 12h16M4 17h10',
  share: 'M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2',
  viewmore: 'M5 9l7 7 7-7',
  addhome: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM12 8v8M8 12h8',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  dotsup: 'M12 5v.01M12 12v.01M12 19v.01'
};

export function svg(tag, attributes = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return append(el, children);
}

export function icon(name, className = 'icon') {
  return svg('svg', { viewBox: '0 0 24 24', class: className, 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] || '' }));
}
