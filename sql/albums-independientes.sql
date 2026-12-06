-- ZAMGE 2.0 · Misión 03.1 · ÁLBUMES INDEPENDIENTES — MIGRACIÓN (preparada, NO ejecutada).
--
-- Separa el NOMBRE de cada recuerdo (photos.title) del ÁLBUM (tabla albums + photos.album_id; una foto pertenece a UN álbum o a ninguno).
-- Hoy photos.album es las dos cosas a la vez. Esta migración NO la toca: queda congelada como respaldo histórico.
--
-- Léelo ENTERO y sigue docs/albums-migracion.md ANTES de ejecutarlo (respaldo, vista previa, orden, verificación y plan de vuelta atrás).
--   · Es idempotente: se puede ejecutar más de una vez (las tablas, columnas, índices y políticas se crean solo si faltan).
--   · El relleno de datos (paso 7) corre UNA sola vez: si la tabla albums ya tiene filas, se omite (así no se vuelve a asignar un
--     recuerdo que alguien sacó de su álbum a propósito).
--   · Tiene que correr con un rol que ignore RLS (el editor SQL de Supabase lo hace). No toca storage ni auth.
--   · Antes del paso 7 elige la variante del nombre (A recomendada, B opcional) y min_members.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE antes de la migración) ═════════════════════════════════════════════════════
--   select translate(lower(btrim(regexp_replace(album, '\s+', ' ', 'g'))), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun') as clave,
--          min(btrim(album)) as ejemplo, count(*) as recuerdos
--     from public.photos
--    where nullif(btrim(album), '') is not null
--    group by 1 order by 3 desc, 1;
--   -- Cada fila con recuerdos >= min_members se convertirá en un álbum. Las que tienen 1 recuerdo suelen ser nombres propios de una
--   -- sola foto: con min_members = 2 quedan solo como nombre (title) y no como álbum.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

-- 1. Tabla de álbumes ---------------------------------------------------------------------------------------------------
-- cover_photo_id se añade en el paso 4 con el MISMO tipo que photos.id (no se puede comprobar desde el repositorio).
create table if not exists public.albums (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint albums_name_length check (char_length(btrim(name)) between 1 and 80),
  constraint albums_description_length check (description is null or char_length(description) <= 500)
);

-- 2. Nombre único sin distinguir mayúsculas ni espacios en los extremos. La interfaz es más estricta (también ignora acentos y espacios
--    repetidos) y avisa antes; esto es la red de seguridad cuando dos dispositivos crean el mismo álbum a la vez (error 23505 → 409).
create unique index if not exists albums_name_unique_idx on public.albums (lower(btrim(name)));

-- 3. updated_at siempre al día (la interfaz también lo envía, pero así no depende de ella) -----------------------------------
create or replace function public.albums_touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists albums_touch_updated_at on public.albums;
create trigger albums_touch_updated_at before update on public.albums
  for each row execute function public.albums_touch_updated_at();

-- 4. Columnas nuevas de photos y portada del álbum ------------------------------------------------------------------------
alter table public.photos add column if not exists title text;
alter table public.photos add column if not exists album_id uuid;

do $$
begin
  -- Borrar un álbum NO borra recuerdos: solo les quita el álbum (on delete set null).
  if not exists (select 1 from pg_constraint where conname = 'photos_album_id_fkey' and conrelid = 'public.photos'::regclass) then
    alter table public.photos add constraint photos_album_id_fkey foreign key (album_id) references public.albums (id) on delete set null;
  end if;
end $$;

create index if not exists photos_album_id_idx on public.photos (album_id) where album_id is not null;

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
  if not exists (select 1 from pg_attribute where attrelid = 'public.albums'::regclass and attname = 'cover_photo_id' and not attisdropped) then
    execute format('alter table public.albums add column cover_photo_id %s', id_type);
  end if;
  -- Si la foto elegida como portada se elimina, el álbum queda sin portada elegida (la interfaz usa la más reciente).
  if not exists (select 1 from pg_constraint where conname = 'albums_cover_photo_id_fkey' and conrelid = 'public.albums'::regclass) then
    alter table public.albums add constraint albums_cover_photo_id_fkey foreign key (cover_photo_id) references public.photos (id) on delete set null;
  end if;
end $$;

-- 5. Permisos (RLS) -------------------------------------------------------------------------------------------------------
-- PROPUESTA igual de abierta que la lectura/escritura de photos en esta app de dos personas: leer, cualquiera; crear, renombrar y
-- eliminar álbumes, solo con sesión. REVÍSALA contra las políticas reales de photos (no están en el repositorio) antes de ejecutar.
alter table public.albums enable row level security;

drop policy if exists albums_select_all on public.albums;
create policy albums_select_all on public.albums for select using (true);

drop policy if exists albums_insert_authenticated on public.albums;
create policy albums_insert_authenticated on public.albums for insert to authenticated with check (auth.uid() is not null);

drop policy if exists albums_update_authenticated on public.albums;
create policy albums_update_authenticated on public.albums for update to authenticated using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists albums_delete_authenticated on public.albums;
create policy albums_delete_authenticated on public.albums for delete to authenticated using (auth.uid() is not null);

grant select on public.albums to anon, authenticated;
grant insert, update, delete on public.albums to authenticated;

-- 6. (Nada que hacer con photos.album) ------------------------------------------------------------------------------------
-- La columna histórica `album` NO se modifica ni se elimina: es el respaldo y lo que usa el cliente antiguo hasta que se actualice.
-- Desde esta migración la aplicación ya no la escribe (decisión: congelarla, no espejarla; ver docs/albums-migracion.md §3).

-- 7. Relleno inicial, UNA sola vez ---------------------------------------------------------------------------------------
-- Convierte los nombres históricos de photos.album en álbumes reales y conserva el nombre de cada recuerdo en title.
--   min_members : un nombre histórico se vuelve álbum solo si lo comparten al menos tantos recuerdos (por omisión 1: la lista de
--                 álbumes queda igual que hoy; con 2, los nombres de una sola foto quedan solo como nombre del recuerdo).
--   Agrupa sin distinguir mayúsculas, acentos ni espacios repetidos (igual que la interfaz); el nombre del álbum es la grafía más usada
--   (en empate, la más antigua). Los recuerdos con álbum_id ya asignado no se tocan.
do $backfill$
declare
  min_members constant int := 1;   -- ← AJUSTA tras la vista previa
  made int := 0;
  assigned int := 0;
  titled int := 0;
begin
  if exists (select 1 from public.albums) then
    raise notice 'Relleno omitido: public.albums ya tiene filas (el relleno corre una sola vez).';
    return;
  end if;

  create temporary table _albums_groups on commit drop as
  with src as (
    select p.id,
           btrim(regexp_replace(p.album, '\s+', ' ', 'g')) as spelling,
           translate(lower(btrim(regexp_replace(p.album, '\s+', ' ', 'g'))), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun') as k,
           p.created_at
      from public.photos p
     where nullif(btrim(p.album), '') is not null and p.album_id is null
  ), spell as (
    select k, spelling, count(*) as n, min(created_at) as oldest from src group by k, spelling
  ), pick as (
    select distinct on (k) k, spelling from spell order by k, n desc, oldest asc nulls last, spelling
  ), size as (
    select k, count(*) as members from src group by k
  )
  select pick.k, left(pick.spelling, 80) as name, size.members
    from pick join size using (k)
   where size.members >= min_members;

  insert into public.albums (name, created_by)
  select g.name, null from _albums_groups g
  on conflict (lower(btrim(name))) do nothing;
  get diagnostics made = row_count;

  update public.photos p
     set album_id = a.id
    from _albums_groups g
    join public.albums a on lower(btrim(a.name)) = lower(btrim(g.name))
   where p.album_id is null
     and nullif(btrim(p.album), '') is not null
     and translate(lower(btrim(regexp_replace(p.album, '\s+', ' ', 'g'))), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun') = g.k;
  get diagnostics assigned = row_count;

  -- VARIANTE A (recomendada): cada recuerdo conserva como nombre lo que antes se veía como su «álbum». Nada se pierde; luego se
  -- renombra uno a uno. (Los que ya tengan title no se tocan.)
  update public.photos
     set title = left(btrim(regexp_replace(album, '\s+', ' ', 'g')), 160)
   where title is null and nullif(btrim(album), '') is not null;
  get diagnostics titled = row_count;

  -- VARIANTE B (alternativa): dejar title en NULL. Los recuerdos metidos en un álbum aparecen sin nombre hasta que se les ponga uno
  -- (los que no están en ningún álbum siguen mostrando su texto histórico). Para usarla, comenta el UPDATE de la variante A.

  raise notice 'Relleno: % álbumes creados, % recuerdos asignados a un álbum, % recuerdos con nombre copiado a title.', made, assigned, titled;
end
$backfill$;

commit;

-- 8. Verificación (solo lectura) ------------------------------------------------------------------------------------------
--   select count(*) as albumes from public.albums;
--   select a.name, count(p.id) as recuerdos from public.albums a left join public.photos p on p.album_id = a.id group by a.id, a.name order by 2 desc, 1;
--   select count(*) as sin_album from public.photos where album_id is null;
--   select count(*) as sin_nombre from public.photos where nullif(btrim(title), '') is null;
--   select count(*) as album_intacto from public.photos where nullif(btrim(album), '') is not null;   -- debe ser igual que antes de migrar
