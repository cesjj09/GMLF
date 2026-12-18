import { supabase } from './supabase.js';
import { EVENTO } from './config.js';
import { $, h, aviso, dinero, pideConfirmacion } from './ui.js';

const app = $('#app');
const btnSalir = $('#btn-salir');
const S = {
  admin: null, boletos: [], vendedores: [], tab: 'boletos',
  f: { desde: '', hasta: '', vendedor: '', estado: '', pago: '', texto: '' },
};

/* ───────────── Sesión ───────────── */
btnSalir.addEventListener('click', async () => { await supabase.auth.signOut(); });

let usuarioActual = null;
supabase.auth.onAuthStateChange((evento, sesion) => {
  // Se difiere para no bloquear el cliente de Supabase dentro del callback
  setTimeout(() => {
    if (!sesion) { usuarioActual = null; pantallaLogin(); return; }
    // Renovaciones de token o cambios de pestaña no deben repintar el panel ni cerrar formularios
    if (usuarioActual === sesion.user.id) return;
    usuarioActual = sesion.user.id;
    entrar(sesion);
  }, 0);
});

/* ───────────── Login ───────────── */
function pantallaLogin(mensaje = '') {
  S.admin = null;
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
    h('h1', {}, 'Administrador'),
    h('p', { class: 'nota' }, 'Solo para el equipo que gestiona la rifa.'),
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
  const { data, error } = await supabase.from('admin').select('nombre,correo').eq('id', sesion.user.id).maybeSingle();
  if (error || !data) {
    await supabase.auth.signOut();
    pantallaLogin('Esta cuenta no tiene permisos de administrador.');
    return;
  }
  S.admin = data;
  btnSalir.hidden = false;
  await recargar();
  pintarPanel();
}

/* ───────────── Datos ───────────── */
async function recargar() {
  const [b, v] = await Promise.all([
    supabase.from('boleto').select('*').order('nombre'),
    supabase.from('vendedor').select('*').order('rango_inicio'),
  ]);
  if (b.error || v.error) { aviso('No se pudieron cargar los datos. Inténtalo de nuevo.', 'error'); return; }
  S.boletos = b.data;
  S.vendedores = v.data;
}
const vendedorDe = (id) => S.vendedores.find((v) => v.id === id);

/* ───────────── Panel ───────────── */
function pintarPanel() {
  const c = { Disponible: 0, Vendido: 0, 'No asignado': 0 };
  let cobrado = 0, porCobrar = 0;
  for (const t of S.boletos) {
    c[t.disponibilidad]++;
    if (t.disponibilidad === 'Vendido') (t.pago === 'Pendiente' ? (porCobrar += EVENTO.precio) : (cobrado += EVENTO.precio));
  }
  const stat = (txt, val, cls = '') => h('div', { class: `stat ${cls}` }, h('span', {}, txt), h('b', {}, val));

  const tabBtn = (id, txt) => h('button', { role: 'tab', 'aria-selected': String(S.tab === id), onclick: () => { S.tab = id; pintarPanel(); } }, txt);

  app.replaceChildren(h('section', { class: 'panel' }, h('div', { class: 'wrap' },
    h('div', { class: 'panel-cab' },
      h('div', {}, h('h1', {}, 'Panel de control'), h('p', { class: 'quien' }, `Sesión de ${S.admin.nombre} (${S.admin.correo})`)),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => { await recargar(); pintarPanel(); aviso('Datos actualizados'); } }, 'Actualizar datos'),
    ),
    h('div', { class: 'stats' },
      stat('Disponibles', c.Disponible), stat('Vendidos', c.Vendido), stat('No asignados', c['No asignado']),
      stat('Cobrado', dinero(cobrado), 'dinero'), stat('Por cobrar', dinero(porCobrar), 'dinero'),
    ),
    h('div', { class: 'tabs', role: 'tablist' }, tabBtn('boletos', 'Boletos'), tabBtn('vendedores', 'Vendedores')),
    S.tab === 'boletos' ? vistaBoletos() : vistaVendedores(),
  )));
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

  const cuerpo = h('div', { id: 'tabla-boletos' });
  setTimeout(repintarTabla, 0);

  return h('div', {},
    h('div', { class: 'filtros-admin' },
      campo('f-desde', 'Desde el número', num('desde', 'f-desde', '1')),
      campo('f-hasta', 'Hasta el número', num('hasta', 'f-hasta', String(EVENTO.totalBoletos))),
      campo('f-vend', 'Vendedor', sel('vendedor', 'f-vend', [['', 'Todos'], ['ninguno', 'Sin vendedor'], ...S.vendedores.map((v) => [String(v.id), `${v.abreviatura} · ${v.vendedor}`])])),
      campo('f-est', 'Estado', sel('estado', 'f-est', [['', 'Todos'], ['Disponible', 'Disponible'], ['Vendido', 'Vendido'], ['No asignado', 'No asignado']])),
      campo('f-pago', 'Pago', sel('pago', 'f-pago', [['', 'Todos'], ['Efectivo', 'Efectivo'], ['Transferencia', 'Transferencia'], ['Pendiente', 'Pendiente']])),
      campo('f-txt', 'Cliente o teléfono', h('input', { id: 'f-txt', type: 'search', placeholder: 'Buscar…', value: S.f.texto, oninput: (e) => { S.f.texto = e.target.value; repintarTabla(); } })),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { S.f = { desde: '', hasta: '', vendedor: '', estado: '', pago: '', texto: '' }; pintarPanel(); } }, 'Limpiar filtros'),
    ),
    cuerpo,
  );
}

