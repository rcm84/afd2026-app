# RAIFD: validación y reporte desde el servidor

## Cómo funciona en esta rama

La procedencia es una selección única y obligatoria: RAIFD, Local o General. Si se elige RAIFD, el formulario no descarga ni coteja el directorio en el navegador. Al enviar, la RPC de registro normaliza el nombre en el servidor y exige una única coincidencia activa y aprobada del mismo evento. Una entrada dudosa no valida automáticamente; si no hay coincidencia inequívoca, el servidor devuelve `RAIFD_NAME_NOT_VERIFIED` y no guarda la inscripción como RAIFD.

La comisión RAIFD consulta `get_raifd_report`, una RPC paginada que solo permite acceso a una membresía activa con scope `raifd` del mismo evento. El reporte separa inscritos, faltantes exactos, coincidencias que requieren revisión y participantes RAIFD que no cotejan claramente. Incluye nombres mínimos para el reporte, pero no devuelve C.I., token QR, ID interno, alias ni notas de fuente. La exportación CSV se genera con el resultado de esa RPC; no hay cotejo del directorio en el cliente.

El seed incluido en la migración contiene 63 registros y 105 identidades transcritas. Ocho aparecen marcadas para revisión manual por lecturas inciertas o una posible unión de nombres. La transcripción es una fuente de trabajo, no una revisión independiente del directorio original; esos casos deben contrastarse antes de aprobarlos.

El formulario público sigue siendo individual. Inscripción puede repetir el mismo formulario, una persona por envío: el actor queda auditado y se muestra únicamente el QR recién creado. No se crean cuentas anónimas de staff ni se devuelve como nuevo un pase previo. Una C.I. solo puede tener una inscripción por evento; un duplicado se rechaza explícitamente.

Las opciones Local, Servicios y Venta de alimento se envían como datos estructurados y se validan en servidor; no se empaquetan en el nombre de iglesia. El límite VIP permanece fijo en 100 asignaciones por evento. No limita las altas ni las confirmaciones no VIP.

## Estado de la migración

La propuesta integrada está en `supabase/migrations/20261129200000_integrated_team_registration_raifd_vip.sql` para revisión en el PR. **No se ha aplicado a Supabase real**, no se consultó el catálogo remoto y no se desplegó. La migración debe cotejarse con el catálogo, constraints, grants, políticas y event triggers reales antes de cualquier aplicación; el snapshot local reconstruido es parcial y no una baseline aprobada.

Las pruebas estáticas y el parser SQL local no prueban PostgreSQL real, RLS, ACL efectivas, transacciones, concurrencia ni datos remotos. Las pruebas de integración con cuentas autorizadas siguen pendientes de un entorno de pruebas aprobado. Los nombres y las entradas bajo revisión también requieren cotejo humano.

No se modificaron Check-in, su ruta de puerta, la cola offline ni la sincronización. El directorio RAIFD no se incluye en el bundle del frontend.
