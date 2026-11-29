# AFD2026 — Estado local del QR de Inscripción

- **Rama:** `feature/afd2026-registration-qr-config-guard-2026-11-28`
- **Base registrada en la propuesta anterior:** `a5654146b4aa33dac050d999f5b9518c76764496` — merge de [PR #7](https://github.com/rcm84/afd2026-app/pull/7) a `main`.
- **Estado actual de esta entrega:** borrador SQL revisable en `supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql`, presentado mediante un PR de revisión con preview de Cloudflare. Propone cuatro columnas configuradas con `DEFAULT false`; no se ejecutó ni aplicó SQL ni se modificó Supabase. Este PR no se fusiona ni despliega a producción. La UI QR sigue bloqueada.

## Esquema conocido y límites

El inventario local `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json` es parcial, no aprobado y no aplicable. Muestra `public.inscription_settings` con `price_local`, `price_general`, `price_raifd` y `price_vip` como `numeric(12,2) NOT NULL DEFAULT 0`, además de `event_id`, `vip_used` y `vip_quota`. No hay flags de configuración en ese inventario. La rama no contiene la baseline SQL completa (`001` falta); siguen sin recuperarse algunas definiciones de catálogo. No se usó el snapshot como sustituto de esa baseline.

No hay entorno local Supabase preparado (Docker, Supabase CLI y `supabase/config.toml` no están disponibles). No se inició ni conectó una base de datos. Por tanto, no se validó compilación SQL, RLS, grants reales, transacciones ni concurrencia.

## Decisión incorporada al borrador

Se proponen estos indicadores, todos `boolean NOT NULL DEFAULT false`:

| Tarifa | Importe existente | Indicador propuesto |
|---|---|---|
| Local | `price_local` | `price_local_configured` |
| General | `price_general` | `price_general_configured` |
| RAIFD | `price_raifd` | `price_raifd_configured` |
| VIP | `price_vip` | `price_vip_configured` |

Las filas que ya existían quedan en `false`; no hay backfill ni se interpreta retrospectivamente un cero como intencional. Para una aprobación normal se exige el flag de la categoría base (`local`, `general` o `raifd`) y se usa ese importe. Si el operador elige VIP, se exige `price_vip_configured=true` y se usa `price_vip`; VIP reemplaza la tarifa base y no requiere sumar ni aplicar el importe base. En ambos casos, `0 CUP` es válido únicamente cuando el flag aplicable es `true`; un flag falso, nulo o ausente bloquea con `CONFIGURATION_MISSING`.

El panel local de precios ahora presenta una casilla explícita por categoría, incluida VIP; cambiar un importe por sí solo no activa ningún flag y cada casilla se persiste independientemente. El guardado continúa limitado a `inscription_admin`; `inscription_ops` no puede editar precios. La lectura conserva compatibilidad con un backend sin las columnas nuevas, pero en ese caso el panel muestra precios en solo lectura y bloquea guardado. Como los flags siguen siendo una propuesta no aplicada, la escritura real queda bloqueada hasta que una fuente de esquema completa y aprobada incorpore esas columnas. No se modificaron grants ni policies. La pantalla QR continúa desactivada.

## Contrato de QR que se conserva

- Resolver solo la igualdad exacta `participants.event_id = p_event AND participants.qr_token = p_qr_token`; no buscar por lote, nombre, folio, C.I. o prefijo.
- El escaneo solo consulta. La aprobación ocurre únicamente tras una acción explícita separada.
- Cada RPC debe validar usuario no anónimo, membresía activa del evento y pertenencia a una comisión de ese evento cuyo scope sea exactamente `inscription_admin` o `inscription_ops`. No hay bypass genérico por `staff` o `coordinator`.
- El servidor elige el precio y calcula/valida el cupo VIP. La aprobación bloquea el registro exacto y settings; la repetición con la misma decisión es idempotente, una decisión VIP distinta entra en conflicto, y la carrera por la última plaza debe serializarse.
- Mantener intactas `confirm_participant`, el manifiesto y la cola offline de Check-in. La pantalla QR permanece deliberadamente desactivada hasta revisar y aplicar una implementación aprobada.

## Qué es ejecutable y qué falta

El archivo SQL contiene una propuesta aditiva `ALTER TABLE` en `supabase/proposals`, no en `supabase/migrations`; está etiquetada para no ejecutar y se basa solo en nombres/tipos observados en el inventario parcial. No se afirma que sea aplicable sin revisar la baseline completa. Las firmas y el contrato de lookup/aprobación se dejan como comentarios: no se inventaron cuerpos ejecutables, propietarios, `search_path`, `GRANT`/`REVOKE` o policies sin las definiciones base completas.

Las pruebas unitarias de configuración y el servidor mock usan fixtures sintéticas para comprobar flags independientes, el valor cero explícito, el bloqueo por configuración ausente, autorización/lookup mínimos e idempotencia en el modelo. **No son pruebas de PostgreSQL ni de RLS**, no demuestran los grants/guard reales y no sustituyen pruebas transaccionales de concurrencia. No se leyeron filas de participantes ni valores reales de configuración.
