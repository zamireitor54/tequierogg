-- Reversión de sql/voz-privada.sql (preparada, NO ejecutada). Solo retira la política de lectura: la aplicación deja de poder leer el
-- cajón. NO borra el cajón ni sus archivos (son irreemplazables): si de verdad quieres vaciarlo, hazlo a mano desde el panel, después de
-- comprobar que conservas los originales.
begin;
drop policy if exists zamge_voz_leer_par on storage.objects;
commit;
