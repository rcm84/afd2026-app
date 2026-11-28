# Propuesta local no aplicada: QR de revisión de Inscripción

**Estado: BORRADOR LOCAL — NO APLICADO, NO EJECUTADO Y NO CONECTADO A LA UI.** Este documento propone el contrato mínimo para el paso 1 únicamente. No modifica código de aplicación, Supabase, esquema, RLS ni producción. La propuesta SQL complementaria está en `supabase/proposals/UNAPPLIED_registration_qr_review_contract.sql`; ese archivo es solo comentario y no contiene SQL ejecutable.

Este documento es la versión enfocada y vigente para el QR. Aclara o reemplaza decisiones conceptuales anteriores de `docs/DISEÑO_CONTRATO_BACKEND_QR_INSCRIPCION.md` sobre enviar el QR completo a una búsqueda, exponer el ID interno o reutilizar `confirm_participant`.

## Hechos revisados

- `Mi pase` genera el QR como `AFD1:<event_uuid>:<qr_token_uuid>`. El usuario puede presentar ese QR; la pantalla de Inscripción debe separar localmente evento y token y enviar ambos como parámetros, nunca ponerlos en una URL, log ni analítica.
- La inspección **solo de metadatos** del esquema público de `afd2026` confirma que `participants.qr_token` es UUID único y que existe `participants.event_id`. También confirma campos relevantes de estado (`status`, `confirmation_status`), aprobación/categoría (`requested_type`, `approved_type`, `origin_kind`, `is_vip`, `price_category`, `amount_due`) y auditoría (`confirmed_at`, `confirmed_by`). No se leyeron filas de participantes.
- Los metadatos confirman `event_memberships(event_id,user_id,role,active)`, `commission_members(event_id,commission_id,user_id)` y `commissions(event_id,id,scope)`. Los scopes de Inscripción son `inscription_admin` y `inscription_ops`; el rol general de evento por sí solo no autoriza.
- La fuente local del panel obtiene el listado de participantes por páginas y llama `confirm_participant(p_event,p_participant,p_make_vip)`. Esa lectura amplia no sirve como lookup de QR. La revisión previa encontró que `confirm_participant` tiene un alcance más amplio que Inscripción; su implementación SQL no está versionada aquí. **El flujo nuevo no debe llamar esa RPC.**
- Verificación en lectura reportada por el líder: el cuerpo real de `confirm_participant` solo valida `afd_is_event_staff(p_event)`. Ese helper admite a cualquier `staff` o `coordinator` activo del evento; no exige una fila de `commission_members` ni un scope de Inscripción. `confirm_participant` cambia estado/precios y puede asignar VIP, así que no es seguro ni reutilizable para este flujo.
- Los metadatos de `pg_proc` confirman que `confirm_participant` y `afd_is_event_staff` son `SECURITY DEFINER`, con propietario `postgres`, `search_path=public` y permisos `EXECUTE` para `PUBLIC`, `anon` y `authenticated` (también `service_role`). El helper amplio no convierte esos grants en autorización exclusiva de Inscripción.
- `pg_policies` confirma que `participants_staff_select`, `participants_staff_update` y `participants_staff_insert` están declaradas para `PUBLIC` y usan `afd_is_event_staff(event_id)`; `inscription_settings_staff` también concede `ALL` a `PUBLIC` con ese predicado. Esto no acredita un control estrecho por comisión de Inscripción.
- Otras policies observadas en el catálogo: `participants_read` y `participants_update` usan la propia fila o `afd_private.is_coordinator`; `event_memberships_read` limita a la propia membresía o coordinador; `commissions_read` y `commission_members_read` usan `afd_private.can_commission`. Es una instantánea de políticas actuales, no una línea base aprobada ni su historial completo.
- Los cuerpos de `afd_private.can_commission`, `in_commission`, `has_scope` e `is_coordinator` se recuperaron; varias son `SECURITY DEFINER` y tienen ejecución para roles amplios. Su lectura no constituye una prueba de autorización runtime ni basta para aceptar el guard de QR.
- `get_checkin_manifest` devuelve un manifiesto de Check-in y alimenta el escáner/cola offline de puerta. No es lookup de Inscripción y queda fuera de esta propuesta.
- **Discrepancia local de permisos:** el alcance aprobado para AFD2026 da control total a `inscription_admin`, incluida la revisión/aprobación, y permite a `inscription_ops` preinscribir, revisar y aprobar. Sin embargo, `src/features/team/InscriptionPanel.tsx` todavía limita el tab de confirmación, `confirmOne` y el tab de altas a `isOps`; el alta múltiple aparece bloqueada. Un Admin sin scope Ops puede ver el listado y precios, pero no confirmar. Esta propuesta no modifica la UI ni afirma que el alcance ya esté implementado; hay que resolver esa diferencia antes de presentar los permisos como alineados en la aplicación.
- El repo no contiene la migración base `001`; los tipos generados locales no reflejan todos los campos actualmente usados por Inscripción. La UI lee `inscription_settings.vip_used`, `vip_quota`, `price_local`, `price_general`, `price_vip` y `price_raifd`; el cuerpo vivo inspeccionado de `confirm_participant` incrementa `vip_used` al asignar VIP y `inscription_settings` no tiene trigger por fila. Falta una baseline SQL aprobada, así que el comportamiento observado no se presume como contrato aprobado ni como prueba de concurrencia segura.
- `pg_constraint` confirma `participants_qr_token_key UNIQUE (qr_token)` y `inscription_settings_pkey PRIMARY KEY (event_id)`; `pg_indexes` muestra el índice único de `participants.qr_token`. No hay trigger por fila sobre `inscription_settings`; `participants` sí tiene triggers de auditoría y versión. El cuerpo recuperado de `confirm_participant` incrementa `vip_used` al asignar VIP. Esto documenta el mecanismo observado, no aprueba su semántica ni su seguridad.
- `list_migrations` devolvió `migrations: []` y el repo no contiene `001`; no hay una línea base aplicada/aprobada verificable y eso no demuestra cómo se creó el esquema actual. Se recuperaron cuerpos de las funciones de aplicación y helpers, además de constraints, índices, triggers por fila, policies y grants. Siete event triggers globales se documentan solo por metadatos porque el conector no expone `pg_get_event_triggerdef`; no se inventó DDL para ellos.

