-- ZAMGE 2.0 · MI PEQUEÑO RINCÓN — papel de autor, lo que cada uno decide compartir, actividad compartida, versiones de los textos y detalles.
--
-- No toca photos, albums, notes, letters, profiles, chapter_two_texts, push_subscriptions, storage ni auth: solo AÑADE tablas y funciones.
-- Los textos originales (603 históricos en content/historico/ y 607 del segundo capítulo en chapter_two_texts) no se modifican nunca: una
-- edición es una REVISIÓN nueva asociada al mismo identificador, y el original sigue siendo la versión base.
--
-- Idempotente y en una sola transacción. Necesita un rol que ignore RLS (el editor SQL de Supabase o `supabase db query --remote`).
-- Después, y aparte (el identificador NO se guarda en el repositorio):
--   insert into public.zamge_roles (user_id, role) values ('<id de la cuenta del autor>', 'author') on conflict do nothing;
--
-- ═══ VISTA PREVIA (solo lectura) ══════════════════════════════════════════════════════════════════════════════════════════════
--   select to_regclass('public.zamge_roles'), to_regclass('public.couple_sharing'), to_regclass('public.shared_activity'),
--          to_regclass('public.content_revisions'), to_regclass('public.love_details');          -- todo NULL = aún no hay nada
--   select count(*) from public.letter_participants;                                              -- 2
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

/* ── 1. Papel de autor ─────────────────────────────────────────────────────────────────────────────────────────────────────── */
-- Quién administra los textos. Ningún cliente puede escribir aquí (solo el editor SQL). Cada cuenta puede leer solo su propia fila.
create table if not exists public.zamge_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('author')),
  created_at timestamptz not null default now()
);
alter table public.zamge_roles enable row level security;
drop policy if exists zamge_roles_select_own on public.zamge_roles;
create policy zamge_roles_select_own on public.zamge_roles for select to authenticated using (user_id = auth.uid());
revoke all on public.zamge_roles from anon, authenticated;
grant select on public.zamge_roles to authenticated;

create or replace function public.zamge_is_author() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.letters_is_participant()
     and exists (select 1 from public.zamge_roles r where r.user_id = auth.uid() and r.role = 'author')
$$;
revoke all on function public.zamge_is_author() from public, anon;
grant execute on function public.zamge_is_author() to authenticated;

-- La otra persona del par (null si quien pregunta no es del par).
create or replace function public.zamge_partner() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select p.user_id from public.letter_participants p
   where public.letters_is_participant() and p.user_id <> auth.uid()
   order by p.added_at limit 1
$$;
revoke all on function public.zamge_partner() from public, anon;
grant execute on function public.zamge_partner() to authenticated;

/* ── 2. Lo que cada uno decide compartir (todo apagado por omisión) ─────────────────────────────────────────────────────────── */
create table if not exists public.couple_sharing (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  share_reads boolean not null default false,        -- qué mensajes confirmé como leídos
  share_read_times boolean not null default false,   -- con su hora (si no, solo el día)
  share_opens boolean not null default false,        -- qué abrí y cuántas veces
  share_visits boolean not null default false,       -- qué días entré (una vez por día)
  share_experiences boolean not null default false,  -- avance de las experiencias (la carta narrada)
  share_favorites boolean not null default false,    -- favoritos
  share_reactions boolean not null default false,    -- reacciones a los mensajes
  receive_details boolean not null default true,     -- recibir los detalles (abracitos…) también como aviso en el teléfono
  updated_at timestamptz not null default now()
);
alter table public.couple_sharing enable row level security;
-- Transparencia: las dos personas ven las opciones de las dos. Cada una cambia solo las suyas.
drop policy if exists couple_sharing_select on public.couple_sharing;
create policy couple_sharing_select on public.couple_sharing for select to authenticated using (public.letters_is_participant());
drop policy if exists couple_sharing_insert on public.couple_sharing;
create policy couple_sharing_insert on public.couple_sharing for insert to authenticated with check (public.letters_is_participant() and user_id = auth.uid());
drop policy if exists couple_sharing_update on public.couple_sharing;
create policy couple_sharing_update on public.couple_sharing for update to authenticated
  using (public.letters_is_participant() and user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.couple_sharing from anon, authenticated;
grant select, insert, update on public.couple_sharing to authenticated;

/* ── 3. Actividad compartida ───────────────────────────────────────────────────────────────────────────────────────────────── */
-- Solo se escribe cuando su opción está ENCENDIDA (lo comprueba la política) y nunca guarda texto de notas, ubicación ni nada de fuera de ZAMGE:
-- un tipo, el identificador del mensaje o experiencia y unos pocos números. Los estados privados (letter_reads, letter_favorites, avance de la
-- carta) siguen aparte. La otra persona la lee solo con rincon_partner_activity(), que aplica las opciones de HOY: apagar una opción oculta
-- también lo anterior. Cada cual puede ver y borrar lo suyo.
create table if not exists public.shared_activity (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('open', 'read', 'favorite', 'reaction', 'visit', 'experience')),
  ref text not null check (ref ~ '^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$'),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) < 1500),
  occurred_at timestamptz not null default now()
);
create index if not exists shared_activity_user_kind on public.shared_activity (user_id, kind, occurred_at desc);

