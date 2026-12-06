-- ZAMGE 2.0 · SEGUNDO CAPÍTULO — publicación SEGURA por fecha (preparada, NO ejecutada).
--
-- El alojamiento estático (GitHub Pages/Vercel) no puede guardar un secreto: cualquier JSON publicado es público y esconder un texto futuro solo con
-- CSS no lo protege. Esta tabla guarda los textos del segundo capítulo en Supabase y deja que la POLÍTICA (RLS) decida qué se puede leer: nada con
-- fecha futura (hora de Bogotá), nada sin aprobar, y solo con sesión iniciada. Así no hay que volver a desplegar cada día.
--
-- No toca photos, albums, notes, letters, profiles, storage ni auth. Es idempotente y corre en una sola transacción.
-- Léela ENTERA antes de ejecutarla; necesita un rol que ignore RLS (el editor SQL de Supabase lo es).
--
-- Después de ejecutarla y verificarla: cargar los textos APROBADOS con el SQL que genera tools/export-private-content.mjs y activar el
-- cargador (CHAPTER_TWO_RELEASE.table en app/config.js, app/letters/chapter-two.js). Hasta entonces la aplicación NO pide nada a esta tabla.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE) ═════════════════════════════════════════════════════════════════════════
--   select to_regclass('public.chapter_two_texts') as ya_existe;      -- NULL = aún no hay nada de esto
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.chapter_two_texts (
  id text primary key check (id ~ '^(c2-\d{3}|monthly-\d{4}-\d{2}|(note|hug|reason|birthday)-y2-\d{3})$'),
  collection text not null check (collection in ('chapter-two', 'months', 'love-notes', 'hugs', 'reasons', 'birthday')),
  number integer not null check (number > 0),
  date_key date,                                  -- día en que se puede leer (diarios y cartas del día 11); null = sin fecha
  title text,
  body text not null check (length(btrim(body)) >= 8),
  mood text,
  form text,
  variant text check (variant is null or variant in ('monthly', 'anniversary')),
  content_version integer not null default 1 check (content_version > 0),
  status text not null default 'draft' check (status in ('draft', 'review', 'approved')),
  approved_by text,                               -- quién lo aprobó (solo con status approved)
  created_at timestamptz not null default timezone('utc', now()),
  check (status = 'approved' or approved_by is null),
  check ((collection in ('chapter-two', 'months')) = (date_key is not null))
);

create index if not exists chapter_two_texts_date_idx on public.chapter_two_texts (date_key);
alter table public.chapter_two_texts enable row level security;

-- Lectura: solo vuestras dos cuentas (letter_participants, de sql/cartas-nuevas.sql), solo textos aprobados y solo si su fecha ya llegó en
-- Bogotá. Nadie escribe desde la aplicación (no hay políticas de insert/update/delete): la carga se hace con el editor SQL (rol que ignora RLS).
do $$ begin
  if to_regprocedure('public.letters_is_participant()') is null then
    raise exception 'Ejecuta antes sql/cartas-nuevas.sql: allí se define quiénes sois.';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'chapter_two_texts' and policyname = 'chapter_two_texts_select_released') then
    create policy chapter_two_texts_select_released on public.chapter_two_texts for select to authenticated
      using (public.letters_is_participant() and status = 'approved' and (date_key is null or date_key <= (timezone('America/Bogota', now()))::date));
  end if;
end $$;

revoke all on public.chapter_two_texts from anon;
revoke all on public.chapter_two_texts from authenticated;
grant select on public.chapter_two_texts to authenticated;

commit;

-- ═══ VERIFICACIÓN (solo lectura) ═════════════════════════════════════════════════════════════════════════════════════════
--   select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'chapter_two_texts';   -- 1 fila (select)
--   select relrowsecurity from pg_class where oid = 'public.chapter_two_texts'::regclass;                       -- true
--   -- Con una sesión de la app (no el editor SQL): select count(*) from chapter_two_texts;  → solo cuenta lo aprobado cuya fecha ya llegó.
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
