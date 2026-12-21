import { supabase } from './supabase.js';
import { EVENTO } from './config.js';
import { $, h, aviso, dinero, pideConfirmacion, claseEstado } from './ui.js';

const app = $('#app');
const btnSalir = $('#btn-salir');
const S = {
  rol: null,            // 'admin' | 'vendedor'
  usuario: null,        // { nombre, correo }
  boletos: [], vendedores: [], tab: 'solicitudes',
  abierto: null,
  abiertoS: null,       // id de la solicitud desplegada (solo celular)
  abiertoV: null,       // id del vendedor cuya tarjeta está desplegada (solo celular)        // id del boleto cuya tarjeta está desplegada (solo celular)
  restaurarY: null,     // posición de scroll a recuperar tras repintar la lista
  f: { desde: '', hasta: '', vendedor: '', estado: '', pago: '', texto: '' },
};
const esAdmin = () => S.rol === 'admin';
const FILTROS_VACIOS = { desde: '', hasta: '', vendedor: '', estado: '', pago: '', texto: '' };
const TEL_OK = /^[0-9+\-\s()]{7,20}$/;

/* ───────────── Sesión ───────────── */
btnSalir.addEventListener('click', async () => { await supabase.auth.signOut(); });

let usuarioActual = null;
let mensajeLogin = ''; // aviso que debe verse tras cerrar sesión por falta de permisos
supabase.auth.onAuthStateChange((evento, sesion) => {
  // Se difiere para no bloquear el cliente de Supabase dentro del callback
  setTimeout(() => {
    if (!sesion) { usuarioActual = null; S.rol = null; const m = mensajeLogin; mensajeLogin = ''; pantallaLogin(m); return; }
    // Renovaciones de token o cambios de pestaña no deben repintar el panel ni cerrar formularios
    if (usuarioActual === sesion.user.id) return;
    usuarioActual = sesion.user.id;
    entrar(sesion);
  }, 0);
});

/* ───────────── Login ───────────── */
function pantallaLogin(mensaje = '') {
  S.rol = null; S.usuario = null;
  btnSalir.hidden = true;
  const err = h('p', { class: 'err', role: 'alert' }, mensaje);
  const boton = h('button', { class: 'btn btn-red', type: 'submit' }, 'Iniciar sesión');
  const form = h('form', { class: 'login-card', novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const correo = form.correo.value.trim();
      const clave = form.clave.value;
      if (!correo || !clave) { err.textContent = 'Escribe tu correo y tu contraseña.'; return; }
      boton.disabled = true; boton.textContent = 'Entrando…';
      const { error } = await supabase.auth.signInWithPassword({ email: correo, password: clave });
      if (error) {
        err.textContent = 'Correo o contraseña incorrectos.';
        boton.disabled = false; boton.textContent = 'Iniciar sesión';
      }
    } },
    h('h1', {}, 'Acceso'),
    h('p', { class: 'nota' }, 'Para administradores y vendedores de la rifa.'),
    h('div', { class: 'campo' }, h('label', { for: 'correo' }, 'Correo'),
      h('input', { id: 'correo', name: 'correo', type: 'email', autocomplete: 'username', required: true })),
    h('div', { class: 'campo' }, h('label', { for: 'clave' }, 'Contraseña'),
      h('input', { id: 'clave', name: 'clave', type: 'password', autocomplete: 'current-password', required: true })),
    err, boton,
    h('a', { class: 'volver', href: './' }, 'Volver al inicio'),
  );
  app.replaceChildren(h('div', { class: 'login' }, form));
  form.correo.focus();
}

async function entrar(sesion) {
  const adm = await supabase.from('admin').select('nombre,correo').eq('id', sesion.user.id).maybeSingle();
  if (adm.error) { mensajeLogin = 'No se pudo verificar tu cuenta. Inténtalo de nuevo.'; await supabase.auth.signOut(); return; }
  if (adm.data) {
    S.rol = 'admin'; S.usuario = adm.data;
  } else {
    // ¿Es vendedor? Gracias a RLS, un vendedor solo recibe su propia fila.
    const ven = await supabase.from('vendedor').select('id,vendedor').limit(1).maybeSingle();
    if (ven.error || !ven.data) { mensajeLogin = 'Esta cuenta no tiene permisos de administrador ni de vendedor.'; await supabase.auth.signOut(); return; }
    S.rol = 'vendedor'; S.usuario = { nombre: ven.data.vendedor, correo: sesion.user.email };
  }
  btnSalir.hidden = false;
  S.tab = 'solicitudes';
  S.f = { ...FILTROS_VACIOS };
  await recargar();
  pintarPanel();
}

/* ───────────── Datos ───────────── */
async function recargar() {
  const [b, v] = await Promise.all([
    supabase.from('boleto').select('*').order('nombre'),
    supabase.from('vendedor').select('*').order('rango_inicio'),
  ]);
  if (b.error || v.error) { aviso('No se pudieron cargar los datos. Inténtalo de nuevo.', 'error'); return false; }
  S.boletos = b.data;
  S.vendedores = v.data;
  return true;
}
const vendedorDe = (id) => S.vendedores.find((v) => v.id === id);
const chipEstado = (e) => h('span', { class: `estado-chip ${claseEstado(e)}` }, e);
const soloDigitos = (t) => String(t).replace(/[^0-9+]/g, '');

