-- 005: el administrador puede asignar o cambiar el vendedor de cualquier boleto,
-- incluso fuera del rango del vendedor.
--  * Se permite actualizar la columna vendedor_id. Un vendedor sigue sin poder moverse
--    boletos: su política RLS exige que el vendedor_id resultante sea el suyo.
--  * Al editar un vendedor, solo se liberan los boletos que quedan fuera de un rango
--    que CAMBIÓ (antes se revisaba en cada edición y dejaba sin vendedor a las
--    asignaciones manuales fuera de rango).

grant update (vendedor_id) on public.boleto to authenticated;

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

  if tg_op = 'UPDATE'
     and (new.rango_inicio, new.rango_fin) is distinct from (old.rango_inicio, old.rango_fin) then
    if exists (
      select 1 from public.boleto
       where vendedor_id = old.id and disponibilidad in ('Vendido', 'En revisión')
         and nombre between old.rango_inicio and old.rango_fin
         and nombre not between new.rango_inicio and new.rango_fin
    ) then
      raise exception 'El nuevo rango deja fuera boletos vendidos o en revisión.';
    end if;
    update public.boleto
       set vendedor_id = null, disponibilidad = 'No asignado'
     where vendedor_id = old.id
       and nombre between old.rango_inicio and old.rango_fin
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
