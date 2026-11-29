# Contrato backend mínimo: búsqueda QR y confirmación de inscripción

**Vigencia: diseño conceptual histórico; no es el contrato actual de la interfaz.** La operación y los campos descritos abajo —`lookup_participant_by_qr(p_event, p_qr)` con `participant_id`, y confirmación mediante `confirm_participant`— no coinciden con el cliente local actual, que usa `lookup_registration_qr(p_event, p_qr_token)` y `approve_registration_qr(p_event, p_qr_token, p_make_vip)` con una lista mínima distinta. El propietario informó que las dos RPC QR y la versión reforzada de `confirm_participant` se aplicaron a `afd2026`; esta tarea no consultó Supabase ni verificó esas firmas o respuestas. Para el contrato de referencia vigente del cliente, véanse [`docs/proposals/UNAPPLIED_registration_qr_review_contract.md`](proposals/UNAPPLIED_registration_qr_review_contract.md) y [`docs/proposals/UNAPPLIED_registration_qr_implementation_status.md`](proposals/UNAPPLIED_registration_qr_implementation_status.md). Este archivo queda como antecedente conceptual, no como API desplegada.

## Diseño conceptual original (histórico)

Separar la consulta exacta de un QR de las operaciones offline de entrada:

1. Añadir conceptualmente una consulta autenticada que resuelva **un QR completo** `AFD1:<event_id>:<qr_token>` dentro de un único evento y devuelva solo los datos operativos mínimos.
2. Endurecer en el backend `confirm_participant` para que cada aprobación —con o sin VIP— vuelva a comprobar el evento, el estado del participante y que quien llama tenga alcance `inscription_admin` o `inscription_ops`. La visibilidad de botones en el cliente no es autorización.
3. Mantener confirmación y asignación de VIP como una sola operación atómica. El precio VIP, si se aplica, **reemplaza** el precio de la categoría y se expresa en **CUP**; no se suma.
4. No tocar `get_checkin_manifest`, `submit_checkin`, el manifiesto offline ni la cola local de check-in. La búsqueda/aprobación propuesta es en línea; no crea una nueva cola ni reutiliza la cola de puerta.

La forma del QR se confirma en `src/features/registration/PassPage.tsx`; `src/lib/sync/checkin.ts` ya valida el prefijo, el evento, un token UUID y que no haya segmentos adicionales para el check-in.

## Contrato conceptual

### Consulta acotada

**Operación propuesta:** `lookup_participant_by_qr(p_event, p_qr)` —nombre y firma conceptuales, pendientes de revisión.

- `p_event` es el evento activo de la sesión de equipo. El backend valida que el ID de evento incluido en el QR coincide exactamente con él.
- `p_qr` es el contenido completo del QR. Se acepta únicamente el formato exacto `AFD1:<event_id>:<qr_token>`; se rechazan prefijos desconocidos, segmentos extra, token malformado y evento distinto. Sin búsqueda por prefijo, comodines, CI, nombre ni token parcial.
- Resolver por coincidencia exacta de evento y token y devolver como máximo un participante. Si el modelo real no garantiza unicidad, una coincidencia duplicada debe producir `AMBIGUOUS_QR`, nunca elegir una fila arbitraria.
- No devolver ni repetir el token QR. Evitar registrarlo en logs, analítica, errores, URL o cachés compartidos.

**Respuesta de éxito mínima sugerida:** `participant_id`, `full_name`, `registration_number`, `status` (`active`/`cancelled`), `confirmation_status` e `is_vip`. No incluir C.I., teléfono/WhatsApp, iglesia, provincia, hospedaje ni otros datos del listado operativo. No incluir precio calculado aquí salvo que el requisito de UI lo necesite y el campo/semántica estén confirmados en un baseline aprobado.

Ejemplo ilustrativo, no un resultado real:

```json
{
  "participant_id": "<uuid>",
  "full_name": "<nombre>",
  "registration_number": 123,
  "status": "active",
  "confirmation_status": "preinscrito",
  "is_vip": false
}
```

Para token inválido, formato incorrecto o evento que no coincide, devolver un error estable sin revelar si existe un participante en otro evento. Para QR válido sin coincidencia, `NOT_FOUND`; para registro cancelado, exponer como máximo el estado mínimo necesario y no permitir aprobarlo.

### Confirmación / VIP

