# Hoja de ruta tras la Misión 03.1

**Autorización vigente (2026-12-02, «Misión maestra de finalización»):** el usuario autorizó el desarrollo LOCAL de Cartas 2.0, Más («Nuestro pequeño mundo»), Universo 2.0, Nuestros lugares, Cuadernos y Nuestro tiempo, Experiencias especiales (infraestructura), pulido final de Inicio y un layout de ancho consistente, en ese orden y de forma autónoma, con checkpoints locales por módulo. NO autoriza: push, merge a main, despliegues, migraciones reales, escrituras de prueba en datos reales, cambios de plan o servicios, eliminar originales, modificar mensajes históricos, publicar datos privados, enviar notificaciones reales, activar sorpresas ni cambiar fechas personales. El estado de cada módulo vive en `docs/seguimiento-zamge-2.md`.

**Dirección definitiva (2026-12-03, «Inicio, Cartas y navegación»):** Universo queda **fuera de servicio** (la ruta `#/universo` redirige a Inicio; su rediseño será una misión posterior), la navegación son exactamente cinco opciones (Inicio · Recuerdos · Lugares · Cartas · Más), Inicio se reconstruye sobre el código existente (mensaje del día con una carta real, calendario compacto, «Nuestra biblioteca», Cuadernos 2.0 sobre Inicio, sin «Momentos que guardamos») y Lugares 2.0 sustituye al mapa histórico. Todo local, sin push, despliegue ni migración. Estado y pruebas: `docs/seguimiento-zamge-2.md`.

Las misiones de abajo se conservan como referencia histórica; el orden de ejecución actual es el de la misión maestra (Layout → Recuerdos QA → Cartas → Más → Universo → Lugares → Cuadernos/Tiempo → Experiencias → Inicio → seguridad → QA final).

# Hoja de ruta tras la Misión 02 (histórica)

Estado: la base (estructura, sistema de diseño, rutas, Inicio) está lista; los módulos internos siguen siendo los antiguos, montados bajo demanda y aislados.

## Siguientes misiones (orden recomendado)
1. **Recuerdos** (galería estilo Apple Fotos): cabecera compacta, buscador, filtros horizontales, 3 columnas con 4–6 px, lightbox a pantalla completa, miniaturas reales; sustituir `js/gallery.js` (~2 100 líneas, crea el cliente de Supabase al cargarse).
2. **Cartas** (dirección registrada; la misión completa **aún no está definida ni aprobada: no se modifica Cartas ni su calendario hasta entonces**): transformarla en una **biblioteca privada de nuestra historia**. Dirección visual: diseño editorial blanco, morado y rosa; una carta protagonista; biblioteca de cartas; «nuestro primer capítulo» de 365 mensajes; calendario histórico; cartas mensuales; colecciones de mensajes; posibilidad futura de escribir cartas nuevas; lectura inmersiva; excelente en escritorio y celular. Requisitos que se mantienen: conservar íntegramente todos los mensajes históricos (capítulo uno intacto, sin regenerarlos), calendario compacto de 7 columnas iguales, año navegable, diseño multi-año y sin `prompt()`/`confirm()`.
3. **Universo** (#100D1B): luna protagonista y fase real, pocas estrellas decorativas, interactivas por periodo, límite de estrellas sin ocultar recuerdos antiguos (corregir el bug 25/50 primeros mensajes y la estrella de «hoy»), modo contemplación.
4. **Lugares**: mapa protagonista, carrusel de recuerdos bajo el mapa, sin foto flotante sobre los controles, el mapa no atrapa el scroll vertical.
5. **Cuadernos** (General, Geral, Zamir): diario mínimo, editor limpio, confirmación de borrado propia. **Contador**: experiencia detallada propia (ya hay una versión nativa en Más → Nuestro tiempo juntos).
6. **Experiencia de cumpleaños** (arquitectura extensible lista; **no implementada**): sobre, carta, fotos, voz real aportada por la usuaria, texto sincronizado, registro por usuario y evento.
7. **Capítulo dos de las cartas**: nuevos mensajes (decisión emocional de la autora; no se generan automáticamente).

## Pendiente que requiere autorización
- Despliegue de 2.0 (revisión específica de riesgos críticos + copia verificada de datos antes). Orden sugerido: publicar el sitio y **después** el backend (el backend ya apunta a `img/brand/*`).
- Aplicar en el backend desplegado la corrección del calendario (`lib/calendar-day.js`): sin ella seguirá reenviando el último mensaje cada día.
- Revisar/endurecer RLS y políticas de Storage en Supabase; evaluar mover la lógica de envío fuera del navegador y proteger `/api/claude`.
- Decidir si se activa la transformación de imágenes de Supabase (función de pago) o se generan miniaturas al subir.

## Deuda técnica conocida
- Los 6 CSS antiguos (~490 KB sin comprimir, ~93 KB gzip) siguen cargándose al abrir las vistas antiguas; se eliminan módulo a módulo.
- Vistas antiguas con estética previa (botones rosa/violeta degradados) hasta su misión.
- `js/messages.js` (todas las colecciones, ~24 KB gzip) se descarga al abrir una hoja de detalles o Cartas; pasar a JSON por colección.
- Pruebas en dispositivos reales y accesibilidad con lector de pantalla.
- Objetivos táctiles < 44 px heredados en vistas antiguas (cierre de modales de cuenta/cuadernos, «Guardar», chips de grupos en Recuerdos, chips del Universo, zoom de Leaflet): se corrigen al renovar cada módulo.
- Temporizadores heredados que siguen activos al salir de la vista (Universo no tiene `hide()`; autoavance de `printGallery.js` solo omite trabajo): cada módulo renovado debe pausar sus relojes en `hide()`.
- Cartas: el botón «Archivo» (`#selected-date`) parece un botón secundario pero no es interactivo; en archivo, la celda 17-nov-2026 abre el «Día 365» (heredado de `calendar.js`).
- Estilos con valores sueltos en `easter-eggs.js` (paleta de confeti), `details.js` (un margen en línea) y algunos `rgb()`/radios literales en `home.css`/`views.css`; un emoji en el botón «Gracias» de la hoja de detalles.
- Contraste: `--zg-muted` sobre `--zg-bg` ≈ 4,5:1 (justo en 12 px, `home-memory__meta`).
