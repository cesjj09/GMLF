import { supabasePublic as supabase, supabase as sesion } from './supabase.js';
import { EVENTO, FUNCION_SOLICITAR, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { $, h, contar, dinero, pideConfirmacion, claseEstado } from './ui.js';

const ESTADOS = ['Todos', 'Disponible', 'En revisión', 'Vendido', 'No asignado'];
const estado = { boletos: [], vendedores: new Map(), filtro: 'Todos', vendedor: '', buscar: '' };

$('#d-fecha').textContent = EVENTO.fecha;
$('#d-lugar').textContent = EVENTO.lugar;
$('#d-precio').textContent = dinero(EVENTO.precio);

/* ── ¿Quien visita es vendedor o administrador? Solo sirve para ofrecer "Vender" en sus boletos ── */
const acceso = { rol: null, vendedorId: null };
async function detectarSesion() {
  try {
    const { data: { session } } = await sesion.auth.getSession();
    if (!session) return;
    const adm = await sesion.from('admin').select('id').eq('id', session.user.id).maybeSingle();
    if (adm.data) { acceso.rol = 'admin'; return; }
    // Con RLS, un vendedor solo recibe su propia fila
    const ven = await sesion.from('vendedor').select('id').limit(1).maybeSingle();
    if (ven.data) { acceso.rol = 'vendedor'; acceso.vendedorId = ven.data.id; }
  } catch { /* sin sesión: se usa como visitante */ }
}
const puedeVenderDirecto = (t) => !!t && t.disponibilidad === 'Disponible' &&
  (acceso.rol === 'admin' || (acceso.rol === 'vendedor' && t.vendedor_id === acceso.vendedorId));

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
    'En revisión': 'Alguien ya lo solicitó y está en revisión. Si no se confirma, volverá a estar libre.',
    Vendido: 'Este número ya fue vendido.',
    'No asignado': `Este número todavía no tiene vendedor, pero puedes solicitarlo (${dinero(EVENTO.precio)}). El administrador revisará tu solicitud y te contactará.`,
  }[t.disponibilidad];
  $('#mb-solicitar').hidden = !['Disponible', 'No asignado'].includes(t.disponibilidad);
  const directa = puedeVenderDirecto(t);
  $('#mb-solicitar').textContent = directa ? 'Vender este boleto' : 'Quiero este boleto';
  if (directa) $('#mb-ayuda').textContent = 'Este boleto es tuyo: puedes venderlo directamente, sin pasar por revisión.';
  $('#modal-boleto').showModal();
}

/* ── Solicitud de un boleto (o venta directa del vendedor) ── */
const dlgSol = $('#modal-solicitud');
const formSol = $('#form-solicitud');
let modoDirecto = false;
const TEL_OK = /^[0-9+\-\s()]{7,20}$/;

$('#mb-solicitar').addEventListener('click', () => {
  if (!boletoActual || !['Disponible', 'No asignado'].includes(boletoActual.disponibilidad)) return;
  modoDirecto = puedeVenderDirecto(boletoActual);
  $('#modal-boleto').close();
  formSol.hidden = false; $('#ms-listo').hidden = true;
  formSol.reset(); $('#ms-error').textContent = '';
  $('#ms-num').textContent = boletoActual.nombre;
  $('#ms-titulo').textContent = modoDirecto ? 'Vender boleto' : 'Solicitar boleto';
  $('#ms-intro').textContent = modoDirecto
    ? 'Registra la venta de tu boleto. Queda como Vendido de inmediato, sin pasar por revisión.'
    : boletoActual.disponibilidad === 'No asignado'
      ? 'Este número todavía no tiene vendedor. Déjanos tus datos: el administrador revisará la solicitud y te contactará para coordinar el pago. Solo el administrador verá tus datos.'
      : 'Déjanos tus datos. Tu vendedor revisará la solicitud y te contactará para coordinar el pago. Solo tu vendedor y el administrador verán tus datos.';
  $('#ms-pago-campo').hidden = !modoDirecto;
  $('label[for=ms-nombre]').textContent = modoDirecto ? 'Nombre del cliente' : 'Tu nombre completo';
  $('label[for=ms-tel]').textContent = modoDirecto ? 'Teléfono del cliente' : 'Tu teléfono';
  $('#ms-enviar').textContent = modoDirecto ? 'Registrar venta' : 'Enviar solicitud';
  dlgSol.showModal();
  $('#ms-nombre').focus();
});
$('#ms-cancelar').addEventListener('click', () => dlgSol.close());
$('#ml-cerrar').addEventListener('click', () => dlgSol.close());

