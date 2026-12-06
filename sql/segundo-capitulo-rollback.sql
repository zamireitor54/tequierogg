-- ZAMGE 2.0 · SEGUNDO CAPÍTULO — reversión de sql/segundo-capitulo.sql (preparada, NO ejecutada).
-- Borra SOLO la tabla chapter_two_texts (y con ella sus textos cargados y su política). No toca ninguna otra tabla.
-- Los textos fuente siguen en content-drafts/segundo-capitulo/ (no versionada): esta reversión no los afecta.
begin;
drop table if exists public.chapter_two_texts;
commit;
