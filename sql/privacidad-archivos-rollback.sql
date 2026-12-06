-- Vuelta atrás de sql/privacidad-archivos.sql (preparada, NO ejecutada): retira sus tres políticas. No borra el cajón `contenido` ni
-- ningún archivo (si lo quieres quitar, hazlo a mano desde el panel, cuando ya no tenga nada que necesites).
begin;
drop policy if exists zg_cajones_sin_anon on storage.objects;
drop policy if exists zg_cajones_solo_par on storage.objects;
drop policy if exists zg_contenido_leer_par on storage.objects;
commit;
