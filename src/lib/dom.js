// A tiny DOM builder. Every page in TokenPulse builds its interface through this instead of
// innerHTML, and the pages enforce Trusted Types, so text from a website (a chat title, say)
// can only ever become text, never markup.

const SVG_NS = 'http://www.w3.org/2000/svg';

function apply(el, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') {
      for (const [prop, val] of Object.entries(v)) {
        if (val == null) continue;
        el.style.setProperty(prop.startsWith('--') ? prop : prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), String(val));
      }
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (/^on/i.test(k)) { if (typeof v === 'function') el.addEventListener(k.slice(2), v); } // never as text
    else if (k === 'text') el.textContent = v;
    else if (k === 'href' || k === 'src') {
      // Links may only point at https pages, TokenPulse's own files, or a download it just made.
      const val = String(v);
      if (/^(https:|chrome-extension:|blob:chrome-extension:|\.{0,2}\/(?!\/)|#)/i.test(val)) el.setAttribute(k, val);
    }
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  apply(el, attrs);
  append(el, children);
  return el;
}

export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  apply(el, attrs);
  append(el, children);
  return el;
}

export function mount(target, ...children) {
  target.replaceChildren();
  append(target, children);
}

// Only https links to known AI sites may be opened from the interface.
export function safeHref(url, allowedHosts) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && allowedHosts.includes(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}