// Refresco automático para ver solicitudes nuevas sin recargar (no interrumpe formularios ni escritura)
setInterval(async () => {
  if (!S.rol || document.hidden || document.querySelector('dialog[open]')) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (await recargar()) pintarPanel();
}, 30_000);

/* ───────────── Panel ───────────── */
function pintarPanel() {
  S.restaurarY = (S.tab === 'boletos' && document.querySelector('#tabla-boletos')) ? window.scrollY : null;
  const c = { Disponible: 0, 'En revisión': 0, Vendido: 0, 'No asignado': 0 };
  let cobrado = 0, porCobrar = 0;
  for (const t of S.boletos) {
    c[t.disponibilidad]++;
    if (t.disponibilidad === 'Vendido') (t.pago === 'Pendiente' ? (porCobrar += EVENTO.precio) : (cobrado += EVENTO.precio));
  }
  if (!esAdmin() && S.tab === 'vendedores') S.tab = 'solicitudes';
  const stat = (txt, val, cls = '') => h('div', { class: `stat ${cls}` }, h('span', {}, txt), h('b', {}, val));
  const tabBtn = (id, txt) => h('button', { role: 'tab', 'aria-selected': String(S.tab === id), onclick: () => { S.tab = id; pintarPanel(); } }, txt);

  const vista = S.tab === 'solicitudes' ? vistaSolicitudes() : S.tab === 'boletos' ? vistaBoletos() : vistaVendedores();
  app.replaceChildren(h('section', { class: 'panel' }, h('div', { class: 'wrap' },
    h('div', { class: 'panel-cab' },
      h('div', {}, h('h1', {}, 'Panel de control'),
        h('p', { class: 'quien' }, `Sesión de ${S.usuario.nombre} (${esAdmin() ? 'administrador' : 'vendedor'}, ${S.usuario.correo})`)),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => { if (await recargar()) { pintarPanel(); aviso('Datos actualizados'); } } }, 'Actualizar datos'),
    ),
    h('div', { class: 'stats' },
      stat('Disponibles', c.Disponible), stat('En revisión', c['En revisión']), stat('Vendidos', c.Vendido),
      esAdmin() ? stat('No asignados', c['No asignado']) : null,
      stat('Cobrado', dinero(cobrado), 'dinero'), stat('Por cobrar', dinero(porCobrar), 'dinero'),
    ),
    h('div', { class: 'tabs', role: 'tablist' },
      tabBtn('solicitudes', `Solicitudes (${c['En revisión']})`), tabBtn('boletos', 'Boletos'),
      esAdmin() ? tabBtn('vendedores', 'Vendedores') : null),
    vista,
  )));
}

