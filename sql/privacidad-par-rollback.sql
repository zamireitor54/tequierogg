-- Vuelta atrás de sql/privacidad-par.sql (preparada, NO ejecutada): quita sus políticas y devuelve a cada tabla el RLS y los permisos que
-- tenía antes, tal como quedaron anotados en public.zg_privacidad_antes. No toca ninguna fila.
begin;

do $$
declare
  r record;
begin
  if to_regclass('public.zg_privacidad_antes') is null then
    raise exception 'No hay nada anotado (public.zg_privacidad_antes): no se cambia nada.';
  end if;
  for r in select tabla, rls, anon from public.zg_privacidad_antes loop
    if to_regclass('public.' || r.tabla) is null then continue; end if;
    execute format('drop policy if exists zg_solo_par on public.%I', r.tabla);
    execute format('drop policy if exists zg_sin_anon on public.%I', r.tabla);
    execute format('drop policy if exists zg_par_acceso on public.%I', r.tabla);
    if not r.rls then execute format('alter table public.%I disable row level security', r.tabla); end if;
    if r.anon <> '' then execute format('grant %s on public.%I to anon', r.anon, r.tabla); end if;
  end loop;
end $$;

drop table public.zg_privacidad_antes;
notify pgrst, 'reload schema';

commit;
