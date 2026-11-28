# AFD2026 — Estado local del QR de Inscripción

**Rama de trabajo:** `feature/afd2026-registration-qr-safety-2026-11-28`
**Base:** `a0c9f02` (merge de PR #6 a `main`)
**Estado:** propuesta y pantalla separada para revisión; sin escrituras en Supabase ni migración aplicada. Preview de esta rama y PR autorizados; sin merge ni deploy de producción.

## Metadata confirmada en lecturas puntuales

La lectura de catálogo adicional encontró la función viva `register_participant`. Esta asigna `participants.price_category` según `origin_kind`: `raifd` → `raifd`, `iglesia_local` → `local`, y el resto → `general`. La RPC existente `confirm_participant` toma su categoría de ese campo y selecciona `price_local`, `price_general`, `price_raifd` o `price_vip` desde `inscription_settings`. No se leyeron filas, valores de configuración ni participantes.

`inscription_settings` tiene `price_local`, `price_general`, `price_vip`, `price_raifd` (numeric), `vip_used`, `vip_quota` y `PRIMARY KEY(event_id)`. Los campos de precio tienen default `0`; no existe una marca separada de precio configurado. Para la nueva ruta QR, una fila existente de `inscription_settings` para el evento constituye la configuración: cualquiera de sus tarifas, incluido `0`, es un importe CUP válido. Si la fila no existe, lookup/aprobación deben bloquearse con configuración ausente; no insertarán una fila ni usarán defaults. Esto no presume que Local sea gratis ni lee importes reales. No hay trigger que mantenga la cuota. La RPC antigua `confirm_participant` sí inserta una fila de settings con defaults si falta; el flujo QR nuevo no repetirá ese comportamiento.

El patrón de capacidad observado en la RPC antigua es `FOR UPDATE` sobre la fila de participante y la fila de settings, seguido del chequeo e incremento de `vip_used`. La PK por evento hace que una función nueva pueda serializar reservas en esa fila; no prueba que el contador histórico esté reconciliado ni que RLS/ejecución real sea correcta. El patrón de idempotencia propuesto es por estado: la misma decisión sobre una inscripción ya confirmada devuelve `already_confirmed` sin escribir ni consumir cupo; una decisión VIP distinta devuelve conflicto. Estos son requisitos para probar, no evidencia de producción.

La RPC QR nueva no existe en el catálogo. El guard de `confirm_participant` continúa siendo demasiado amplio y esta propuesta no lo cambia. Las policies `participants_staff_*` e `inscription_settings_staff` también continúan con el predicado amplio de personal del evento. La nueva vista no usa ninguna de esas rutas para aprobar y nunca llama `confirm_participant`.

## Contrato y pantalla en la rama

- El cliente acepta únicamente `AFD1:<event_uuid>:<qr_token_uuid>`, valida que el evento coincida y manda a lookup solo `p_event` y `p_qr_token`. No construye URLs, logs ni almacenamiento persistente con el QR/token.
- Lookup y aprobación son operaciones separadas. El escaneo solo hace lookup; la mutación requiere un botón explícito. La respuesta mostrada se filtra a folio, nombre, estado, categoría, VIP e importe esperado en CUP; nunca se renderizan token, id interno, C.I. ni contacto.
- Lookup y aprobación requieren una fila de configuración existente para ese evento. Un precio configurado de `0` es válido; una fila ausente bloquea ambas operaciones sin crear defaults.
- La aprobación futura recibe evento+token+decisión VIP, vuelve a validar membresía activa y comisión del mismo evento con scope exacto `inscription_admin` o `inscription_ops`, valida estado y revalida precio/cupo bajo lock en servidor. El precio VIP sustituye al base.
- La página `/equipo/inscripcion-qr` se enlaza desde Inscripción, pero permanece bloqueada: la constante `QR_REVIEW_MIGRATION_APPROVED` es `false`. No abre cámara, no llama RPCs y no muestra botones de aprobación mientras ese bloqueo siga activo.
- La prueba local usa fixtures sintéticos y un mock serializado. Incluye importe `0` con configuración existente y deniega configuración ausente sin crear una fila; no ejecuta Postgres, no aplica RLS ni acredita la autorización del backend.

## Bloqueo exacto y decisión mínima

La regla de precio cero ya está definida: `0` es válido si existe una fila de `inscription_settings` para el evento; si no existe, se bloquean lookup/aprobación sin insertar settings ni asumir un precio gratuito. No se necesita una decisión adicional sobre el significado de `0`.

Sigue faltando una migration aprobada y un entorno de aplicación autorizado donde probar RLS real, autorización, idempotencia y competencia por el último cupo. No se requieren filas reales ni PII; no se solicita permiso para cambiar producción. La cola offline de Check-in permanece intacta.

## Publicación

El usuario autorizó preview de Cloudflare para esta rama, push y apertura de PR para revisión. Esa autorización no incluye merge ni deploy de producción. Ningún cambio de esquema/RLS se aplicó a Supabase.