function mostrarListo(titulo, numero, texto, nota) {
  $('#ml-titulo').textContent = titulo;
  $('#ml-num').textContent = numero;
  $('#ml-texto').textContent = texto;
  $('#ml-nota').textContent = nota;
  formSol.hidden = true; $('#ms-listo').hidden = false;
}

formSol.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#ms-error');
  err.textContent = '';
  const nombre = $('#ms-nombre').value.trim();
  const tel = $('#ms-tel').value.trim();
  if (nombre.length < 2) { err.textContent = 'Escribe el nombre completo.'; $('#ms-nombre').focus(); return; }
  if (!TEL_OK.test(tel)) { err.textContent = 'Escribe un teléfono válido: solo números, espacios, + y guiones.'; $('#ms-tel').focus(); return; }

  const t = boletoActual;
  const boton = $('#ms-enviar');
  const textoBoton = boton.textContent;

  /* Venta directa: el vendedor (o administrador) cierra la venta de un boleto Disponible */
  if (modoDirecto) {
    const pago = $('#ms-pago').value;
    const ok = await pideConfirmacion({
      titulo: 'Confirmar venta',
      mensaje: `Vas a registrar la venta del boleto ${t.nombre} a nombre de ${nombre} (teléfono ${tel}), pago: ${pago}. Queda como Vendido, sin revisión. ¿Confirmar la venta?`,
      confirmar: 'Sí, registrar venta',
    });
    if (!ok) return;
    boton.disabled = true; boton.textContent = 'Guardando…';
    try {
      const { data, error } = await sesion.from('boleto')
        .update({ disponibilidad: 'Vendido', pago, cliente: nombre, numero_cliente: tel })
        .eq('id', t.id).eq('disponibilidad', 'Disponible').select('id');
      if (error) { err.textContent = 'No se pudo registrar la venta. Revisa que tu sesión siga abierta (entra de nuevo por Acceso) e inténtalo otra vez.'; return; }
      if (!data?.length) { err.textContent = 'Este boleto ya no está disponible. Actualizamos la lista.'; cargar(); return; }
      mostrarListo('Venta registrada', t.nombre, `El boleto ${t.nombre} quedó Vendido a nombre de ${nombre}.`, `Forma de pago: ${pago}.`);
      cargar();
    } catch {
      err.textContent = 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.';
    } finally {
      boton.disabled = false; boton.textContent = textoBoton;
    }
    return;
  }

  /* Solicitud del público: queda "En revisión" hasta que la confirme su vendedor (o el administrador, si no tiene vendedor) */
  const ok = await pideConfirmacion({
    titulo: 'Confirmar solicitud',
    mensaje: `Vas a solicitar el boleto ${t.nombre} a nombre de ${nombre} (teléfono ${tel}). ${t.disponibilidad === 'No asignado' ? 'El administrador' : 'Tu vendedor'} lo revisará y te contactará. ¿Enviar la solicitud?`,
    confirmar: 'Sí, enviar solicitud',
  });
  if (!ok) return;
  boton.disabled = true; boton.textContent = 'Enviando…';
  try {
    const r = await fetch(FUNCION_SOLICITAR, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ numero: t.nombre, cliente: nombre, telefono: tel, sitio: $('#ms-web').value }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) {
      err.textContent = d.mensaje || 'No se pudo enviar la solicitud. Inténtalo de nuevo en unos minutos.';
      if (d.error === 'no_disponible') cargar();
      return;
    }
    mostrarListo('Solicitud enviada', t.nombre,
      d.vendedor
        ? `Tu vendedor, ${d.vendedor} (${d.abreviatura}), revisará tu solicitud y te contactará al ${tel}.`
        : `El administrador revisará tu solicitud y te contactará al ${tel}.`,
      d.vendedor ? 'El boleto queda En revisión hasta que tu vendedor lo confirme.' : 'El boleto queda En revisión hasta que el administrador lo confirme.');
    cargar();
  } catch {
    err.textContent = 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.';
  } finally {
    boton.disabled = false; boton.textContent = textoBoton;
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

detectarSesion();
cargar();
setInterval(() => { if (!document.hidden && !dlgSol.open) cargar(); }, 60_000);
