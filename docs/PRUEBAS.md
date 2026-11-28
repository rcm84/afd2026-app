# Pruebas RLS y en modo avión — para el equipo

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

## Auditoría adicional: altas múltiples de Inscripciones sin conexión

### Resultado de inspección local (2026-11-28)

#### Verificaciones automatizadas de esta revisión

- `npm run check`: pasó; no reportó errores de TypeScript.
- `npm run test:unit`: pasó **11/11** pruebas. Incluye pruebas del helper RAIFD y de los conteos de hospedaje.
- `git diff --check`: pasó.
- `supabase/tests/rls.sql` existe como prueba SQL manual, pero no se ejecutó en esta revisión. Su resultado no sustituye una validación con sesiones reales y políticas RLS del proyecto de pruebas.

#### Estado actual y cobertura pendiente

- **Inscripción múltiple/offline: no implementada; no marcar como aprobada.** La pestaña de altas de comisión está bloqueada y no permite guardar registros desde el panel. `RegistrationPage.tsx` envía una inscripción individual en línea mediante `register_participant`. La cola `db.ops` y `src/lib/sync/checkin.ts` son solo para check-in de puerta; no existe cola local ni sincronización offline de altas. La configuración PWA por sí sola no demuestra el flujo offline.
- **RAIFD: helper probado, panel no integrado.** El helper de cotejo tiene cobertura unitaria, pero no está conectado a una pantalla; `/equipo/raifd` sigue siendo marcador. El panel de inscritos/faltantes y el cotejo con el directorio siguen pendientes. Los tests unitarios del helper no validan la integración con datos reales.
- **Hospedaje: cobertura parcial.** Las pruebas unitarias actuales cubren conteos, deduplicación por C.I., preferencias contradictorias, C.I. inválida y estados inactivos. Se detectó que el filtro/listado puede incluir filas inactivas mientras `lodgingCounts.ts` las excluye. Falta una prueba de interfaz que asegure que conteos y resultados filtrados usan el mismo criterio. Según el requisito confirmado, probar que se cuenten preinscritos y confirmados, y que una transición de estado no duplique a la persona.
- **Rol/consulta de Inscripción: falta cobertura de acceso en interfaz.** `InscriptionPanel.tsx` inicia la consulta de participantes antes de rechazar roles sin permiso. Añadir una prueba que compruebe que usuarios fuera de admin/operaciones no disparan la consulta, y que los autorizados cargan solo los campos necesarios. La prueba automatizada de UI no reemplaza la validación de RLS con sesiones reales en un proyecto de pruebas.
- **Validación de navegador/PWA y RLS real: pendiente.** En esta revisión no se ejecutó build, prueba en navegador, instalación PWA, modo avión, service worker ni prueba con usuarios reales/RLS. No se contactó Supabase.

### Protocolo de aceptación cuando el flujo esté disponible

Ejecutar solo en un proyecto y cuentas de prueba, nunca en producción. Usar una instalación PWA del mismo origen, un usuario de comisión de Inscripciones autorizado y un segundo usuario sin esa autorización. Preparar identidades ficticias y valores de prueba; no introducir datos personales reales.

1. **Autorización y lote:** con el usuario autorizado, guardar consecutivamente al menos tres personas distintas desde el formulario de altas del equipo. Cada alta debe quedar asociada al evento correcto y recibir identificador/folio/QR propios, sin mezclarse con la persona anterior. Repetir con el usuario no autorizado y confirmar que no puede crear registros. Registrar si el producto interpreta “múltiples” como varios envíos consecutivos o como un lote en un solo formulario.
2. **Captura offline y persistencia:** preparar la PWA en línea y cargar lo que el formulario necesite; activar modo avión y confirmar que la interfaz no presenta errores falsos de éxito servidor. Guardar las tres altas localmente, con estado pendiente visible y un identificador estable por operación. Cerrar y volver a abrir la misma PWA sin red: los datos, el orden y los IDs deben conservarse; una recarga o doble toque no debe crear una copia local. Validar campos obligatorios y confirmar que una alta incompleta no entra en la cola.
3. **Regreso de conexión:** reactivar la red y observar sincronización automática o iniciar el control manual previsto. Cada operación debe enviar el mismo ID local, quedar confirmada con folio/QR de servidor y desaparecer de pendientes solo tras recibir acuse. Repetir sincronización y comprobar que no aparecen duplicados en el servidor ni folios repetidos. Cortar la red a mitad de lote y verificar que solo se marquen como confirmadas las filas con acuse; las restantes deben conservarse para reintento.
4. **Respuesta perdida e idempotencia:** en un entorno de prueba instrumentado, permitir el commit de una alta y perder su respuesta antes de que el cliente la procese. El siguiente reintento debe usar el mismo ID de operación y resolver el mismo registro, no crear otra persona/folio. Un corte anterior al commit no sustituye esta prueba.
5. **Permisos y recuperación:** verificar que la cola está ligada al evento y usuario que creó las altas. Con sesión vencida, renovar con la misma cuenta y sincronizar sin cambiar IDs. Tras revocación de permisos, no borrar ni descartar las filas locales: deben quedar claramente pendientes/bloqueadas para revisión y nunca enviarse bajo otra cuenta.
6. **Hospedaje:** usar registros de prueba con las opciones de hospedaje previstas y comprobar que los conteos/listados incluyen tanto preinscritos como confirmados. Al pasar una misma persona de preinscrito a confirmado, no debe desaparecer ni contarse dos veces. Revisar que el estado se refleje correctamente tras sincronizar y al volver a cargar los reportes.
7. **Categorías y VIP:** configurar precios distintos en el proyecto de prueba para las categorías disponibles; no asumir importes predeterminados. Confirmar una persona por categoría y validar que se aplique el valor configurado correspondiente. Para una persona VIP, comprobar que el precio VIP configurado sustituye al precio de su categoría original y no se suma a él. Repetir con una alta capturada offline y comprobar el mismo resultado tras sincronización/confirmación.
8. **Conservación de PWA:** comprobar que la pantalla de altas y el shell de la app pueden reabrirse en el mismo dispositivo sin red, que el service worker sigue controlando la página y que la cola de check-in existente continúa funcionando. La incorporación de altas offline no debe borrar ni alterar manifests, IDs ni operaciones pendientes de puerta.

