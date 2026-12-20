-- GMLF · Migración 004: los boletos "No asignado" también se pueden solicitar desde la web.
-- Esas solicitudes (boletos sin vendedor) SOLO las puede aprobar o rechazar un administrador:
--   * los vendedores no ven ni modifican boletos sin vendedor (sus políticas RLS exigen vendedor_id = el suyo)
--   * si se rechaza, el boleto vuelve a "No asignado" (no a "Disponible", que exige vendedor)
-- Es aditiva: no cambia datos existentes.

-- Un boleto En revisión o Vendido ya no necesita tener vendedor
alter table public.boleto drop constraint if exists boleto_revision_requiere_datos;
alter table public.boleto add constraint boleto_revision_requiere_datos
  check (disponibilidad <> 'En revisión' or cliente is not null);

alter table public.boleto drop constraint if exists boleto_vendido_requiere_datos;
alter table public.boleto add constraint boleto_vendido_requiere_datos
  check (disponibilidad <> 'Vendido' or pago is not null);

-- La solicitud acepta boletos "Disponible" y "No asignado" (nunca En revisión ni Vendido)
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

  -- Límite por teléfono (compara solo los dígitos)
  if (select count(*) from public.boleto
       where disponibilidad = 'En revisión'
         and regexp_replace(coalesce(numero_cliente, ''), '[^0-9]', '', 'g') = v_digitos) >= 5 then
    raise exception 'limite_solicitudes';
  end if;

  -- Atómico: solo prospera si el boleto sigue Disponible o No asignado en este instante
  update public.boleto
     set disponibilidad = 'En revisión', cliente = p_cliente, numero_cliente = p_telefono, solicitado_en = now()
   where nombre = p_numero and disponibilidad in ('Disponible', 'No asignado')
  returning vendedor_id into v_id;

  if not found then raise exception 'no_disponible'; end if;

  -- Si el boleto no tiene vendedor, no devuelve filas: la web lo interpreta como "lo revisa el administrador"
  return query select v.vendedor, v.abreviatura from public.vendedor v where v.id = v_id;
end;
$$;
revoke all on function public.solicitar_boleto(int, text, text) from public, anon, authenticated;
grant execute on function public.solicitar_boleto(int, text, text) to service_role;
