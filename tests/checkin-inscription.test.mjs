import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';

const migrationPath = 'supabase/migrations/20261201191131_checkin_inscription_scopes_2026_12_01.sql';
const migration = readFileSync(migrationPath, 'utf8');
const body = migration.replace(/--[^\n]*/g, ' ');
const app = readFileSync('src/features/checkin/CheckinPage.tsx', 'utf8');
const deviceClient = readFileSync('src/lib/sync/checkinDevice.ts', 'utf8');
const types = readFileSync('src/lib/supabase/database.types.ts', 'utf8');
const sync = readFileSync('src/lib/sync/checkin.ts', 'utf8');
const docs = readFileSync('docs/checkin-inscription-scopes.md', 'utf8');

const functionBody = (schema, name) => body.match(new RegExp(`create or replace function ${schema}\\.${name}\\([\\s\\S]*?\\$function\\$;`, 'i'))?.[0] ?? '';

test('el SQL aplicado queda versionado con su registro confirmado y sin banner de propuesta', () => {
  assert.ok(existsSync(migrationPath));
  assert.match(migration.slice(0, 300), /20261201191131/);
  assert.match(migration.slice(0, 300), /checkin_inscription_scopes_2026_12_01/);
  assert.doesNotMatch(migration.slice(0, 300), /NO APLICAR/i);
  assert.match(docs, /ya se aplicó en Supabase/i);
  assert.match(docs, /no debe ejecutarse de nuevo manualmente/i);
  assert.doesNotMatch(migration, /folio\s*9|registration_number\s*=\s*9/i);
});

test('la identidad de Raymer requiere correo Auth confirmado y membresía activa coordinator', () => {
  const identity = functionBody('afd_private', 'is_raymer_coordinator');
  assert.ok(identity);
  assert.match(identity, /join auth\.users u on u\.id = m\.user_id/i);
  assert.match(identity, /m\.user_id = auth\.uid\(\)/i);
  assert.match(identity, /m\.active is true/i);
  assert.match(identity, /m\.role = 'coordinator'/i);
  assert.match(identity, /lower\(u\.email\) = 'raymer08023@gmail\.com'/i);
  assert.match(identity, /u\.email_confirmed_at is not null/i);
  assert.match(body, /revoke all on function afd_private\.is_raymer_coordinator\(uuid\) from public, anon, authenticated, service_role/i);
});

