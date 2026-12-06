-- ZAMGE 2.0 · Misión 04 · CARTAS NUEVAS Y CAPÍTULOS — MIGRACIÓN (preparada, NO ejecutada).
--
-- Añade lo necesario para escribir cartas nuevas (sueltas, de aniversario, mensuales, con fecha), agruparlas en capítulos, guardar borradores
-- (que solo ve su autor), programarlas (publish_at futuro: invisibles hasta su hora), asociarles fotografías y marcar favoritas y leídas.
--
-- NO TOCA los mensajes históricos: los 365 del primer capítulo, las 8 cartas mensuales, las 100 razones, las notitas, los abrazos y los
-- mensajes de cumpleaños siguen en content/historico/ (el servidor de notificaciones los lee de ahí). Nada de esto los copia
-- ni los sustituye, y el «capítulo uno» NO es una fila de letter_chapters. Tampoco toca photos, albums, notes, profiles, storage ni auth.
--
-- Léelo ENTERO y sigue docs/cartas-migracion.md ANTES de ejecutarlo (respaldo, vista previa, orden, verificación y vuelta atrás).
--   · Es idempotente: se puede ejecutar más de una vez (tablas, columnas, índices, funciones, disparadores y políticas se crean solo si faltan).
--   · Corre en UNA transacción: si algo falla, no queda nada a medias.
--   · Tiene que correr con un rol que ignore RLS (el editor SQL de Supabase lo hace).
--   · Las lecturas y escrituras quedan limitadas al «par» (tabla letter_participants, paso 1). Si esa tabla está vacía NADIE puede leer ni
--     escribir cartas (por eso el paso 8 la rellena solo si auth.users tiene 1 o 2 usuarios; si no, hay que hacerlo a mano).
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE antes de la migración) ═════════════════════════════════════════════════════
--   select count(*) as usuarios, string_agg(email, ', ') as correos from auth.users;       -- ¿son exactamente las dos personas del par?
--   select to_regclass('public.letters') as letters_ya_existe;                             -- NULL = aún no hay nada de esto
--   select to_regclass('public.photos') as photos_existe;                                  -- debe existir (letter_photos la referencia)
--   select format_type(a.atttypid, a.atttypmod) as tipo_de_photos_id
--     from pg_attribute a where a.attrelid = 'public.photos'::regclass and a.attname = 'id' and not a.attisdropped;
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

-- 1. El par: quién puede leer y escribir cartas -----------------------------------------------------------------------------
-- Una sección «privada» no lo es técnicamente por tener un candado visual: la privacidad la dan estas políticas. letter_participants es una
-- lista cerrada de usuarios (las dos personas). Con el registro abierto en Supabase Auth, estar autenticada NO bastaría para leer cartas.
create table if not exists public.letter_participants (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default timezone('utc', now())
);

-- ¿La sesión actual es del par? (security definer: lee la lista aunque la tabla tenga RLS; fija search_path por seguridad)
create or replace function public.letters_is_participant() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.letter_participants p where p.user_id = auth.uid())
$$;
revoke all on function public.letters_is_participant() from public, anon;
grant execute on function public.letters_is_participant() to authenticated;

-- 2. Capítulos (solo los NUEVOS; el primero —los 365 mensajes— vive en content/historico/) ----------------------------------
create table if not exists public.letter_chapters (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  starts_on date,
  ends_on date,
  position integer not null default 0,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint letter_chapters_title_length check (char_length(btrim(title)) between 1 and 120),
  constraint letter_chapters_dates check (starts_on is null or ends_on is null or ends_on >= starts_on)
);
create index if not exists letter_chapters_position_idx on public.letter_chapters (position, starts_on);

