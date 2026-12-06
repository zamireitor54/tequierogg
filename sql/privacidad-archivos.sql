-- ZAMGE 2.0 · PRIVACIDAD DE LOS ARCHIVOS — cajón privado de textos y cierre del cajón de fotos a desconocidos (preparada, NO ejecutada).
--
--   1. Crea el cajón `contenido` NO público, legible solo por el par: ahí irían los textos de siempre en modo privado (docs/privacidad.md).
--      Nadie sube, cambia ni borra desde la aplicación: se carga a mano desde el panel con lo que genera tools/export-private-content.mjs.
--   2. En el cajón `recuerdos`: listar, subir, cambiar y borrar solo el par (políticas RESTRICTIVAS; no afectan a otros cajones).
--
-- NO convierte `recuerdos` en privado: la aplicación todavía pide las fotos por su dirección pública y dejarían de verse. Mientras sea
-- público, una dirección exacta ya conocida sigue abriendo esa foto (límite explicado en docs/privacidad.md).
-- No borra ni mueve ningún archivo. Idempotente, en una sola transacción.
--
-- REQUISITO: sql/cartas-nuevas.sql ejecutada y public.letter_participants con vuestras dos cuentas.
--
-- ═══ VISTA PREVIA (solo lectura; ejecútala APARTE) ═══════════════════════════════════════════════════════════════════════════
--   select id, public from storage.buckets order by 1;
--   select policyname, permissive, cmd, roles from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1;
--   select bucket_id, count(*) from storage.objects group by 1;
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

begin;

do $$ begin
  if to_regprocedure('public.letters_is_participant()') is null then
    raise exception 'Ejecuta antes sql/cartas-nuevas.sql: allí se define quiénes sois.';
  end if;
  if (select count(*) from public.letter_participants) not between 1 and 2 then
    raise exception 'letter_participants debe tener vuestras cuentas (1 o 2 filas). No se cambia nada.';
  end if;
end $$;

insert into storage.buckets (id, name, public) values ('contenido', 'contenido', false) on conflict (id) do nothing;

do $$ begin
  if (select public from storage.buckets where id = 'contenido') then
    raise exception 'El cajón «contenido» existe y es PÚBLICO: no sigas; revísalo a mano.';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'zg_contenido_leer_par') then
    create policy zg_contenido_leer_par on storage.objects for select to authenticated
      using (bucket_id = 'contenido' and public.letters_is_participant());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'zg_cajones_solo_par') then
    create policy zg_cajones_solo_par on storage.objects as restrictive for all to authenticated
      using (bucket_id not in ('recuerdos', 'contenido') or public.letters_is_participant())
      with check (bucket_id not in ('recuerdos', 'contenido') or public.letters_is_participant());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'zg_cajones_sin_anon') then
    create policy zg_cajones_sin_anon on storage.objects as restrictive for all to anon
      using (bucket_id not in ('recuerdos', 'contenido'))
      with check (bucket_id not in ('recuerdos', 'contenido'));
  end if;
end $$;

commit;

-- ═══ VERIFICACIÓN (solo lectura) ═════════════════════════════════════════════════════════════════════════════════════════════
--   select public from storage.buckets where id = 'contenido';                                             -- false
--   select policyname, permissive, cmd, roles from pg_policies where schemaname = 'storage' and policyname like 'zg_%';  -- 3 filas
--   -- En la web con tu sesión: las fotos se ven y se puede subir una. Sin sesión no se puede listar ni subir nada.
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