test('la RPC de permiso admite scopes exactos de Inscripción o solo la identidad Raymer', () => {
  const permission = functionBody('public', 'can_manage_checkin_door');
  assert.ok(permission);
  assert.match(permission, /not afd_private\.is_coordinator\(p_event\)/);
  assert.match(permission, /has_scope\(p_event, 'inscription_admin'\)/);
  assert.match(permission, /has_scope\(p_event, 'inscription_ops'\)/);
  assert.match(permission, /afd_private\.is_raymer_coordinator\(p_event\)/);
  assert.doesNotMatch(permission, /has_scope\(p_event, 'registration'/);
  assert.match(body, /revoke all on function public\.can_manage_checkin_door\(uuid\) from public, anon, authenticated, service_role/i);
  assert.match(body, /grant execute on function public\.can_manage_checkin_door\(uuid\) to authenticated/i);
  assert.match(deviceClient, /sb\.rpc\('can_manage_checkin_door'/);
  assert.doesNotMatch(deviceClient, /raymer08023@gmail\.com/i);
  assert.match(types, /can_manage_checkin_door: \{ Args: \{ p_event: string \}; Returns: boolean \}/);
});

test('la asignación de dispositivo solo reutiliza o crea uno propio y cerrado', () => {
  const fn = functionBody('public', 'ensure_checkin_device');
  assert.ok(fn);
  assert.match(fn, /v_user is null/);
  assert.match(fn, /public\.can_manage_checkin_door\(p_event\)/);
  assert.match(fn, /pg_advisory_xact_lock/);
  assert.match(fn, /d\.user_id = v_user and d\.active/);
  assert.match(fn, /insert into public\.checkin_devices/);
  assert.match(fn, /door_open\)\s*values\s*\(p_event, v_user,[^,]+, true, false\)/i);
  assert.doesNotMatch(fn, /has_scope\(p_event, 'registration'/);
  assert.match(body, /revoke all on function public\.ensure_checkin_device\(uuid\) from public, anon, authenticated, service_role/i);
  assert.match(body, /grant execute on function public\.ensure_checkin_device\(uuid\) to authenticated/i);
});

test('abrir o cerrar requiere permiso y solo actualiza el dispositivo activo propio', () => {
  assert.match(body, /alter table public\.checkin_devices\s+add column if not exists door_open boolean not null default false/i);
  const fn = functionBody('public', 'set_checkin_device_open');
  assert.ok(fn);
  assert.match(fn, /public\.can_manage_checkin_door\(p_event\)/);
  assert.match(fn, /d\.id = p_device[\s\S]*?d\.event_id = p_event[\s\S]*?d\.user_id = v_user[\s\S]*?d\.active/);
  assert.match(body, /revoke all on function public\.set_checkin_device_open\(uuid, uuid, boolean\) from public, anon, authenticated, service_role/i);
  assert.match(body, /grant execute on function public\.set_checkin_device_open\(uuid, uuid, boolean\) to authenticated/i);
  assert.match(deviceClient, /sb\.rpc\('set_checkin_device_open'/);
  assert.match(types, /set_checkin_device_open:[\s\S]*?Returns: boolean/);
  assert.match(types, /door_open: boolean/);
});

test('manifiesto y confirmación quedan reservados a Inscripción, nunca a coordinator por sí solo', () => {
  const manifest = functionBody('public', 'get_checkin_manifest');
  const submit = functionBody('public', 'submit_checkin');
  for (const fn of [manifest, submit]) {
    assert.ok(fn);
    assert.match(fn, /afd_private\.is_coordinator\(p_event\) or not/);
    assert.match(fn, /has_scope\(p_event, 'inscription_admin'\)/);
    assert.match(fn, /has_scope\(p_event, 'inscription_ops'\)/);
    assert.doesNotMatch(fn, /has_scope\(p_event, 'registration'/);
  }
  assert.match(submit, /if v_door_open is not true then\s*raise exception 'DEVICE_CLOSED'/i);
  assert.match(submit, /for share/i);
  assert.match(submit, /prev\.actor_id <> auth\.uid\(\)/);
});

test('la policy nueva limita su lectura al dispositivo propio sin modificar la policy manage', () => {
  const readPolicy = body.slice(body.indexOf('create policy checkin_devices_read'));
  assert.match(body, /drop policy if exists checkin_devices_read/i);
  assert.match(readPolicy, /using \(public\.can_manage_checkin_door\(event_id\) and user_id = auth\.uid\(\)\)/i);
  assert.doesNotMatch(readPolicy, /is_coordinator/);
  assert.doesNotMatch(body, /drop policy if exists checkin_devices_manage/i);
  assert.doesNotMatch(body, /create policy checkin_devices_manage/i);
  assert.doesNotMatch(body, /create or replace function afd_private\.has_scope/i);
  assert.match(docs, /checkin_devices_manage.*también permite a coordinadores leer filas de dispositivos/i);
});

test('la cola offline conserva identificadores y difiere la sincronización con puerta cerrada', () => {
  assert.match(sync, /export async function deferPendingForClosedDevice\(device:\s*string\)/);
  assert.match(sync, /o\.owner===currentOwner&&o\.device===device&&o\.state==='pending'/);
  assert.match(sync, /modify\(\{error:'Puerta cerrada\.[^']*',next:Number\.MAX_SAFE_INTEGER\}\)/);
  assert.doesNotMatch(sync, /db\.ops\.(delete|clear|bulkDelete|bulkPut)/);
  assert.match(sync, /error\.message==='DEVICE_CLOSED'\)\{await deferPendingForClosedDevice\(scope\.device\);break;\}/);
  assert.match(sync, /p_operation:op\.id/);
  assert.match(app, /await syncTracked\(scope,true\)/);
  assert.match(app, /se conservan en este teléfono/);
  assert.match(app, /pulsa Sincronizar/);
});

test('la UI separa control propio de puerta y acceso a datos/confirmación de Inscripción', () => {
  assert.match(app, /canUseCheckin=!!\(access\.value\?\.inscriptionAdmin\|\|access\.value\?\.inscriptionOps\)/);
  assert.match(app, /canManageDoor=canUseCheckin\|\|\(access\.value\?\.coordinator===true&&coordinatorDoorPermission\)/);
  assert.match(app, /canManageCheckinDoor\(\)\.then\(allowed=>/);
  assert.match(app, /scope=canUseCheckin&&manifest\?\.owner===owner\(\)/);
  assert.match(app, /canManageDoor&&<button[^>]*>[\s\S]*?Preparando dispositivo/);
  assert.match(app, /canManageDoor&&selectedDevice&&<button[^>]*>[\s\S]*?Cerrar mi puerta/);
  assert.match(app, /canUseCheckin&&<button[^>]*>[\s\S]*?Descargar padrón/);
  assert.match(app, /\{scope&&<>[\s\S]*?Abrir cámara/);
  assert.match(app, /datos de participantes y el registro de entradas están reservados a Inscripción/);
});
