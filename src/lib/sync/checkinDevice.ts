import {event, sb} from '../supabase/client';
import {staffUser} from './checkin';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function ensureCheckinDevice() {
  const [ev] = await Promise.all([event(), staffUser()]);
  const {data, error} = await sb.rpc('ensure_checkin_device', {p_event: ev.id});
  if (error) throw error;
  if (typeof data !== 'string' || !uuid.test(data)) throw Error('El servidor no devolvió un dispositivo válido.');
  return data;
}

export async function canManageCheckinDoor() {
  const ev = await event();
  const {data, error} = await sb.rpc('can_manage_checkin_door', {p_event: ev.id});
  if (error) throw error;
  return data === true;
}

export async function setCheckinDeviceOpen(device: string, open: boolean) {
  const [ev, user] = await Promise.all([event(), staffUser()]);
  const {data, error} = await sb.rpc('set_checkin_device_open', {
    p_event: ev.id,
    p_device: device,
    p_open: open,
  });
  if (error) throw error;
  if (data !== open) throw Error('El servidor no confirmó el estado de Puerta solicitado.');
  return {event: ev, user, open: data};
}
