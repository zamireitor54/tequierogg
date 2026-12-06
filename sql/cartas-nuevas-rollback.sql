-- ZAMGE 2.0 · Misión 04 · CARTAS NUEVAS — VUELTA ATRÁS (preparada, NO ejecutada). Complementa sql/cartas-nuevas.sql.
--
-- Deja la base de datos como estaba antes de las cartas nuevas. La aplicación lo detecta sola: sin la tabla `letters` las cartas nuevas quedan
-- «no disponibles» y las 603 cartas históricas (content/historico/) siguen leyéndose igual, porque nunca dependieron de ella.
--
--   · R1 (SIN PÉRDIDA) copia las cartas escritas hasta ahora —y sus capítulos, fotos asociadas, favoritas, lecturas y participantes— a tablas
--     `*_respaldo_AAAAMMDD` dentro de la base de datos, SIN acceso por la API (RLS activado y sin políticas: solo se ven desde el editor SQL).
--     Es lo único que impide perder para siempre lo que hayáis escrito. NO lo omitas.
--   · R2 elimina las tablas y funciones nuevas (cascade quita sus políticas, disparadores e índices). No toca photos, albums, notes ni auth.
--   · R3 (COMENTADO a propósito) elimina los respaldos. Hazlo solo cuando estés segura de que ya exportaste el contenido (por ejemplo a CSV).
-- Haz además un respaldo externo antes (docs/cartas-migracion.md). Es idempotente.

begin;

-- R1. Respaldo dentro de la base de datos ----------------------------------------------------------------------------------
do $$
declare
  suffix text := to_char(timezone('utc', now()), 'YYYYMMDD');
  t text;
  n bigint;
begin
  foreach t in array array['letters', 'letter_chapters', 'letter_photos', 'letter_favorites', 'letter_reads', 'letter_participants'] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('create table if not exists public.%I as table public.%I', t || '_respaldo_' || suffix, t);
      -- Sin acceso por la API: RLS activado y ninguna política (los privilegios por omisión de Supabase se retiran).
      execute format('alter table public.%I enable row level security', t || '_respaldo_' || suffix);
      execute format('revoke all on public.%I from anon, authenticated', t || '_respaldo_' || suffix);
      execute format('select count(*) from public.%I', t || '_respaldo_' || suffix) into n;
      raise notice 'Respaldo %: % filas.', t || '_respaldo_' || suffix, n;
    end if;
  end loop;
end $$;

-- R2. Eliminar las tablas y funciones nuevas -----------------------------------------------------------------------------
-- Orden: primero lo que depende de letters. Ningún recuerdo, álbum ni nota se ve afectado.
drop table if exists public.letter_photos cascade;
drop table if exists public.letter_favorites cascade;
drop table if exists public.letter_reads cascade;
drop table if exists public.letters cascade;
drop table if exists public.letter_chapters cascade;
drop table if exists public.letter_participants cascade;
drop function if exists public.letters_guard();
drop function if exists public.letters_cleanup();
drop function if exists public.letter_chapters_touch();
drop function if exists public.letters_is_participant();

notify pgrst, 'reload schema';

-- R3. (OPCIONAL, destructivo) Eliminar los respaldos ---------------------------------------------------------------------
--   drop table if exists public.letters_respaldo_AAAAMMDD, public.letter_chapters_respaldo_AAAAMMDD, public.letter_photos_respaldo_AAAAMMDD,
--     public.letter_favorites_respaldo_AAAAMMDD, public.letter_reads_respaldo_AAAAMMDD, public.letter_participants_respaldo_AAAAMMDD;
--   (sustituye AAAAMMDD por la fecha real del respaldo)

commit;

-- Verificación (solo lectura):
--   select to_regclass('public.letters');                                              -- debe dar NULL
--   select count(*) from public.letters_respaldo_AAAAMMDD;                             -- igual que las cartas que había
--   select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like '%respaldo%';   -- todas true
--   select grantee from information_schema.role_table_grants where table_name like 'letters_respaldo%' and grantee in ('anon', 'authenticated');   -- 0 filas
