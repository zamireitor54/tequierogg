-- Vuelta atrás de sql/avisos-propietario.sql: quita la columna de dueño. NO devuelve permisos a las claves del navegador ni apaga RLS:
-- volver a dejar la tabla abierta no es una forma de recuperar el servicio (el servidor usa la clave de servicio y no los necesita).
-- Normalmente no hace falta: el servidor anterior ignora la columna. No borra ninguna suscripción; sí se pierde la asignación de dueños.

begin;

drop index if exists public.push_subscriptions_user_idx;
alter table public.push_subscriptions drop column if exists user_id;

notify pgrst, 'reload schema';

commit;

-- Verificación: select count(*) from public.push_subscriptions;   -- el mismo número que antes