function repintarTabla() {
  const caja = $('#tabla-boletos');
  if (!caja) return;
  const lista = filtrar();
  const filas = lista.map((t) => {
    const v = vendedorDe(t.vendedor_id);
    return h('tr', {},
      h('td', { class: 'num' }, t.nombre),
      h('td', {}, v ? v.abreviatura : '—'),
      h('td', {}, h('span', { class: `estado-chip estado-${t.disponibilidad}` }, t.disponibilidad)),
      h('td', { class: t.pago ? `pago-${t.pago}` : '' }, t.pago || '—'),
      h('td', {}, t.cliente || '—'),
      h('td', {}, t.numero_cliente || '—'),
      h('td', { class: 'acciones' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => editarBoleto(t) }, 'Editar')),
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
}

function editarBoleto(t) {
  const sinVendedor = t.vendedor_id == null;
  const v = vendedorDe(t.vendedor_id);
  const err = h('p', { class: 'err', role: 'alert' });
  const detalle = h('div', { class: 'dos' });

  const radio = (valor, texto) => h('label', {},
    h('input', { type: 'radio', name: 'estado', value: valor, checked: t.disponibilidad === valor, disabled: sinVendedor,
      onchange: alternar }), h('span', {}, texto));

  const pago = h('select', { id: 'e-pago', name: 'pago' },
    ['Pendiente', 'Efectivo', 'Transferencia'].map((p) => h('option', { value: p, selected: (t.pago || 'Pendiente') === p }, p)));
  const cliente = h('input', { id: 'e-cli', name: 'cliente', type: 'text', maxLength: 80, autocomplete: 'off', value: t.cliente || '' });
  const tel = h('input', { id: 'e-tel', name: 'tel', type: 'tel', maxLength: 20, inputMode: 'tel', autocomplete: 'off', value: t.numero_cliente || '' });
  const campoPago = h('div', { class: 'campo' }, h('label', { for: 'e-pago' }, 'Forma de pago'), pago);
  const campoCli = h('div', { class: 'campo' }, h('label', { for: 'e-cli' }, 'Nombre del cliente'), cliente);
  const campoTel = h('div', { class: 'campo' }, h('label', { for: 'e-tel' }, 'Teléfono del cliente (opcional)'), tel);
  detalle.append(campoPago, campoCli, campoTel);
  detalle.style.gridTemplateColumns = '1fr';

  const guardar = h('button', { class: 'btn btn-red', type: 'submit', disabled: sinVendedor }, 'Guardar cambios');

  function alternar() {
    const vendido = form.estado.value === 'Vendido';
    detalle.hidden = !vendido;
  }

  const form = h('form', { class: 'modal-body', method: 'dialog',
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const vendido = form.estado.value === 'Vendido';
      const cambios = vendido
        ? { disponibilidad: 'Vendido', pago: pago.value, cliente: cliente.value.trim(), numero_cliente: tel.value.trim() || null }
        : { disponibilidad: 'Disponible', pago: null, cliente: null, numero_cliente: null };
      if (vendido && !cambios.cliente) { err.textContent = 'Escribe el nombre del cliente para marcarlo como vendido.'; cliente.focus(); return; }
      if (vendido && cambios.numero_cliente && !/^[0-9+\-\s()]{7,20}$/.test(cambios.numero_cliente)) { err.textContent = 'El teléfono solo puede llevar números, espacios, + y guiones (mínimo 7 dígitos).'; tel.focus(); return; }
      guardar.disabled = true;
      const { error } = await supabase.from('boleto').update(cambios).eq('id', t.id);
      if (error) { err.textContent = 'No se pudo guardar. Inténtalo de nuevo.'; guardar.disabled = false; return; }
      dlg.close();
      await recargar(); pintarPanel();
      aviso(`Boleto ${t.nombre} guardado`);
    } },
    h('h2', {}, `Boleto ${t.nombre}`),
    h('p', { class: 'nota' }, v ? `Vendedor: ${v.vendedor} (${v.abreviatura})` : 'Este boleto aún no tiene vendedor.'),
    sinVendedor ? h('p', { class: 'nota' }, 'Para poder venderlo, primero asígnalo a un vendedor en la pestaña Vendedores (el rango del vendedor lo incluye).') : null,
    h('fieldset', { style: 'border:0;padding:0;margin:0' }, h('legend', { class: 'sr-only' }, 'Estado'),
      h('div', { class: 'radios' }, radio('Disponible', 'Disponible'), radio('Vendido', 'Vendido'))),
    detalle, err,
    h('div', { class: 'modal-actions' },
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'), guardar),
  );
  const dlg = h('dialog', { class: 'modal modal-lg' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  if (t.disponibilidad !== 'Vendido') detalle.hidden = true;
  dlg.showModal();
}

/* ───────────── Vendedores ───────────── */
function vistaVendedores() {
  const filas = S.vendedores.map((v) => {
    const suyos = S.boletos.filter((t) => t.vendedor_id === v.id);
    const vendidos = suyos.filter((t) => t.disponibilidad === 'Vendido').length;
    return h('tr', {},
      h('td', {}, v.vendedor), h('td', {}, v.abreviatura),
      h('td', {}, `${v.rango_inicio} al ${v.rango_fin}`),
      h('td', {}, `${suyos.length} boletos`),
      h('td', {}, `${vendidos} vendidos`),
      h('td', {}, v.numero_vendedor || '—'),
      h('td', { class: 'acciones' },
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => editarVendedor(v) }, 'Editar'),
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => borrarVendedor(v, vendidos) }, 'Borrar')),
    );
  });
  const libres = S.boletos.filter((t) => t.vendedor_id == null).length;
  return h('div', {},
    h('div', { class: 'panel-cab' },
      h('p', { class: 'contador', style: 'margin:0' }, `${S.vendedores.length} vendedores. Quedan ${libres} boletos sin asignar.`),
      h('button', { class: 'btn btn-red', type: 'button', onclick: () => editarVendedor(null) }, 'Nuevo vendedor')),
    S.vendedores.length
      ? h('div', { class: 'tabla-caja' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Vendedor', 'Abreviatura', 'Rango', 'Asignados', 'Ventas', 'Teléfono', ''].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, filas)))
      : h('div', { class: 'vacio' }, 'Aún no hay vendedores. Crea el primero con «Nuevo vendedor».'),
  );
}

function mensajeDeError(error) {
  const m = error.message || '';
  if (error.code === '23P01') return 'Ese rango se cruza con el de otro vendedor. Elige números que nadie tenga.';
  if (error.code === '23514') return 'El rango debe tener al menos 10 boletos y estar entre 1 y ' + EVENTO.totalBoletos + '.';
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
      };
      if (!d.vendedor || !d.abreviatura) { err.textContent = 'Completa el nombre y la abreviatura.'; return; }
      if (!Number.isInteger(d.rango_inicio) || !Number.isInteger(d.rango_fin)) { err.textContent = 'Escribe el primer y el último número del rango.'; return; }
      if (d.rango_inicio < 1 || d.rango_fin > EVENTO.totalBoletos) { err.textContent = `El rango debe estar entre 1 y ${EVENTO.totalBoletos}.`; return; }
      if (d.rango_fin - d.rango_inicio + 1 < 10) { err.textContent = 'El rango mínimo es de 10 boletos.'; return; }
      if (d.numero_vendedor && !/^[0-9+\-\s()]{7,20}$/.test(d.numero_vendedor)) { err.textContent = 'El teléfono solo puede llevar números, espacios, + y guiones (mínimo 7 dígitos).'; return; }
      const choca = S.vendedores.find((o) => o.id !== v?.id && d.rango_inicio <= o.rango_fin && d.rango_fin >= o.rango_inicio);
      if (choca) { err.textContent = `Ese rango se cruza con el de ${choca.vendedor} (${choca.rango_inicio} al ${choca.rango_fin}).`; return; }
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
    h('p', { class: 'nota' }, 'Mínimo 10 boletos por vendedor. Los boletos del rango pasan a «Disponible» automáticamente.'),
    err,
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Cancelar'), guardar),
  );
  const dlg = h('dialog', { class: 'modal modal-lg' }, form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function borrarVendedor(v, vendidos) {
  if (vendidos > 0) {
    aviso(`No se puede borrar a ${v.vendedor}: tiene ${vendidos} boletos vendidos.`, 'error');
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

/* ───────────── Inicio ───────────── */
// La pantalla inicial la decide onAuthStateChange (INITIAL_SESSION): login o panel.
