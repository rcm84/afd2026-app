# Notas de revisión de `confirm_participant`

## Estado actual de la propuesta

El borrador independiente anterior `supabase/proposals/UNAPPLIED_confirm_participant_hardening.sql` se retiró al integrar la lógica acordada en `supabase/migrations/20261129200000_integrated_team_registration_raifd_vip.sql`. Esa migración local está propuesta para revisión en el PR, pero **no se ha ejecutado**. Esta tarea no consultó Supabase real y no verifica la versión desplegada.

La migración integrada conserva la firma `public.confirm_participant(p_event uuid, p_participant uuid, p_make_vip boolean DEFAULT false) RETURNS jsonb`, exige una sesión autenticada, membresía activa y scope de comisión `inscription_admin` o `inscription_ops` del mismo evento, y limita la operación a participantes activos preinscritos. Los importes se validan con los flags explícitos; 0 CUP es válido solo cuando su flag está configurado. Un retry con la misma decisión no consume otra plaza y una decisión distinta produce conflicto.

## Cuota VIP

El máximo es fijo: 100 asignaciones VIP por evento. La migración aborta si el estado existente ya supera 100, fija `vip_quota` a 100 y mantiene `vip_used` alineado con las asignaciones actuales. La rama no VIP no depende del agotamiento de VIP y no existe un límite global de inscripciones ni de altas de Inscripción.

## QR bloqueado

La revisión QR sigue detrás de `QR_REVIEW_MIGRATION_APPROVED = false`; no se habilitaron cámara ni llamadas desde la interfaz. El borrador separado `supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql` también usa un máximo literal de 100 para asignar VIP. Escanear, cuando exista autorización futura para habilitar el flujo, no debe confirmar por sí solo: la confirmación requiere una acción explícita.

## Límites de verificación

Las pruebas locales son estáticas o usan mocks y no validan PostgreSQL real, RLS, ACL efectivas, transacciones, concurrencia ni estado remoto. El snapshot reconstruido del 2026-11-28 es parcial y no una baseline aprobada; siete definiciones de event triggers no fueron recuperadas. Antes de aplicar cualquier SQL se deben cotejar el catálogo, datos, grants, constraints, triggers y mecanismo de rollback en un entorno autorizado.

Check-in, su cola offline y su sincronización no forman parte de esta propuesta y no se modificaron.