-- 3. Cartas ---------------------------------------------------------------------------------------------------------------
--   kind        single (suelta) · anniversary (aniversario) · monthly (mensual) · dated (asociada a una fecha: letter_date obligatoria)
--   status      draft (borrador: SOLO su autor) · published
--   publish_at  NULL = visible ya; futuro = programada (publicada, pero invisible para la otra persona hasta esa hora). Solo con status published.
--   author_id   la sesión que la crea (default auth.uid()); NUNCA cambia. on delete restrict: no se puede borrar un usuario que tenga cartas
--               (el texto es irreemplazable: borrar a alguien no debe arrastrar sus cartas).
create table if not exists public.letters (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid references public.letter_chapters (id) on delete set null,
  title text not null,
  body text not null,
  kind text not null default 'single',
  letter_date date,
  author_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  status text not null default 'draft',
  publish_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint letters_title_length check (char_length(btrim(title)) between 1 and 160),
  constraint letters_body_length check (char_length(btrim(body)) > 0 and char_length(body) <= 20000),
  constraint letters_kind_check check (kind in ('single', 'anniversary', 'monthly', 'dated')),
  constraint letters_status_check check (status in ('draft', 'published')),
  constraint letters_dated_needs_date check (kind <> 'dated' or letter_date is not null),
  constraint letters_publish_at_needs_published check (status = 'published' or publish_at is null)
);
create index if not exists letters_author_idx on public.letters (author_id);
create index if not exists letters_date_idx on public.letters (letter_date) where letter_date is not null;
create index if not exists letters_chapter_idx on public.letters (chapter_id) where chapter_id is not null;
create index if not exists letters_published_idx on public.letters (publish_at) where status = 'published';

-- Guarda: id, autor y fecha de creación no cambian jamás (ni siquiera para quien escribió la carta); updated_at siempre al día. Al crear, la
-- base fija created_at y updated_at (nadie puede «antedatar» una carta enviando created_at).
create or replace function public.letters_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := timezone('utc', now());
    new.updated_at := timezone('utc', now());
    return new;
  end if;
  if new.id is distinct from old.id or new.author_id is distinct from old.author_id or new.created_at is distinct from old.created_at then
    raise exception 'No se pueden cambiar el id, el autor ni la fecha de creación de una carta' using errcode = '42501';
  end if;
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists letters_guard on public.letters;
create trigger letters_guard before insert or update on public.letters
  for each row execute function public.letters_guard();

create or replace function public.letter_chapters_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists letter_chapters_touch on public.letter_chapters;
create trigger letter_chapters_touch before update on public.letter_chapters
  for each row execute function public.letter_chapters_touch();

-- 4. Fotografías asociadas a una carta (tabla puente) ---------------------------------------------------------------------
-- photo_id se crea con el MISMO tipo que photos.id (no se puede comprobar desde el repositorio). Borrar la carta quita sus filas; borrar una
-- fotografía solo quita el vínculo (NUNCA borra la carta ni al revés: las fotos no se tocan).
do $$
declare
  id_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into id_type
    from pg_attribute a
   where a.attrelid = 'public.photos'::regclass and a.attname = 'id' and not a.attisdropped;
  if id_type is null then
    raise exception 'public.photos.id no existe: revisa el esquema antes de continuar';
  end if;
  execute format($f$
    create table if not exists public.letter_photos (
      letter_id uuid not null references public.letters (id) on delete cascade,
      photo_id %s not null references public.photos (id) on delete cascade,
      position integer not null default 0,
      created_at timestamptz not null default timezone('utc', now()),
      primary key (letter_id, photo_id)
    )$f$, id_type);
end $$;
create index if not exists letter_photos_photo_idx on public.letter_photos (photo_id);

-- 5. Favoritas y leídas (por persona) -----------------------------------------------------------------------------------
-- letter_id es el id ESTABLE en texto de la carta, SIN clave foránea: vale para las cartas nuevas (el uuid de letters.id, como texto) y para
-- las 603 históricas, que no son filas de `letters` ('c1-001'…'c1-365', 'monthly-2026-04', 'note-007', 'hug-012', 'reason-099', 'birthday-003').
-- Al borrar una carta nueva, el disparador de abajo limpia sus favoritos y lecturas (de las dos personas).
create table if not exists public.letter_favorites (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  letter_id text not null,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, letter_id),
  constraint letter_favorites_letter_id_check check (letter_id ~ '^[A-Za-z0-9_.:-]{1,64}$')
);

create table if not exists public.letter_reads (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  letter_id text not null,
  read_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, letter_id),
  constraint letter_reads_letter_id_check check (letter_id ~ '^[A-Za-z0-9_.:-]{1,64}$')
);

create or replace function public.letters_cleanup() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.letter_favorites where letter_id = old.id::text;
  delete from public.letter_reads where letter_id = old.id::text;
  return old;