> **Permisos supersedidos por el contrato QR vigente:** `inscription_admin` tiene control total, incluido revisar y aprobar; `inscription_ops` también puede preinscribir, revisar y aprobar. La afirmación histórica de que solo Ops muestra o ejecuta las acciones de aprobación ya no refleja el alcance acordado.

La UI actual invoca `confirm_participant(p_event, p_participant, p_make_vip)` en `src/features/team/InscriptionPanel.tsx`. Mantener la intención de esa operación, pero aplicar autorización en el backend en cada llamada:

- Exigir sesión autenticada no anónima y membresía activa del mismo evento con rol `staff` o `coordinator`, según el modelo de acceso local.
- Además, comprobar que el usuario pertenece a una comisión del mismo evento cuyo `commissions.scope` sea exactamente `inscription_admin` o `inscription_ops`, mediante la relación de membresía correspondiente. No aceptar solo `afd_is_event_staff(event_id)`: ese predicado permite un conjunto más amplio que el permiso de aprobación/VIP.
- No inferir permiso de escritura por ser `coordinator`, `staff`, `lead` o `member` a secas. `src/features/team/access.tsx` deriva el permiso especializado del alcance de la comisión y excluye explícitamente al coordinador de `inscriptionAdmin`/`inscriptionOps`. El backend debe reproducir una regla aprobada y explícita, no confiar en el cliente.
- Verificar de nuevo que `p_participant` pertenece a `p_event` y es elegible; un ID enviado por el cliente no es prueba de pertenencia al evento ni reemplaza la validación del QR.
- La UI y el backend deben permitir preinscribir, revisar y aprobar tanto a `inscription_admin` como a `inscription_ops`; `inscription_admin` conserva control total. La antigua restricción de las acciones a Ops queda supersedida. El servidor rechaza cualquier alcance fuera de la lista permitida.
- El cliente no puede elegir ni escribir el importe. El backend calcula el importe final desde categoría/configuración vigente, usa CUP y, cuando `p_make_vip=true`, sustituye el precio de categoría por el VIP.
- Confirmación, cambio de estado VIP, cálculo/actualización de precio y consumo de cupo VIP deben ocurrir en una sola transacción. Comprobar la cuota bajo concurrencia y consumirla una sola vez por participante. Si ya se confirmó la misma operación lógica, devolver un resultado estable sin duplicar cambios ni cupo. No convertir silenciosamente un registro ya confirmado de no VIP a VIP: la UI actual oculta ambas acciones una vez confirmado; cualquier flujo de modificación posterior necesita decisión explícita y autorización.

**Respuesta sugerida de mutación:** un resultado estable (`confirmed`, `already_confirmed`, o estado equivalente), `participant_id`, estado de confirmación, `is_vip` y, solo si el cliente lo requiere, precio final y moneda `CUP`. No devolver el QR ni campos personales ajenos a la operación.

## Asignaciones a comisiones: qué permite afirmar el modelo actual

El esquema tipado local **no muestra una relación genérica participante→comisión**:

- `commission_members` enlaza usuarios del equipo con comisiones y guarda un `role`; `commissions` identifica la comisión y su `scope` (`src/lib/supabase/database.types.ts`, tablas `commission_members` y `commissions`). Esto modela pertenencia/acceso del equipo, no asignación de asistentes.
- `participants` no tiene columna `commission_id` en los tipos generados locales. Sí aparecen `lodging_assignments.participant_id`, `commission_id` y `lodging_id`: es un vínculo específico de asignación de hospedaje, no una regla general para distribuir confirmaciones a todas las comisiones.
- `src/features/team/access.tsx` resuelve los paneles por alcance de comisión. `src/features/team/RaifdPanel.tsx` lee participantes activos de origen RAIFD; el directorio de parejas aún está marcado como no validado. La UI de inscripción lee registros centrales de `participants`. Estos flujos no acreditan un fan-out de `confirm_participant`.
- `get_commission_roster(p_event, p_commission)` está declarado como RPC JSON en `database.types.ts`, pero su implementación SQL no está versionada aquí. `supabase/tests/rls.sql` prueba acceso permitido y denegado al padrón; no documenta una asignación general ni una distribución posterior a confirmar.