create or replace function public.sharing_allows(uid uuid, what text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select case what
                            when 'open' then s.share_opens when 'read' then s.share_reads when 'favorite' then s.share_favorites
                            when 'reaction' then s.share_reactions when 'visit' then s.share_visits when 'experience' then s.share_experiences
                            else false end
                     from public.couple_sharing s where s.user_id = uid), false)
$$;
revoke all on function public.sharing_allows(uuid, text) from public, anon;
grant execute on function public.sharing_allows(uuid, text) to authenticated;

alter table public.shared_activity enable row level security;
drop policy if exists shared_activity_select_own on public.shared_activity;
create policy shared_activity_select_own on public.shared_activity for select to authenticated using (public.letters_is_participant() and user_id = auth.uid());
drop policy if exists shared_activity_insert_own on public.shared_activity;
create policy shared_activity_insert_own on public.shared_activity for insert to authenticated
  with check (public.letters_is_participant() and user_id = auth.uid() and occurred_at > now() - interval '5 minutes' and occurred_at < now() + interval '5 minutes'
              and public.sharing_allows(auth.uid(), kind));
drop policy if exists shared_activity_delete_own on public.shared_activity;
create policy shared_activity_delete_own on public.shared_activity for delete to authenticated using (public.letters_is_participant() and user_id = auth.uid());
revoke all on public.shared_activity from anon, authenticated;
grant select, insert, delete on public.shared_activity to authenticated;

