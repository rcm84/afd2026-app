# AFD2026 — Estado local del QR de Inscripción

- **Rama:** `feature/afd2026-registration-qr-config-guard-2026-11-28`
- **Base:** `a5654146b4aa33dac050d999f5b9518c76764496` — merge de [PR #7](https://github.com/rcm84/afd2026-app/pull/7) a `main`.
- **Estado:** propuesta comment-only; UI separada y bloqueada. Sin acceso o escrituras a Supabase en esta rama, sin migration QR aplicada, sin merge ni deploy de producción.

## Qué se verificó

`origin/main` contiene solo las migraciones incrementales `002_participant_roles.sql` y `003_team_panels.sql` bajo `supabase/migrations`. La 002 declara que depende de `001` (`AFD_001_schema_rls.sql`), que no está versionada en el repo; la 003 exige el esquema original y la 002. La línea base aplicada/aprobada no está disponible en el repo.

No hay entorno local gratuito listo: Docker y Supabase CLI no están instalados, falta `supabase/config.toml` y no hay contenedores Supabase en ejecución. No instalé herramientas ni inicié servicios; no conecté a producción ni hice lecturas/escrituras de base de datos. Por tanto, no es posible validar RLS real localmente.

El snapshot `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json` está rotulado como inventario estructural parcial/no aprobado/no aplicable. El README informa siete event triggers sin definiciones recuperadas y advierte que el inventario no es baseline. Una consulta local dirigida al snapshot encuentra `price_local`, `price_general`, `price_raifd` y `price_vip` como `numeric(12,2) NOT NULL DEFAULT 0`; no aparece un marcador de configuración explícita por precio en ese inventario parcial. La lectura catalogal previa documentada en la propuesta QR también advirtió que no existe un indicador separado; no se usará el snapshot parcial como sustituto de la baseline ni se asumirá que la fila por evento demuestra que un cero fue elegido intencionalmente.

## Contrato de seguridad y bloqueo de precio

- El QR es `AFD1:<event_uuid>:<qr_token_uuid>`; una futura RPC resolvería solo la igualdad exacta evento+token, con respuesta mínima. El escaneo no confirma; un toque explícito de Confirmar separa lookup y mutación.
- Cada RPC deberá revalidar sesión no anónima, membresía activa del evento y `commission_members` enlazada a `commissions.scope` exactamente `inscription_admin` o `inscription_ops`. No se usa `confirm_participant` ni el guard amplio de personal/coordinador.
- La transición solo permite participante activo/preinscrito; mismo resultado ya confirmado es idempotente, decisión VIP distinta es conflicto. Precio y cupo se revalidan en servidor bajo transacción/lock; VIP reemplaza la categoría base y consume una sola plaza.
- `0 CUP` será válido solo si un marcador/representación autoritativa prueba que el precio de esa categoría fue configurado explícitamente. Una fila de settings, por sí sola, no basta cuando la columna tiene `DEFAULT 0`. Falta de fila, marcador o precio significa error; nunca crear defaults ni convertir ausencias en cero.
- La UI fusionada por PR #7 conserva la ruta separada `/equipo/inscripcion-qr`, pero el shell bloqueado no monta hooks de acceso, consultas Supabase, cámara ni RPC; `QR_REVIEW_MIGRATION_APPROVED` sigue en `false`.
- Los tests locales usan fixtures sintéticos y mocks. Cubren el contrato, no ejecutan Postgres ni prueban RLS/backend real.

## Bloqueo exacto y siguiente paso mínimo

No es seguro escribir SQL ejecutable ni habilitar la UI: faltan una baseline completa/aprobada y un entorno local gratuito que la contenga; además, la estructura disponible con precios `NOT NULL DEFAULT 0` no distingue de forma demostrable un cero explícito de un cero heredado del default. Una futura migration aprobada debe incorporar una señal explícita por tarifa (o una representación equivalente sin default ambiguo) y definir el error ante precio/configuración ausente. No se debe adivinar el nombre ni el diseño concreto sin la baseline.

La propuesta permanece comment-only fuera de `supabase/migrations`; se mantiene intacta la cola offline de Check-in. No se solicitan datos personales, rama Supabase de pago, ni cambios de producción. RLS real queda sin probar.
