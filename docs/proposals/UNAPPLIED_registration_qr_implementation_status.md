# AFD2026 — Estado local del QR de Inscripción

## Situación actual

- La rama local de trabajo es `feature/afd2026-registration-qr-ui-gated-2026-11-29`, creada desde `origin/main` en `4806aa21f027a8d5124fc7c7799701f04ab600ad`. La rama previa `chore/reconcile-registration-price-config-migration` se conserva intacta.
- Las PR #10, #11 y #12 aparecen fusionadas en GitHub y sus merges están en `main`; la referencia `origin/main` se actualizó antes de crear esta rama.
- **Aplicación verificada en una sesión separada:** según el reporte del líder, se aplicaron las migraciones `confirm_participant_hardening` y `registration_qr_rpc_contract` al proyecto existente `afd2026`. Una lectura posterior del catálogo en esa sesión confirmó en `public` las tres funciones (`confirm_participant`, `lookup_registration_qr`, `approve_registration_qr`), owner `postgres`, `SECURITY DEFINER`, `search_path=''` y ACL `EXECUTE` solo para `authenticated`; el historial registra ambas migraciones. La rama de UI actual no hizo esas consultas ni ejecutó SQL.
- La nota anterior se redactó con “Estado informado por el propietario, no comprobado independientemente” y decía que `lookup_registration_qr`, `approve_registration_qr` y la versión reforzada de `confirm_participant` se habían aplicado según lo informado. También decía que esta rama “no consultó Supabase, no ejecutó SQL ni verificó el catálogo remoto”. Esa descripción era correcta para la rama en ese momento; la lectura posterior verificada ocurrió en otra sesión, no aquí.
- También se había informado que la migración `registration_price_configuration_flags` ya estaba aplicada. La lectura posterior de otra sesión confirmó `price_local_configured`, `price_general_configured`, `price_raifd_configured` y `price_vip_configured` como `boolean NOT NULL DEFAULT false`; las filas históricas en `false` permanecen así, sin backfill. Una lectura reciente informó una fila de settings y los cuatro flags en `false`. Esta rama no volvió a leer esos valores.
- En esta rama no se modificó Supabase: no hubo DDL, migración, escritura, lectura directa ni creación de recursos.

## Integración de la pantalla

La ruta `/equipo/inscripcion-qr` enlaza la pantalla con el helper local `src/features/team/registrationQrReview.js`:

1. `lookup_registration_qr` recibe únicamente `p_event` y `p_qr_token`, después de validar el formato exacto `AFD1:<evento>:<token>` y exigir que el evento coincida.
2. El lookup solo muestra la lista mínima del contrato local: folio, nombre, estado, confirmación, categoría, VIP e importes en CUP. No devuelve ni presenta token, ID interno, C.I. o contacto.
3. `approve_registration_qr` es una llamada aparte, disponible solo tras el botón explícito de confirmar. VIP es opcional y reemplaza, no suma, el precio de categoría.
4. La UI verifica los alcances `inscription_admin` o `inscription_ops` como defensa en profundidad. La autorización del servidor sigue siendo obligatoria.

Las firmas y campos que usa el cliente coinciden con el contrato de referencia local en `supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql`. Otra sesión leyó las firmas desplegadas y reportó que las tres funciones existen; esta rama no hizo una comparación directa con el catálogo ni una prueba de llamada autenticada.

## La función sigue apagada

`QR_REVIEW_MIGRATION_APPROVED` permanece en `false`, y el flag de build `VITE_AFD2026_REGISTRATION_QR_REVIEW` debe ser exactamente `true` además de esa aprobación. Con la configuración actual la página muestra un aviso de función desactivada: no hace lookup, no aprueba y no inicia la cámara. La ruta general de equipo todavía puede validar sesión/membresía; eso no es una llamada a las RPC QR.

**No se afirma que el flujo real esté activo.** La prueba controlada con una cuenta autorizada de Inscripción y credenciales aprobadas sigue pendiente; hasta terminarla y contar con autorización expresa, no se debe cambiar el feature gate ni habilitar la cámara.

## Alcance y verificación

Las pruebas locales usan fixtures, mocks y comprobaciones estáticas. Cubren separación lookup/aprobación, campos mínimos, errores, alcance frontend, flag apagado y ausencia de llamadas QR al permanecer apagado. No prueban PostgreSQL, RLS, grants efectivos, transacciones, concurrencia ni despliegue remoto.

Se mantienen sin cambios `src/features/checkin/CheckinPage.tsx`, `src/lib/sync/checkin.ts`, `src/lib/db/offline.ts`, las RPC/policies de Check-in, su cola offline y la ruta `/equipo/puerta`. Esta rama local no se publicó: sin push, PR, commit, merge ni deploy.

## Contexto histórico del contrato

El archivo `supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql` permanece bajo `proposals`, no en `supabase/migrations`; su presencia no es el historial autoritativo de aplicación ni demuestra por sí sola el estado remoto. La aplicación de las migraciones y la lectura posterior del catálogo descritas arriba se verificaron en otra sesión. El snapshot `supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json` sigue siendo una instantánea previa a los flags, parcial y no aprobada como baseline; dejó sin recuperar siete event triggers. Esta rama no comprobó los triggers ni probó las funciones con una cuenta de Inscripción.