-- Lo que la OTRA persona comparte hoy contigo. La hora solo si comparte la hora; si no, el día (Bogotá).
create or replace function public.rincon_partner_activity(since timestamptz default now() - interval '400 days')
returns table (kind text, ref text, detail jsonb, day date, occurred_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select a.kind, a.ref, a.detail, (a.occurred_at at time zone 'America/Bogota')::date,
         case when s.share_read_times then a.occurred_at else null end
    from public.shared_activity a
    join public.couple_sharing s on s.user_id = a.user_id
   where public.letters_is_participant()
     and a.user_id = public.zamge_partner()
     and a.occurred_at >= since
     and public.sharing_allows(a.user_id, a.kind)
   order by a.occurred_at desc
   limit 5000
$$;
revoke all on function public.rincon_partner_activity(timestamptz) from public, anon;
grant execute on function public.rincon_partner_activity(timestamptz) to authenticated;

/* ── 4. Versiones de los textos ────────────────────────────────────────────────────────────────────────────────────────────── */
-- Cada edición es una fila nueva (las publicadas no se reescriben). El texto vigente de un identificador es su revisión publicada más reciente
-- cuya hora ya llegó; sin revisiones, el original. Contenido nuevo (dedicatorias, notitas, razones…): is_new = true con un identificador nuevo.
create table if not exists public.content_revisions (
  id uuid primary key default gen_random_uuid(),
  content_id text not null check (content_id ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  collection text not null check (collection in ('chapter-one', 'chapter-two', 'months', 'love-notes', 'hugs', 'reasons', 'birthday', 'new-letters')),
  date_key date,
  title text check (title is null or char_length(title) <= 160),
  body text not null check (char_length(btrim(body)) between 1 and 20000),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  publish_at timestamptz,                                   -- null: en cuanto se publica; futura: programada
  notify text not null default 'silent' check (notify in ('silent', 'push', 'surprise')),
  is_new boolean not null default false,
  restored_from uuid references public.content_revisions (id),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  published_at timestamptz,                                 -- cuándo se publicó (la hora de la fila publicada no cambia)
  pushed_at timestamptz                                     -- cuándo se avisó (lo escribe el servidor)
);
create index if not exists content_revisions_by_id on public.content_revisions (content_id, created_at desc);
create index if not exists content_revisions_by_date on public.content_revisions (date_key);

alter table public.content_revisions enable row level security;
-- El autor ve y escribe todo. La otra persona NO lee la tabla: recibe solo lo vigente con content_effective() (nada de borradores ni de
-- lo programado antes de su hora: una sorpresa no se adelanta).
drop policy if exists content_revisions_author_select on public.content_revisions;
create policy content_revisions_author_select on public.content_revisions for select to authenticated using (public.zamge_is_author());
drop policy if exists content_revisions_author_insert on public.content_revisions;
create policy content_revisions_author_insert on public.content_revisions for insert to authenticated
  with check (public.zamge_is_author() and created_by = auth.uid() and pushed_at is null);
-- Solo un BORRADOR se puede cambiar (o publicar). Lo publicado queda como está: para cambiarlo se escribe otra revisión.
drop policy if exists content_revisions_author_update on public.content_revisions;
create policy content_revisions_author_update on public.content_revisions for update to authenticated
  using (public.zamge_is_author() and status = 'draft') with check (public.zamge_is_author() and created_by = auth.uid() and pushed_at is null);
drop policy if exists content_revisions_author_delete on public.content_revisions;
create policy content_revisions_author_delete on public.content_revisions for delete to authenticated using (public.zamge_is_author() and status = 'draft');
revoke all on public.content_revisions from anon, authenticated;
grant select, insert, delete on public.content_revisions to authenticated;
grant update (title, body, date_key, status, publish_at, notify, collection) on public.content_revisions to authenticated;

-- Al publicar se anota la hora (no se puede falsear desde el cliente).
create or replace function public.content_revisions_stamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then new.published_at := now(); end if;
  if tg_op = 'INSERT' then new.created_at := now(); end if;
  return new;
end $$;
drop trigger if exists content_revisions_stamp on public.content_revisions;
create trigger content_revisions_stamp before insert or update on public.content_revisions for each row execute function public.content_revisions_stamp();

-- Lo vigente para las dos personas: la última revisión publicada (o retirada) cuya hora ya llegó, por identificador.
-- Quien no es el autor no recibe el texto de lo que cae en un día de Bogotá que aún no llega: de un original movido allí solo sabe la fecha
-- (cuerpo vacío, para que deje de verse en su día antiguo) y de un texto nuevo de ese día, nada (las sorpresas no se adelantan).
create or replace function public.content_effective()
returns table (content_id text, collection text, date_key date, title text, body text, status text, is_new boolean, revision_id uuid, effective_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with v as (
    select distinct on (r.content_id) r.content_id, r.collection, r.date_key, r.title, r.body, r.status, r.is_new, r.id,
           coalesce(r.publish_at, r.published_at, r.created_at) as eff
      from public.content_revisions r
     where public.letters_is_participant()
       and r.status in ('published', 'archived')
       and coalesce(r.publish_at, r.published_at, r.created_at) <= now()
     order by r.content_id, coalesce(r.publish_at, r.published_at, r.created_at) desc, r.created_at desc
  ), w as (
    select v.*, (not public.zamge_is_author() and v.date_key is not null
                 and v.date_key > (now() at time zone 'America/Bogota')::date) as hide
      from v
  )
  select w.content_id, w.collection, w.date_key, case when w.hide then null else w.title end, case when w.hide then '' else w.body end,
         w.status, w.is_new, w.id, w.eff
    from w
   where not (w.hide and w.is_new)
$$;
revoke all on function public.content_effective() from public, anon;
grant execute on function public.content_effective() to authenticated;

-- Varias revisiones en UNA transacción (intercambiar dos fechas, mover varias). Todo o nada. Solo el autor.
create or replace function public.content_publish_batch(items jsonb) returns setof uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare it jsonb; new_id uuid;
begin
  if not public.zamge_is_author() then raise exception 'solo el autor' using errcode = '42501'; end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 20 then raise exception 'lote no válido'; end if;
  for it in select * from jsonb_array_elements(items) loop
    insert into public.content_revisions (content_id, collection, date_key, title, body, status, publish_at, notify, is_new, restored_from)
    values (it->>'content_id', it->>'collection', nullif(it->>'date_key', '')::date, nullif(it->>'title', ''), it->>'body',
            coalesce(it->>'status', 'published'), nullif(it->>'publish_at', '')::timestamptz, coalesce(it->>'notify', 'silent'),
            coalesce((it->>'is_new')::boolean, false), nullif(it->>'restored_from', '')::uuid)
    returning id into new_id;
    return next new_id;
  end loop;
end $$;
revoke all on function public.content_publish_batch(jsonb) from public, anon;
grant execute on function public.content_publish_batch(jsonb) to authenticated;

/* ── 5. Detalles (abracitos, besitos…) ─────────────────────────────────────────────────────────────────────────────────────── */
-- Los envía el SERVIDOR (/api/detalles) tras validar la sesión: elige el destinatario (la otra cuenta), aplica la frecuencia y avisa al teléfono si
-- quien lo recibe lo permite. Cada persona ve los que envió y los que recibió y solo puede marcar como visto lo que recibió.
create table if not exists public.love_details (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('abracito', 'besito', 'pensando', 'extrano', 'buenas-noches', 'buenos-dias', 'cartita', 'sorpresa')),
  note text check (note is null or char_length(note) <= 280),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  pushed_at timestamptz,
  check (from_user <> to_user)
);
create index if not exists love_details_to on public.love_details (to_user, created_at desc);
create index if not exists love_details_from on public.love_details (from_user, created_at desc);

-- Frecuencia: como mucho 6 detalles cada 10 minutos y el mismo detalle no más de una vez por minuto (también si alguien llama a la base directo).
create or replace function public.love_details_rate() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if (select count(*) from public.love_details d where d.from_user = new.from_user and d.created_at > now() - interval '10 minutes') >= 6 then
    raise exception 'demasiados detalles seguidos' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.love_details d where d.from_user = new.from_user and d.kind = new.kind and d.created_at > now() - interval '1 minute') then
    raise exception 'ese detalle ya va en camino' using errcode = 'P0001';
  end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists love_details_rate on public.love_details;
create trigger love_details_rate before insert on public.love_details for each row execute function public.love_details_rate();

alter table public.love_details enable row level security;
drop policy if exists love_details_select on public.love_details;
create policy love_details_select on public.love_details for select to authenticated
  using (public.letters_is_participant() and (from_user = auth.uid() or to_user = auth.uid()));
drop policy if exists love_details_seen on public.love_details;
create policy love_details_seen on public.love_details for update to authenticated
  using (public.letters_is_participant() and to_user = auth.uid()) with check (to_user = auth.uid());
revoke all on public.love_details from anon, authenticated;
grant select on public.love_details to authenticated;
grant update (seen_at) on public.love_details to authenticated;

/* ── 6. Nuestro espacio digital (solo el servidor) ─────────────────────────────────────────────────────────────────────────── */
-- Cifras reales leídas de la propia base: archivos y bytes por cajón y carpeta, tamaño de PostgreSQL y recuentos. Solo la ejecuta el servidor
-- (service_role) después de comprobar que quien pregunta es el autor. No devuelve nombres de archivos ni contenido.
create or replace function public.rincon_storage_usage() returns jsonb
language sql stable security definer set search_path = public, storage, pg_temp as $$
  select jsonb_build_object(
    'buckets', coalesce((select jsonb_agg(jsonb_build_object('bucket', b.id, 'public', b.public, 'files', coalesce(o.files, 0), 'bytes', coalesce(o.bytes, 0)) order by b.id)
                           from storage.buckets b
                           left join (select bucket_id, count(*) files, sum(coalesce((metadata->>'size')::bigint, 0)) bytes from storage.objects group by bucket_id) o on o.bucket_id = b.id), '[]'::jsonb),
    'folders', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket_id, 'folder', folder, 'files', files, 'bytes', bytes) order by bucket_id, folder)
                           from (select bucket_id, split_part(name, '/', 1) folder, count(*) files, sum(coalesce((metadata->>'size')::bigint, 0)) bytes
                                   from storage.objects group by 1, 2) f), '[]'::jsonb),
    -- Por tipo de archivo (solo la extensión: ni nombres ni rutas).
    'types', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket_id, 'ext', ext, 'files', files, 'bytes', bytes) order by bucket_id, bytes desc)
                         from (select bucket_id, coalesce(lower(substring(name from '\.([A-Za-z0-9]{1,8})$')), 'otro') ext, count(*) files,
                                      sum(coalesce((metadata->>'size')::bigint, 0)) bytes
                                 from storage.objects group by 1, 2) t), '[]'::jsonb),
    'database_bytes', pg_database_size(current_database()),
    'counts', jsonb_build_object(
      'photos', (select count(*) from public.photos),
      'albums', (select count(*) from public.albums),
      'notes', (select count(*) from public.notes),
      'chapter_two_texts', (select count(*) from public.chapter_two_texts),
      'content_revisions', (select count(*) from public.content_revisions),
      'love_details', (select count(*) from public.love_details)
    ),
    'measured_at', now()
  )