/* ───────────── Solicitudes (En revisión) ───────────── */
function vistaSolicitudes() {
  const lista = S.boletos.filter((t) => t.disponibilidad === 'En revisión');
  if (!lista.length) {
    return h('div', { class: 'vacio' }, 'No hay solicitudes por revisar. Cuando alguien pida un boleto desde la página, aparecerá aquí.');
  }
  const filas = lista.map((t) => {
    const v = vendedorDe(t.vendedor_id);
    return h('tr', {},
      h('td', { class: 'num' }, t.nombre),
      h('td', {}, v ? v.abreviatura : h('span', { class: 'estado-chip estado-No-asignado' }, 'Sin vendedor')),
      h('td', {}, t.cliente || '—'),
      h('td', {}, t.numero_cliente ? h('a', { class: 'tel', href: `tel:${soloDigitos(t.numero_cliente)}` }, t.numero_cliente) : '—'),
      h('td', { class: 'acciones' },
        h('button', { class: 'btn btn-red btn-sm', type: 'button', onclick: () => confirmarVenta(t) }, 'Confirmar y cerrar venta'),
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => rechazarSolicitud(t) }, 'Rechazar')),
    );
  });
  return h('div', {},
    h('p', { class: 'contador' }, `${lista.length} ${lista.length === 1 ? 'solicitud espera' : 'solicitudes esperan'} tu revisión. Contacta al cliente, cobra y luego confirma la venta.`,
      lista.some((t) => t.vendedor_id == null) ? ' Las marcadas «Sin vendedor» son de números aún no asignados: solo el administrador puede aprobarlas.' : ''),
    esCelular.matches
      ? h('ul', { class: 'tarjetas' }, lista.map((t) => tarjetaSolicitud(t)))
      : h('div', { class: 'tabla-caja' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Boleto', 'Vendedor', 'Cliente', 'Teléfono', ''].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, filas))),
    h('p', { class: 'pie-tabla' }, 'Se actualiza sola cada 30 segundos.'),
  );
}

// Tarjeta de solicitud (celular): mismo patrón que Boletos y Vendedores
function tarjetaSolicitud(t) {
  const v = vendedorDe(t.vendedor_id);
  const abierta = S.abiertoS === t.id;
  const idDetalle = `ts-detalle-${t.id}`;
  const fila = (clave, valor) => h('div', { class: 'tb-fila' }, h('dt', {}, clave), h('dd', {}, valor));
  const cabecera = h('button', { class: 'tb-cab', type: 'button', 'aria-expanded': String(abierta), 'aria-controls': idDetalle },
    h('span', { class: 'tb-num' }, t.nombre),
    v ? h('span', { class: 'estado-chip estado-En-revision' }, v.abreviatura) : h('span', { class: 'estado-chip estado-No-asignado' }, 'Sin vendedor'),
    h('span', { class: 'tb-flecha', 'aria-hidden': 'true' }));
  const cuerpo = h('div', { class: 'tb-cuerpo' },
    h('dl', { class: 'tb-info' },
      fila('Boleto', t.nombre),
      fila('Vendedor', v ? `${v.vendedor} (${v.abreviatura})` : 'Sin vendedor'),
      fila('Cliente', t.cliente || '—'),
      fila('Teléfono', t.numero_cliente ? h('a', { class: 'tel', href: `tel:${soloDigitos(t.numero_cliente)}` }, t.numero_cliente) : '—')),
    h('button', { class: 'btn btn-red tb-editar', type: 'button', onclick: () => confirmarVenta(t) }, 'Confirmar y cerrar venta'),
    h('button', { class: 'btn btn-danger tb-editar', type: 'button', onclick: () => rechazarSolicitud(t) }, 'Rechazar'));
  const detalle = h('div', { class: 'tb-detalle', id: idDetalle, role: 'region', 'aria-label': `Solicitud del boleto ${t.nombre}` },
    h('div', { class: 'tb-clip' }, cuerpo));
  const tarjeta = h('li', { class: `tb${abierta ? ' abierta' : ''}`, dataset: { estado: 'En revisión', n: t.nombre } }, cabecera, detalle);
  cabecera.addEventListener('click', () => alternarTarjeta(t.id, tarjeta, 'abiertoS'));
  return tarjeta;
}

// Cambia el estado solo si el boleto sigue "En revisión" (evita pisar a otra persona que lo revisó antes)
async function cambiarSolicitud(t, cambios, textoOk) {
  const { data, error } = await supabase.from('boleto').update(cambios).eq('id', t.id).eq('disponibilidad', 'En revisión').select('id');
  if (error) { aviso('No se pudo guardar. Inténtalo de nuevo.', 'error'); return false; }
  if (!data?.length) { aviso(`El boleto ${t.nombre} ya fue revisado por otra persona.`, 'error'); }
  else aviso(textoOk);
  await recargar(); pintarPanel();
  return true;
}

function confirmarVenta(t) {
  const err = h('p', { class: 'err', role: 'alert' });
  const pago = h('select', { id: 'cv-pago' }, ['Efectivo', 'Transferencia', 'Pendiente'].map((p) => h('option', { value: p }, p)));
  const guardar = h('button', { class: 'btn btn-red', type: 'submit' }, 'Confirmar y cerrar venta');
  const form = h('form', { class: 'modal-body', method: 'dialog',
    onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; guardar.disabled = true;
      const ok = await cambiarSolicitud(t, { disponibilidad: 'Vendido', pago: pago.value }, `Venta del boleto ${t.nombre} cerrada`);
      if (ok) dlg.close(); else guardar.disabled = false;
    } },
    h('h2', {}, `Cerrar venta del boleto ${t.nombre}`),
    h('p', {}, `Cliente: ${t.cliente}${t.numero_cliente ? ` (${t.numero_cliente})` : ''}. Valor: ${dinero(EVENTO.precio)}.`),
    h('p', { class: 'nota' }, 'Al confirmar, el boleto queda como Vendido. Elige cómo pagó el cliente; si aún no pagó, deja «Pendiente».'),
    t.vendedor_id == null ? h('p', { class: 'nota' }, 'Este boleto no tiene vendedor: la venta queda registrada a nombre del administrador.') : null,
    h('div', { class: 'campo' }, h('label', { for: 'cv-pago' }, 'Forma de pago'), pago),
    err,
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'), guardar),
  );
  const dlg = h('dialog', { class: 'modal modal-lg' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function rechazarSolicitud(t) {
  // Un boleto sin vendedor no puede quedar "Disponible": vuelve a "No asignado"
  const vuelveA = t.vendedor_id == null ? 'No asignado' : 'Disponible';
  const ok = await pideConfirmacion({
    titulo: 'Rechazar solicitud',
    mensaje: `El boleto ${t.nombre} volverá a estar ${vuelveA} y se borrarán los datos de ${t.cliente}. ¿Rechazar la solicitud?`,
    confirmar: 'Sí, rechazar', peligro: true,
  });
  if (!ok) return;
  await cambiarSolicitud(t, { disponibilidad: vuelveA, cliente: null, numero_cliente: null, pago: null }, `Solicitud del boleto ${t.nombre} rechazada`);
}

/* ───────────── Boletos ───────────── */
function filtrar() {
  const { desde, hasta, vendedor, estado, pago, texto } = S.f;
  const q = texto.toLowerCase();
  return S.boletos.filter((t) =>
    (!desde || t.nombre >= Number(desde)) && (!hasta || t.nombre <= Number(hasta)) &&
    (!vendedor || (vendedor === 'ninguno' ? t.vendedor_id == null : String(t.vendedor_id) === vendedor)) &&
    (!estado || t.disponibilidad === estado) && (!pago || t.pago === pago) &&
    (!q || (t.cliente || '').toLowerCase().includes(q) || (t.numero_cliente || '').includes(q)));
}

function vistaBoletos() {
  const campo = (id, etiqueta, control) => h('div', { class: 'campo' }, h('label', { for: id }, etiqueta), control);
  const num = (k, id, ph) => h('input', { id, type: 'number', min: 1, max: EVENTO.totalBoletos, inputmode: 'numeric', placeholder: ph, value: S.f[k],
    oninput: (e) => { S.f[k] = e.target.value; repintarTabla(); } });
  const sel = (k, id, opciones) => h('select', { id, onchange: (e) => { S.f[k] = e.target.value; repintarTabla(); } },
    opciones.map(([v, t]) => h('option', { value: v, selected: S.f[k] === v }, t)));
  const opcionesVend = [['', 'Todos'], ...(esAdmin() ? [['ninguno', 'Sin vendedor']] : []),
    ...S.vendedores.map((v) => [String(v.id), `${v.abreviatura} · ${v.vendedor}`])];

  const cuerpo = h('div', { id: 'tabla-boletos' });
  setTimeout(repintarTabla, 0);

  return h('div', {},
    h('div', { class: 'filtros-admin' },
      campo('f-desde', 'Desde el número', num('desde', 'f-desde', '1')),
      campo('f-hasta', 'Hasta el número', num('hasta', 'f-hasta', String(EVENTO.totalBoletos))),
      campo('f-vend', 'Vendedor', sel('vendedor', 'f-vend', opcionesVend)),
      campo('f-est', 'Estado', sel('estado', 'f-est', [['', 'Todos'], ['Disponible', 'Disponible'], ['En revisión', 'En revisión'], ['Vendido', 'Vendido'], ['No asignado', 'No asignado']])),
      campo('f-pago', 'Pago', sel('pago', 'f-pago', [['', 'Todos'], ['Efectivo', 'Efectivo'], ['Transferencia', 'Transferencia'], ['Pendiente', 'Pendiente']])),
      campo('f-txt', 'Cliente o teléfono', h('input', { id: 'f-txt', type: 'search', placeholder: 'Buscar…', value: S.f.texto, oninput: (e) => { S.f.texto = e.target.value; repintarTabla(); } })),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { S.f = { ...FILTROS_VACIOS }; pintarPanel(); } }, 'Limpiar filtros'),
    ),
    cuerpo,
  );
}

/* ───────────── Boletos en celular: tarjetas desplegables ───────────── */
const esCelular = window.matchMedia('(max-width: 640px)');
esCelular.addEventListener('change', () => {
  if (!S.rol) return;
  if (S.tab === 'boletos') repintarTabla();
  else if (S.tab === 'vendedores' || S.tab === 'solicitudes') pintarPanel();
});

function restaurarScroll() {
  if (S.restaurarY == null) return;
  const y = S.restaurarY; S.restaurarY = null;
  window.scrollTo({ top: y, behavior: 'instant' });
}

function tarjetaBoleto(t) {
  const v = vendedorDe(t.vendedor_id);
  const abierta = S.abierto === t.id;
  const idDetalle = `tb-detalle-${t.id}`;
  const fila = (clave, valor) => h('div', { class: 'tb-fila' }, h('dt', {}, clave), h('dd', {}, valor));

  const cabecera = h('button', { class: 'tb-cab', type: 'button', 'aria-expanded': String(abierta), 'aria-controls': idDetalle },
    h('span', { class: 'tb-num' }, t.nombre),
    chipEstado(t.disponibilidad),
    h('span', { class: 'tb-flecha', 'aria-hidden': 'true' }));

  // El botón Editar vive dentro del detalle: solo se ve cuando la tarjeta está desplegada
  const cuerpo = h('div', { class: 'tb-cuerpo' },
    h('dl', { class: 'tb-info' },
      fila('Número de boleto', t.nombre),
      fila('Vendedor', v ? `${v.vendedor} (${v.abreviatura})` : 'Sin vendedor'),
      fila('Comprador', t.cliente || 'Sin comprador'),
      t.numero_cliente ? fila('Teléfono', t.numero_cliente) : null,
      t.pago ? fila('Pago', t.pago) : null),
    h('button', { class: 'btn btn-red tb-editar', type: 'button', onclick: () => editarBoleto(t) }, 'Editar'));

  const detalle = h('div', { class: 'tb-detalle', id: idDetalle, role: 'region', 'aria-label': `Detalle del boleto ${t.nombre}` },
    h('div', { class: 'tb-clip' }, cuerpo));

  const tarjeta = h('li', { class: `tb${abierta ? ' abierta' : ''}`, dataset: { estado: t.disponibilidad, n: t.nombre } }, cabecera, detalle);
  cabecera.addEventListener('click', () => alternarTarjeta(t.id, tarjeta));
  return tarjeta;
}

// Una sola tarjeta abierta a la vez: al abrir otra, la anterior se cierra
function alternarTarjeta(id, tarjeta, clave = 'abierto') {
  const abrir = S[clave] !== id;
  tarjeta.parentElement.querySelectorAll('.tb.abierta').forEach((c) => {
    c.classList.remove('abierta');
    c.querySelector('.tb-cab').setAttribute('aria-expanded', 'false');
  });
  S[clave] = abrir ? id : null;
  if (!abrir) return;
  tarjeta.classList.add('abierta');
  tarjeta.querySelector('.tb-cab').setAttribute('aria-expanded', 'true');
  // Cuando termina de desplegarse, se asegura de que quede completa a la vista
  const sinMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => tarjeta.scrollIntoView({ block: 'nearest', behavior: sinMovimiento ? 'auto' : 'smooth' }), sinMovimiento ? 0 : 260);
}

