# Asistente IA del piso (UT 381) — decisión del 2026-12-08

`docs/phase-6-requirements.md` (§109 «NO IMPLEMENTAR») excluía la IA de la Fase 6. El 2026-12-08 Jorge decidió
implementar la UT 381 «Chat con IA» del Sprint 3 (PA 4312, 4315, 4316 y 4317). Esta nota recoge el
alcance autorizado; el resto de exclusiones de §109 siguen vigentes.

## Alcance

- Ruta `/homes/[homeId]/assistant`, dentro de la sección Chat (pestañas «Chat del piso» / «Asistente IA» y
  acceso rápido en la navegación). No modifica el chat entre miembros.
- Conversación privada por piso **y** usuario (`assistant_messages`, migración
  `supabase/migrations/202612080010_assistant_chat.sql`). Lectura con RLS (`user_id = auth.uid()` y miembro
  activo del piso); escrituras solo mediante RPC con `auth.uid()`.
- Consultas: el servidor lee el piso activo con la sesión del usuario (RLS): tareas pendientes de la
  semana, listas de compra, saldos, últimos gastos, próximos eventos (30 días), puntos y castigos
  pendientes. Nunca otro piso, nunca service-role.
- Acciones: solo «añadir productos a una lista de compra» (o crear la lista) y «crear una actividad».
  El modelo solo propone; el servidor valida contra los datos reales, muestra una vista previa y, al
  confirmar, ejecuta las RPC normales (`shopping_command`, `save_activity_plan`) con los permisos del
  usuario. Cancelar no toca datos del piso. Cada propuesta se ejecuta una sola vez y caduca a las 24 h.
- Límites: 1000 caracteres por mensaje, una pregunta en curso por usuario, 5 por minuto y 60 al día por
  usuario (todos sus pisos). Idempotencia por `request_id` ante doble pulsación.

## Proveedor

OpenAI (ChatGPT), modelo Luna, llamado por REST (Responses API, `POST /v1/responses`) solo desde el
servidor, con `store: false` y salida JSON con esquema (si el modelo no lo admite, un reintento con
`json_object`; el servidor valida la respuesta igualmente). Decisión de Jorge del 2026-12-08: sustituye a
Google Gemini.

- `OPENAI_API_KEY` (obligatoria, solo servidor; nunca `NEXT_PUBLIC_`). Sin ella la pantalla muestra
  «El asistente no está configurado» y no se guarda ni se envía nada.
- `OPENAI_MODEL` (opcional). Por defecto `gpt-6-luna`. Si OpenAI lo renombra o retira, basta con
  cambiar la variable (p. ej. `gpt-5.6-luna`).

Es una API de pago por uso: los límites de 5 por minuto y 60 al día por usuario acotan el gasto; conviene
fijar además un límite de gasto mensual en el panel de OpenAI. La pantalla avisa de que los mensajes se
procesan con OpenAI; el prompt envía solo nombres y datos del piso necesarios para responder (sin correos
ni identificadores).
