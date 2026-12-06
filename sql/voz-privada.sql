-- ZAMGE 2.0 · VOZ PRIVADA — cajón privado de Storage para la sorpresa narrada (preparada, NO ejecutada). Ver docs/audio-privado.md.
--
-- Crea el cajón `voz` NO público y una única política: solo las dos personas del par (public.letter_participants, de sql/cartas-nuevas.sql)
-- con sesión iniciada pueden LEER. Nadie sube, cambia ni borra desde la aplicación: la carga se hace a mano desde el panel de Supabase.
-- No toca photos, albums, notes, letters, profiles, auth ni los cajones existentes. Idempotente, en una sola transacción.
--
-- REQUISITO: haber ejecutado antes sql/cartas-nuevas.sql y comprobado que letter_participants tiene exactamente vuestros dos usuarios.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE) ═══════════════════════════════════════════════════════════════════════════
--   select to_regprocedure('public.letters_is_participant()') as par_definido;        -- NO debe ser NULL
--   select count(*) from public.letter_participants;                                    -- 2
--   select id, public from storage.buckets where id = 'voz';                            -- ninguna fila (si existe, revisa que public = false)
--   select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects';  -- revisa que ninguna política general abra el cajón nuevo
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

do $$ begin
  if to_regprocedure('public.letters_is_participant()') is null then
    raise exception 'Ejecuta antes sql/cartas-nuevas.sql: allí se define quiénes sois.';
  end if;
end $$;

insert into storage.buckets (id, name, public) values ('voz', 'voz', false) on conflict (id) do nothing;

do $$ begin
  if (select public from storage.buckets where id = 'voz') then
    raise exception 'El cajón «voz» existe y es PÚBLICO: no sigas; revísalo a mano.';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'zamge_voz_leer_par') then
    create policy zamge_voz_leer_par on storage.objects for select to authenticated
      using (bucket_id = 'voz' and public.letters_is_participant());
  end if;
end $$;

commit;

-- ═══ VERIFICACIÓN (solo lectura) ═════════════════════════════════════════════════════════════════════════════════════════════
--   select public from storage.buckets where id = 'voz';                                                    -- false
--   select policyname, cmd from pg_policies where schemaname = 'storage' and policyname like 'zamge_voz%';  -- 1 fila (SELECT)
--   -- Con la sesión de una de las dos personas, la app puede firmar un archivo de «voz»; sin sesión o con otro usuario, no.
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
