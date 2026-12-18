-- GMLF · Migración 002: solicitudes públicas ("En revisión") y acceso de vendedores.
-- Es aditiva: no borra ni cambia datos existentes. Se aplica sobre supabase/schema.sql.

-- ───────── 1. Correo de acceso del vendedor ─────────
alter table public.vendedor add column if not exists correo text;
create unique index if not exists vendedor_correo_uidx on public.vendedor (lower(correo)) where correo is not null;
alter table public.vendedor drop constraint if exists vendedor_correo_formato;
alter table public.vendedor add constraint vendedor_correo_formato
  check (correo is null or correo ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$');
comment on column public.vendedor.correo is
  'Correo con el que el vendedor inicia sesión (debe existir como usuario en Supabase Auth). Privado.';

-- ───────── 2. Nuevo estado "En revisión" ─────────
alter table public.boleto drop constraint if exists boleto_disponibilidad_check;
alter table public.boleto add constraint boleto_disponibilidad_check
  check (disponibilidad in ('Disponible', 'En revisión', 'Vendido', 'No asignado'));

alter table public.boleto drop constraint if exists boleto_pago_solo_vendido;
alter table public.boleto add constraint boleto_pago_solo_vendido
  check (disponibilidad = 'Vendido' or pago is null);

alter table public.boleto drop constraint if exists boleto_cliente_solo_con_venta;
alter table public.boleto add constraint boleto_cliente_solo_con_venta
  check (disponibilidad in ('Vendido', 'En revisión') or (cliente is null and numero_cliente is null));

alter table public.boleto drop constraint if exists boleto_revision_requiere_datos;
alter table public.boleto add constraint boleto_revision_requiere_datos
  check (disponibilidad <> 'En revisión' or (vendedor_id is not null and cliente is not null));

-- ───────── 3. Sincronización vendedor ↔ boletos (protege también "En revisión") ─────────
create or replace function public.vendedor_sincronizar_boletos() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.boleto where vendedor_id = old.id and disponibilidad in ('Vendido', 'En revisión')) then
      raise exception 'No se puede borrar el vendedor: tiene boletos vendidos o en revisión.';
    end if;
    update public.boleto
       set vendedor_id = null, disponibilidad = 'No asignado'
     where vendedor_id = old.id;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if exists (
      select 1 from public.boleto
       where vendedor_id = old.id and disponibilidad in ('Vendido', 'En revisión')
         and nombre not between new.rango_inicio and new.rango_fin
    ) then
      raise exception 'El nuevo rango deja fuera boletos vendidos o en revisión.';
    end if;
    update public.boleto
       set vendedor_id = null, disponibilidad = 'No asignado'
     where vendedor_id = old.id
       and nombre not between new.rango_inicio and new.rango_fin;
  end if;

  update public.boleto
     set vendedor_id = new.id, disponibilidad = 'Disponible'
   where nombre between new.rango_inicio and new.rango_fin
     and vendedor_id is null
     and disponibilidad = 'No asignado';
  return new;
end;
$$;
revoke all on function public.vendedor_sincronizar_boletos() from public, anon, authenticated;

-- ───────── 4. Seguridad: el vendedor solo ve y gestiona su rango ─────────
create or replace function private.mi_vendedor_id() returns bigint
language sql stable security definer
set search_path = ''
as $$
  select id from public.vendedor
   where correo is not null and lower(correo) = lower((select auth.jwt() ->> 'email'))
   limit 1;
$$;
revoke all on function private.mi_vendedor_id() from public;
grant execute on function private.mi_vendedor_id() to authenticated;

-- Los usuarios con sesión solo pueden cambiar estas columnas de un boleto
-- (nunca el número ni el vendedor) y no pueden crear ni borrar boletos.
revoke insert, update, delete on public.boleto from authenticated;
grant update (disponibilidad, pago, cliente, numero_cliente) on public.boleto to authenticated;

drop policy if exists boleto_vendedor_lee on public.boleto;
create policy boleto_vendedor_lee on public.boleto for select to authenticated
  using (vendedor_id is not null and vendedor_id = (select private.mi_vendedor_id()));

drop policy if exists boleto_vendedor_actualiza on public.boleto;
create policy boleto_vendedor_actualiza on public.boleto for update to authenticated
  using (vendedor_id is not null and vendedor_id = (select private.mi_vendedor_id()))
  with check (vendedor_id is not null and vendedor_id = (select private.mi_vendedor_id()));

drop policy if exists vendedor_propio_lee on public.vendedor;
create policy vendedor_propio_lee on public.vendedor for select to authenticated
  using (correo is not null and lower(correo) = lower((select auth.jwt() ->> 'email')));

-- ───────── 5. Solicitud pública de un boleto ─────────
-- Solo la puede ejecutar la Edge Function (service_role), después de verificar el captcha.
create or replace function public.solicitar_boleto(p_numero int, p_cliente text, p_telefono text)
returns table (nombre_vendedor text, abrev_vendedor text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  p_cliente  := btrim(coalesce(p_cliente, ''));
  p_telefono := btrim(coalesce(p_telefono, ''));
  if p_numero is null or p_numero not between 1 and 250 then raise exception 'numero_invalido'; end if;
  if length(p_cliente) not between 2 and 80 then raise exception 'nombre_invalido'; end if;
  if p_telefono !~ '^[0-9+\-\s()]{7,20}$' then raise exception 'telefono_invalido'; end if;

  -- Límite por teléfono para evitar acaparar boletos
  if (select count(*) from public.boleto
       where disponibilidad = 'En revisión' and numero_cliente = p_telefono) >= 5 then
    raise exception 'limite_solicitudes';
  end if;

  -- Atómico: solo prospera si el boleto sigue Disponible en este instante
  update public.boleto
     set disponibilidad = 'En revisión', cliente = p_cliente, numero_cliente = p_telefono
   where nombre = p_numero and disponibilidad = 'Disponible'
  returning vendedor_id into v_id;

  if v_id is null then raise exception 'no_disponible'; end if;

  return query select v.vendedor, v.abreviatura from public.vendedor v where v.id = v_id;
end;
$$;
revoke all on function public.solicitar_boleto(int, text, text) from public, anon, authenticated;
grant execute on function public.solicitar_boleto(int, text, text) to service_role;
