# QA independiente de Recuerdos (cierre 03.1, histórico)

Un agente revisor independiente ejecutó sus propios barridos (fuera del repositorio) con criterios estrictos; tras las correcciones quedaron 40 comprobaciones sin superar. Ninguna es un defecto abierto, salvo lo ya corregido:

| N.º | Comprobación | Causa | Veredicto |
|---|---|---|---|
| 12 | «nada fuera de la tarjeta ni cortado» en móvil (`gw__toggle-txt: 71>1`) | texto solo para lectores de pantalla (`sr-only`, 1 px recortado a propósito) del botón de estados de la hoja | falso positivo del script |
| 4 | «miniaturas 44–48 px (66)» | mide el contenedor de la tira (incluye el relleno); las miniaturas miden 44–48 | falso positivo del script |
| 8 | teléfono apaisado 667×375 y 844×390: estados de la hoja, «contador centrado en pantalla», atribución de OpenStreetMap < 44 px | en apaisado el visor usa la composición de DOS ZONAS (no hay hoja ni botón de estados; el contador se centra en la zona de la foto, no en la pantalla); la atribución es el crédito legal de Leaflet (texto, no una acción) | criterios de móvil vertical aplicados a otra composición |
| 2 | editor en escritorio: «Crear álbum» y «Usar la ubicación» miden 40 px de alto | 40 px con ratón es lo documentado; con puntero táctil ya miden ≥ 44 | por diseño |
| 10 | Fechas: «fotos sin deformar y sin cover» (una por ancho) | Fechas usa `object-fit: cover` sobre una caja con la proporción REAL de cada foto, así que `cover` es inocuo; el criterio «sin cover» venía de antes. Sí había un defecto real: las fotos con proporción < 0,5 se recortaban ≈ 13 % porque la proporción se acotaba a 0,5–2,2 | corregido: la cota pasa a 0,4–2,6 (`dates-compose.js`) |
| 1 | álbumes en móvil: «con 2 seleccionados NO hay “Usar como portada”» | el botón existe pero queda deshabilitado con 2 seleccionados (una portada es una sola foto) | por diseño |
| 3 | teclado: «Tab nunca sale del visor» y «todos los enfocados con anillo» (1 + 1) y «editor: todos con anillo» (1) | tras el último control, Tab entrega el foco a la interfaz del navegador (comportamiento nativo de `<dialog>` modal; el elemento activo pasa a `body`); en el editor, el icono nativo del selector de fecha no mostraba anillo | lo primero es nativo y aceptable; lo segundo está corregido (`::-webkit-calendar-picker-indicator:focus-visible`) |

Defectos reales encontrados por esa revisión y corregidos: «Explorar mes» no respondía a clics/toques reales (`tests/e2e/gallery-dates-pointer.mjs`), «Volver a Fechas» no restauraba la posición, la hoja móvil no respondía durante el arrastre, el campo enfocado quedaba tapado si el teclado aparecía después del foco, objetivos táctiles de 40 px en tableta, y el nombre de álbum pendiente cortado en seco.
