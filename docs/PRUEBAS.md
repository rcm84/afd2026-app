# Pruebas locales y modo avión — para el equipo

## RLS reproducible

Prepara seis cuentas separadas: visitantes A y B con pases del proyecto de pruebas; operario de Inscripciones con dispositivo activo; operario de una comisión general; coordinador; y usuario revocado con membresía inactiva. A debe tener un pase activo sin check-in previo. Abre `supabase/tests/rls.sql`, rellena los seis UUID al inicio y ejecútalo completo en el proyecto de pruebas. La prueba cambia el rol SQL y los claims para simular la API; las escrituras de prueba se revierten al final. Un error detiene la transacción; no cambies a `commit` para recuperar la sesión. Un resultado satisfactorio no sustituye probar la API con usuarios reales.

Desde ventanas/perfiles separados y usando las sesiones reales (`anon` sin sesión, visitante A/B, Inscripciones, Hospedaje, Alimentación, general, coordinador y revocado), verifica adicionalmente:

- Anónimo sin sesión: evento y contenido publicado visibles; no participantes, teléfonos, avisos internos, borradores, puerta ni ejecución de RPC privadas.
- Visitante anónimo autenticado: registra su propio pase, incluso con un WhatsApp ya utilizado por otro; un reintento con el mismo usuario devuelve el mismo folio. No aprueba invitado/servidor ni ve registros ajenos.
- Hospedaje: su comisión puede consultar su padrón vía RPC; no puede descargar manifiesto de puerta ni editar Alimentación. Alimentación y Transporte: solo sus propios registros. Una comisión general no puede inyectar un registro de Hospedaje o Alimentación bajo su propio `commission_id`. Un usuario de Inscripciones no puede usar un dispositivo asignado a otro usuario.
- Coordinador: publicar borrador completo con `p_expected_active` correcto; luego repetir con un segundo borrador y el mismo anterior esperado, y exigir `CONFLICT_REFRESH_REQUIRED`. El público solo ve el release publicado. La primera publicación envía `null` como activo esperado. Verifica que no se pueda modificar una sesión de release publicado.
- Revocado: RPC denegadas online; comprobar que su manifest previo solo permanece en el teléfono que ya lo descargó y que los pendientes quedan en revisión al intentar enviarlos tras revocación.
- Comprueba en Network que las llamadas usan la clave pública junto con el token de la sesión. No uses una clave administrativa para demostrar que RLS funciona.

## Modo avión: instalación y preparación

1. Usa `npm run build` y `npm run preview` o un despliegue HTTPS de pruebas. No uses `npm run dev` para validar reapertura offline. En Android evita una IP local `http://...`: la cámara y el service worker requieren contexto seguro. Mantén el mismo origen, perfil de navegador y modo PWA durante toda la prueba.
2. En un perfil visitante crea varios pases de prueba. Guarda su PNG o muéstralos en otro dispositivo. Conserva uno para un duplicado entre teléfonos y otro para probar búsqueda. Para el caso cancelado, marca uno como cancelado **antes** de descargar el manifiesto. Para desconocido, usa un QR ajeno al evento o un pase posterior a la descarga.
3. Con conexión, entra con el usuario de Inscripciones. Abre Puerta → Buscar dispositivos autorizados → elige su dispositivo → Descargar padrón. Confirma que muestra personas, folios, hora y manillas. Haz una primera prueba de permiso de cámara. En DevTools, comprueba que el service worker está activo y controla la página; recarga una vez en línea y repite si aún no la controla. Mantén la URL de Puerta en el historial o como marcador.

## Modo avión: caso principal