$$;
revoke all on function public.rincon_storage_usage() from public, anon, authenticated;
grant execute on function public.rincon_storage_usage() to service_role;

/* ── 7. El autor lee también los textos futuros del segundo capítulo (para editarlos). Ella sigue viendo solo lo que ya llegó. ── */
drop policy if exists chapter_two_texts_select_author on public.chapter_two_texts;
create policy chapter_two_texts_select_author on public.chapter_two_texts for select to authenticated using (public.zamge_is_author());

/* ── 8. Sin sesión, nada; solo el par (igual que privacidad-par.sql para las tablas nuevas) ────────────────────────────────── */
do $$
declare t text;
begin
  foreach t in array array['zamge_roles', 'couple_sharing', 'shared_activity', 'content_revisions', 'love_details'] loop
    execute format('drop policy if exists zg_sin_anon on public.%I', t);
    execute format('create policy zg_sin_anon on public.%I as restrictive for all to anon using (false) with check (false)', t);
    execute format('drop policy if exists zg_solo_par on public.%I', t);
    execute format('create policy zg_solo_par on public.%I as restrictive for all to authenticated using (public.letters_is_participant()) with check (public.letters_is_participant())', t);
  end loop;
end $$;

commit;

-- ═══ VERIFICACIÓN (solo lectura) ═══════════════════════════════════════════════════════════════════════════════════════════════
--   select tablename, count(*) from pg_policies where schemaname = 'public'
--    and tablename in ('zamge_roles','couple_sharing','shared_activity','content_revisions','love_details') group by 1 order by 1;
--   select relname, relrowsecurity from pg_class where relname in ('zamge_roles','couple_sharing','shared_activity','content_revisions','love_details');
--   select count(*) from public.zamge_roles;                                                    -- 1 (después del insert aparte)
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
