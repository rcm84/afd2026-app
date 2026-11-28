# Propuesta: reporte financiero de importes esperados

**Alcance actual:** la app no registrará ni confirmará entrega o recepción de efectivo. Finanzas mostrará el importe esperado por inscripciones confirmadas, más los totales actuales de venta de libros e impartidores manuales. Este documento es una propuesta local, no una migración ni autorización para modificar Supabase.

## Requisitos confirmados

- Inscripción confirma a la persona y cobra en la puerta el importe mostrado; luego entrega el efectivo a Finanzas. La app no registra esa entrega ni afirma que el dinero fue recibido.
- Finanzas muestra en esta rama un total esperado para participantes activos con inscripción confirmada, calculado desde `amount_due`, y mantiene aparte los totales de venta de libros e impartidores manuales. La interfaz no desglosa las inscripciones por categoría.
- Los importes de libros e impartidores provienen de sus registros existentes. `public.impartidores` ya tiene `full_name` y `amount` obligatorios; la pantalla actual los consulta y suma.
- Solo el admin de Inscripción puede cambiar precios. Local, RAIFD, General y VIP tienen tarifas configurables en CUP. No se fija un precio por defecto para Local. VIP sustituye la tarifa base, no se suma.
- Finanzas conserva la cuenta `finance_ops` existente sin usarla ni borrarla. No se cambian cuentas ni roles en esta propuesta.

## Esquema revisado y límites

El esquema de `participants` contiene `status`, `confirmation_status`, `price_category`, `is_vip` y `amount_due`. `amount_due` representa lo que se debe/espera para la inscripción; no demuestra que el efectivo se haya recibido. La confirmación de la inscripción tampoco demuestra recepción del dinero.

La revisión de metadatos no encontró una tabla/columna de pago o recibo, y no hay una RPC de Finanzas para registrar efectivo. Por tanto:

- No crear estado `paid`, tabla de pagos, recibo ni asiento de efectivo.
- No mostrar “cobrado”, “recibido” o “pagado” como si la app hubiera registrado la entrega.
- No tratar `amount_due` como ingreso recibido.
- No cambiar ni aplicar la propuesta SQL previa de `participant_payment_entries`; ya no corresponde al alcance solicitado.

## Vista de Finanzas propuesta

Separar los conceptos para no confundir expectativa con efectivo recibido:

1. **Inscripciones confirmadas — importe esperado:** la implementación filtra por evento, `status='active'` y `confirmation_status='confirmado'`, y suma `amount_due` como importe esperado, nunca como dinero recibido. Presenta un total único, sin subtotales de inscripción por categoría. Las tarifas siguen siendo configurables por el admin de Inscripción en CUP; VIP sustituye la tarifa base.
2. **Venta de libros:** conservar el total calculado desde las ventas existentes.
3. **Impartidores:** conservar el total manual existente, con nombre e importe por registro.

La interfaz mantiene los tres conceptos separados, sin un total conjunto. El primero se titula “Importe esperado de inscripciones confirmadas”; no etiqueta importes como caja recibida o dinero entregado ni cuenta preinscripciones como confirmadas.

## Implementación en esta rama y límites

La UI de esta rama ya muestra “Importe esperado de inscripciones confirmadas”, calculado con `amount_due` de participantes activos confirmados. No añade un control de recepción de efectivo ni un botón para marcar pago.

Este cambio no recalcula el importe desde la categoría ni presenta subtotales por categoría: usa `amount_due` como importe esperado. Mantiene los conceptos separados y no modifica roles ni cuentas de Finanzas; la cuenta existente de solo lectura se conserva sin uso.

Los métodos de pago, comprobantes, abonos, recepción de efectivo y estado “pagado” no forman parte del flujo acordado ni de este cambio.

## PWA, inscripción y seguridad

El cambio de Finanzas no añade escrituras, tablas, estados de pago ni permisos nuevos. No cambia la cola offline de check-in ni permite usarla para inscripciones o Finanzas. Cualquier alta offline de inscripciones continúa siendo un trabajo separado y debe sincronizar sin reemplazar la cola actual de Check-in.

El alcance de precios permanece bajo el admin de Inscripción y en CUP. La app puede reportar importes esperados de registros confirmados, pero no debe presentar esos valores como cobros.