function pintarTarjetas(caja, lista) {
  caja.replaceChildren(
    h('p', { class: 'contador' }, `Mostrando ${lista.length} de ${S.boletos.length} boletos`),
    lista.length
      ? h('ul', { class: 'tarjetas' }, lista.map((t) => tarjetaBoleto(t)))
      : h('div', { class: 'vacio' }, 'Ningún boleto coincide con esos filtros. Cambia el rango o limpia los filtros.'),
  );
  restaurarScroll();
}

function repintarTabla() {
  const caja = $('#tabla-boletos');
  if (!caja) return;
  const lista = filtrar();
  if (esCelular.matches) { pintarTarjetas(caja, lista); return; }
  const filas = lista.map((t) => {
    const v = vendedorDe(t.vendedor_id);
    return h('tr', {},
      h('td', { class: 'num' }, t.nombre),
      h('td', {}, v ? v.abreviatura : '—'),
      h('td', {}, chipEstado(t.disponibilidad)),
      h('td', { class: t.pago ? `pago-${t.pago}` : '' }, t.pago || '—'),
      h('td', {}, t.cliente || '—'),
      h('td', {}, t.numero_cliente || '—'),
      h('td', { class: 'acciones' },
        t.disponibilidad === 'Disponible' ? h('button', { class: 'btn btn-red btn-sm', type: 'button', onclick: () => editarBoleto(t, 'Vendido') }, 'Vender') : null,
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => editarBoleto(t) }, 'Editar')),
    );
  });
  caja.replaceChildren(
    h('p', { class: 'contador' }, `Mostrando ${lista.length} de ${S.boletos.length} boletos`),
    lista.length
      ? h('div', { class: 'tabla-caja' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Número', 'Vendedor', 'Estado', 'Pago', 'Cliente', 'Teléfono', ''].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, filas)))
      : h('div', { class: 'vacio' }, 'Ningún boleto coincide con esos filtros. Cambia el rango o limpia los filtros.'),
  );
  restaurarScroll();
}

function editarBoleto(t, inicial = t.disponibilidad) {
  const admin = esAdmin();
  const v = vendedorDe(t.vendedor_id);
  const err = h('p', { class: 'err', role: 'alert' });

  const radio = (valor) => h('label', {},
    h('input', { type: 'radio', name: 'estado', value: valor, checked: inicial === valor, onchange: alternar }),
    h('span', {}, valor));

  // Solo el administrador puede asignar o cambiar el vendedor (aunque el número quede fuera de su rango)
  const selVend = h('select', { id: 'e-vend', name: 'vendedor', onchange: alternar },
    h('option', { value: '' }, 'Sin vendedor'),
    S.vendedores.map((x) => h('option', { value: String(x.id), selected: x.id === t.vendedor_id }, `${x.vendedor} (${x.abreviatura}) · ${x.rango_inicio} al ${x.rango_fin}`)));
  const avisoRango = h('p', { class: 'nota', style: 'margin:0' });
  const campoVend = h('div', { class: 'campo' }, h('label', { for: 'e-vend' }, 'Vendedor'), selVend, avisoRango);

  const pago = h('select', { id: 'e-pago', name: 'pago' },
    ['Pendiente', 'Efectivo', 'Transferencia'].map((p) => h('option', { value: p, selected: (t.pago || 'Pendiente') === p }, p)));
  const cliente = h('input', { id: 'e-cli', name: 'cliente', type: 'text', maxLength: 80, autocomplete: 'off', value: t.cliente || '' });
  const tel = h('input', { id: 'e-tel', name: 'tel', type: 'tel', maxLength: 20, inputMode: 'tel', autocomplete: 'off', value: t.numero_cliente || '' });
  const campoPago = h('div', { class: 'campo' }, h('label', { for: 'e-pago' }, 'Forma de pago'), pago);
  const campoCli = h('div', { class: 'campo' }, h('label', { for: 'e-cli' }, 'Nombre del cliente'), cliente);
  const campoTel = h('div', { class: 'campo' }, h('label', { for: 'e-tel' }, 'Teléfono del cliente (opcional)'), tel);
  const detalle = h('div', { style: 'display:grid;gap:1rem' }, campoPago, campoCli, campoTel);

  const guardar = h('button', { class: 'btn btn-red', type: 'submit' }, 'Guardar cambios');

  function alternar() {
    const e = form.estado.value;
    detalle.hidden = e === 'Disponible' || e === 'No asignado' || e === '';
    campoPago.hidden = e !== 'Vendido';
    if (!admin) return;
    selVend.disabled = e === 'No asignado';
    const sel = S.vendedores.find((x) => String(x.id) === selVend.value);
    avisoRango.textContent = e === 'No asignado' ? 'Un boleto «No asignado» no tiene vendedor.'
      : sel && (t.nombre < sel.rango_inicio || t.nombre > sel.rango_fin) ? `El boleto ${t.nombre} está fuera del rango de ${sel.abreviatura} (${sel.rango_inicio} al ${sel.rango_fin}); se le asignará igual.` : '';
  }

  const form = h('form', { class: 'modal-body', method: 'dialog',
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const nuevo = form.estado.value;
      if (!nuevo) { err.textContent = 'Elige un estado para el boleto.'; return; }
      const conCliente = nuevo === 'En revisión' || nuevo === 'Vendido';
      const cambios = {
        disponibilidad: nuevo,
        pago: nuevo === 'Vendido' ? pago.value : null,
        cliente: conCliente ? cliente.value.trim() : null,
        numero_cliente: conCliente ? (tel.value.trim() || null) : null,
      };
      if (admin) {
        cambios.vendedor_id = nuevo === 'No asignado' ? null : (selVend.value ? Number(selVend.value) : null);
        if (nuevo === 'Disponible' && cambios.vendedor_id == null) { err.textContent = 'Un boleto Disponible necesita vendedor. Elige uno, o cambia el estado.'; selVend.focus(); return; }
      }
      if (conCliente && !cambios.cliente) { err.textContent = 'Escribe el nombre del cliente.'; cliente.focus(); return; }
      if (cambios.numero_cliente && !TEL_OK.test(cambios.numero_cliente)) { err.textContent = 'El teléfono solo puede llevar números, espacios, + y guiones (mínimo 7 dígitos).'; tel.focus(); return; }
      if (nuevo === t.disponibilidad && cambios.cliente === t.cliente && cambios.numero_cliente === t.numero_cliente && cambios.pago === t.pago && (!admin || cambios.vendedor_id === t.vendedor_id)) {
        err.textContent = 'No hiciste ningún cambio.'; return;
      }
      const borra = !conCliente && (t.cliente || t.numero_cliente);
      const nv = admin ? vendedorDe(cambios.vendedor_id) : null;
      const cambioVend = admin && cambios.vendedor_id !== t.vendedor_id
        ? ` Vendedor: ${v ? v.abreviatura : 'sin vendedor'} → ${nv ? nv.abreviatura : 'sin vendedor'}.` : '';
      const ok = await pideConfirmacion({
        titulo: 'Confirmar cambio',
        mensaje: `Boleto ${t.nombre}: de «${t.disponibilidad}» a «${nuevo}».${cambioVend}${borra ? ` Se borrarán los datos de ${t.cliente}.` : ''} ¿Guardar el cambio?`,
        confirmar: 'Sí, guardar',
      });
      if (!ok) return;
      guardar.disabled = true;
      const { error } = await supabase.from('boleto').update(cambios).eq('id', t.id);
      if (error) { err.textContent = 'No se pudo guardar. Inténtalo de nuevo.'; guardar.disabled = false; return; }
      dlg.close();
      await recargar(); pintarPanel();
      aviso(`Boleto ${t.nombre} guardado`);
    } },
    h('h2', {}, `Boleto ${t.nombre}`),
    admin ? null : h('p', { class: 'nota' }, v ? `Vendedor: ${v.vendedor} (${v.abreviatura})` : 'Este boleto aún no tiene vendedor.'),
    admin ? campoVend : null,
    h('fieldset', { style: 'border:0;padding:0;margin:0' }, h('legend', { class: 'sr-only' }, 'Estado'),
      h('div', { class: 'radios' }, radio('Disponible'), radio('En revisión'), radio('Vendido'), admin ? radio('No asignado') : null)),
    detalle, err,
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'), guardar),
  );
  const dlg = h('dialog', { class: 'modal modal-lg' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  alternar();
  dlg.showModal();
}

/* ───────────── Vendedores (solo administrador) ───────────── */
function vistaVendedores() {
  const filas = S.vendedores.map((v) => {
    const suyos = S.boletos.filter((t) => t.vendedor_id === v.id);
    const vendidos = suyos.filter((t) => t.disponibilidad === 'Vendido').length;
    const enRevision = suyos.filter((t) => t.disponibilidad === 'En revisión').length;
    return h('tr', {},
      h('td', {}, v.vendedor), h('td', {}, v.abreviatura),
      h('td', {}, `${v.rango_inicio} al ${v.rango_fin}`),
      h('td', {}, `${suyos.length} boletos`),
      h('td', {}, `${vendidos} vendidos, ${enRevision} en revisión`),
      h('td', {}, v.numero_vendedor || '—'),
      h('td', {}, v.correo || 'Sin acceso'),
      h('td', { class: 'acciones' },
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => editarVendedor(v) }, 'Editar'),
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => borrarVendedor(v, vendidos + enRevision) }, 'Borrar')),
    );
  });
  const libres = S.boletos.filter((t) => t.vendedor_id == null).length;
  const lista = esCelular.matches
    ? h('ul', { class: 'tarjetas' }, S.vendedores.map((v) => tarjetaVendedor(v)))
    : h('div', { class: 'tabla-caja' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Vendedor', 'Abreviatura', 'Rango', 'Asignados', 'Ventas', 'Teléfono', 'Correo de acceso', ''].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, filas)));
  return h('div', {},
    h('div', { class: 'panel-cab' },
      h('p', { class: 'contador', style: 'margin:0' }, `${S.vendedores.length} vendedores. Quedan ${libres} boletos sin asignar.`),
      h('button', { class: 'btn btn-red', type: 'button', onclick: () => editarVendedor(null) }, 'Nuevo vendedor')),
    S.vendedores.length
      ? lista
      : h('div', { class: 'vacio' }, 'Aún no hay vendedores. Crea el primero con «Nuevo vendedor».'),
  );
}

// Tarjeta de vendedor (celular): mismo patrón que las de boletos
function tarjetaVendedor(v) {
  const suyos = S.boletos.filter((t) => t.vendedor_id === v.id);
  const vendidos = suyos.filter((t) => t.disponibilidad === 'Vendido').length;
  const enRevision = suyos.filter((t) => t.disponibilidad === 'En revisión').length;
  const abierta = S.abiertoV === v.id;
  const idDetalle = `tv-detalle-${v.id}`;
  const fila = (clave, valor) => h('div', { class: 'tb-fila' }, h('dt', {}, clave), h('dd', {}, valor));

  const cabecera = h('button', { class: 'tb-cab', type: 'button', 'aria-expanded': String(abierta), 'aria-controls': idDetalle },
    h('span', { class: 'tb-nombre' }, v.vendedor),
    h('span', { class: 'estado-chip estado-Vendido' }, v.abreviatura),
    h('span', { class: 'tb-flecha', 'aria-hidden': 'true' }));

  const cuerpo = h('div', { class: 'tb-cuerpo' },
    h('dl', { class: 'tb-info' },
      fila('Abreviatura', v.abreviatura),
      fila('Rango', `${v.rango_inicio} al ${v.rango_fin}`),
      fila('Asignados', `${suyos.length} boletos`),
      fila('Ventas', `${vendidos} vendidos, ${enRevision} en revisión`),
      fila('Teléfono', v.numero_vendedor || '—'),
      fila('Correo de acceso', v.correo || 'Sin acceso')),
    h('div', { class: 'tb-botones' },
      h('button', { class: 'btn btn-red tb-editar', type: 'button', onclick: () => editarVendedor(v) }, 'Editar'),
      h('button', { class: 'btn btn-danger tb-editar', type: 'button', onclick: () => borrarVendedor(v, vendidos + enRevision) }, 'Borrar')));

  const detalle = h('div', { class: 'tb-detalle', id: idDetalle, role: 'region', 'aria-label': `Detalle de ${v.vendedor}` },
    h('div', { class: 'tb-clip' }, cuerpo));
  const tarjeta = h('li', { class: `tb tb-vend${abierta ? ' abierta' : ''}`, dataset: { v: v.id } }, cabecera, detalle);
  cabecera.addEventListener('click', () => alternarTarjeta(v.id, tarjeta, 'abiertoV'));
  return tarjeta;
}

function mensajeDeError(error) {
  const m = error.message || '';
  if (error.code === '23P01') return 'Ese rango se cruza con el de otro vendedor. Elige números que nadie tenga.';
  if (error.code === '23505') return 'Ese correo ya está asignado a otro vendedor.';
  if (error.code === '23514') return m.includes('correo') ? 'El correo no tiene un formato válido.' : 'El rango debe tener al menos 10 boletos y estar entre 1 y ' + EVENTO.totalBoletos + '.';
  if (error.code === 'P0001') return m;
  return 'No se pudo guardar. Inténtalo de nuevo.';
}

function editarVendedor(v) {
  const nuevo = !v;
  const err = h('p', { class: 'err', role: 'alert' });
  const inp = (id, name, props = {}) => h('input', { id, name, ...props });
  const nombre = inp('v-nom', 'nombre', { type: 'text', maxLength: 60, required: true, value: v?.vendedor || '' });
  const abrev = inp('v-abr', 'abrev', { type: 'text', maxLength: 6, required: true, value: v?.abreviatura || '' });
  const ini = inp('v-ini', 'ini', { type: 'number', min: 1, max: EVENTO.totalBoletos, required: true, inputMode: 'numeric', value: v?.rango_inicio ?? '' });
  const fin = inp('v-fin', 'fin', { type: 'number', min: 1, max: EVENTO.totalBoletos, required: true, inputMode: 'numeric', value: v?.rango_fin ?? '' });
  const tel = inp('v-tel', 'tel', { type: 'tel', maxLength: 20, inputMode: 'tel', value: v?.numero_vendedor || '' });
  const correo = inp('v-cor', 'correo', { type: 'email', maxLength: 120, autocomplete: 'off', value: v?.correo || '' });
  const campo = (id, txt, c) => h('div', { class: 'campo' }, h('label', { for: id }, txt), c);
  const guardar = h('button', { class: 'btn btn-red', type: 'submit' }, nuevo ? 'Crear vendedor' : 'Guardar cambios');

  const form = h('form', { class: 'modal-body', method: 'dialog', novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const d = {
        vendedor: nombre.value.trim(), abreviatura: abrev.value.trim().toUpperCase(),
        rango_inicio: parseInt(ini.value, 10), rango_fin: parseInt(fin.value, 10),
        numero_vendedor: tel.value.trim() || null,
        correo: correo.value.trim().toLowerCase() || null,
      };
      if (!d.vendedor || !d.abreviatura) { err.textContent = 'Completa el nombre y la abreviatura.'; return; }
      if (!Number.isInteger(d.rango_inicio) || !Number.isInteger(d.rango_fin)) { err.textContent = 'Escribe el primer y el último número del rango.'; return; }
      if (d.rango_inicio < 1 || d.rango_fin > EVENTO.totalBoletos) { err.textContent = `El rango debe estar entre 1 y ${EVENTO.totalBoletos}.`; return; }
      if (d.rango_fin - d.rango_inicio + 1 < 10) { err.textContent = 'El rango mínimo es de 10 boletos.'; return; }
      if (d.numero_vendedor && !TEL_OK.test(d.numero_vendedor)) { err.textContent = 'El teléfono solo puede llevar números, espacios, + y guiones (mínimo 7 dígitos).'; return; }
      if (d.correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.correo)) { err.textContent = 'El correo no tiene un formato válido.'; return; }
      const choca = S.vendedores.find((o) => o.id !== v?.id && d.rango_inicio <= o.rango_fin && d.rango_fin >= o.rango_inicio);
      if (choca) { err.textContent = `Ese rango se cruza con el de ${choca.vendedor} (${choca.rango_inicio} al ${choca.rango_fin}).`; return; }
      const ok = await pideConfirmacion({
        titulo: nuevo ? 'Confirmar nuevo vendedor' : 'Confirmar cambios',
        mensaje: `${nuevo ? 'Se creará' : 'Se guardarán los cambios de'} ${d.vendedor} (${d.abreviatura}) con los boletos del ${d.rango_inicio} al ${d.rango_fin}${d.correo ? ` y acceso con ${d.correo}` : ' y sin acceso al panel'}. ¿Continuar?`,
        confirmar: nuevo ? 'Sí, crear' : 'Sí, guardar',
      });
      if (!ok) return;
      guardar.disabled = true;
      const { error } = nuevo ? await supabase.from('vendedor').insert(d) : await supabase.from('vendedor').update(d).eq('id', v.id);
      if (error) { err.textContent = mensajeDeError(error); guardar.disabled = false; return; }
      dlg.close();
      await recargar(); pintarPanel();
      aviso(nuevo ? 'Vendedor creado' : 'Vendedor actualizado');
    } },
    h('h2', {}, nuevo ? 'Nuevo vendedor' : 'Editar vendedor'),
    campo('v-nom', 'Nombre del vendedor', nombre),
    h('div', { class: 'dos' }, campo('v-abr', 'Abreviatura (máx. 6)', abrev), campo('v-tel', 'Teléfono (opcional)', tel)),
    h('div', { class: 'dos' }, campo('v-ini', 'Primer boleto', ini), campo('v-fin', 'Último boleto', fin)),
    campo('v-cor', 'Correo de acceso al panel (opcional)', correo),
    h('p', { class: 'nota' }, 'Mínimo 10 boletos por vendedor. Los boletos del rango pasan a «Disponible» automáticamente. Para que pueda entrar a revisar sus solicitudes, crea un usuario con ese mismo correo en Supabase (Authentication → Users).'),
    err,
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'), guardar),
  );
  const dlg = h('dialog', { class: 'modal modal-lg' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function borrarVendedor(v, conVentas) {
  if (conVentas > 0) {
    aviso(`No se puede borrar a ${v.vendedor}: tiene ${conVentas} boletos vendidos o en revisión.`, 'error');
    return;
  }
  const ok = await pideConfirmacion({
    titulo: 'Borrar vendedor',
    mensaje: `Se borrará a ${v.vendedor} y sus boletos (${v.rango_inicio} al ${v.rango_fin}) volverán a «No asignado».`,
    confirmar: 'Borrar vendedor', peligro: true,
  });
  if (!ok) return;
  const { error } = await supabase.from('vendedor').delete().eq('id', v.id);
  if (error) { aviso(mensajeDeError(error), 'error'); return; }
  await recargar(); pintarPanel();
  aviso('Vendedor borrado');
}

// La pantalla inicial la decide onAuthStateChange (INITIAL_SESSION): login o panel.