Por tanto, el contrato mínimo debe actualizar un único **registro central** de participante. La lectura posterior del estado en otros paneles depende de los campos que sus consultas/RPC realmente expongan y debe verificarse; no se puede asumir que confirmar asigne trabajo, replique datos o vuelva visible el cambio a cada comisión. No replicar filas ni otorgar acceso nuevo a hospedaje, RAIFD, finanzas, libros u otras comisiones. Cualquier asignación debe indicar explícitamente su destino y regla; no se deduce de `commission_members` ni del éxito de la confirmación.

### Matriz de asignaciones persistentes explícitas (propuesta; reglas pendientes)

La matriz diferencia lo conocido en los requisitos/modelos locales de lo que falta decidir. Una asignación persistente representa una relación de trabajo o recurso concreta con un destino identificable; no es una membresía de equipo ni una señal para distribuir cambios. No se propone usar Avisos, mensajes ni notificaciones como mecanismo de asignación. El registro central sigue siendo la fuente de verdad de inscripción, y no se amplía aquí ningún permiso ni esquema.

#### Acceso del personal: requisitos conocidos, cuentas por mapear

| Comisión | Requisito de personas/roles ya indicado | Pendiente de concretar |
|---|---|---|
| **Finanzas** | Dos accesos: administrador y solo lectura. | Identidad de las cuentas, alcance exacto de lectura y correspondencia con los roles/scopes del modelo. |
| **Book Sales / Venta de libros** | Dos usuarios. | Identidades y rol de cada uno; el número de usuarios no define por sí mismo acceso a datos de participantes. |
| **Hospedaje** | Un usuario. | Identidad y permisos concretos sobre listas y asignaciones. |
| **RAIFD** | Un usuario. | Identidad y permisos sobre el directorio validado y el resultado del cotejo. |
| **Inscripción** | Dos usuarios: administrador con control total y operador que puede preinscribir, revisar y aprobar. | Identidades; qué incluye exactamente “control total”; y cómo se expresan y verifican esas acciones en la autorización del backend. |

Estos son requisitos de acceso informados, no una afirmación de que las cuentas estén provisionadas o de que `commission_members` ya refleje esas asignaciones. El mapeo de cuentas, comisión y rol debe validarse por separado; no equivale a asignar participantes.

#### Asignación de registros, pedidos o recursos a cada destino

| Destino | Asignación persistente explícita propuesta | Conocido hoy | Regla/destino aún pendiente |
|---|---|---|---|
| **Inscripción** | Mantener la persona en su único registro central de `participants`; no crear un segundo vínculo participante→comisión para “distribuir” la ficha. | La preinscripción crea o actualiza el registro central; aprobar actualiza ese mismo registro. VIP se aplica según el contrato, con precio en CUP que reemplaza al de categoría. | Campos mínimos que necesita el operador para revisar; qué acciones corresponden a cada rol; y alineación de esos permisos con el backend. Para la consulta QR, conservar la respuesta mínima descrita arriba. |
| **Hospedaje** | Persistir solo una asignación real de participante a un recurso concreto de hospedaje. Los tipos locales nombran `lodging_assignments.participant_id`, `commission_id` y `lodging_id`; no son una regla general de distribución. | Existe ese vínculo específico en los tipos locales; no demuestra por sí solo el comportamiento del SQL remoto ni que toda persona deba recibir asignación. | Si `lodging_id` representa alojamiento, habitación o unidad; quién crea/cambia/cancela; qué estados de inscripción califican; campos logísticos visibles; y cómo se trata una cancelación. Conteos deben deduplicar por `participant_id` y usar estados mutuamente excluyentes. |
| **RAIFD** | Tras validar la fuente, persistir una relación identificable de pareja con referencias estables a ambos pastores y enlazar los participantes pertinentes; hacer la comparación independiente del orden. No se afirma que ese esquema exista hoy. | Regla funcional conocida: cotejar contra ambos pastores y señalar cuál falta cuando solo uno se registra. El directorio actual de parejas aún no está validado. | Fuente/directorio e identidad estable de ambos pastores; qué significa “registrado” (preinscrito o confirmado); y reglas para duplicados, cambios o cancelaciones. El destino operativo sería el panel RAIFD; no automatizar hasta resolver esos puntos. |
| **Finanzas** | No asignar personas individualmente. Persistir un agregado o corte contable solo si se confirma que hace falta historial/auditoría. | Requisito conocido: sumar inscripciones, libros e impartidores; no se ha establecido necesidad del padrón nominal. Precios configurables de inscripción se expresan en CUP. | Fuentes de libros e impartidores, fecha/corte, estados incluidos y si preinscripciones son proyección. Confirmar si se necesita una instantánea histórica o basta consultar importes agregados actuales. |
| **Book Sales / Venta de libros** | No asignar participantes. Si existe un pedido o entrega accionable, persistir la asignación del pedido —no una copia de la ficha personal— al destino/responsable correspondiente. | Hay un panel de libros y el requisito conocido es dos usuarios; eso no prueba que las inscripciones deban distribuirse allí. | Confirmar si el proceso trabaja con inventario, pedidos o entregas; qué registro es el destino; campos mínimos y responsables. No asumir nombre, contacto ni C.I. |
| **Food / Alimentación** | No asignar asistentes automáticamente. Persistir una asignación solo si existe un servicio/turno/comida concreto que deba seguirse por persona o tarea. | No consta en este contrato una necesidad de datos nominales ni un disparador de trabajo. | Confirmar si bastan cantidades agregadas o se necesita una asignación individual; el destino responsable, los campos y si el estado que activa el trabajo es preinscripción o confirmación. No asumir datos dietarios. |
| **Transport / Transporte** | No asignar asistentes automáticamente. Si se confirma un traslado, persistir la relación necesaria con una ruta/vehículo/servicio específico. | No consta una regla de asignación a transporte ni la información personal que requiera. | Confirmar destino responsable, necesidad de asignar persona o solo contar, ruta/vehículo, horario, estado habilitante y campos mínimos. No asumir ubicación o teléfono. |

