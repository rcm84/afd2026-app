# AFD2026 — Contrato de revisión QR de Inscripción

**Estado:** la interfaz local está conectada a las dos RPC según el contrato de referencia del repositorio, pero permanece desactivada. El propietario informó que `lookup_registration_qr` y `approve_registration_qr` ya se aplicaron al proyecto `afd2026`; esta tarea no accedió a Supabase, no ejecutó SQL y no verificó firmas, permisos ni campos en el servidor real. La prueba controlada con una cuenta autorizada de Inscripción sigue pendiente.

El código local de referencia está en [`supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql`](../../supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql). Ese archivo histórico sigue bajo `proposals`, fuera de `supabase/migrations`; no prueba por sí solo el estado remoto.

La rama de trabajo parte de `origin/main` en `4806aa21f027a8d5124fc7c7799701f04ab600ad`. Las PR #10, #11 y #12 se verificaron como fusionadas antes de crear la rama local.

## Configuración de precios

Según informó el propietario el 2026-11-29, `registration_price_configuration_flags` se aplicó al proyecto existente `afd2026`, con estas cuatro columnas `boolean NOT NULL DEFAULT false`:

- `price_local_configured`
- `price_general_configured`
- `price_raifd_configured`
- `price_vip_configured`

Las filas históricas se informaron en `false`, sin backfill. Esta tarea no consultó el catálogo para verificarlo. Un precio de `0 CUP` solo es válido cuando el flag correspondiente está explícitamente configurado. La opción VIP sustituye al precio base.

## Contrato de referencia local

Las firmas y respuestas que la UI espera coinciden con el SQL local de referencia; no se cotejaron con la base remota:

- `lookup_registration_qr(p_event uuid, p_qr_token uuid) RETURNS jsonb`. Respuesta permitida: `result`, `registration_number`, `full_name`, `status`, `confirmation_status`, `price_category`, `is_vip`, `expected_amount_cup`, `vip_amount_cup` y `currency`.
- `approve_registration_qr(p_event uuid, p_qr_token uuid, p_make_vip boolean) RETURNS jsonb`. Respuesta permitida: `result`, `registration_number`, `confirmation_status`, `price_category`, `is_vip`, `amount_due` y `currency`.

Los resultados esperados son `found` o `not_found` para lookup y `confirmed` o `already_confirmed` para aprobación. La UI elimina cualquier campo fuera de la lista permitida. No se observó discrepancia entre el cliente local y este contrato; la prueba controlada pendiente debe confirmar que el servidor desplegado responde igual.

## Autorización y datos

El scanner/parsing exige `AFD1:<evento UUID>:<token UUID>`, coincidencia exacta del evento y token, y no acepta segmentos adicionales. El cliente manda solamente `p_event` y `p_qr_token`; nunca hace una búsqueda amplia.

La pantalla solo permite operar a `inscription_admin` e `inscription_ops`, con comprobación frontend adicional. El backend debe volver a validar usuario no anónimo, membresía activa y scope de Inscripción exacto en el mismo evento. No hay bypass por staff genérico, coordinación sin scope ni otro alcance. La respuesta del lookup no contiene token, ID interno, C.I., teléfono ni otras columnas. El escaneo solo consulta y nunca confirma.

La aprobación se invoca solo tras el toque explícito de Confirmar y vuelve a resolver la inscripción en servidor; el cliente no decide categoría ni importe. Solo se permite una persona activa/preinscrita. El servidor comprueba precio y flag. VIP utiliza su precio configurado y consume una plaza; no se suma a la categoría base. Una repetición con la misma decisión es idempotente; una decisión distinta produce conflicto.

## Estado de activación y límites

`QR_REVIEW_MIGRATION_APPROVED` permanece en `false`. El flag de build debe ser exactamente `true` además de esa aprobación. Mientras alguno esté apagado, la ruta muestra “Función desactivada”; no llama a las RPC QR ni inicia la cámara. La prueba autorizada con una cuenta/credenciales de Inscripción y la aprobación expresa para habilitar el gate son pendientes. No se crean cuentas ficticias ni se solicitan credenciales en esta tarea.

La ruta QR no reutiliza `confirm_participant`. Aunque el propietario informó que su versión reforzada ya se aplicó, la UI QR usa la pareja lookup/aprobación y no llama a esa función legacy. Check-in, sus RPC/policies y la cola offline quedan fuera de alcance y sin cambios.

Los tests son locales, estáticos o con mocks. **No prueban PostgreSQL, RLS, grants reales, despliegue, transacciones ni concurrencia.** El snapshot `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json` es un inventario parcial previo a los flags, no una baseline aprobada, y dejó sin recuperar siete event triggers. No se accedió a Supabase ni se ejecutó SQL en esta tarea.
