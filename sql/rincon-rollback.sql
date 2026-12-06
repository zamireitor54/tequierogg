-- ZAMGE 2.0 · VUELTA ATRÁS de rincon.sql.
--
-- ¡OJO! Borra lo que se haya creado DESDE el rincón: versiones de los textos (las ediciones y los textos nuevos), detalles enviados, actividad
-- compartida y preferencias. Los originales (content/historico/ y chapter_two_texts) no se tocan. Antes, respáldalo:
--   select * from public.content_revisions;  select * from public.love_details;  select * from public.couple_sharing;
-- No toca nada más de la base.

begin;
drop policy if exists chapter_two_texts_select_author on public.chapter_two_texts;
drop function if exists public.rincon_storage_usage();
drop function if exists public.content_publish_batch(jsonb);
drop function if exists public.content_effective();
drop function if exists public.rincon_partner_activity(timestamptz);
drop table if exists public.love_details;
drop function if exists public.love_details_rate();
drop table if exists public.content_revisions;
drop function if exists public.content_revisions_stamp();
drop table if exists public.shared_activity;
drop function if exists public.sharing_allows(uuid, text);
drop table if exists public.couple_sharing;
drop function if exists public.zamge_partner();
drop function if exists public.zamge_is_author();
drop table if exists public.zamge_roles;
commit;
