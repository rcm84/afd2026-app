import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';

const proposalPath = 'supabase/proposals/UNAPPLIED_checkin_inscription_scopes.sql';
const sql = readFileSync(proposalPath, 'utf8');
const body = sql.replace(/--[^\n]*/g, ' ');
const app = readFileSync('src/features/checkin/CheckinPage.tsx', 'utf8');
const deviceClient = readFileSync('src/lib/sync/checkinDevice.ts', 'utf8');
const types = readFileSync('src/lib/supabase/database.types.ts', 'utf8');
const sync = readFileSync('src/lib/sync/checkin.ts', 'utf8');
const docs = readFileSync('docs/proposals/UNAPPLIED_checkin_inscription_scopes.md', 'utf8');

const functionBody = (name) => body.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$function\\$;`, 'i'))?.[0] ?? '';

test('la SQL queda en proposals, separada de migrations y rotulada como no aplicar', () => {
  assert.ok(existsSync(proposalPath));
  assert.match(sql.split('\n')[0], /NO APLICAR/i);
  assert.equal(proposalPath.includes('/migrations/'), false);
  assert.match(sql, /origin\/main 72182d8/);
});

test('los RPC de manifiesto, envío y asignación aceptan solo registration o scopes exactos de Inscripción', () => {
  for (const name of ['get_checkin_manifest', 'submit_checkin', 'ensure_checkin_device']) {
    const fn = functionBody(name);
    assert.ok(fn, `${name} must exist`);
    assert.match(fn, /afd_private\.has_scope\(p_event, 'registration'\)/);
    assert.match(fn, /afd_private\.has_scope\(p_event, 'inscription_admin'\)/);
    assert.match(fn, /afd_private\.has_scope\(p_event, 'inscription_ops'\)/);
    assert.match(fn, /raise exception 'FORBIDDEN'/);
  }
  assert.doesNotMatch(body, /create or replace function afd_private\.has_scope/i);
  assert.doesNotMatch(body, /scope\s+in\s*\([^)]*inscription_admin/i);
});

test('la asignación exige usuario, scope, lock y reutiliza únicamente el dispositivo activo propio', () => {
  const fn = functionBody('ensure_checkin_device');
  assert.match(fn, /v_user is null/);
  assert.match(fn, /pg_advisory_xact_lock/);
  assert.match(fn, /d\.user_id = v_user and d\.active/);
  assert.match(fn, /insert into public\.checkin_devices/);
  assert.match(fn, /door_open\)\s*values\s*\(p_event, v_user,[^,]+, true, false\)/i);
  assert.match(body, /revoke all on function public\.ensure_checkin_device\(uuid\) from public, anon, authenticated, service_role/i);
  assert.match(body, /grant execute on function public\.ensure_checkin_device\(uuid\) to authenticated/i);
});

test('el estado de puerta es por dispositivo, cerrado por defecto y solo Inscripción puede cambiar el dispositivo propio', () => {
  assert.match(body, /alter table public\.checkin_devices\s+add column if not exists door_open boolean not null default false/i);
  const fn = functionBody('set_checkin_device_open');
  assert.ok(fn);
  assert.match(fn, /afd_private\.has_scope\(p_event, 'inscription_admin'\)/);
  assert.match(fn, /afd_private\.has_scope\(p_event, 'inscription_ops'\)/);
  assert.match(fn, /afd_private\.is_coordinator\(p_event\)/);
  assert.match(fn, /d\.id = p_device[\s\S]*?d\.event_id = p_event[\s\S]*?d\.user_id = v_user[\s\S]*?d\.active/);
  assert.match(body, /revoke all on function public\.set_checkin_device_open\(uuid, uuid, boolean\) from public, anon, authenticated, service_role/i);
  assert.match(body, /grant execute on function public\.set_checkin_device_open\(uuid, uuid, boolean\) to authenticated/i);
  assert.match(deviceClient, /sb\.rpc\('set_checkin_device_open'/);
  assert.match(types, /set_checkin_device_open:[\s\S]*?Returns: boolean/);
  assert.match(types, /door_open: boolean/);
});

test('submit_checkin serializa cierre y envío, rechaza puerta cerrada solo para Inscripción', () => {
  const fn = functionBody('submit_checkin');
  assert.match(fn, /select d\.active, d\.door_open[\s\S]*?for share/i);
  assert.match(fn, /if not afd_private\.is_coordinator\(p_event\)[\s\S]*?has_scope\(p_event, 'inscription_admin'\)[\s\S]*?has_scope\(p_event, 'inscription_ops'\)[\s\S]*?v_door_open is not true[\s\S]*?raise exception 'DEVICE_CLOSED'/i);
  assert.match(fn, /insert into public\.checkins/i);
  assert.match(fn, /insert into public\.checkin_attempts/i);
  assert.match(fn, /prev\.actor_id <> auth\.uid\(\)/);
});

test('la cola conserva estado e identificador al cerrarse y reintenta con force al abrir', () => {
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

test('los controles son por cuenta de Inscripción y bloquean escaneo/sync online mientras esté cerrada', () => {
  assert.match(app, /useTeamAccess/);
  assert.match(app, /access\.value\?\.inscriptionAdmin\|\|access\.value\?\.inscriptionOps/);
  assert.match(app, /Abrir mi puerta/);
  assert.match(app, /Cerrar mi puerta/);
  assert.match(app, /disabled=\{camera\|\|checkinLocked\}/);
  assert.match(app, /disabled=\{checkinLocked\} onClick=\{\(\)=>void handle/);
  assert.match(app, /disabled=\{!scope\|\|!online\|\|busy\|\|checkinLocked\}/);
  assert.match(app, /!selectedDevice\|\|!scope\|\|scope\.device!==device\|\|scopeDevice\?\.door_open!==true/);
  assert.match(app, /Sin conexión: no se puede cambiar ni verificar el estado remoto/);
});

test('se mantiene sin cambios el flujo legacy de registration y coordinación', () => {
  const fn = functionBody('submit_checkin');
  assert.match(fn, /afd_private\.has_scope\(p_event, 'registration'\)/);
  assert.match(fn, /if not afd_private\.is_coordinator\(p_event\)[\s\S]*?door_open/);
  assert.match(sql, /registration-only y coordinación conservan su flujo vigente/i);
  assert.doesNotMatch(body, /alter policy|create policy .*participants/i);
  assert.doesNotMatch(body, /drop policy if exists (checkins_read|checkin_attempts_read|participants_staff_select)/i);
});

test('solo se sustituye la política de lectura de dispositivos; no se amplía has_scope ni manage', () => {
  assert.match(body, /drop policy if exists checkin_devices_read/i);
  assert.match(body, /create policy checkin_devices_read/i);
  assert.doesNotMatch(body, /create or replace function afd_private\.has_scope/i);
  assert.doesNotMatch(body, /create policy checkin_devices_manage/i);
  assert.doesNotMatch(body, /alter policy|create policy .*participants/i);
});

test('documentación explica el cierre, la reapertura, el DDL pendiente y límites de validación', () => {
  assert.match(docs, /cada operador abre o cierra únicamente su propio dispositivo/i);
  assert.match(docs, /DEVICE_CLOSED/);
  assert.match(docs, /operation_id/i);
  assert.match(docs, /no se aplicó SQL/i);
  assert.match(docs, /PostgreSQL/i);
});

test('la propuesta no contiene pruebas ni operaciones sobre el folio 9 o registros remotos', () => {
  assert.doesNotMatch(body, /folio\s*9|registration_number\s*=\s*9/i);
  assert.doesNotMatch(body, /\bselect\b[^;]*registration_number\s*=\s*\d+/i);
});
