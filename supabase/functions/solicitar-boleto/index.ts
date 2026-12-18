// Edge Function pública: recibe la solicitud de un boleto desde la web.
// 1) valida el formato, 2) verifica el Captcha de Cloudflare Turnstile en el servidor,
// 3) llama a public.solicitar_boleto (solo ejecutable con service_role).
// Secretos requeridos (se guardan en Supabase, NUNCA en el repo): TURNSTILE_SECRET_KEY.
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase automáticamente.
import { createClient } from 'npm:@supabase/supabase-js@2';

const ORIGENES_PERMITIDOS = [
  'https://cesjj09.github.io',
  'http://localhost:8000',
  'http://localhost:8765',
  'http://127.0.0.1:8000',
];

const ERRORES: Record<string, [number, string]> = {
  numero_invalido: [400, 'El número de boleto no es válido.'],
  nombre_invalido: [400, 'Escribe tu nombre completo (entre 2 y 80 letras).'],
  telefono_invalido: [400, 'Escribe un teléfono válido (solo números, espacios, + y guiones).'],
  captcha_fallido: [403, 'No pudimos verificar que eres una persona. Inténtalo de nuevo.'],
  no_disponible: [409, 'Este boleto ya no está disponible. Elige otro.'],
  limite_solicitudes: [429, 'Ya tienes 5 solicitudes en revisión con este teléfono. Espera a que tu vendedor las revise.'],
  origen: [403, 'Este sitio no está autorizado para enviar solicitudes. Avisa al administrador.'],
  captcha_no_configurado: [500, 'El servicio no está configurado todavía. Avisa al administrador.'],
  error: [500, 'No se pudo enviar la solicitud. Inténtalo de nuevo en unos minutos.'],
};

Deno.serve(async (req) => {
  const origen = req.headers.get('origin') ?? '';
  const permitido = ORIGENES_PERMITIDOS.includes(origen);
  const cors = {
    'Access-Control-Allow-Origin': permitido ? origen : ORIGENES_PERMITIDOS[0],
    'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  const responder = (cuerpo: unknown, status = 200) =>
    new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  const fallo = (clave: string, detalle?: unknown) => {
    const [status, mensaje] = ERRORES[clave] ?? ERRORES.error;
    return responder({ ok: false, error: clave, mensaje, detalle }, status);
  };

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return responder({ ok: false, error: 'metodo' }, 405);
  if (origen && !permitido) { console.error('origen no permitido:', origen); return fallo('origen'); }

  let cuerpo: Record<string, unknown>;
  try {
    const texto = await req.text();
    if (texto.length > 2000) return fallo('error');
    cuerpo = JSON.parse(texto);
  } catch {
    return fallo('error');
  }

  const numero = Number(cuerpo.numero);
  const cliente = typeof cuerpo.cliente === 'string' ? cuerpo.cliente.trim() : '';
  const telefono = typeof cuerpo.telefono === 'string' ? cuerpo.telefono.trim() : '';
  const token = typeof cuerpo.token === 'string' ? cuerpo.token : '';

  if (!Number.isInteger(numero) || numero < 1 || numero > 250) return fallo('numero_invalido');
  if (cliente.length < 2 || cliente.length > 80) return fallo('nombre_invalido');
  if (!/^[0-9+\-\s()]{7,20}$/.test(telefono)) return fallo('telefono_invalido');

  // Captcha (Cloudflare Turnstile), verificado en el servidor
  const secreto = Deno.env.get('TURNSTILE_SECRET_KEY');
  if (!secreto) return fallo('captcha_no_configurado');
  if (!token || token.length > 2048) return fallo('captcha_fallido');
  try {
    const form = new URLSearchParams({ secret: secreto, response: token });
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    if (ip) form.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const v = await r.json();
    if (!v.success) { console.error('turnstile rechazado:', JSON.stringify(v['error-codes'] ?? [])); return fallo('captcha_fallido', v['error-codes'] ?? []); }
  } catch (e) {
    console.error('turnstile no respondió:', String(e));
    return fallo('error');
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data, error } = await supabase.rpc('solicitar_boleto', { p_numero: numero, p_cliente: cliente, p_telefono: telefono });
  if (error) {
    console.error('rpc solicitar_boleto:', error.message);
    const clave = Object.keys(ERRORES).find((k) => error.message?.includes(k)) ?? 'error';
    return fallo(clave);
  }
  const fila = Array.isArray(data) ? data[0] : data;
  return responder({ ok: true, numero, vendedor: fila?.nombre_vendedor ?? null, abreviatura: fila?.abrev_vendedor ?? null });
});
