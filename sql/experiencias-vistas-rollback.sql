-- Reversión de sql/experiencias-vistas.sql (preparada, NO ejecutada). Solo elimina lo que creó esa migración: la tabla experience_views y sus
-- políticas. No toca ninguna otra tabla. Tras ejecutarla, poner REMOTE_VIEWS_ENABLED = false en app/experiences/experience-service.js
-- (el registro vuelve a ser local por dispositivo).
begin;
drop table if exists public.experience_views cascade;
commit;
