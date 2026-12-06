-- ZAMGE 2.0 · Misión 09 · EXPERIENCIAS ESPECIALES — REGISTRO DE VISUALIZACIÓN (preparada, NO ejecutada).
--
-- Guarda, por USUARIO y por EXPERIENCIA, que una sorpresa ya se abrió. Sustituye a la marca local por dispositivo (localStorage), que solo
-- puede afirmar «vista en este dispositivo». No toca photos, albums, notes, letters, profiles, storage ni auth; no guarda contenido de las
-- sorpresas (solo el id de la experiencia y la hora).
--
-- Léela ENTERA antes de ejecutarla. Es idempotente (se puede ejecutar más de una vez) y corre en una sola transacción.
-- Necesita un rol que ignore RLS (el editor SQL de Supabase lo es).
--
-- Después de ejecutarla y verificarla, y solo entonces: poner REMOTE_VIEWS_ENABLED = true en app/experiences/experience-service.js y llamar a
-- viewRecord.attachRemote(createExperienceService(), userId) tras iniciar sesión. Hasta entonces la aplicación NO hace ninguna petición a esta tabla.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE) ═══════════════════════════════════════════════════════════════════════════
--   select to_regclass('public.experience_views') as ya_existe;      -- NULL = aún no hay nada de esto
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.experience_views (
  user_id uuid not null references auth.users (id) on delete cascade,
  experience_id text not null check (experience_id ~ '^[a-z0-9][a-z0-9-]{1,47}$'),
  viewed_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, experience_id)
);

alter table public.experience_views enable row level security;

-- Cada persona ve y registra SOLO lo suyo. No hay política de update ni de delete: lo visto no se reescribe ni se borra desde la aplicación
-- (el upsert con ignoreDuplicates no actualiza filas existentes).
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'experience_views' and policyname = 'experience_views_select_own') then
    create policy experience_views_select_own on public.experience_views for select to authenticated using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'experience_views' and policyname = 'experience_views_insert_own') then
    create policy experience_views_insert_own on public.experience_views for insert to authenticated with check (user_id = auth.uid());
  end if;
end $$;

revoke all on public.experience_views from anon;
grant select, insert on public.experience_views to authenticated;

commit;

-- ═══ VERIFICACIÓN (solo lectura) ═══════════════════════════════════════════════════════════════════════════════════════════════
--   select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'experience_views' order by 1;   -- 2 filas (select, insert)
--   select relrowsecurity from pg_class where oid = 'public.experience_views'::regclass;                                 -- true
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
