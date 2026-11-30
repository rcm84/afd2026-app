# Propuesta local: Check-in y Puerta por dispositivo para Inscripción

## Qué cambia

Las cuentas existentes `inscription_admin` e `inscription_ops` podrán entrar al **Control de entrada**, preparar el dispositivo propio, descargar el padrón y sincronizar llegadas. No se crean cuentas. Cada operador abre o cierra únicamente su propio dispositivo activo; no hay un switch global de evento. El botón solo aparece para esos dos scopes de Inscripción. La comisión legacy `registration` y coordinación conservan la ruta previa.

Los dispositivos nuevos comienzan cerrados. La pantalla muestra el estado remoto reportado al cargar los dispositivos. Con conexión, no deja iniciar escaneo, registro manual ni sincronización de Inscripción si el dispositivo elegido no coincide con el padrón activo o la puerta figura cerrada. El servidor vuelve a comprobar autorización, identidad del usuario, evento, dispositivo activo y estado de puerta: la protección no depende solo de la UI.

Al cerrar, la pantalla actualiza la puerta por RPC y difiere las operaciones locales pendientes asignadas a ese dispositivo. No las elimina ni las convierte en revisión: conserva el `operation_id`, datos y estado `pending`, y fija una fecha de reintento futura para evitar ciclos automáticos mientras siga cerrada. El aviso indica cuántas operaciones se guardan y cómo recuperarlas. Al reabrir el mismo dispositivo, la UI fuerza un intento de sincronización, aunque el próximo reintento normal siga en el futuro. Si algo continúa pendiente, se puede pulsar **Sincronizar**; el mismo identificador permite que el servidor devuelva el acuse idempotente si ya había procesado la operación antes de que se cortara la respuesta.

Sin conexión no es posible abrir/cerrar ni verificar el estado remoto. El uso offline existente se conserva: las entradas registradas localmente quedan pendientes y el servidor las procesará cuando ese dispositivo esté abierto. Al recuperar conexión, un rechazo `DEVICE_CLOSED` conserva y difiere esos pendientes en vez de borrarlos o enviarlos a revisión.

## Seguridad y compatibilidad

- `set_checkin_device_open(event, device, open)` es una RPC `SECURITY DEFINER` con `search_path` vacío, solo ejecutable por `authenticated`. Acepta los scopes exactos `inscription_admin` o `inscription_ops`, no coordinación, y solo cambia una fila activa que pertenezca al usuario autenticado en ese evento.
- `submit_checkin` obtiene un lock compartido sobre la fila del dispositivo mientras valida y procesa el envío. La actualización de apertura/cierre se serializa con el envío: los que obtuvieron el lock antes del cierre pueden terminar antes de que se cierre; una vez confirmado el cierre, los envíos nuevos de Inscripción reciben `DEVICE_CLOSED`.
- `registration` y coordinación mantienen el bypass del estado de puerta en `submit_checkin`; el cierre no se vuelve una restricción global.
- `ensure_checkin_device` reutiliza un dispositivo activo propio o crea uno cerrado. La RPC no altera dispositivos asignados a terceros.
- `get_checkin_manifest` y la policy `checkin_devices_read` admiten los scopes existentes de Inscripción; la lectura de dispositivos se limita al dispositivo propio (salvo coordinación, que conserva su lectura actual).
- No se amplían globalmente `afd_private.has_scope`; no se cambian `checkin_devices_manage`, `participants_staff_select`, `checkins_read` ni `checkin_attempts_read`. No se modifican datos o cuentas.
- El folio 9 no se buscó, escaneó ni confirmó.

## DDL exacto que queda para revisión

El archivo local `supabase/proposals/UNAPPLIED_checkin_inscription_scopes.sql` contiene una transacción con estos cambios propuestos, todavía **no aplicada**:

1. `ALTER TABLE public.checkin_devices ADD COLUMN IF NOT EXISTS door_open boolean NOT NULL DEFAULT false`.
2. Crear/reemplazar `public.ensure_checkin_device(uuid)` para `registration` y los dos scopes de Inscripción, con asignación propia y lock advisory para evitar doble alta concurrente de esta RPC.
3. Crear/reemplazar `public.set_checkin_device_open(uuid, uuid, boolean)`, sus `REVOKE`/`GRANT` de ejecución, guard de `inscription_admin`/`inscription_ops`, rechazo de coordinación, y `UPDATE` restringido al dispositivo activo del usuario autenticado.
4. Reemplazar `public.get_checkin_manifest(uuid)` manteniendo la proyección de datos y ampliando la autorización a los dos scopes exactos de Inscripción.
5. Reemplazar `public.submit_checkin(uuid, uuid, uuid, uuid, timestamptz)` conservando validación de actor, idempotencia y escrituras; añade el lock `FOR SHARE` de la fila del dispositivo y el rechazo `DEVICE_CLOSED` para Inscripción solamente.
6. Reemplazar únicamente la policy RLS `checkin_devices_read` para permitir lectura del dispositivo propio a los scopes de Inscripción, y lectura vigente de coordinación.

No hay cambios en `supabase/migrations/`; el archivo de propuesta permanece en `supabase/proposals/` y debe revisarse antes de cualquier futura aplicación.

## Validación y límites

La prueba `tests/checkin-inscription-proposal.test.mjs` comprueba estáticamente los scopes, grants, guard/lock, limitación por dispositivo, retención de pendientes, reintento forzado al abrir, UI y ubicación no aplicable de la propuesta. Los checks de TypeScript, pruebas unitarias y build son locales.

No se aplicó SQL ni se accedió a Supabase en esta continuación. Por tanto, PostgreSQL no compiló el DDL y no se probaron en una base real los permisos efectivos, RLS ni la carrera entre cierre y envío. El `FOR SHARE`/`UPDATE` se revisó en el SQL propuesto, pero la concurrencia requiere prueba de integración con una base de pruebas desechable antes de aplicar.
