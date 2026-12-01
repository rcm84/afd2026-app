# Puerta por dispositivo para Inscripción y coordinación

## Estado de la migración

La migración ya se aplicó en Supabase con `apply_migration`. El historial de solo lectura confirmó `supabase_migrations.schema_migrations.version = 20261201191131` y `name = checkin_inscription_scopes_2026_12_01`. Su registro versionado está en [`supabase/migrations/20261201191131_checkin_inscription_scopes_2026_12_01.sql`](../supabase/migrations/20261201191131_checkin_inscription_scopes_2026_12_01.sql); no debe ejecutarse de nuevo manualmente.

## Qué permite

Las cuentas activas con scope `inscription_admin` o `inscription_ops` pueden preparar y abrir/cerrar su propio dispositivo, descargar el padrón, registrar entradas y sincronizar. Raymer puede abrir/cerrar únicamente su propio dispositivo si la sesión Auth corresponde a su correo confirmado `raymer08023@gmail.com` y tiene una membresía activa `coordinator` para el evento. El rol `coordinator` por sí solo no concede esa excepción.

El permiso de Puerta no concede acceso al padrón, datos de participantes, cámara, registro manual ni confirmación. Esas acciones siguen reservadas a Inscripción. La interfaz consulta `can_manage_checkin_door`, que devuelve solo un booleano; el correo no se incluye en el bundle del cliente. Las RPC de servidor vuelven a validar permisos, evento, usuario y pertenencia del dispositivo.

## Datos y cola offline

La puerta se controla por dispositivo y empieza cerrada (`door_open = false`). Inscripción y Raymer pueden preparar/reutilizar su propio dispositivo, pero el cambio de estado solo modifica una fila activa del evento que pertenezca al usuario autenticado. No se crearon cuentas ni dispositivos durante la integración local, y no se tocaron registros de check-in.

El manifiesto y `submit_checkin` quedan limitados a `inscription_admin`/`inscription_ops`; los envíos requieren la puerta abierta. Si se cierra la puerta, las operaciones offline pendientes se conservan con los mismos `operation_id` y se difiere su próximo intento. Al reabrir el dispositivo, la interfaz de Inscripción puede forzar el reintento sin duplicar ni borrar la cola.

## Límite de lectura de dispositivos

La migración reemplaza `checkin_devices_read` para permitir la lectura del dispositivo propio. Sin embargo, la política permisiva existente `checkin_devices_manage` también permite a coordinadores leer filas de dispositivos; las políticas permisivas se combinan con OR. Esa lectura de metadatos de dispositivos ajenos puede continuar. La migración deja esa política intacta, y los guards de `set_checkin_device_open` siguen impidiendo que un coordinador distinto de Raymer abra o cierre dispositivos ajenos. No se amplió `afd_private.has_scope` ni se modificaron políticas de check-ins o intentos.

## Alcance de validación

Las pruebas locales revisan estáticamente la identidad y autorización, la separación entre control de puerta y acceso al padrón, la preservación de operaciones offline y la correspondencia de los tipos cliente. No vuelven a ejecutar SQL ni consultan o modifican Supabase.
