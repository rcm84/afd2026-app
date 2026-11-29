# AFD2026 — Endurecimiento propuesto para `confirm_participant`

**Estado: borrador local no aplicado.** El SQL revisable está en [`supabase/proposals/UNAPPLIED_confirm_participant_hardening.sql`](../../supabase/proposals/UNAPPLIED_confirm_participant_hardening.sql). No se ejecutó SQL, no se consultó Supabase y no se modificó RLS, producción ni el frontend. El archivo está bajo `supabase/proposals`, nunca bajo `supabase/migrations`.

## Qué corrige

La pantalla de Inscripción todavía usa la función legacy. El snapshot local del 2026-11-28 registra que el cuerpo actual autoriza solo con `afd_is_event_staff(p_event)`, crea una fila de `inscription_settings` si falta, no exige `status='active'` ni `confirmation_status='preinscrito'`, calcula sin los flags de configuración explícita y puede actualizar de nuevo una inscripción ya confirmada. Este borrador mantiene la misma firma y reemplaza ese comportamiento con comprobaciones de backend más estrictas.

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

Antes de cualquier aplicación deben cotejarse de nuevo la función actual, su owner/ACL, las columnas y constraints, los cuatro flags, triggers y cambios de catálogo posteriores, y revisarse el SQL exacto. También debe resolverse si existe algún consumidor externo que dependa de `anon` o `service_role`. El borrador no prueba sintaxis ni efectos de `SECURITY DEFINER`, grants reales, RLS, rollback o concurrencia.

## Pruebas locales

`tests/confirm-participant-hardening.test.mjs` aporta comprobaciones estáticas del contrato y del llamador UI. Los tests existentes de QR aportan mocks para sus dos RPC y verifican que la ruta legacy no se usa allí. Estas pruebas no ejecutan PostgreSQL ni comprueban RLS/grants, triggers, transacciones o carreras reales. Deben complementarse con pruebas autorizadas en un entorno PostgreSQL aislado antes de aplicar.