## Contrato propuesto

### 1. Resolver un QR exacto

Nombre tentativo, **no existente aún**: `public.lookup_registration_qr(p_event uuid, p_qr_token uuid) returns jsonb`.

La solicitud solo procede si se cumplen todas estas condiciones en el backend:

1. `auth.uid()` existe y la sesión no es anónima (`is_anonymous` no es `true`).
2. Existe `event_memberships` para ese usuario y ese evento con `active=true`. El rol de evento `staff` o `coordinator`, por sí solo, no concede acceso.
3. Existe una fila de `commission_members` que vincula al mismo usuario y evento con una comisión cuyo `commissions.scope` sea exactamente `inscription_admin` o `inscription_ops`. No se acepta `general`, `lodging`, `finance_*`, `raifd`, otro scope ni una comisión de otro evento. Según las columnas inspeccionadas, la actividad se valida en `event_memberships.active`; no se debe inventar una columna `active` o `role` en `commission_members`.
4. El registro se resuelve con una igualdad exacta en `participants.event_id = p_event AND participants.qr_token = p_qr_token`. No se busca por nombre, C.I., folio, prefijo o padrón; no se descargan participantes por lote. Dado el índice único observado en `qr_token`, el resultado permitido es cero o un registro; no se elige una fila arbitraria si la restricción real difiere.