#### Criterios derivados de la matriz

- `commission_members` describe **quién accede y con qué rol**; una asignación persistente describe **qué registro, pedido, tarea o recurso queda a cargo de qué destino**. No usar una cosa como sustituto de la otra.
- Antes de crear cualquier asignación, aprobar el destino, el objeto asignado, la condición de alta/cambio/cancelación y los campos mínimos. La forma exacta del esquema y sus restricciones queda pendiente de contrastar con una fuente SQL aprobada.
- Leer los datos mediante las vistas/RPC ya autorizadas; no duplicar fichas ni convertir una confirmación en fan-out. Una notificación, si se diseña por separado en el futuro, no reemplaza ni constituye la asignación persistente.
- No automatizar asignaciones a RAIFD, Book Sales, Food o Transport hasta resolver las preguntas de la matriz. `confirm_participant` sigue siendo una mutación del registro central, no una instrucción implícita a las demás comisiones.

## Errores e idempotencia

Códigos conceptuales, con mensajes sin PII:

- `UNAUTHENTICATED` o `FORBIDDEN`: sesión ausente/anónima, membresía inactiva, otra comisión/alcance, o evento no autorizado.
- `INVALID_QR`: estructura, prefijo, UUID o evento del QR no válidos.
- `NOT_FOUND` / `AMBIGUOUS_QR`: ninguna coincidencia en ese evento / más de una coincidencia.
- `PARTICIPANT_INELIGIBLE`: cancelado o estado no aprobable.
- `VIP_QUOTA_EXHAUSTED`: cupo agotado, sin modificar parcialmente la inscripción.
- `ALREADY_CONFIRMED`: respuesta estable cuando la transición solicitada ya se completó o cuando el estado actual impide una modificación no contemplada.
- `CONFLICT`: estado concurrente no compatible; se puede volver a cargar y decidir, no reintentar a ciegas.

La repetición de una misma confirmación no debe sumar VIP, recalcular efectos de manera acumulativa, consumir dos cupos ni crear duplicados. Si hay una actualización concurrente, volver a leer bajo la transacción; si no puede resolverse como reintento idempotente, devolver `CONFLICT`.

## Pruebas sugeridas antes de implementar

