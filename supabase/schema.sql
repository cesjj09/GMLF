-- GMLF · Gestor de boletos · Esquema de base de datos (Supabase / PostgreSQL)
-- No contiene secretos. Contiene datos de prueba genéricos (vendedores) que se pueden borrar desde el panel admin.

-- ───────────────────────── Tablas ─────────────────────────

create table public.admin (
  id      uuid primary key references auth.users (id) on delete cascade,
  nombre  text not null,
  correo  text not null unique
);
comment on table public.admin is
  'Administradores. La contraseña NO se guarda aquí: la gestiona Supabase Auth (cifrada).';

create table public.vendedor (
  id               bigint generated always as identity primary key,
  vendedor         text not null check (length(btrim(vendedor)) > 0),
  abreviatura      text not null check (length(btrim(abreviatura)) between 1 and 6),
  rango_inicio     int  not null check (rango_inicio >= 1),
  rango_fin        int  not null,
  numero_vendedor  text,
  constraint vendedor_rango_minimo check (rango_fin - rango_inicio + 1 >= 10),
  -- Un boleto no puede pertenecer a dos vendedores (rangos sin solaparse)
  constraint vendedor_rangos_sin_solape
    exclude using gist (int4range(rango_inicio, rango_fin, '[]') with &&)
);
comment on column public.vendedor.numero_vendedor is 'Teléfono del vendedor. Privado: solo visible para el admin.';

create table public.boleto (
  id               bigint generated always as identity primary key,
  nombre           int  not null unique check (nombre between 1 and 250),   -- número del boleto
  vendedor_id      bigint references public.vendedor (id) on delete set null,
  disponibilidad   text not null default 'No asignado'
                   check (disponibilidad in ('Disponible', 'Vendido', 'No asignado')),
  pago             text check (pago in ('Efectivo', 'Pendiente', 'Transferencia')),
  cliente          text,
  numero_cliente   text,
  -- Reglas de coherencia
  constraint boleto_pago_solo_vendido
    check (disponibilidad = 'Vendido' or (pago is null and cliente is null and numero_cliente is null)),
  constraint boleto_vendido_requiere_datos
    check (disponibilidad <> 'Vendido' or (vendedor_id is not null and pago is not null)),
  constraint boleto_no_asignado_sin_vendedor
    check (disponibilidad <> 'No asignado' or vendedor_id is null),
  constraint boleto_disponible_con_vendedor
    check (disponibilidad <> 'Disponible' or vendedor_id is not null)
);
create index boleto_vendedor_idx on public.boleto (vendedor_id);
create index boleto_disponibilidad_idx on public.boleto (disponibilidad);

-- ───────────────────── Sincronización vendedor ↔ boletos ─────────────────────
-- Al crear/editar el rango de un vendedor, sus boletos pasan a "Disponible".
-- Al reducir el rango o borrar al vendedor, los boletos liberados vuelven a "No asignado".
-- No se permite quitar un rango que contenga boletos ya vendidos.

create or replace function public.vendedor_sincronizar_boletos() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.boleto where vendedor_id = old.id and disponibilidad = 'Vendido') then
      raise exception 'No se puede borrar el vendedor: tiene boletos vendidos.';
    end if;
    update public.boleto
       set vendedor_id = null, disponibilidad = 'No asignado'
     where vendedor_id = old.id;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if exists (
      select 1 from public.boleto
       where vendedor_id = old.id and disponibilidad = 'Vendido'
         and nombre not between new.rango_inicio and new.rango_fin
    ) then
      raise exception 'El nuevo rango deja fuera boletos que ya fueron vendidos.';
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

create trigger vendedor_sync_ins_upd
  after insert or update of rango_inicio, rango_fin on public.vendedor
  for each row execute function public.vendedor_sincronizar_boletos();

create trigger vendedor_sync_del
  before delete on public.vendedor
  for each row execute function public.vendedor_sincronizar_boletos();

-- ───────────────────────── Seguridad (RLS) ─────────────────────────

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.es_admin() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.admin where id = (select auth.uid()));
$$;
revoke all on function private.es_admin() from public;
grant execute on function private.es_admin() to authenticated;

alter table public.admin    enable row level security;
alter table public.vendedor enable row level security;
alter table public.boleto   enable row level security;

-- Se parte sin permisos y se concede solo lo necesario
revoke all on public.admin, public.vendedor, public.boleto from anon, authenticated;

-- Público (anon): solo lee datos NO sensibles
grant select (id, nombre, vendedor_id, disponibilidad) on public.boleto   to anon;
grant select (id, vendedor, abreviatura, rango_inicio, rango_fin) on public.vendedor to anon;

create policy boleto_publico_lee   on public.boleto   for select to anon using (true);
create policy vendedor_publico_lee on public.vendedor for select to anon using (true);

-- Administrador autenticado: control total (clientes, pagos, teléfonos)
grant select, insert, update, delete on public.boleto, public.vendedor to authenticated;
grant select on public.admin to authenticated;

create policy boleto_admin_todo   on public.boleto   for all to authenticated
  using ((select private.es_admin())) with check ((select private.es_admin()));
create policy vendedor_admin_todo on public.vendedor for all to authenticated
  using ((select private.es_admin())) with check ((select private.es_admin()));
create policy admin_ve_su_fila    on public.admin    for select to authenticated
  using (id = (select auth.uid()));

-- ───────────────────────── Datos ─────────────────────────

-- Boletos del 1 al 250, todos "No asignado"
insert into public.boleto (nombre)
select g from generate_series(1, 250) as g;

-- Vendedores de PRUEBA genéricos (se pueden editar o borrar desde el panel admin)
insert into public.vendedor (vendedor, abreviatura, rango_inicio, rango_fin) values
  ('Vendedor 1', 'V1',   1,  50),
  ('Vendedor 2', 'V2',  51, 100),
  ('Vendedor 3', 'V3', 101, 150);
