---
name: RoomieHub
description: Herramienta cotidiana de convivencia, clara y tranquila, con verde como orientación.
colors:
  primary: '#30d098'
  primary-ink: '#0f7652'
  primary-dark: '#34d399'
  violet: '#7c3aed'
  amber-bar: '#f59e0b'
  blue-bar: '#38bdf8'
  background: '#f9f8fd'
  background-dark: '#121317'
  chrome: '#ffffff'
  chrome-dark: '#17181d'
  surface: '#f2f1f6'
  surface-dark: '#1d1f24'
  ink: '#16181d'
  ink-dark: '#f1f2f6'
  muted: '#555966'
  muted-dark: '#9ca3b0'
  line: '#e4e3ec'
  line-dark: '#2d3039'
typography:
  body:
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif'
    fontSize: '1rem'
    lineHeight: 1.6
  page-title:
    fontSize: '2rem'
    fontWeight: 700
    lineHeight: 1.14
    letterSpacing: '-0.03em'
  section-title:
    fontSize: '1.125rem'
    fontWeight: 600
    lineHeight: 1.35
  mobile-title:
    fontSize: '1.625rem'
    fontWeight: 700
rounded:
  control: '14px'
  panel: '20px'
  button: '9999px'
spacing:
  base: '4px'
  control: '12px'
  panel: '24px'
---

## Overview

Sistema refinado y verificado sobre la implementación existente, alineado visualmente con la referencia de Figma (modos claro y oscuro). Modo Operate de Impeccable y modalidad app de Taste Skill: la calidad se mide por comprensión, legibilidad y acciones disponibles. Mantener la identidad verde menta. Los tokens normativos son los de los archivos CSS y esta documentación refleja la entrega verificada.

## Colors

Las variables semánticas están en `src/app/globals.css`; escala y componentes compartidos en `src/styles/system.css`. El lienzo claro usa lavanda muy suave (`#f9f8fd`) con superficies `#f2f1f6` y barras `#ffffff`; el fondo oscuro es grafito neutro (`#121317`), con barras `#17181d` y tarjetas `#1d1f24`, acompañado de un resplandor ambiental sutil en menta y violeta. El verde menta vibrante (`#30d098`/`#34d399` en botones principales e indicadores activos, y `--accent` `#0f7652`/`#45dfa6` en texto legible) guía la navegación y acciones principales; el violeta (`#7c3aed`) destaca filtros activos, el día seleccionado del calendario y el contador de avisos; el ámbar (`--amber-bar`) y el azul (`--blue-bar`) marcan las franjas laterales de tareas, castigos y eventos. Cada pastel conserva `--X` (tinte de fondo) y `--X-ink` (texto/icono legible, AA ≥4,5:1 sobre su tinte y sobre superficie en ambos temas). En Gastos, los saldos negativos usan rojo financiero (`--debt`), los positivos verde (`--mint-ink`) y los ceros tono neutro. Los colores codifican significado, nunca decoran.

## Typography

Mantener fuentes de sistema disponibles sin descargas ni cambios de métricas por red. Un h1 por pantalla. Títulos de sección y nombres de objetos diferenciados de sus metadatos. Importes y contadores usan cifras tabulares; dinero se formatea mediante Intl y las funciones existentes, sin redondeos visuales adicionales.

## Layout

Mobile first. Móvil: navegación inferior limpia (`--chrome`) con las cinco secciones, etiquetas e indicador superior menta en el destino activo, áreas seguras y contenido que no quede tapado por la barra. Entre 701 y 1050 px el contenido ocupa el ancho disponible y las cinco secciones pasan a una barra inferior rotulada; desde 1051 px se conserva la sidebar con nombre del piso en tarjeta y texto de destinos. Barra superior neutra (`--chrome`) con pastilla identificadora del piso y avatar anillado en menta. Ancho de lectura restringido para formularios; listas y calendario utilizan el espacio útil. Las pestañas internas se desplazan dentro de su propio contenedor y conservan el enlace activo. No añadir un menú Más ni ocultar secciones sin una necesidad demostrada.

## Elevation & Depth