La respuesta de éxito usa una lista permitida mínima para revisión: `registration_number`, `full_name`, `status`, `confirmation_status`, `requested_type`, `approved_type`, `origin_kind` e `is_vip`. No devuelve `id`, `qr_token`, C.I., WhatsApp/teléfono, iglesia, provincia, hospedaje ni ningún otro participante. El token tampoco aparece en errores o logs. La falta de coincidencia/evento debe tener una respuesta estable que no revele si el mismo token existe en otro evento.

El QR es una credencial de portador: quien lo fotografía puede presentarlo. La respuesta mínima y la autorización de equipo limitan el daño, pero no convierten el token en una prueba de identidad.

### 2. Aprobar o asignar VIP en una única operación

Nombre tentativo, **no existente aún**: `public.approve_registration_qr(p_event uuid, p_qr_token uuid, p_make_vip boolean) returns jsonb`.

- Vuelve a validar en el servidor la misma autorización estricta del lookup en el momento de mutar y resuelve el registro por evento + token; no acepta un `participant_id` arbitrario ni un importe/categoría del navegador, y nunca llama `confirm_participant`.
- Solo permite la transición de un participante `status='active'` y `confirmation_status='preinscrito'` a `confirmation_status='confirmado'`. Cancelados, rechazados, ya confirmados u otros estados no se mutan. Un reintento de la misma decisión puede devolver el resultado actual de forma estable, pero no consumir otra plaza VIP; una solicitud distinta después de confirmar devuelve conflicto/ya confirmado, no cambia VIP silenciosamente.
- La confirmación, `is_vip`, `price_category`, `amount_due`, `confirmed_at` y `confirmed_by` se deciden en el servidor y se guardan atómicamente. El usuario no puede alterar la tarifa desde el cliente.
- Si `p_make_vip=true`, el backend valida el cupo VIP bajo concurrencia, de modo que dos operaciones simultáneas no asignen la última plaza dos veces. La tarifa VIP configurada sustituye a la tarifa de categoría; no se suma. Si no es VIP, la categoría de precio se deriva de `origin_kind` (`iglesia_local` → local; `raifd` → RAIFD; `general` → general). Todas las tarifas deben salir de la configuración CUP vigente; Local no se presume gratis.
- La fuente autoritativa de cuota debe confirmarse antes de implementar: la interfaz lee `vip_used` y `vip_quota`, pero falta verificar si `vip_used` es columna mantenida por trigger/RPC o un valor derivado. La operación debe bloquear una fila/configuración autoritativa o aplicar otro mecanismo transaccional equivalente, y calcular el total esperado desde el precio configurado. Si los campos reales no coinciden con lo que lee la interfaz, no se debe adaptar a ciegas.

Respuesta de mutación: únicamente resultado estable, folio, estado de confirmación, `is_vip` y, si la pantalla necesita mostrarlo, `price_category`, `amount_due` y moneda `CUP`. Nunca devolver el token ni campos privados.

### 3. Frontera de permisos y RLS/RPC

- Exponer solo las RPC nuevas al rol `authenticated`, retirar ejecución a `PUBLIC` y `anon`, y rechazar también sesiones autenticadas anónimas dentro de la función. La pantalla no debe obtener permisos por ocultar botones.
- Si la función requiere `SECURITY DEFINER`, fijar `search_path` seguro/vacío, calificar objetos y validar dentro de cada llamada el usuario, evento, membresía activa y scope exacto. No confiar en una clave administrativa ni en el predicado más amplio de personal del evento.
- No añadir una política RLS que permita a Inscripción leer la tabla completa para resolver un QR: RLS por fila no puede garantizar que la consulta PostgREST incluya el filtro QR. La RPC debe efectuar la igualdad exacta dentro del servidor y entregar solo la lista permitida.
- La RPC nueva no vuelve seguro el endpoint anterior. La verificación reportada por el líder establece que `confirm_participant` solo comprueba `afd_is_event_staff(p_event)`, pese a que puede cambiar estado/precios y asignar VIP; no verifica `inscription_admin`/`inscription_ops`. El lookup/aprobación nuevos deben aplicar directamente el guard estrecho descrito arriba y no llamar esa RPC. Cualquier endurecimiento o revocación de la RPC antigua requeriría un cambio separado y aprobado; aquí no se toca.
- No se alteran las políticas existentes de Check-in ni se cambia `get_checkin_manifest`, `submit_checkin`, la tabla local o la cola offline.

