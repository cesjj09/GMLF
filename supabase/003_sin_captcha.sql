-- GMLF · Migración 003: solicitudes sin Captcha, con límites anti-abuso en la base de datos.
-- Es aditiva y reemplaza solo la función public.solicitar_boleto.

-- Momento de la última solicitud de cada boleto (privado: el público no tiene permiso sobre esta columna)
alter table public.boleto add column if not exists solicitado_en timestamptz;

create or replace function public.solicitar_boleto(p_numero int, p_cliente text, p_telefono text)
returns table (nombre_vendedor text, abrev_vendedor text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_digitos text;
begin
  p_cliente  := btrim(coalesce(p_cliente, ''));
  p_telefono := btrim(coalesce(p_telefono, ''));
  if p_numero is null or p_numero not between 1 and 250 then raise exception 'numero_invalido'; end if;
  if length(p_cliente) not between 2 and 80 then raise exception 'nombre_invalido'; end if;
  if p_telefono !~ '^[0-9+\-\s()]{7,20}$' then raise exception 'telefono_invalido'; end if;

  v_digitos := regexp_replace(p_telefono, '[^0-9]', '', 'g');
  if length(v_digitos) < 7 then raise exception 'telefono_invalido'; end if;

  -- Límite global: máximo 15 solicitudes entre todos en 10 minutos
  if (select count(*) from public.boleto where solicitado_en > now() - interval '10 minutes') >= 15 then
    raise exception 'demasiadas_solicitudes';
  end if;

  -- Límite por teléfono (compara solo los dígitos, así "9999-8888" y "99998888" cuentan igual)
  if (select count(*) from public.boleto
       where disponibilidad = 'En revisión'
         and regexp_replace(coalesce(numero_cliente, ''), '[^0-9]', '', 'g') = v_digitos) >= 5 then
    raise exception 'limite_solicitudes';
  end if;

  -- Atómico: solo se reserva un boleto que siga "Disponible" en este instante
  update public.boleto
     set disponibilidad = 'En revisión', cliente = p_cliente, numero_cliente = p_telefono, solicitado_en = now()
   where nombre = p_numero and disponibilidad = 'Disponible'
  returning vendedor_id into v_id;

  if v_id is null then raise exception 'no_disponible'; end if;

  return query select v.vendedor, v.abreviatura from public.vendedor v where v.id = v_id;
end;
$$;
revoke all on function public.solicitar_boleto(int, text, text) from public, anon, authenticated;
grant execute on function public.solicitar_boleto(int, text, text) to service_role;