Separar por espaciado, líneas sutiles (`--line`), pasos de luminosidad (`--bg` / `--surface` / `--raised` / `--chrome`) y sombras ligeras (`--shadow-card` en tarjetas, `--shadow` en tarjeta de acceso y menús flotantes). Evitar bordes pesados; reservar la elevación marcada para elementos superpuestos.

## Shapes

Botones principales y secundarios en pastilla (`9999px`), badges redondeados (`9999px`), controles de 14 px de radio y paneles de 20 px, definidos mediante tokens (`src/styles/system.css`). Tarjetas de tareas, castigos y eventos del calendario con franja lateral semántica de 4 px (`border-inline-start`). La base del espaciado es 4 px; 8/12 para controles, 16/24 para paneles y 24/32 para secciones. Los controles son reconocibles, con alto táctil mínimo de 44 px. No introducir botones gigantes para compensar una jerarquía confusa.

## Components

`Navigation`, `SectionTabs`, `TaskNavigation` y `ExpensesNav` conservan rutas y semántica. `CreatePanel` abre una acción; `SectionDisclosure` agrupa ajustes, filtros o historial y mantiene sus campos montados. `ActionForm` conserva valores y feedback, `FormFeedback` anuncia errores, `EmptyState` ofrece una siguiente acción real y `LoadingSkeleton` representa una carga sin simular datos. El chat mantiene confirmación de eliminación y edición propia; vacío utiliza altura natural para exponer el compositor. La conversación ocupa todo el alto entre la barra superior y la navegación, con una sola barra (título, pestañas y asistente), foto y hora por grupo, mensajes propios en lavanda y compositor flotante; el Asistente IA usa la misma pantalla. «Próximo evento» destaca el siguiente plan compartido (las reservas solo aparecen si no hay planes) y usa un dibujo propio cuando es navideño. Las tareas se agrupan por periodo y cada ocurrencia repite su rango de fechas visible para que los enlaces #task-ID no pierdan contexto. Puntos presenta Valorar antes del detalle contable; todos los contadores siguen disponibles. Los listados largos (gastos, movimientos de puntos, listas compradas) son filas compactas dentro de un solo panel (`.row-list`): lo esencial a la vista y el detalle o las acciones plegados en la propia fila; Puntos enseña ocho movimientos y «Ver más». En Compra va primero lo pendiente y cada producto se marca con un botón redondo. Los avisos repetidos se agrupan y toda la tarjeta los abre y los marca como leídos. Cada sección tiene una sola barra compacta (`PageHeader` con `tabs`): título, pestañas en pastilla y menú; en móvil el título queda solo para lectores de pantalla porque la barra inferior ya nombra la sección. El mes marca cada día con un punto por tipo (tareas menta, reservas azul, planes lavanda, gastos ámbar) y leyenda; las tarjetas de plan muestran quién va con fotos y despliegan los nombres. Las fotos se cambian tocándolas (`PhotoField`) y el perfil se lee primero y se edita con «Editar perfil». En móvil, Inicio no repite los accesos de la barra inferior. No usar ARIA menu para desplegables con formularios.

## Do's and Don'ts

- Verificar claro/oscuro, 320/390/768/1440 px, teclado y movimiento reducido.
- Usar textos es/en existentes o añadir ambas traducciones.
- Conservar filtros en URL y los enlaces de retorno; no duplicar configuración en selectores de vistas.
- Mantener datos reales, controles funcionales y la autoridad del backend.
- Evitar degradados decorativos, iconos en cajas repetidas, fotografías genéricas, estadísticas inventadas y animaciones sin propósito.
- Una recomendación de skill no invalida los requisitos del producto. Se conserva la navegación y la tipografía aunque una receta genérica sugiera reemplazarlas.

La altura táctil objetivo es 44 px. En la cuadrícula de siete días del calendario, a 320 px las celdas son más estrechas, con separación y 48 px de alto; es una excepción geométrica documentada, no una afirmación de ancho mínimo 44 px en todas las celdas. Las flechas mensuales sí tienen un ancho mínimo de 44 px. Los campos editables usan 16 px de texto para evitar zoom de foco en móvil. El nombre de la aplicación y los contadores del topbar tienen al menos 12 px. Se conserva la reducción de movimiento, el feedback real del router y las transiciones funcionales de los desplegables; no se añade animación decorativa.
