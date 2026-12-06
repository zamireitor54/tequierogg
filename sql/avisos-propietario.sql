-- ZAMGE 2.0 · AVISOS CON DUEÑO — cada suscripción push pertenece a una de vuestras dos cuentas (preparada, NO ejecutada).
--
-- Hoy la tabla no dice de quién es cada suscripción. El servidor nuevo (server/http/push-routes.js) exige sesión y solo deja tocar las
-- suscripciones propias; una fila SIN dueño no se puede leer desde la aplicación ni recibe avisos. Por eso, en cuanto se ejecute, hay que
-- asignar el dueño a las filas de vuestros dos teléfonos (paso B) ANTES de publicar el servidor nuevo: así el servicio no se interrumpe.
--
-- Además cierra la tabla a las claves del navegador (anon y authenticated): solo el servidor, con la clave de servicio, la lee y la escribe.
-- No borra ni cambia ninguna suscripción. No toca ninguna otra tabla. Idempotente, en una sola transacción. El servidor ANTERIOR sigue
-- funcionando con la columna nueva (la ignora), siempre que use la clave de servicio: compruébalo en la vista previa.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE) ═══════════════════════════════════════════════════════════════════════════
--   select count(*) as filas, count(*) filter (where is_active) as activas from public.push_subscriptions;
--   select column_name from information_schema.columns where table_schema = 'public' and table_name = 'push_subscriptions' order by 1;
--   select relrowsecurity from pg_class where oid = 'public.push_subscriptions'::regclass;
--   select policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename = 'push_subscriptions';
--   select grantee, string_agg(privilege_type, ', ') from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'push_subscriptions' group by 1;
--   -- En el proveedor del servidor: SUPABASE_SERVICE_ROLE_KEY debe ser la clave de SERVICIO (secreta), no la pública. Si fuera la
--   -- pública, cámbiala y comprueba que los avisos siguen llegando ANTES de ejecutar esto.
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

do $$ begin
  if to_regclass('public.push_subscriptions') is null then
    raise exception 'No existe public.push_subscriptions (sql/push_subscriptions.sql).';
  end if;
end $$;

-- set null: si alguna vez desapareciera una cuenta, la fila se conserva (y deja de recibir avisos).
alter table public.push_subscriptions add column if not exists user_id uuid references auth.users (id) on delete set null;
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

notify pgrst, 'reload schema';

commit;

-- ═══ PASO B · Dueño de vuestros dos teléfonos (a mano, mirando la tabla; no pegues las direcciones en ningún otro sitio) ══════
--   select id, email from auth.users;                                                    -- vuestros dos «User UID»
--   select endpoint, user_agent, is_active, created_at, last_sent_at from public.push_subscriptions order by last_sent_at desc nulls last;
--   -- Identifica cada teléfono por el sistema (user_agent) y la fecha del último aviso. Después, una orden por teléfono:
--   --   update public.push_subscriptions set user_id = '<UID>' where endpoint = '<endpoint de ese teléfono>';
--   -- Las filas viejas que no sean de ningún teléfono actual se dejan sin dueño: no reciben nada y no hay que borrarlas.
--
-- ═══ VERIFICACIÓN (solo lectura) ═════════════════════════════════════════════════════════════════════════════════════════════
--   select u.email, count(*) from public.push_subscriptions p join auth.users u on u.id = p.user_id where p.is_active group by 1;  -- las dos personas
--   select relrowsecurity from pg_class where oid = 'public.push_subscriptions'::regclass;                                          -- true
--   select count(*) from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'push_subscriptions' and grantee in ('anon', 'authenticated');                   -- 0
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