1. **Formato/alcance de QR:** QR válido; prefijo erróneo; token no UUID; evento distinto; segmento extra; QR de otro evento; token inexistente; dos coincidencias; token nunca aparece en la respuesta.
2. **Autorización en backend:** anónimo, participante común, miembro de otra comisión (p. ej. `general`), `staff` sin alcance de inscripción, coordinador sin alcance explícito, membresía desactivada y alcance de otro evento deben fallar. `inscription_admin` y `inscription_ops` del evento deben pasar la regla backend definida. Verificar que cambiar/forzar la UI no elude el control.
3. **Minimización:** respuesta de búsqueda solo contiene los campos aprobados; no C.I., WhatsApp, iglesia, QR ni datos de otras personas; errores no revelan existencias de otros eventos.
4. **Estado y precios:** confirmación normal; VIP sustituye el precio de categoría; CUP; denegación de registro cancelado; cuota agotada sin actualización parcial; dos llamadas iguales; dos operadores compitiendo por el último cupo; repetición VIP sin doble consumo; transición ya confirmada según la regla aprobada.
5. **Aislamiento de evento:** el ID de participante no puede usarse con otro `p_event`; ninguna llamada lee/escribe fuera del evento autorizado.
6. **Asignaciones persistentes:** cada asignación solo se crea para el destino y bajo la regla aprobados; probar alta/cambio/cancelación, aislamiento por evento y lectura solo por rutas autorizadas. Una confirmación por sí sola no debe crear asignaciones implícitas ni ampliar acceso a campos sensibles.
7. **Regresión de puerta/offline:** ejecutar las pruebas RLS aplicables y comprobar que `get_checkin_manifest`, `submit_checkin`, lectura offline, la cola/acuse/reintentos de check-in y el cambio de dispositivo mantienen su contrato actual. No mezclar operaciones de aprobación con `checkins`/`checkin_attempts`.

## Riesgos y prerrequisitos para pasar de propuesta a implementación

- **No hay baseline aprobada en el repo.** Solo están versionadas `supabase/migrations/002_participant_roles.sql` y `003_team_panels.sql`; la primera indica que depende de `001`, no presente, y la tercera también requiere el esquema original. El historial remoto vacío y la falta de fuente aprobada impiden preparar una migración segura. Antes de cualquier DDL hay que recuperar, revisar y aprobar la fuente base y contrastarla con el estado real del proyecto.
- **Tipos y fuente SQL incompletos/desfasados.** `database.types.ts` no declara `confirm_participant` ni la tabla `inscription_settings`; las consultas de inscripción usan además campos como `confirmation_status`, `is_vip`, `origin_kind`, `carnet_identidad`, `cobertura` y `hospedaje`, ausentes de la definición tipada local de `participants`. La implementación actual de `confirm_participant` tampoco está versionada en el repo. No asumir nombres, constraints, precio almacenado, índices, grants o estados hasta cotejar la fuente aprobada.
- **Frontera RLS/RPC.** El hallazgo aportado para la RPC actual es que `afd_is_event_staff(event_id)` es demasiado amplio para aprobar/VIP y no crea asignaciones persistentes explícitas. Si una futura función usa privilegios elevados, su validación exacta de usuario/evento/alcance, `search_path`, grants y retorno mínimo son críticos; esta propuesta no cambia RLS.
- **Token como credencial de portador.** Quien obtiene el QR posee el token. La búsqueda exacta limita exposición, pero no protege contra una captura/reenvío; minimizar respuesta y logs y decidir respuesta ante abuso son importantes.
- **Destinos y reglas de asignación no definidos.** El registro central puede cambiar sin que exista una asignación funcional a cada comisión. No inferir asignaciones ni visibilidad automatizada hasta validar `get_commission_roster` y aprobar reglas de acceso y datos por comisión.
- **Modo sin conexión.** Este contrato no habilita aprobación/VIP offline. Si se requiere, debe diseñarse un flujo offline independiente, con resolución de conflictos y autorización al sincronizar; no reemplazar ni reaprovechar la cola existente de check-in.

## Referencias locales revisadas

- `src/features/team/InscriptionPanel.tsx` — lectura amplia del panel, acciones `confirm_participant`, estados VIP y texto que indica precios CUP y sustitución del precio de categoría.
- `src/features/team/access.tsx` — mapeo de membresías y alcances `inscription_admin` / `inscription_ops`.
- `src/features/registration/PassPage.tsx` y `src/lib/sync/checkin.ts` — forma del QR y validación/flujo offline de check-in.
- `src/lib/supabase/database.types.ts` — relaciones y contratos tipados locales, no equivalentes al baseline SQL.
- `src/features/team/TeamParticipants.tsx`, `src/features/team/RaifdPanel.tsx` y `supabase/tests/rls.sql` — lectores de padrón y pruebas de acceso disponibles.
- `supabase/migrations/002_participant_roles.sql` y `003_team_panels.sql` — dependencias anotadas; no se ejecutaron ni alteraron.
