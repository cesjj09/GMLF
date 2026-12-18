import { supabasePublic as supabase } from './supabase.js';
import { EVENTO, TURNSTILE_SITE_KEY, FUNCION_SOLICITAR, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { $, h, contar, dinero, pideConfirmacion, claseEstado } from './ui.js';

const ESTADOS = ['Todos', 'Disponible', 'En revisión', 'Vendido', 'No asignado'];
const estado = { boletos: [], vendedores: new Map(), filtro: 'Todos', vendedor: '', buscar: '' };

$('#d-fecha').textContent = EVENTO.fecha;
$('#d-lugar').textContent = EVENTO.lugar;
$('#d-precio').textContent = dinero(EVENTO.precio);

/* ── Carga de datos (solo columnas públicas) ── */
async function cargar() {
  const [b, v] = await Promise.all([
    supabase.from('boleto').select('id,nombre,vendedor_id,disponibilidad').order('nombre'),
    supabase.from('vendedor').select('id,vendedor,abreviatura,rango_inicio,rango_fin').order('rango_inicio'),
  ]);
  const err = b.error || v.error;
  const msg = $('#error-carga');
  if (err) {
    msg.hidden = false;
    msg.textContent = 'No se pudieron cargar los boletos. Revisa tu conexión e inténtalo de nuevo.';
    return;
  }
  msg.hidden = true;
  estado.boletos = b.data;
  estado.vendedores = new Map(v.data.map((x) => [x.id, x]));
  pintarFiltroVendedor(v.data);
  pintar();
}

function conteos() {
  const c = { Disponible: 0, 'En revisión': 0, Vendido: 0, 'No asignado': 0 };
  for (const t of estado.boletos) c[t.disponibilidad] = (c[t.disponibilidad] ?? 0) + 1;
  return c;
}

/* ── Recuadro de disponibles ── */
function pintarResumen() {
  const c = conteos();
  const total = estado.boletos.length || EVENTO.totalBoletos;
  contar($('#n-disp'), c.Disponible);
  contar($('#s-disp'), c.Disponible);
  contar($('#s-rev'), c['En revisión']);
  contar($('#s-vend'), c.Vendido);
  contar($('#s-na'), c['No asignado']);
  $('#n-total').textContent = `de ${total}`;
  $('#barra-vend').style.width = `${((c.Vendido + c['En revisión']) / total) * 100}%`;
  $('#barra-disp').style.width = `${(c.Disponible / total) * 100}%`;

  const caja = $('#chips');
  caja.replaceChildren();
  const libres = estado.boletos.filter((t) => t.disponibilidad === 'Disponible');
  if (!libres.length) {
    caja.append(h('p', { class: 'chips-vacio' }, 'Por ahora no hay boletos disponibles.'));
    return;
  }
  for (const t of libres) {
    caja.append(h('button', { class: 'chip', type: 'button', 'aria-label': `Boleto ${t.nombre}, disponible`, onclick: () => abrir(t) }, t.nombre));
  }
}

/* ── Filtros y cuadrícula ── */
function pintarFiltroVendedor(lista) {
  const sel = $('#f-vendedor');
  const actual = sel.value;
  sel.replaceChildren(h('option', { value: '' }, 'Todos'));
  for (const v of lista) sel.append(h('option', { value: String(v.id) }, `${v.abreviatura} · ${v.vendedor}`));
  sel.value = [...sel.options].some((o) => o.value === actual) ? actual : '';
  estado.vendedor = sel.value;
}

function pintarSegmentos() {
  const c = conteos();
  const caja = $('#seg-estado');
  caja.replaceChildren();
  for (const e of ESTADOS) {
    const n = e === 'Todos' ? estado.boletos.length : c[e];
    caja.append(h('button', {
      type: 'button', 'aria-pressed': String(estado.filtro === e),
      onclick: () => { estado.filtro = e; pintar(); },
    }, e, h('span', { class: 'n' }, `(${n})`)));
  }
}

function visibles() {
  return estado.boletos.filter((t) =>
    (estado.filtro === 'Todos' || t.disponibilidad === estado.filtro) &&
    (!estado.vendedor || String(t.vendedor_id) === estado.vendedor) &&
    (!estado.buscar || String(t.nombre) === estado.buscar));
}

function pintarGrid() {
  const lista = visibles();
  const grid = $('#grid');
  grid.replaceChildren();
  $('#contador').textContent = `Mostrando ${lista.length} de ${estado.boletos.length} boletos`;
  if (!lista.length) {
    grid.className = '';
    grid.append(h('div', { class: 'vacio' }, 'Ningún boleto coincide con esos filtros. Prueba con otro estado o vendedor.'));
    return;
  }
  grid.className = 'grid-boletos';
  for (const t of lista) {
    grid.append(h('button', {
      class: 't', type: 'button', dataset: { estado: t.disponibilidad, n: t.nombre },
      'aria-label': `Boleto ${t.nombre}, ${t.disponibilidad.toLowerCase()}`, onclick: () => abrir(t),
    }, t.nombre));
  }
}

function pintar() { pintarResumen(); pintarSegmentos(); pintarGrid(); }

/* ── Detalle de un boleto ── */
let boletoActual = null;

function abrir(t) {
  boletoActual = t;
  const v = estado.vendedores.get(t.vendedor_id);
  $('#mb-titulo').textContent = 'Boleto';
  $('#mb-num').textContent = t.nombre;
  const chip = $('#mb-estado');
  chip.textContent = t.disponibilidad;
  chip.className = `estado-chip ${claseEstado(t.disponibilidad)}`;
  $('#mb-vendedor').textContent = v ? `Vendedor: ${v.vendedor} (${v.abreviatura})` : 'Todavía no tiene vendedor asignado.';
  $('#mb-ayuda').textContent = {
    Disponible: `Está libre y cuesta ${dinero(EVENTO.precio)}. Puedes solicitarlo y tu vendedor te contactará.`,
    'En revisión': 'Alguien ya lo solicitó y su vendedor lo está revisando. Si no se confirma, volverá a estar disponible.',
    Vendido: 'Este número ya fue vendido.',
    'No asignado': 'Este número aún no se ha entregado a ningún vendedor.',
  }[t.disponibilidad];
  $('#mb-solicitar').hidden = t.disponibilidad !== 'Disponible';
  $('#modal-boleto').showModal();
}

/* ── Solicitud de un boleto ── */
const dlgSol = $('#modal-solicitud');
const formSol = $('#form-solicitud');
let widgetId = null;
let tokenCaptcha = '';

function cargarTurnstile() {
  if (window.turnstile) return Promise.resolve();
  return new Promise((ok, mal) => {
    const s = h('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true, defer: true });
    s.onload = ok; s.onerror = () => mal(new Error('captcha'));
    document.head.append(s);
  });
}

async function prepararCaptcha() {
  tokenCaptcha = '';
  const caja = $('#ms-captcha');
  caja.replaceChildren();
  widgetId = null;
  try {
    await cargarTurnstile();
    widgetId = window.turnstile.render(caja, {
      sitekey: TURNSTILE_SITE_KEY, language: 'es', theme: 'dark',
      callback: (t) => { tokenCaptcha = t; },
      'expired-callback': () => { tokenCaptcha = ''; },
      'error-callback': () => { tokenCaptcha = ''; },
    });
  } catch {
    $('#ms-error').textContent = 'No se pudo cargar la verificación de seguridad. Revisa tu conexión y vuelve a intentarlo.';
  }
}

function reiniciarCaptcha() {
  tokenCaptcha = '';
  if (widgetId != null && window.turnstile) window.turnstile.reset(widgetId);
}

$('#mb-solicitar').addEventListener('click', () => {
  if (!boletoActual) return;
  $('#modal-boleto').close();
  formSol.hidden = false; $('#ms-listo').hidden = true;
  formSol.reset(); $('#ms-error').textContent = '';
  $('#ms-num').textContent = boletoActual.nombre;
  dlgSol.showModal();
  $('#ms-nombre').focus();
  prepararCaptcha();
});
$('#ms-cancelar').addEventListener('click', () => dlgSol.close());
$('#ml-cerrar').addEventListener('click', () => dlgSol.close());

formSol.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#ms-error');
  err.textContent = '';
  const nombre = $('#ms-nombre').value.trim();
  const tel = $('#ms-tel').value.trim();
  if (nombre.length < 2) { err.textContent = 'Escribe tu nombre completo.'; $('#ms-nombre').focus(); return; }
  if (!/^[0-9+\-\s()]{7,20}$/.test(tel)) { err.textContent = 'Escribe un teléfono válido: solo números, espacios, + y guiones.'; $('#ms-tel').focus(); return; }
  if (!tokenCaptcha) { err.textContent = 'Completa la verificación de seguridad antes de enviar.'; return; }

  const t = boletoActual;
  const ok = await pideConfirmacion({
    titulo: 'Confirmar solicitud',
    mensaje: `Vas a solicitar el boleto ${t.nombre} a nombre de ${nombre} (teléfono ${tel}). Tu vendedor lo revisará y te contactará. ¿Enviar la solicitud?`,
    confirmar: 'Sí, enviar solicitud',
  });
  if (!ok) return;

  const boton = $('#ms-enviar');
  boton.disabled = true; boton.textContent = 'Enviando…';
  try {
    const r = await fetch(FUNCION_SOLICITAR, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ numero: t.nombre, cliente: nombre, telefono: tel, token: tokenCaptcha }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) {
      err.textContent = d.mensaje || 'No se pudo enviar la solicitud. Inténtalo de nuevo en unos minutos.';
      reiniciarCaptcha();
      if (d.error === 'no_disponible') cargar();
      return;
    }
    $('#ml-num').textContent = t.nombre;
    $('#ml-texto').textContent = d.vendedor
      ? `Tu vendedor, ${d.vendedor} (${d.abreviatura}), revisará tu solicitud y te contactará al ${tel}.`
      : `Tu vendedor revisará tu solicitud y te contactará al ${tel}.`;
    formSol.hidden = true; $('#ms-listo').hidden = false;
    cargar();
  } catch {
    err.textContent = 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.';
    reiniciarCaptcha();
  } finally {
    boton.disabled = false; boton.textContent = 'Enviar solicitud';
  }
});

