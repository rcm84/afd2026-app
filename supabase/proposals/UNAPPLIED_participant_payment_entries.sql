-- PROPUESTA SOLAMENTE — NO APLICAR NI MOVER A supabase/migrations.
-- Depende de una línea base aprobada que incluya el esquema original no versionado:
-- events, participants(event_id,id,status,confirmation_status,price_category,amount_due),
-- commissions(event_id,id,scope), auth.users, afd_private.can_commission() y
-- las categorías actuales de comisión finance_admin / finance_ops.
-- No se ha ejecutado contra Supabase.
--
-- Hallazgo que motiva la propuesta: el esquema vivo no tiene estado/campos de pago
-- ni una tabla de recibos. amount_due es lo que se debe, no lo que se cobró.
-- Esta tabla sería un libro de entradas reales en CUP: cada fila significa un
-- recibo asentado por Finanzas; se permiten pagos parciales como varias filas.
-- El reporte debe exigir participante activo + confirmado y recibos acumulados
-- >= amount_due; agrupar por participants.price_category. Un VIP ya figura como
-- categoría 'vip' y amount_due usa price_vip (la función confirm_participant lo
-- reemplaza, no lo suma). Los pagos no se derivan nunca de amount_due.

begin;

create table public.participant_payment_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  participant_id uuid not null,
  commission_id uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'CUP' check (currency = 'CUP'),
  received_at timestamptz not null default now(),
  recorded_by uuid not null default auth.uid() references auth.users(id),
  note text not null default '' check (length(note) <= 500),
  constraint participant_payment_entries_event_participant_fk
    foreign key (event_id, participant_id)
    references public.participants(event_id, id),
  constraint participant_payment_entries_event_commission_fk
    foreign key (event_id, commission_id)
    references public.commissions(event_id, id)
);

create index participant_payment_entries_event_participant_idx
  on public.participant_payment_entries(event_id, participant_id, received_at);

alter table public.participant_payment_entries enable row level security;
grant select, insert on public.participant_payment_entries to authenticated;
-- Intencionalmente no hay UPDATE/DELETE: recibos son append-only en esta propuesta.

create policy participant_payment_entries_finance_read
  on public.participant_payment_entries
  for select to authenticated
  using (
    exists (
      select 1
      from public.commissions c
      where c.event_id = participant_payment_entries.event_id
        and c.id = participant_payment_entries.commission_id
        and c.scope in ('finance_admin', 'finance_ops')
    )
    and afd_private.can_commission(event_id, commission_id)
  );

create policy participant_payment_entries_finance_admin_insert
  on public.participant_payment_entries
  for insert to authenticated
  with check (
    recorded_by = auth.uid()
    and exists (
      select 1
      from public.commissions c
      where c.event_id = participant_payment_entries.event_id
        and c.id = participant_payment_entries.commission_id
        and c.scope = 'finance_admin'
    )
    and afd_private.can_commission(event_id, commission_id)
    and exists (
      select 1
      from public.participants p
      where p.event_id = participant_payment_entries.event_id
        and p.id = participant_payment_entries.participant_id
        and p.status = 'active'
    )
  );

commit;

-- Ejemplo de regla para un reporte posterior (NO ejecutado):
--
-- with received as (
--   select event_id, participant_id, sum(amount) as amount_received
--   from public.participant_payment_entries
--   where event_id = :event_id and currency = 'CUP'
--   group by event_id, participant_id
-- )
-- select p.price_category,
--        count(*) as confirmed_fully_paid_participants,
--        sum(r.amount_received) as collected_cup
-- from public.participants p
-- join received r on r.event_id = p.event_id and r.participant_id = p.id
-- where p.event_id = :event_id
--   and p.status = 'active'
--   and p.confirmation_status = 'confirmado'
--   and p.amount_due > 0
--   and r.amount_received >= p.amount_due
-- group by p.price_category;
--
-- Limitaciones pendientes de decisión antes de implementar: esta propuesta no
-- registra anulaciones/reembolsos ni comprobantes externos; no permite corregir
-- o borrar un recibo. Hace falta una operación de reverso auditada antes de
-- producción. Participantes con amount_due = 0 no se clasifican como pagados;
-- acordar por separado cómo tratar exenciones/gratuidades. Revisar y aprobar la
-- línea base, RLS y flujo de conciliación antes de aplicar cualquier DDL.
