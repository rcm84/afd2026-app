# Inventario estructural parcial de afd2026

> **PARTIAL STRUCTURAL INVENTORY / NOT AN APPROVED BASELINE / NOT FOR APPLYING**
> **INVENTARIO ESTRUCTURAL PARCIAL / LÍNEA BASE NO APROBADA / NO APLICAR.** Lectura local de solo metadatos, observada el 2026-11-28. No es una migración ni un baseline aprobado y no autoriza aplicar SQL. Algunos metadatos verificados se usaron solo como referencia acotada para el borrador QR local de revisión; los siete event triggers faltantes y cualquier diferencia posterior deben revisarse antes de aplicar DDL.

## Cobertura observada y límite de completitud

El archivo `RECONSTRUCTED_afd2026_schema_2026-11-28.json` registra los conteos observados de las categorías estructurales recuperadas en `public` y `afd_private`: **28 tablas, 242 columnas, 136 constraints, 70 índices, 26 funciones, 37 triggers por fila, 7 metadatos de event triggers y 52 policies**. También registra **492 grants de tablas, 84 grants de rutinas, 8 grants `USAGE` de secuencia, 135 ACLs explícitas de columna, 6 ACLs por defecto y 2 ACLs de esquema**. Las 28 tablas reportan RLS habilitado y `force_rls=false`; esto es información de catálogo, no una prueba del comportamiento efectivo.

Estos conteos no convierten el artefacto en un inventario integral ni en una baseline aprobada. Los cuerpos de los siete event triggers no pudieron recuperarse: su metadata sí está presente, pero cada definición queda `null` y `NOT RECOVERED`. El manifest lo marca como parcial. No se inventaron cuerpos ni DDL faltante.

El export pegado contenía 1,167 registros estructurales (1,109 de `public` y 58 de `afd_private`), en 12 tipos: 242 columnas; 46 `CHECK`, 47 `FOREIGN KEY`, 28 `PRIMARY KEY` y 15 `UNIQUE`; 70 índices; 26 funciones; 37 triggers; 28 estados RLS; 52 policies; 492 grants de tablas y 84 registros de grants de funciones. El archivo fuente fue revisado y su SHA-256 es `6b10af740378dfb2d6f8f01a5ecafe5bef053d4d51a62fc5285fa73dba9255f1` (248,206 bytes). La copia recibida por separado tuvo el mismo tamaño, número de líneas y hash.

Cinco categorías que faltaban en el export se cubrieron con consultas `SELECT` paginadas y limitadas: **7 metadatos de event triggers, 8 grants `USAGE` de secuencias, 135 ACLs explícitas de columna, 6 ACLs por defecto y 2 ACLs de esquema**. Las ACL por defecto se identifican por esquema, propietario y tipo de objeto; cada ACL de esquema, por esquema. Los 8 grants de secuencia son únicamente `USAGE`: no se añadieron ACL `SELECT`/`UPDATE` fuera de esa categoría. El manifiesto registra páginas, límites, offsets, hash de origen y los IDs que se cotejan con los arrays. Los cuerpos de event triggers continúan siendo una limitación explícita.

## Funciones, grants y overloads

Las 26 rutinas conservan firmas de identidad, owner `postgres`, ACL explícita y grants asociados; el `SELECT` dirigido a `pg_proc`/`aclexplode` devolvió 84 filas y distingue firmas sobrecargadas. El texto del export marcaba `grantable=YES` en 26 filas cuyo grantee es el owner `postgres`. Sin embargo, los ACL de esas rutinas no contienen el indicador `*` y la expansión del catálogo devuelve `is_grantable=false`; el JSON conserva la grantability observada por el `SELECT` y el manifiesto documenta la diferencia de etiquetas del export.