/* ── Eventos ── */
$('#f-vendedor').addEventListener('change', (e) => { estado.vendedor = e.target.value; pintarGrid(); });
$('#f-buscar').addEventListener('input', (e) => { estado.buscar = e.target.value.trim(); pintarGrid(); });
$('#btn-refrescar').addEventListener('click', cargar);

$('#btn-azar').addEventListener('click', () => {
  const libres = estado.boletos.filter((t) => t.disponibilidad === 'Disponible');
  if (!libres.length) { abrirSinDisponibles(); return; }
  abrir(libres[Math.floor(Math.random() * libres.length)]);
});
function abrirSinDisponibles() {
  boletoActual = null;
  $('#mb-titulo').textContent = 'Sin boletos libres';
  $('#mb-num').textContent = '—';
  const chip = $('#mb-estado'); chip.textContent = 'Agotado'; chip.className = `estado-chip ${claseEstado('Vendido')}`;
  $('#mb-vendedor').textContent = '';
  $('#mb-ayuda').textContent = 'Por ahora no quedan boletos disponibles. Vuelve a revisar más tarde.';
  $('#mb-solicitar').hidden = true;
  $('#modal-boleto').showModal();
}

// Navegación: marca la sección actual
const enlaces = [...document.querySelectorAll('.nav a[href^="#"]')];
const obs = new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) {
    enlaces.forEach((a) => (a.getAttribute('href') === `#${e.target.id}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  }
}, { rootMargin: '-45% 0px -50% 0px' });
['inicio', 'boletos'].forEach((id) => obs.observe(document.getElementById(id)));

cargar();
setInterval(() => { if (!document.hidden && !dlgSol.open) cargar(); }, 60_000);
