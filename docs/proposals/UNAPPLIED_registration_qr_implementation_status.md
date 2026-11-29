# AFD2026 — Estado local del QR de Inscripción

## Estado confirmado

- **Rama de trabajo local:** `feature/afd2026-registration-qr-rpc-review-2026-11-29`, creada desde `main` en `871d6b347a26f8c5bfdf23a3ab14fc2c38b37374`.
- **PR #9:** fusionada a `main`; su commit de trabajo `60a057bcd09519458cb4bad24f54d49f0a6270f2` es padre del merge. La interfaz de precios y los cuatro flags están en el árbol actual de `main`, verificados localmente tras actualizar solo la referencia Git.
- **Fuentes públicas:** [PR #9](https://github.com/rcm84/afd2026-app/pull/9), [merge commit en main](https://github.com/rcm84/afd2026-app/commit/871d6b347a26f8c5bfdf23a3ab14fc2c38b37374), [rama main](https://github.com/rcm84/afd2026-app/tree/main).
- **Migración de flags:** según la confirmación del propietario del 2026-11-29, `registration_price_configuration_flags` se aplicó correctamente al proyecto existente `afd2026`. Se verificaron `price_local_configured`, `price_general_configured`, `price_raifd_configured` y `price_vip_configured` como `boolean NOT NULL DEFAULT false`. Las filas históricas siguen en `false`; no hubo backfill ni ningún otro DDL.
- **Alcance de esta tarea:** no se llamó a Supabase ni se ejecutó SQL. Tampoco se creó una rama/proyecto Supabase. No se hizo push, PR, merge ni deploy. La propuesta de funciones sigue pendiente de revisión y autorización explícita del propietario. Una RPC es una función PostgreSQL dentro del proyecto existente `afd2026`, no una rama/proyecto Supabase aparte; no se afirma que la función por sí sola genere costo adicional.

## PR #9: qué quedó en main

El panel `src/features/team/InscriptionPanel.tsx` usa `registrationPriceConfig.js`, muestra una casilla independiente por tarifa y persiste cada flag con el importe. Los permisos de edición de precios continúan limitados a `inscription_admin`; el importe `0 CUP` solo representa una tarifa configurada cuando su casilla está marcada. La interfaz de precios ya está fusionada.

La revisión QR **no** quedó activada. `QR_REVIEW_MIGRATION_APPROVED` sigue en `false`, y la pantalla no llama a las funciones nuevas. La función antigua `confirm_participant` permanece fuera de esta propuesta y no se endureció ni se reutiliza.

## Borrador nuevo para revisión

[`supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql`](../../supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql) contiene `CREATE FUNCTION` concreto para:

1. `lookup_registration_qr(p_event, p_qr_token)`: verifica autorización estricta y hace únicamente la igualdad exacta evento + token; devuelve lista mínima, sin token, ID interno, C.I. ni contacto; no actualiza filas.
2. `approve_registration_qr(p_event, p_qr_token, p_make_vip)`: operación separada para el toque explícito; vuelve a autorizar, bloquea participante y settings, exige participante activo/preinscrito, calcula el precio en CUP desde flag e importe, serializa la cuota VIP e implementa retry idempotente/conflicto por decisión distinta.

Los cuerpos están solo bajo `supabase/proposals`; no se agregaron a `supabase/migrations`. El archivo también propone owner `postgres`, `search_path` vacío y `EXECUTE` solo para `authenticated`; son decisiones explícitas del borrador, no permisos ya desplegados para estas RPC inexistentes. No se modifica RLS, `confirm_participant`, Check-in ni la escritura de precios.

## Base conocida y límites

El snapshot `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json` es una **instantánea previa a la migración**, parcial y no aprobada como baseline. Incluye columnas, constraints, índices, triggers por fila, policies, funciones y grants observados; no contiene los cuatro flags, porque fue tomado el día anterior. Se conserva sin editar como evidencia histórica. El estado posterior de los cuatro flags proviene del propietario; no se volvió a consultar la base.

El snapshot no recuperó las definiciones de siete event triggers. Tampoco reemplaza una baseline aplicada/aprobada. Por esa limitación, el borrador no debe ejecutarse hasta revisar el catálogo vigente y los event triggers, obtener revisión del SQL exacto y recibir autorización explícita.

Las pruebas disponibles son unitarias, estáticas y con fixtures/mocks sintéticos. No validan sintaxis/ejecución en PostgreSQL, RLS, grants efectivos, políticas reales, aislamiento ni concurrencia. No se leyeron filas de participantes, importes reales ni PII.

## Reglas que debe conservar la revisión

- Ambas RPC exigen identidad no anónima, membresía activa en el evento y una fila de comisión del mismo usuario/evento con scope exactamente `inscription_admin` o `inscription_ops`; sin bypass por `staff`, `coordinator` ni otros scopes.
- Escaneo equivale solo a lookup; ninguna confirmación automática.
- Solo el toque explícito de Confirmar puede mutar un registro `status='active'` y `confirmation_status='preinscrito'`.
- El precio se elige en servidor. Para una confirmación regular se exige el flag de la categoría y se usa su precio. Para VIP se exige solo el flag VIP; el precio VIP sustituye al base y la cuota se consume una vez bajo lock.
- `0 CUP` solo es válido con el flag correspondiente `true`. La falta de flag, settings o importe bloquea; no se crean defaults.
- Una repetición con la misma decisión conserva el resultado y no consume otro VIP; una decisión distinta devuelve conflicto.
- No tocar RLS, las RPC/cola offline de Check-in ni el RPC antiguo `confirm_participant`.

## Verificación local prevista

Ejecutar únicamente pruebas locales (`npm run test:unit`, `npm run check`, `npm run build` y `git diff --check`). Estas comprobaciones no sustituyen las pruebas posteriores en un entorno PostgreSQL aislado autorizado. No ejecutar SQL ni conectar al proyecto hasta que Raymer revise este archivo SQL y autorice exactamente su aplicación.