Antes de iniciar la prueba funcional, definir con el equipo la regla de duplicidad de identidad (por ejemplo, documento ya registrado), el comportamiento esperado al resolver conflictos y qué categorías/estados alimentan cada reporte de hospedaje. Documentar resultados, navegador/dispositivo, usuario de prueba y evidencia por cada caso; no declarar aprobados los casos que no se ejecutaron.


## RAIFD: cotejo de los dos pastores de un registro

### Preparación

El helper RAIFD tiene pruebas unitarias, pero el cotejo aún no está integrado en el panel: `/equipo/raifd` sigue siendo un marcador. Este apartado define la cobertura de integración/aceptación que falta; no implica que el panel o el cotejo del directorio real ya estén implementados ni probados. Usar como referencia `DIRECTORIOOCT2026.pub` (directorio RAIFD de octubre de 2026). En un entorno de pruebas aislado, elegir un registro que enumere dos pastores y designarlos **P1** y **P2**; crear inscripciones sintéticas con esos nombres y no copiar datos personales al reporte. En cada caso, comparar cada nombre inscrito contra ambos nombres del mismo registro, sin depender del orden en que aparezcan. No hacer asociaciones manuales durante los casos.

### Casos y resultado esperado

1. **Solo P1 inscrito:** una inscripción que coincide únicamente con P1 debe marcar P1 como presente y reportar a P2 como faltante, automáticamente y sin pedir que alguien vincule la pareja.
2. **Solo P2 inscrito:** repetir invirtiendo los papeles; P2 debe marcarse presente y P1 como faltante.
3. **Orden inverso:** presentar primero a P2 y después a P1, aunque el directorio los enumere P1/P2. Ambos deben reconocerse y no debe reportarse ningún faltante. Repetir el caso con el orden de entrada invertido para confirmar que el resultado no depende de la secuencia.
4. **Ambos inscritos:** con una inscripción válida y única para cada pastor, ambos quedan presentes y no se informa faltante.
5. **Duplicados:** duplicar la inscripción de P1 (mismo registro repetido o dos filas con el nombre de P1). El duplicado puede señalarse por separado, pero solo satisface a P1: P2 sigue faltante. No contar las dos filas de P1 como si fueran la pareja ni ocultar el faltante. Si P1 y P2 están ambos inscritos, un duplicado adicional no cambia el estado de presencia de la pareja.
6. **Variantes inequívocas:** probar diferencias de mayúsculas/minúsculas, tildes y espacios sobrantes o repetidos que, tras normalización, identifiquen de forma única a P1 o P2. Debe reconocerse al pastor correspondiente y conservarse el resultado de faltante correcto.
7. **Ambigüedad:** probar un nombre parcial o variante que pueda corresponder a P1 o P2, o a más de un registro. No asignarlo automáticamente ni tratarlo como una coincidencia confirmada; señalar la ambigüedad y dejar el estado de la pareja como no concluyente, sin declarar completa una pareja que no se pudo verificar. No usar coincidencia difusa ni asociación manual para forzar el resultado.
8. **Sin coincidencia:** inscribir únicamente a una persona sintética cuyo nombre no coincida con P1 ni P2. No asociarla manualmente; reportar a ambos pastores como faltantes y mantener la inscripción no coincidente separada.

Registrar el resultado por caso y comprobar explícitamente que un faltante se calcula contra el otro pastor del mismo registro RAIFD, nunca contra una pareja de otro registro. Si una variante no es inequívoca, reportar la ambigüedad en lugar de adivinar. No declarar aprobada ninguna prueba que no se haya ejecutado.