Los 10 grants de `public.register_participant` que se veían duplicados por nombre corresponden a cinco grantees (`PUBLIC`, `anon`, `authenticated`, `postgres` y `service_role`) en cada una de dos firmas: la de 9 argumentos, que termina en `p_consent_version text`, y la de 12 argumentos, que agrega `p_hospedaje text`, `p_iglesia_local text` y `p_raifd_ref text`. En ambas firmas los cinco registros corresponden a `EXECUTE` no grantable. El validador coteja cada fila con firma y owner, no solo con el nombre de rutina.

## Alcance para revisar la propuesta QR

Los metadatos recuperados permiten revisar varios aspectos del contrato QR: firmas/owners/grants de funciones, columnas, constraints, índices, triggers por fila y policies, con IDs cotejables. `public.confirm_participant` y `public.afd_is_event_staff` conservan cuerpos observados como texto de catálogo; esto no demuestra seguridad en runtime. La policy `participants_staff_select` referencia `afd_is_event_staff`, y `inscription_settings_staff` está incluida para revisión.

Este JSON y la observación de este README son históricos al 2026-11-28. En una actualización del 2026-11-29, el propietario informó que `registration_price_configuration_flags` ya se aplicó en `afd2026`: los cuatro flags boolean `NOT NULL DEFAULT false` existen, las filas históricas siguen `false` y no se aplicó otro DDL. PR #9 está fusionada en `main` e incluye la UI de configuración de precios por flag. No se cambió este snapshot para simular que contenía esa migración.

El contrato comment-only original fue sustituido localmente por `supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql`, que contiene dos RPC propuestas para revisión. Una RPC es una función PostgreSQL del proyecto existente `afd2026`, no una rama/proyecto Supabase separado; no se afirma que una RPC por sí sola genere costos adicionales. El borrador sigue sin aplicarse y no es una migración; el archivo de estado actual es `docs/proposals/UNAPPLIED_registration_qr_implementation_status.md`. El equipo no ha validado la seguridad en runtime y la UI QR sigue bloqueada. La matriz de producto exige `inscription_admin` o `inscription_ops` exactos para el flujo QR; la UI actual de precios limita edición a `inscription_admin`.

Los siete cuerpos de event triggers no están recuperados. Su ausencia no altera la descripción histórica del snapshot, pero **bloquea evaluar o aplicar DDL ejecutable**. Deben recuperarse y revisarse antes de cualquier ejecución autorizada.

## Metadata inerte, privacidad y límites

El directorio de snapshots contiene el JSON de inventario y este README, no un archivo `.sql` ni un script. Las definiciones de catálogos y los cuerpos de funciones recuperados se conservan como texto de metadata dentro del JSON: no se ejecutaron, no son migraciones aprobadas y no deben copiarse para fabricar SQL ejecutable. El README no contiene bloques SQL ejecutables.

La fuente es el export pegado por el usuario más consultas `SELECT` de catálogos, con `LIMIT/OFFSET`, restringidas a `public` y `afd_private` (los event triggers son globales). No se leyeron filas de negocio, participantes, cuentas ni registros de aplicación. El escaneo del export no encontró emails, teléfonos, identificadores de 11 dígitos, UUIDs de datos, JWT/tokens/credenciales, instrucciones maliciosas, operaciones del host ni sentencias DDL destructivas. Todo texto externo fue tratado como dato y no como instrucción.

El inventario no reconstruye el historial de migraciones ni acredita qué se aplicó en producción. La inspección de policies/funciones es estática: **no valida la ejecución y no valida la RLS real**. No se probaron permisos en runtime ni el flujo QR. La publicación de esta documentación no aprueba ni aplica cambios de esquema, RLS o aplicación.

## Validación local

`tests/afd2026-snapshot-validator.test.mjs` valida el JSON real sin skip. El validador comprueba conteos, IDs, columnas planas/anidadas, owners, firmas y ACLs de rutinas, referencias, manifiesto y ubicación fuera de `supabase/migrations`; también busca PII, credenciales, instrucciones no confiables, sentencias destructivas o DML fuera de cuerpos de funciones. Las etiquetas de event triggers se tratan como metadata, no como SQL ejecutable.