## Matriz de pruebas propuesta (aún no ejecutada)

Las pruebas reales deben correr en un proyecto aislado con cuentas y registros sintéticos; el borrador no contiene UUID reales ni datos personales.

| Caso | Resultado requerido |
|---|---|
| Rol SQL `anon` intenta ejecutar la RPC | Denegado; sin datos |
| Sesión autenticada anónima (`is_anonymous=true`) | Denegado; sin datos |
| Participante autenticado sin comisión de Inscripción | Denegado |
| Miembro activo de `general`, `lodging`, `finance_*` u otra comisión | Denegado |
| `staff` sin `commission_members` en Inscripción | Denegado |
| Membresía de evento inactiva aunque conserve la fila de comisión | Denegado |
| Coordinador sin scope/membresía explícita `inscription_admin` o `inscription_ops` | Denegado |
| `inscription_admin` u `inscription_ops` activo del mismo evento | Permitido para un QR válido |
| Token válido de otro evento, token inexistente, evento equivocado o QR malformado | Sin coincidencia; no revela existencia en otro evento |
| Lookup correcto | Cero o una respuesta; solo campos de la lista permitida; nunca token/CI/teléfono |
| Participante cancelado/rechazado/ya confirmado | No se confirma ni se cambia VIP |
| Confirmación regular por un operador autorizado | Precio de la categoría configurada, en CUP |
| Confirmación VIP | Precio VIP sustituye al precio base y no excede cupo |
| VIP sin cupo | Rechazo sin escritura parcial |
| Dos aprobaciones compiten por la última plaza | Solo una asigna VIP; la otra recibe cupo agotado/conflicto |
| Reintento idéntico tras perder respuesta | Resultado estable, sin doble cupo ni cambios acumulativos |
| Llamada directa al `confirm_participant` antiguo por rol ajeno | Denegada tras endurecer/revocar esa vía; probar todos los llamadores existentes |
| Regresión de Check-in | Manifiesto, lector, cola, acuses y reintentos conservan su comportamiento actual |

## Dependencias para convertirlo en implementación

1. Recuperar y aprobar la línea base SQL ausente (`001`); el repo no la contiene y `list_migrations` devolvió una lista vacía. No asumir que el esquema actual corresponde a una migración aprobada.
2. Revisar los cuerpos/grants de los helpers de comisión y confirmar el conjunto completo de policies. El cuerpo conocido de `confirm_participant` tiene un guard demasiado amplio y no puede servir a lookup/aprobación de Inscripción.
3. Recuperar las definiciones de constraints y triggers; verificar unicidad de `inscription_settings` por evento, tarifas/CUP y el mecanismo autoritativo/concurrente de cuota VIP.
4. Aprobar la transición de estados y la respuesta mínima exacta; `inscription_admin` tiene control total, incluido revisar y aprobar, y `inscription_ops` puede preinscribir, revisar y aprobar. La antigua suposición de que solo Ops podía revisar/aprobar queda supersedida.
5. Implementar las RPC y pruebas RLS en una migración revisada, mantenerla inicialmente fuera de producción y ejecutar las pruebas con cuentas ficticias en un entorno de pruebas autorizado.
6. Solo después, añadir un componente de cámara separado de Check-in que llame exclusivamente estas RPC. No avanzar a altas offline ni Hospedaje en este cambio.

**Límite de esta entrega:** no hay lookup ni aprobación conectados en el frontend, no se ejecutó SQL y las pruebas de RLS anteriores son una matriz de aceptación, no evidencia de seguridad del backend actual. El snapshot reconstruido separado no es una baseline aprobada ni reemplaza la migración ausente. El SQL permanece deliberadamente comment-only; no hay propuesta ejecutable aprobada.
