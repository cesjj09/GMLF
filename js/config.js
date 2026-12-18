// Configuración pública del sitio.
// La clave "publishable" es PÚBLICA por diseño: la seguridad real la dan las políticas RLS de la base de datos.
// NUNCA pongas aquí la clave "service_role" ni "secret".
export const SUPABASE_URL = 'https://mvezjvxngfftukobvygp.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UYfPhofw1Ont_L3u65yh_w_Nx1MKT7W';

export const EVENTO = {
  nombre: 'Rifa de Televisor',
  fecha: '6 de enero de 2027',
  lugar: 'Comayagua',
  precio: 100,
  moneda: 'L',
  totalBoletos: 250,
};