1. Activa modo avión (comprueba que Wi-Fi también esté apagado). Cierra la cámara si estaba abierta; vuelve a abrirla y escanea un pase activo sin llegada, o registra el mismo caso por folio/nombre. Debe mostrar **Pendiente de sincronizar**, no **Entrada correcta**. Debe quedar una fila pendiente con un `id` en IndexedDB (`afd-real-v1`, tabla `ops`).
2. Vuelve a presentar el mismo pase en ese teléfono. Debe indicar duplicado y no aumentar el contador. Prueba un desconocido y un cancelado: deben verse en rojo y no generar una fila de salida. Usa un segundo pase activo para probar búsqueda por nombre con tilde y por folio exacto.
3. Cierra completamente la pestaña o la PWA. Sin salir de modo avión, vuelve a abrir la misma URL de Puerta. Debe cargar el shell sin servidor, mostrar el mismo padrón, las operaciones pendientes y conservar exactamente los mismos identificadores. No debe solicitar autenticación remota para abrir el padrón ya preparado.
4. Desactiva modo avión. Mantén Puerta visible. Verifica sincronización automática o pulsa **Sincronizar**. Las pendientes deben pasar a confirmadas y la BD debe tener una sola fila en `checkins` por pase. Si la sesión ha expirado, renueva en Equipo con la misma cuenta; los IDs no deben cambiar.
5. Prueba respuesta perdida: en un ensayo instrumentado, deja que Supabase confirme una `submit_checkin`, pero interrumpe la respuesta antes de que el cliente la procese; confirma que el siguiente POST lleva el mismo `p_operation` y que sigue existiendo solo una entrada y un intento para ese ID. Si no puedes reproducir el fallo de red exacto, verifica la idempotencia del servidor mediante la prueba SQL; un simple corte antes del POST no simula un commit con respuesta perdida.
6. En dos teléfonos, prepara dos dispositivos activos distintos. Escanea el mismo pase sin red en ambos. Al recuperar red, comprueba un `accepted` y un `duplicate`, con una sola fila de `checkins`. No esperes que los dos teléfonos desconectados se conozcan entre sí.
7. Registra una entrada offline, desactiva el dispositivo en Supabase y reconecta. Debe ir a revisión sin desaparecer. Reactívalo y pulsa Reintentar en revisión: mismo ID, un único resultado servidor. Nunca borres el almacenamiento del teléfono para resolver una cola.

## Integración local: Inscripción, RAIFD, Hospedaje y cuota VIP

### Verificaciones ejecutadas en esta rama

- `npm run test:unit`: **90/90** pruebas aprobadas. Incluyen comprobaciones estáticas y mocks; no demuestran el comportamiento real de PostgreSQL, permisos o concurrencia.
- `npm run check`: completó TypeScript sin errores.
- `npm run build -- --outDir /tmp/afd2026-integrated-pr-final2`: compiló correctamente; el bundle JavaScript principal fue de 948.73 kB. Vite mostró el aviso de chunk mayor de 500 kB.
- `git diff --check`: pasó.
- Parser local `pglast`: parseó la migración integrada (45 sentencias) y el borrador QR (8 sentencias); además parseó cinco cuerpos PL/pgSQL y cuatro bloques `DO` de la migración. Esto es análisis sintáctico local, no una ejecución en PostgreSQL.
- Conteo estático del seed: 63 registros únicos y 105 identidades únicas; las entradas dudosas siguen marcadas para revisión. Una búsqueda del bundle compilado no encontró el componente/ruta del Directorio de comisiones ni los nombres de ejemplo del directorio RAIFD.
- La revisión del diff no encontró cambios en archivos de Check-in, sincronización, service worker ni cola offline. No se hizo una prueba visual en navegador ni una prueba real en modo avión durante esta integración.

### Contrato de la aplicación

