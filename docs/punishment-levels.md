# Niveles de castigo: leve, medio y grave (PA 4279)

Decisión del 2026-12-08, tomada a petición de Jorge en el Sprint 3. Migración:
`supabase/migrations/202612080020_punishment_levels.sql`.

## Qué cambia

- Hay tres niveles: **leve**, **medio** y **grave**. Antes solo había leve y fuerte.
- Cualquier miembro activo puede **crear un castigo a mano** para otro miembro activo. Elige el nivel y escribe una descripción obligatoria.
- Mientras un castigo está pendiente se puede **configurar**: cambiar el nivel y la descripción. La persona castigada no cambia nunca.
- Marcarlo como cumplido funciona igual que antes (`save_punishment`): persiste y deja el castigo en solo lectura.

## Correspondencia con los datos existentes

- Los códigos guardados no cambian:
  - `light` → leve
  - `heavy` → **grave** (antes se mostraba «fuerte»)
  - `medium` → medio (nuevo)
- No se reescribe ninguna fila: lo que ya existía conserva su nivel, umbral, descripción, versión y estado.
- Columnas nuevas, todas aditivas:
  - `origin`: `automatic` por defecto o `manual`.
  - `created_by` y `created_by_name`: autor del castigo manual.
- `threshold` pasa a admitir nulos, solo en los manuales. Lo garantiza la restricción `punishments_origin_check`:
  - un automático conserva siempre su umbral, múltiplo de 5;
  - un manual no tiene umbral y sí autor.
- Se elimina la restricción que ataba el nivel al umbral. Así los castigos antiguos conviven con la regla nueva y con los niveles que se configuren a mano.

## Generación automática por umbrales

Cada múltiplo de 5 negativos efectivos sigue generando exactamente un castigo:

| Umbral | Antes | Ahora |
| --- | --- | --- |
| 10, 20, 30… | fuerte | **grave** |
| 5, 25, 45… | leve | leve |
| 15, 35, 55… | leve | **medio** |

- El criterio es que **ningún castigo sea más suave que con la regla anterior**: los graves siguen cada 10 y los pasos intermedios alternan leve y medio.
- La regla está en `community_private.threshold_level`, y `reconcile_person` la usa solo al **crear** castigos nuevos.
- Los castigos ya emitidos no se recalculan (`on conflict do nothing`, como antes).

## Castigos predefinidos (202611260001)

- Si la tabla `punishment_presets` existe, la migración amplía su restricción y `save_punishment_preset` para aceptar `medium`. Los predefinidos existentes no cambian.
- Si no existe, esa parte se omite y el resto se aplica igual.
- En el orden normal (`supabase db push`), 202611260001 se aplica antes que 202612080020.

## Degradación si la migración no está aplicada

- La página detecta la columna `origin` con una consulta vacía (`limit 0`).
- Si falta la columna:
  - se ve el aviso «Falta aplicar la migración 202612080020_punishment_levels.sql…»;
  - no aparecen el formulario «Crear castigo» ni el nivel medio;
  - todo lo anterior sigue funcionando: definir la descripción, marcar como cumplido y los predefinidos leve o grave.
- Si `configure_punishment` no existe, la acción responde con el aviso de migración en lugar de un error genérico.

## Ranking

- El ranking cuenta los castigos **pendientes** de cualquier origen (`community_balances`). Un castigo manual pendiente aparece en la columna «Castigos» de esa persona.
- La puntuación del ranking no cambia.
