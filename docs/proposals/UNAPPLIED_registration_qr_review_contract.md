# AFD2026 — Contrato de revisión QR de Inscripción

**Estado: propuesta local pendiente de revisión.** El borrador ejecutable de las dos RPC está en `supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql`; permanece sin aplicar y fuera de `supabase/migrations`. La pantalla QR sigue bloqueada y no invoca esas funciones.

Una RPC es una función PostgreSQL dentro del proyecto Supabase existente `afd2026`; no requiere crear una rama/proyecto aparte. Esta propuesta local no crea recursos pagados y no afirma que usar una RPC por sí sola añada costo.

PR #9 está fusionada en `main` (merge `871d6b347a26f8c5bfdf23a3ab14fc2c38b37374`, con el commit `60a057bcd09519458cb4bad24f54d49f0a6270f2` como padre). El panel y los controles independientes para configurar precios por categoría están integrados. Fuentes públicas: [PR #9](https://github.com/rcm84/afd2026-app/pull/9) y [merge commit](https://github.com/rcm84/afd2026-app/commit/871d6b347a26f8c5bfdf23a3ab14fc2c38b37374).

## Estado de la configuración de precios

Según la confirmación del propietario del 2026-11-29, la migración `registration_price_configuration_flags` se aplicó correctamente al proyecto existente `afd2026`. Se verificaron estas cuatro columnas como `boolean NOT NULL DEFAULT false`:

- `price_local_configured`
- `price_general_configured`
- `price_raifd_configured`
- `price_vip_configured`

Las filas históricas permanecen en `false`; no hubo backfill ni se aplicó otro DDL. En esta tarea no se volvió a consultar Supabase. El snapshot del 2026-11-28 es anterior y por eso no contiene esos campos; se mantiene como evidencia histórica, no como estado actual.

Un importe `0 CUP` es válido solo con el flag correspondiente en `true`. La confirmación regular requiere flag y precio de la categoría; la alternativa VIP requiere solo el flag y precio VIP, que reemplaza al importe base.

## Reglas del lookup

**Firma propuesta:** `public.lookup_registration_qr(p_event uuid, p_qr_token uuid) RETURNS jsonb`.

La RPC debe exigir `auth.uid()` no nulo, rechazar `is_anonymous=true`, verificar una membresía `event_memberships` activa para el mismo usuario/evento y una fila `commission_members` del mismo usuario/evento enlazada a `commissions` del mismo evento con scope exactamente `inscription_admin` o `inscription_ops`. No hay bypass por staff genérico, coordinación sin scope explícito, ni otro scope.

Busca solo `participants.event_id = p_event AND participants.qr_token = p_qr_token`. No recibe QR completo, prefijos, nombre, C.I., folio ni ID participante; no descarga el padrón. El token es UUID único según el snapshot local. Si no hay coincidencia, responde `not_found` sin consultar otros eventos.

La lista permitida es `result`, `registration_number`, `full_name`, `status`, `confirmation_status`, `price_category`, `is_vip`, `expected_amount_cup`, `vip_amount_cup` y `currency='CUP'`. No devolver `id`, token, C.I., WhatsApp/teléfono, iglesia, provincia, hospedaje ni columnas adicionales. El lookup no escribe ni confirma.

Para una preinscripción activa, el borrador exige la configuración explícita de la tarifa base. Si el VIP no está configurado, `vip_amount_cup` queda nulo: eso bloquea la opción VIP, pero no una confirmación regular con tarifa base válida. Para una inscripción ya confirmada, el importe mostrado es el valor persistido; no se recalcula con tarifas que pudieron cambiar. Los estados no aprobables pueden mostrarse sin importe calculado.

## Reglas de aprobación

**Firma propuesta:** `public.approve_registration_qr(p_event uuid, p_qr_token uuid, p_make_vip boolean) RETURNS jsonb`.

La UI debe llamar esta RPC únicamente tras un toque explícito en “Confirmar”. La función repite toda la autorización y resolución exacta; no acepta ID, categoría o importe del cliente y no llama a `confirm_participant`.

Una transición nueva solo admite `status='active'` y `confirmation_status='preinscrito'`. La decisión de VIP se recibe como booleano obligatorio. Si la fila ya está confirmada con la misma decisión, responde `already_confirmed` sin `UPDATE` ni consumo extra de cuota; si la decisión VIP difiere, devuelve `CONFLICT`. Estados cancelados/rechazados u otros no se mutan. Un preinscrito ya marcado VIP se trata como estado inconsistente y no se confirma por esta ruta para evitar adivinar si su cupo fue consumido.

Cada aprobación nueva bloquea primero el participante exacto y luego la fila de settings del evento. Un VIP requiere `price_vip_configured=true`, usa `price_vip` en CUP y aumenta `vip_used` dentro de la misma transacción; el lock de settings serializa la competencia por la última plaza. El precio regular usa la categoría persistida (`local`, `general` o `raifd`) y su propio flag. Importe negativo, flag ausente/falso, settings ausentes o precio no configurado producen error sin confirmar. Si la mutación del participante falla, la transacción revierte el incremento de cuota.

Los únicos campos de salida de aprobación son `result`, `registration_number`, `confirmation_status`, `price_category`, `is_vip`, `amount_due` y `currency='CUP'`.

## Qué muestra la metadata disponible

El inventario local `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json` registra columnas de `participants`, `inscription_settings`, `event_memberships`, `commission_members` y `commissions`; constraints relevantes de estado/categoría, unicidad de `qr_token`, PK de settings por `event_id`, índices y triggers por fila. También registra las policies/grants observadas y que `confirm_participant` es `SECURITY DEFINER`, owner `postgres`, con `search_path=public` y EXECUTE para `PUBLIC`, `anon`, `authenticated` y `service_role`; su cuerpo solo comprueba `afd_is_event_staff`, demasiado amplio para este flujo.

El borrador de RPC elige explícitamente owner `postgres`, `SECURITY DEFINER`, `search_path` vacío y EXECUTE solo a `authenticated`, con un guard interno estricto. La lista de grants propuesta no afirma que estas funciones inexistentes ya tengan permisos. No se modifica RLS ni se confía en policies existentes como sustituto de la autorización dentro de la función.

El snapshot es un inventario parcial, no una baseline aprobada; dejó sin recuperar siete definiciones de event triggers. Sus datos son estáticos y no prueban RLS ni ejecución efectiva. No se leyeron filas de negocio o PII. La confirmación posterior del propietario es la única fuente usada para el estado actual de los cuatro flags.

## Límites antes de aplicar

El archivo SQL es un borrador concreto para revisar, no una autorización de ejecución. Aún deben revisarse el SQL exacto, las definiciones faltantes de event triggers y cualquier cambio de catálogo posterior, y probarse luego en un entorno aislado autorizado con cuentas y registros sintéticos. No se accedió a Supabase ni se ejecutó SQL en esta tarea.

Las pruebas locales se limitan a fixtures, mocks y comprobaciones estáticas. **No prueban PostgreSQL, RLS, grants reales, transacciones ni competencia concurrente.** La pantalla QR sigue desactivada (`QR_REVIEW_MIGRATION_APPROVED=false`). Se conserva intacto `confirm_participant`; modificar o retirar su acceso requeriría una autorización aparte. Check-in, sus RPC/policies y la cola offline quedan fuera de alcance.