end;
$$;

drop trigger if exists letters_cleanup on public.letters;
create trigger letters_cleanup after delete on public.letters
  for each row execute function public.letters_cleanup();

-- 6. Permisos (RLS) -------------------------------------------------------------------------------------------------------
-- PROPUESTA, más estricta que la de photos/albums (aquí hay intimidad: borradores y cartas programadas). REVÍSALA antes de ejecutar:
--   · letters: leer → solo el par, y de otra persona solo las PUBLICADAS cuya publish_at ya llegó (o es NULL); sus borradores y programadas
--     solo las ve su autor. Crear/editar/borrar → solo el autor. anon no tiene ningún permiso.
--   · letter_chapters: leer → el par; crear → el par; editar/borrar → quien lo creó.
--   · letter_photos: leer → quien puede leer la carta; escribir → solo el autor de la carta.
--   · letter_favorites / letter_reads: cada persona solo ve y escribe lo suyo.
--   · letter_participants: cada persona solo ve su propia fila; nadie la modifica desde la aplicación (solo el editor SQL).
alter table public.letter_participants enable row level security;
alter table public.letter_chapters enable row level security;
alter table public.letters enable row level security;
alter table public.letter_photos enable row level security;
alter table public.letter_favorites enable row level security;
alter table public.letter_reads enable row level security;

drop policy if exists letter_participants_select on public.letter_participants;
create policy letter_participants_select on public.letter_participants for select to authenticated using (user_id = auth.uid());

drop policy if exists letter_chapters_select on public.letter_chapters;
create policy letter_chapters_select on public.letter_chapters for select to authenticated using (public.letters_is_participant());
drop policy if exists letter_chapters_insert on public.letter_chapters;
create policy letter_chapters_insert on public.letter_chapters for insert to authenticated with check (public.letters_is_participant() and created_by = auth.uid());
drop policy if exists letter_chapters_update on public.letter_chapters;
create policy letter_chapters_update on public.letter_chapters for update to authenticated
  using (public.letters_is_participant() and created_by = auth.uid()) with check (public.letters_is_participant() and created_by = auth.uid());
drop policy if exists letter_chapters_delete on public.letter_chapters;
create policy letter_chapters_delete on public.letter_chapters for delete to authenticated using (public.letters_is_participant() and created_by = auth.uid());

drop policy if exists letters_select on public.letters;
create policy letters_select on public.letters for select to authenticated using (
  public.letters_is_participant()
  and (author_id = auth.uid() or (status = 'published' and (publish_at is null or publish_at <= now())))
);
drop policy if exists letters_insert on public.letters;
create policy letters_insert on public.letters for insert to authenticated with check (public.letters_is_participant() and author_id = auth.uid());
drop policy if exists letters_update on public.letters;
create policy letters_update on public.letters for update to authenticated
  using (public.letters_is_participant() and author_id = auth.uid()) with check (public.letters_is_participant() and author_id = auth.uid());
drop policy if exists letters_delete on public.letters;
create policy letters_delete on public.letters for delete to authenticated using (public.letters_is_participant() and author_id = auth.uid());

drop policy if exists letter_photos_select on public.letter_photos;
create policy letter_photos_select on public.letter_photos for select to authenticated using (
  public.letters_is_participant() and exists (select 1 from public.letters l where l.id = letter_photos.letter_id)  -- la subconsulta ya pasa por el RLS de letters
);
drop policy if exists letter_photos_insert on public.letter_photos;
create policy letter_photos_insert on public.letter_photos for insert to authenticated with check (
  public.letters_is_participant() and exists (select 1 from public.letters l where l.id = letter_photos.letter_id and l.author_id = auth.uid())
);
drop policy if exists letter_photos_update on public.letter_photos;
create policy letter_photos_update on public.letter_photos for update to authenticated
  using (public.letters_is_participant() and exists (select 1 from public.letters l where l.id = letter_photos.letter_id and l.author_id = auth.uid()))
  with check (public.letters_is_participant() and exists (select 1 from public.letters l where l.id = letter_photos.letter_id and l.author_id = auth.uid()));
