// Configuración pública del sitio.
// La clave "publishable" es PÚBLICA por diseño: la seguridad real la dan las políticas RLS de la base de datos.
// NUNCA pongas aquí la clave "service_role" ni "secret".
export const SUPABASE_URL = 'https://mvezjvxngfftukobvygp.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UYfPhofw1Ont_L3u65yh_w_Nx1MKT7W';

// Captcha de Cloudflare Turnstile. La "site key" es pública. La clave secreta va SOLO en Supabase (secreto TURNSTILE_SECRET_KEY).
// Esta es la clave de PRUEBA de Cloudflare (siempre aprueba). Cámbiala por la tuya antes de abrir las solicitudes al público.
export const TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
export const FUNCION_SOLICITAR = `${SUPABASE_URL}/functions/v1/solicitar-boleto`;

export const EVENTO = {
  nombre: 'Rifa de Televisor',
  fecha: '6 de enero de 2027',
  lugar: 'Comayagua',
  precio: 100,
  moneda: 'L',
  totalBoletos: 250,
};
