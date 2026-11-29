# AFD2026 — Endurecimiento propuesto para `confirm_participant`

**Estado informado por el propietario, no verificado aquí:** el 2026-11-29 se informó que la versión reforzada de `confirm_participant` ya se aplicó en el proyecto existente `afd2026`. Esta tarea no consultó Supabase ni ejecutó SQL. El archivo [`supabase/proposals/UNAPPLIED_confirm_participant_hardening.sql`](../../supabase/proposals/UNAPPLIED_confirm_participant_hardening.sql) conserva el borrador local de referencia, bajo `supabase/proposals` y no en `supabase/migrations`; su contenido no demuestra qué versión está desplegada.

## Qué corrige

El snapshot local del 2026-11-28 registra que la versión anterior autorizaba solo con `afd_is_event_staff(p_event)`, podía crear una fila de `inscription_settings` y no aplicaba varias comprobaciones actuales. El propietario informó que una versión reforzada se aplicó, pero su definición desplegada no se verificó en esta tarea. Las reglas siguientes describen el borrador local de referencia, no una constatación independiente del servidor actual.

La propuesta exige usuario autenticado no anónimo, membresía activa del mismo evento y scope de comisión exactamente `inscription_admin` o `inscription_ops`. Una operación nueva solo acepta una persona activa/preinscrita y verifica la tarifa en servidor. El flag correspondiente debe ser `true`; un importe de 0 CUP es válido cuando está configurado. Si se elige VIP, `price_vip` reemplaza la tarifa de categoría y una única plaza se consume dentro de la misma transacción.

La función bloquea primero la fila del participante y luego la fila de settings. Un retry con la misma decisión devuelve el estado guardado sin `UPDATE` ni consumo adicional; una decisión VIP distinta produce `CONFLICT`. Las decisiones para estados no elegibles, precios ausentes/negativos o settings inexistentes fallan sin crear valores por defecto.

## Compatibilidad deliberada

- Se conserva `public.confirm_participant(p_event uuid, p_participant uuid, p_make_vip boolean DEFAULT false) RETURNS jsonb`, incluidos los nombres de argumentos y las claves JSON que la pantalla actual puede recibir.
- No se cambia `InscriptionPanel.tsx`: su invocación `sb.rpc('confirm_participant', {p_event, p_participant, p_make_vip})` sigue siendo válida.
- No se cambia la pantalla QR ni se llama a `confirm_participant` desde ella. Las propuestas separadas `lookup_registration_qr` y `approve_registration_qr` continúan en su propia ruta; el escáner sigue apagado.
- La ACL propuesta deja `EXECUTE` solo a `authenticated` y revoca `PUBLIC`, `anon` y `service_role`. La búsqueda local encontró al panel como llamador de la aplicación, pero no puede descartar consumidores externos de `service_role`; ese posible uso debe revisarse antes de aplicar.
- A diferencia de la función actual descrita por el snapshot, la propuesta no crea una fila de settings cuando falta: la aprobación se bloquea. Así se evita confirmar con precios default no configurados.

## Coherencia con las dos RPC QR

`lookup_registration_qr` sigue siendo una lectura exacta por evento+token y no escribe. `approve_registration_qr` sigue siendo la ruta QR de mutación con toque explícito; no delega a esta función legacy. Ambas rutas comparten el guard de inscripción, elegibilidad, flags de precio, sustitución VIP, control de repetición y orden de locks participante→settings. Si ambas reciben una solicitud sobre el mismo participante, el bloqueo de su fila permite que la segunda vea el resultado de la primera y no consuma una segunda plaza.

No se modifica el flujo de puerta legacy ni se habilita la cámara QR. Tampoco se modifica `get_checkin_manifest`, `submit_checkin`, `checkins`, la cola offline o las policies RLS.

## Evidencia y límites

La base local de la propuesta es `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json`, que conserva la firma, texto de función, columnas, constraints y ACL observados históricamente. `supabase/snapshots/README.md` clasifica ese artefacto como inventario parcial/no aprobado y advierte que faltan las definiciones de siete event triggers. El propietario informó que los cuatro flags están aplicados como boolean `NOT NULL DEFAULT false`; el snapshot es anterior y no los contiene. No se afirma que el catálogo remoto actual coincida con todos esos artefactos.

El snapshot histórico no demuestra la función, owner/ACL, columnas, constraints, triggers ni grants del catálogo actual. El propietario informó que la versión reforzada está aplicada, pero esta tarea no verificó esa afirmación. El borrador no demuestra sintaxis/efectos desplegados de `SECURITY DEFINER`, grants reales, RLS, rollback o concurrencia.

## Pruebas locales

`tests/confirm-participant-hardening.test.mjs` aporta comprobaciones estáticas del contrato local y del llamador UI. Los tests QR usan mocks para sus dos RPC y verifican que esa ruta no llama a la función legacy. Estas pruebas no ejecutan PostgreSQL ni comprueban el despliegue reportado, RLS/grants, triggers, transacciones o carreras reales. La prueba controlada autorizada con una cuenta de Inscripción sigue pendiente.