drop policy if exists letter_photos_delete on public.letter_photos;
create policy letter_photos_delete on public.letter_photos for delete to authenticated using (
  public.letters_is_participant() and exists (select 1 from public.letters l where l.id = letter_photos.letter_id and l.author_id = auth.uid())
);

drop policy if exists letter_favorites_select on public.letter_favorites;
create policy letter_favorites_select on public.letter_favorites for select to authenticated using (public.letters_is_participant() and user_id = auth.uid());
drop policy if exists letter_favorites_insert on public.letter_favorites;
create policy letter_favorites_insert on public.letter_favorites for insert to authenticated with check (public.letters_is_participant() and user_id = auth.uid());
drop policy if exists letter_favorites_delete on public.letter_favorites;
create policy letter_favorites_delete on public.letter_favorites for delete to authenticated using (public.letters_is_participant() and user_id = auth.uid());

drop policy if exists letter_reads_select on public.letter_reads;
create policy letter_reads_select on public.letter_reads for select to authenticated using (public.letters_is_participant() and user_id = auth.uid());
drop policy if exists letter_reads_insert on public.letter_reads;
create policy letter_reads_insert on public.letter_reads for insert to authenticated with check (public.letters_is_participant() and user_id = auth.uid());
drop policy if exists letter_reads_delete on public.letter_reads;
create policy letter_reads_delete on public.letter_reads for delete to authenticated using (public.letters_is_participant() and user_id = auth.uid());

-- 7. Privilegios de tabla --------------------------------------------------------------------------------------------------
-- Supabase concede por omisión todos los privilegios a anon y authenticated sobre tablas nuevas: aquí se quitan a anon (sin sesión no se ve
-- nada, ni siquiera que la tabla existe) y a authenticated solo se le dan las operaciones que las políticas pueden permitir.
revoke all on public.letter_participants, public.letter_chapters, public.letters, public.letter_photos, public.letter_favorites, public.letter_reads from anon;
grant select on public.letter_participants to authenticated;
grant select, insert, update, delete on public.letter_chapters, public.letters, public.letter_photos to authenticated;
grant select, insert, delete on public.letter_favorites, public.letter_reads to authenticated;

-- 8. El par, la primera vez -----------------------------------------------------------------------------------------------
-- Si letter_participants está vacía y auth.users tiene 1 o 2 usuarios, esos son el par. Si no, se deja VACÍA (nadie lee ni escribe) y hay que
-- rellenarla a mano con el paso 9. NO se ejecuta nada más sobre auth.users.
do $$
declare
  n int;
begin
  if exists (select 1 from public.letter_participants) then
    raise notice 'letter_participants ya tiene % participantes: no se toca.', (select count(*) from public.letter_participants);
    return;
  end if;
  select count(*) into n from auth.users;
  if n between 1 and 2 then
    insert into public.letter_participants (user_id) select id from auth.users on conflict do nothing;
    raise notice 'Par de participantes: se añadieron % usuarios (todos los de auth.users).', n;
  else
    raise notice 'ATENCIÓN: auth.users tiene % filas, así que letter_participants queda VACÍA y nadie podrá leer ni escribir cartas hasta que añadas al par (paso 9).', n;
  end if;
end $$;

-- 9. (Solo si el paso 8 no lo hizo) Añadir al par a mano --------------------------------------------------------------------
--   insert into public.letter_participants (user_id)
--   select id from auth.users where email in ('correo-1@ejemplo.com', 'correo-2@ejemplo.com')
--   on conflict do nothing;

notify pgrst, 'reload schema';

commit;

-- 10. Verificación (solo lectura) -----------------------------------------------------------------------------------------
--   select count(*) as participantes from public.letter_participants;                                 -- debe ser 2
--   select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'letter%' order by 1;   -- todas true
--   select tablename, policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename like 'letter%' order by 1, 2, 3;
--   select grantee, table_name, privilege_type from information_schema.role_table_grants
--    where table_schema = 'public' and table_name like 'letter%' and grantee = 'anon';                                   -- debe dar 0 filas
--   select count(*) as cartas from public.letters;                                                                       -- 0 hasta que se escriba la primera
--   -- Con tu sesión en la aplicación: crear un borrador, comprobar que la otra persona NO lo ve, publicarlo y comprobar que SÍ.