- **Formulario público:** registra una sola persona y muestra su pase individual. La C.I. es única por evento; un duplicado se rechaza explícitamente. Si la sesión pública ya tiene un pase, se dirige a «Mi pase» en lugar de reutilizar la identidad para crear una segunda persona.
- **Altas de equipo:** Inscripción reutiliza los mismos campos y opciones del formulario público, una persona por envío. Cada envío usa `register_inscription_participant`, exige una cuenta de equipo activa con scope exacto `inscription_admin` o `inscription_ops`, registra el actor que hizo el alta y muestra únicamente el QR recién creado. No se crean cuentas anónimas de staff ni se devuelve un pase existente como nuevo.
- **RAIFD:** el formulario manda el origen seleccionado y el servidor valida el nombre contra un directorio privado. El frontend no contiene el roster ni hace el cotejo local. La RPC `get_raifd_report` es paginada y requiere una membresía activa de la comisión RAIFD del mismo evento; separa inscritos, faltantes exactos y pendientes de revisión, sin devolver C.I., token QR o ID interno. El CSV se genera a partir de esa respuesta.
- **Origen y opciones Local:** RAIFD, Local o General son opciones excluyentes. Local permite Servicios y Venta de alimento; ambas opciones se validan y persisten como datos estructurados.
- **VIP:** el máximo es fijo en 100 asignaciones por evento y solo limita la asignación VIP. No limita el total de inscripciones ni las altas de Inscripción. Al agotarse, la acción VIP se desactiva y se mantienen disponibles los registros y confirmaciones sin VIP.
- **Hospedaje:** el panel es una lectura de las preferencias registradas en Inscripción; no crea, asigna ni confirma alojamientos.
- **Directorio de comisiones:** se retiraron la pantalla, sus rutas y enlaces. No se borraron usuarios, membresías ni filas de Supabase.
- **Scope heredado `registration`:** sigue protegiendo el padrón/manifiesto usado por el flujo existente de participantes y Check-in; no aparece en la allowlist de comisiones ni en el directorio eliminado. Se dejó intacto para preservar ese flujo; cambiar su autorización requiere revisar por separado `get_checkin_manifest` y el contrato de Check-in.
- **Revisión QR:** la pantalla sigue bloqueada por `QR_REVIEW_MIGRATION_APPROVED = false`; no inicia la cámara ni llama a las RPC. Su borrador permanece en `supabase/proposals` y ahora usa también el tope VIP literal de 100.
- **Check-in/PWA:** no se cambiaron sus pantallas, manifiesto, cola offline ni sincronización.

### Estado de backend y pruebas pendientes

La migración `supabase/migrations/20261129200000_integrated_team_registration_raifd_vip.sql` forma parte de la propuesta de esta rama, pero **no se ha aplicado a Supabase real**. No se consultó el catálogo remoto ni se desplegó. El snapshot local es parcial, no una baseline aprobada, y no recuperó siete event triggers. Antes de cualquier aplicación deben revisarse el catálogo actual, los datos, constraints, grants, exposición de esquemas, triggers y el runner de migraciones; el SQL y las pruebas locales no prueban RLS, ACL efectivas, rollback, persistencia ni concurrencia reales.

En un entorno de pruebas autorizado queda validar varias altas consecutivas, auditoría del actor, rechazo de C.I. duplicada, el reporte RAIFD con sesiones reales y el límite VIP bajo concurrencia. También siguen pendientes las pruebas RLS y modo avión descritas arriba. No reutilices para registros offline la cola de Check-in.

## RAIFD: protocolo histórico de cotejo de dos pastores

Los siguientes casos documentan un modelo anterior de parejas con dos pastores y no se aplican automáticamente a la transcripción actual de 63 registros, que contiene entradas de una o dos personas y lecturas inciertas. No prueban el reporte actual ni autorizan a tratar coincidencias difusas como confirmadas.

1. **Solo P1 inscrito:** P1 presente y P2 faltante dentro del mismo registro.
2. **Solo P2 inscrito:** repetir invirtiendo los papeles.
3. **Orden inverso:** presentar P2 y después P1; el resultado no depende del orden.
4. **Ambos inscritos:** una inscripción única para cada persona debe completar el registro.
5. **Duplicados:** duplicar una persona no cuenta como la pareja; el otro pastor sigue faltante.
6. **Variantes inequívocas:** diferencias de mayúsculas/minúsculas, tildes y espacios solo se aceptan si identifican una identidad de forma única.
7. **Ambigüedad:** un nombre que pueda corresponder a más de una identidad queda en revisión manual; no se adivina.
8. **Sin coincidencia:** una persona sintética ajena al directorio no satisface ninguna identidad.

Registra resultados solo cuando esas pruebas se ejecuten. Un faltante siempre se calcula contra las identidades del mismo registro; una variante no inequívoca se reporta para revisión, no como coincidencia confirmada.
