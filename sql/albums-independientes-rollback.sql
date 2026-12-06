-- ZAMGE 2.0 · Misión 03.1 · ÁLBUMES INDEPENDIENTES — VUELTA ATRÁS (preparada, NO ejecutada). Complementa sql/albums-independientes.sql.
--
-- Deja la base de datos en el modelo anterior: photos.album vuelve a ser nombre y agrupación. La aplicación detecta el modo sola: sin la
-- tabla albums trabaja en modo antiguo (igual que antes de la migración) y con las columnas nuevas todavía presentes también.
--
--   · R1 (sin pérdida) copia a `album` lo que solo existía en el modelo nuevo: recuerdos creados o renombrados después de migrar (la
--     aplicación ya no escribía `album`). No pisa jamás un `album` que ya tenga texto.
--   · R2 elimina la tabla albums (los recuerdos NO se borran: solo pierden su álbum). SE PIERDEN las descripciones y portadas de álbumes y
--     los álbumes vacíos, que en el modelo antiguo no existen.
--   · R3 (COMENTADO a propósito) elimina las columnas title y album_id. Se PIERDEN los nombres individuales editados después de migrar.
--     No hace falta ejecutarlo para volver al modo antiguo; déjalo comentado salvo que de verdad quieras quitar las columnas.
--   Haz un respaldo antes (docs/albums-migracion.md). Es idempotente.

begin;

-- R1. Conservar en `album` lo que solo existe en el modelo nuevo ----------------------------------------------------------
do $$
declare
  has_title boolean;
  has_album_id boolean;
  has_albums boolean;
  n int := 0;
begin
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'photos' and column_name = 'title') into has_title;
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'photos' and column_name = 'album_id') into has_album_id;
  select to_regclass('public.albums') is not null into has_albums;

  if has_title and has_album_id and has_albums then
    -- Recuerdo dentro de un álbum → el nombre del álbum (lo que hacía el modelo antiguo); sin álbum → su nombre propio.
    update public.photos p
       set album = coalesce(nullif(btrim(a.name), ''), nullif(btrim(p.title), ''))
      from public.photos q
      left join public.albums a on a.id = q.album_id
     where q.id = p.id
       and nullif(btrim(p.album), '') is null
       and coalesce(nullif(btrim(a.name), ''), nullif(btrim(p.title), '')) is not null;
    get diagnostics n = row_count;
  elsif has_title then
    update public.photos set album = nullif(btrim(title), '') where nullif(btrim(album), '') is null and nullif(btrim(title), '') is not null;
    get diagnostics n = row_count;
  end if;
  raise notice 'R1: % recuerdos recuperaron su texto en photos.album.', n;
end $$;

-- R2. Eliminar la tabla albums ---------------------------------------------------------------------------------------------
-- cascade quita sus políticas, su disparador y las claves foráneas photos_album_id_fkey y albums_cover_photo_id_fkey; no borra ningún recuerdo.
drop table if exists public.albums cascade;
drop function if exists public.albums_touch_updated_at();

-- R3. (OPCIONAL, destructivo) Eliminar las columnas nuevas de photos ------------------------------------------------------
--   drop index if exists public.photos_album_id_idx;
--   alter table public.photos drop column if exists album_id;
--   alter table public.photos drop column if exists title;

commit;

-- Verificación (solo lectura):
--   select to_regclass('public.albums');                               -- debe dar NULL
--   select count(*) from public.photos where nullif(btrim(album), '') is not null;   -- igual o mayor que antes de migrar
