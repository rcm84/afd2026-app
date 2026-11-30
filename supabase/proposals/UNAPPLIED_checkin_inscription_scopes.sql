-- NO APLICAR: propuesta local para revisión y autorización explícita del propietario.
-- Base de código: origin/main 72182d8. No se aplica ni consulta Supabase en esta iteración.
-- Mantiene afd_private.has_scope, membresías, participants_staff_select y cola offline.
-- checkins_read, checkin_attempts_read y checkin_devices_manage permanecen sin cambios.

begin;

-- Estado por fila de dispositivo, no global. Las filas existentes quedan cerradas por defecto.
alter table public.checkin_devices
  add column if not exists door_open boolean not null default false;

-- Permite a una cuenta de equipo crear o reutilizar un dispositivo activo propio.
-- La autorización usa scopes existentes; el lock evita duplicados concurrentes por esta RPC.
create or replace function public.ensure_checkin_device(p_event uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_device uuid;
begin
  if v_user is null or not (
    afd_private.has_scope(p_event, 'registration')
    or afd_private.has_scope(p_event, 'inscription_admin')
    or afd_private.has_scope(p_event, 'inscription_ops')
  ) then
    raise exception 'FORBIDDEN';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_event::text || ':' || v_user::text, 0)
  );

  select d.id into v_device
  from public.checkin_devices d
  where d.event_id = p_event and d.user_id = v_user and d.active
  order by d.created_at, d.id
  limit 1;

  if v_device is null then
    insert into public.checkin_devices(event_id, user_id, label, active, door_open)
    values (p_event, v_user, 'Dispositivo personal de puerta', true, false)
    returning id into v_device;
  end if;

  return v_device;
end;
$function$;

-- Solo usuarios autenticados con scope de equipo pueden pedir una asignación propia.
revoke all on function public.ensure_checkin_device(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ensure_checkin_device(uuid) to authenticated;

-- Abrir/cerrar solo el dispositivo activo del usuario con scope exacto de Inscripción.
-- No concede permisos de coordinación ni de otras comisiones, aunque sean staff.
create or replace function public.set_checkin_device_open(
  p_event uuid,
  p_device uuid,
  p_open boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_open boolean;
begin
  if v_user is null
    or afd_private.is_coordinator(p_event)
    or not (
      afd_private.has_scope(p_event, 'inscription_admin')
      or afd_private.has_scope(p_event, 'inscription_ops')
    ) then
    raise exception 'FORBIDDEN';
  end if;

  if p_open is null then
    raise exception 'INVALID_STATE';
  end if;

  update public.checkin_devices d
  set door_open = p_open
  where d.id = p_device
    and d.event_id = p_event
    and d.user_id = v_user
    and d.active
  returning d.door_open into v_open;

  if not found then
    raise exception 'DEVICE_DISABLED';
  end if;

  return v_open;
end;
$function$;

revoke all on function public.set_checkin_device_open(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_checkin_device_open(uuid, uuid, boolean) to authenticated;

-- La proyección del manifiesto y sus datos siguen iguales; autorización por scopes exactos.
create or replace function public.get_checkin_manifest(p_event uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (
    afd_private.has_scope(p_event, 'registration')
    or afd_private.has_scope(p_event, 'inscription_admin')
    or afd_private.has_scope(p_event, 'inscription_ops')
  ) then
    raise exception 'FORBIDDEN';
  end if;

  return jsonb_build_object(
    'event_id', p_event,
    'snapshot_at', now(),
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', p.full_name,
        'registration_number', p.registration_number,
        'token', p.qr_token,
        'type', p.approved_type,
        'status', p.status,
        'wristband_label', t.wristband_label,
        'wristband_color', t.wristband_color,
        'checked_in_at', c.received_at
      ))
      from public.participants p
      join public.participant_types t on t.event_id = p.event_id and t.code = p.approved_type
      left join public.checkins c on c.event_id = p.event_id and c.participant_id = p.id
      where p.event_id = p_event
    ), '[]'::jsonb)
  );
end;
$function$;

-- Preserva la lógica/idempotencia existente. Solo Inscripción requiere puerta abierta.
-- registration-only y coordinación conservan su flujo vigente.
create or replace function public.submit_checkin(
  p_operation uuid,
  p_event uuid,
  p_device uuid,
  p_token uuid,
  p_scanned_at timestamp with time zone
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prev public.checkin_attempts;
  p public.participants;
  outcome text;
  inserted_id uuid;
  v_device_active boolean;
  v_door_open boolean;
begin
  if not (
    afd_private.has_scope(p_event, 'registration')
    or afd_private.has_scope(p_event, 'inscription_admin')
    or afd_private.has_scope(p_event, 'inscription_ops')
  ) then
    raise exception 'FORBIDDEN';
  end if;

  -- Bloquea la fila durante el submit: cierre y envío quedan serializados.
  select d.active, d.door_open into v_device_active, v_door_open
  from public.checkin_devices d
  where d.id = p_device and d.event_id = p_event and d.user_id = auth.uid()
  for share;

  if not found or v_device_active is not true then
    raise exception 'DEVICE_DISABLED';
  end if;

  if not afd_private.is_coordinator(p_event)
    and (
      afd_private.has_scope(p_event, 'inscription_admin')
      or afd_private.has_scope(p_event, 'inscription_ops')
    )
    and v_door_open is not true then
    raise exception 'DEVICE_CLOSED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_operation::text, 0));
  select * into prev from public.checkin_attempts where operation_id = p_operation;
  if found then
    if prev.actor_id <> auth.uid()
      or prev.event_id <> p_event
      or prev.device_id <> p_device
      or prev.submitted_token <> p_token then
      raise exception 'OPERATION_COLLISION';
    end if;
    return jsonb_build_object('operation_id', p_operation, 'participant_id', prev.participant_id, 'result', prev.result);
  end if;

  select * into p
  from public.participants
  where event_id = p_event and qr_token = p_token
  for share;

  if p.id is null then
    outcome := 'unknown';
  elsif p.status = 'cancelled' then
    outcome := 'cancelled';
  else
    insert into public.checkins(event_id, participant_id, device_id, actor_id, client_scanned_at)
    values (p_event, p.id, p_device, auth.uid(), p_scanned_at)
    on conflict (event_id, participant_id) do nothing
    returning participant_id into inserted_id;
    outcome := case when inserted_id is null then 'duplicate' else 'accepted' end;
  end if;

  insert into public.checkin_attempts(
    operation_id, event_id, participant_id, device_id, actor_id, submitted_token, client_scanned_at, result
  ) values (
    p_operation, p_event, p.id, p_device, auth.uid(), p_token, p_scanned_at, outcome
  );

  return jsonb_build_object('operation_id', p_operation, 'participant_id', p.id, 'result', outcome);
end;
$function$;

-- Dispositivos visibles para su propio usuario (y coordinación); no permite abrir filas ajenas.
drop policy if exists checkin_devices_read on public.checkin_devices;
create policy checkin_devices_read on public.checkin_devices
for select to authenticated
using (
  (
    afd_private.has_scope(event_id, 'registration')
    or afd_private.has_scope(event_id, 'inscription_admin')
    or afd_private.has_scope(event_id, 'inscription_ops')
  )
  and (user_id = auth.uid() or afd_private.is_coordinator(event_id))
);

commit;
