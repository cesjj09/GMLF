// Edge Function pública: recibe la solicitud de un boleto desde la web.
// Sin Captcha: la protección está en la base de datos (public.solicitar_boleto):
//   - solo se reservan boletos "Disponible" o "No asignado" (estos últimos los aprueba solo el administrador)
//   - máximo 5 solicitudes por teléfono y 15 en 10 minutos entre todos
// Además aquí se valida el formato, el origen del sitio y un campo trampa para bots.
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase automáticamente (no hay secretos en el repo).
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
  no_disponible: [409, 'Este boleto ya no está disponible. Elige otro.'],
  limite_solicitudes: [429, 'Ya tienes 5 solicitudes en revisión con este teléfono. Espera a que tu vendedor las revise.'],
  demasiadas_solicitudes: [429, 'Hay muchas solicitudes en este momento. Inténtalo de nuevo en unos minutos.'],
  origen: [403, 'Este sitio no está autorizado para enviar solicitudes. Avisa al administrador.'],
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
  const fallo = (clave: string) => {
    const [status, mensaje] = ERRORES[clave] ?? ERRORES.error;
    return responder({ ok: false, error: clave, mensaje }, status);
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

  // Campo trampa: las personas no lo ven ni lo llenan; muchos bots sí.
  if (typeof cuerpo.sitio === 'string' && cuerpo.sitio.trim() !== '') {
    console.error('campo trampa lleno');
    return fallo('error');
  }

  const numero = Number(cuerpo.numero);
  const cliente = typeof cuerpo.cliente === 'string' ? cuerpo.cliente.trim() : '';
  const telefono = typeof cuerpo.telefono === 'string' ? cuerpo.telefono.trim() : '';

  if (!Number.isInteger(numero) || numero < 1 || numero > 250) return fallo('numero_invalido');
  if (cliente.length < 2 || cliente.length > 80) return fallo('nombre_invalido');
  if (!/^[0-9+\-\s()]{7,20}$/.test(telefono)) return fallo('telefono_invalido');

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
