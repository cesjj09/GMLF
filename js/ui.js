// Utilidades de interfaz. Todo el contenido dinámico se inserta con textContent (nunca innerHTML),
// así los nombres de clientes u otros datos no pueden inyectar código.
import { EVENTO } from './config.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'for') e.htmlFor = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k in e && !k.includes('-')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

// 'En revisión' -> 'estado-En-revision' (sin espacios ni tildes, para usarlo como clase CSS)
export const claseEstado = (e) => 'estado-' + String(e).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-');

export const dinero = (n) => `${EVENTO.moneda} ${Number(n).toLocaleString('es-HN')}`;

const reducirMovimiento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function contar(el, hasta, ms = 700) {
  const desde = Number(el.dataset.valor ?? 0);
  el.dataset.valor = hasta;
  if (reducirMovimiento() || desde === hasta) { el.textContent = hasta; return; }
  const t0 = performance.now();
  const paso = (t) => {
    const p = Math.min((t - t0) / ms, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(desde + (hasta - desde) * ease);
    if (p < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

let toastBox;
export function aviso(texto, tipo = 'ok') {
  if (!toastBox) {
    toastBox = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastBox);
  }
  const t = h('div', { class: `toast toast-${tipo}` }, texto);
  toastBox.append(t);
  setTimeout(() => t.remove(), tipo === 'error' ? 6000 : 3200);
}

export function pideConfirmacion({ titulo, mensaje, confirmar = 'Confirmar', peligro = false }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'modal modal-sm' },
      h('form', { method: 'dialog', class: 'modal-body' },
        h('h2', {}, titulo),
        h('p', {}, mensaje),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-ghost', value: 'no' }, 'Cancelar'),
          h('button', { class: `btn ${peligro ? 'btn-danger' : 'btn-red'}`, value: 'si' }, confirmar),
        ),
      ),
    );
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'si'); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
