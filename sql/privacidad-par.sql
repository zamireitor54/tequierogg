-- ZAMGE 2.0 · PRIVACIDAD DE LOS DATOS — recuerdos, notas, perfiles y álbumes solo para vuestras dos cuentas (preparada, NO ejecutada).
--
-- Qué hace, en cada tabla que exista (photos, notes, profiles, albums, experience_views):
--   · añade una política RESTRICTIVA: además de lo que ya permitan las políticas actuales, hay que ser del par. Una restrictiva solo CIERRA;
--   · quita a las sesiones sin iniciar (anon) todos sus permisos sobre la tabla;
--   · si la tabla tenía RLS apagada, la enciende y deja al par exactamente lo que ya podía hacer.
-- No borra, no copia y no cambia ninguna fila. Guarda cómo estaba en public.zg_privacidad_antes para volver exactamente atrás
-- (sql/privacidad-par-rollback.sql). Idempotente, en una sola transacción: se puede repetir (p. ej. después de crear los álbumes).
--
-- REQUISITO: sql/cartas-nuevas.sql ejecutada y public.letter_participants con VUESTRAS dos cuentas (ahí se define quiénes sois).
--
-- QUÉ CAMBIA EN LA WEB: sin iniciar sesión dejan de verse recuerdos, lugares y notas (la aplicación lo dice y pide iniciar sesión).
-- QUÉ NO CIERRA: mientras el cajón «recuerdos» sea público, quien ya tenga la dirección exacta de una foto puede seguir abriéndola
-- (ver docs/privacidad.md); sql/privacidad-archivos.sql impide listarlas, subirlas, cambiarlas y borrarlas desde fuera.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE) ═══════════════════════════════════════════════════════════════════════════
--   select to_regprocedure('public.letters_is_participant()') as par_definido;   -- NO debe ser NULL
--   select count(*) from public.letter_participants;                              -- 2
--   select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
--    where n.nspname = 'public' and c.relname in ('photos', 'notes', 'profiles', 'albums', 'experience_views');
--   select tablename, policyname, permissive, cmd, roles from pg_policies where schemaname = 'public'
--      and tablename in ('photos', 'notes', 'profiles', 'albums', 'experience_views') order by 1, 2;
--   select table_name, string_agg(privilege_type, ', ') from information_schema.role_table_grants
--    where table_schema = 'public' and grantee = 'anon' and table_name in ('photos', 'notes', 'profiles', 'albums', 'experience_views') group by 1;
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

do $$ begin
  if to_regprocedure('public.letters_is_participant()') is null then
    raise exception 'Ejecuta antes sql/cartas-nuevas.sql: allí se define quiénes sois.';
  end if;
  if (select count(*) from public.letter_participants) not between 1 and 2 then
    raise exception 'letter_participants debe tener vuestras cuentas (1 o 2 filas). No se cambia nada.';
  end if;
end $$;

create table if not exists public.zg_privacidad_antes (
  tabla text primary key,
  rls boolean not null,
  anon text not null,                                              -- permisos que tenía anon, separados por comas
  guardado timestamptz not null default timezone('utc', now())
);
alter table public.zg_privacidad_antes enable row level security;
revoke all on public.zg_privacidad_antes from anon, authenticated;

do $$
declare
  t text;
  con_rls boolean;
begin
  foreach t in array array['photos', 'notes', 'profiles', 'albums', 'experience_views'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'public.% no existe todavía: vuelve a ejecutar este archivo cuando exista.', t;
      continue;
    end if;
    select relrowsecurity into con_rls from pg_class where oid = ('public.' || t)::regclass;
    insert into public.zg_privacidad_antes (tabla, rls, anon)
      select t, con_rls, coalesce(string_agg(privilege_type, ', '), '')
        from information_schema.role_table_grants where table_schema = 'public' and table_name = t and grantee = 'anon'
      on conflict (tabla) do nothing;                              -- la primera foto es la que vale
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'zg_solo_par') then
      execute format('create policy zg_solo_par on public.%I as restrictive for all to authenticated using (public.letters_is_participant()) with check (public.letters_is_participant())', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'zg_sin_anon') then
      execute format('create policy zg_sin_anon on public.%I as restrictive for all to anon using (false) with check (false)', t);
    end if;
    if not con_rls then                                            -- sin RLS cualquiera con sesión podía todo: al par se le deja igual
      execute format('create policy zg_par_acceso on public.%I for all to authenticated using (public.letters_is_participant()) with check (public.letters_is_participant())', t);
      execute format('alter table public.%I enable row level security', t);
    end if;
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

-- ═══ VERIFICACIÓN (solo lectura) ═════════════════════════════════════════════════════════════════════════════════════════════
--   select tabla, rls, anon from public.zg_privacidad_antes order by 1;                                  -- cómo estaba
--   select count(*) from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'
--      and table_name in ('photos', 'notes', 'profiles', 'albums', 'experience_views');                    -- 0
--   select tablename, count(*) from pg_policies where schemaname = 'public' and policyname = 'zg_solo_par' group by 1;
--   -- En la web: con tu sesión se ve todo y puedes guardar; en una ventana privada sin sesión no se ve ningún recuerdo ni nota.
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
