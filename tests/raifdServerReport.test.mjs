import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {raifdReportToCsv} from '../src/features/team/raifdReportCsv.js';

const migration = readFileSync(new URL('../supabase/migrations/20261129200000_integrated_team_registration_raifd_vip.sql', import.meta.url), 'utf8');
const raifdPanel = readFileSync(new URL('../src/features/team/RaifdPanel.tsx', import.meta.url), 'utf8');
const registrationForm = readFileSync(new URL('../src/features/registration/RegistrationForm.tsx', import.meta.url), 'utf8');
const originHelper = readFileSync(new URL('../src/features/registration/registrationOrigin.js', import.meta.url), 'utf8');
const inscriptionPanel = readFileSync(new URL('../src/features/team/InscriptionPanel.tsx', import.meta.url), 'utf8');

function functionBlock(sql, marker, endMarker) {
  const start = sql.indexOf(marker);
  assert.notEqual(start, -1, `missing ${marker}`);
  const end = sql.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing end marker ${endMarker}`);
  return sql.slice(start, end);
}

test('el navegador obtiene el reporte RAIFD solo mediante RPC y no importa el directorio', () => {
  assert.match(raifdPanel, /sb\.rpc\('get_raifd_report'/);
  assert.doesNotMatch(raifdPanel, /from ['"].*raifdDirectory|RAIFD_DIRECTORY_PEOPLE|buildRaifdReport/);
  assert.doesNotMatch(registrationForm, /raifdDirectory|matchRaifdDirectoryName|RAIFD_DIRECTORY/);
  assert.match(raifdPanel, /p_limit: PAGE_SIZE/);
  assert.match(raifdPanel, /commission\.scope === 'raifd'/);
});

test('el RPC de reporte limita acceso a RAIFD y no incluye CI, token QR ni ID interno en su salida', () => {
  const report = functionBlock(migration, 'CREATE FUNCTION public.get_raifd_report(', 'ALTER FUNCTION public.get_raifd_report');
  assert.match(report, /c\.scope = 'raifd'/);
  assert.match(report, /em\.active IS TRUE/);
  assert.match(report, /p_limit > 100/);
  const output = report.slice(report.indexOf("'entries', COALESCE("));
  assert.match(output, /'matched_participant_name'/);
  assert.doesNotMatch(output, /'qr_token'|'carnet_identidad'|'participant_id'|'person_id'/);
  assert.match(report, /'needs_review'/);
  assert.match(report, /'review'/);
});

test('las altas RAIFD se validan en servidor y una lectura dudosa no pasa automáticamente', () => {
  const core = functionBlock(migration, 'CREATE OR REPLACE FUNCTION afd_private.register_participant_core(', 'CREATE OR REPLACE FUNCTION public.register_participant(');
  assert.match(core, /p_origin IS NULL OR p_origin NOT IN \('raifd', 'iglesia_local', 'general'\)/);
  assert.match(core, /d\.review_status IN \('ready', 'approved_after_review'\)/);
  assert.match(core, /RAIFD_NAME_NOT_VERIFIED/);
  assert.match(core, /afd_private\.normalize_raifd_name\(candidate\.candidate_name\)/);
});

test('la RPC de equipo autentica scope exacto, atribuye al actor y rechaza C.I. duplicada sin devolver un pase anterior', () => {
  const team = functionBlock(migration, 'CREATE OR REPLACE FUNCTION public.register_inscription_participant(', '-- La ruta antigua');
  const core = functionBlock(migration, 'CREATE OR REPLACE FUNCTION afd_private.register_participant_core(', 'CREATE OR REPLACE FUNCTION public.register_participant(');
  assert.match(team, /auth\.uid\(\)/);
  assert.match(team, /c\.scope IN \('inscription_admin', 'inscription_ops'\)/);
  assert.match(core, /registration_created_by/);
  assert.match(core, /p_participant_user, p_actor/);
  assert.match(core, /pg_catalog\.length\(v_province\) > 100/);
  assert.match(core, /pg_catalog\.length\(v_municipio\) > 100/);
  assert.match(core, /pg_catalog\.length\(v_localidad\) > 150/);
  assert.match(core, /DUPLICATE_CI/);
  assert.match(core, /PARTICIPANT_ALREADY_REGISTERED/);
  const insert = core.slice(core.indexOf('INSERT INTO public.participants('), core.indexOf('RETURNING * INTO x;'));
  assert.doesNotMatch(insert, /ON CONFLICT/);
  assert.match(core, /'qr_token', x\.qr_token/);
  assert.doesNotMatch(core, /SELECT \* INTO x\s+FROM public\.participants/);
  assert.match(registrationForm, /sb\.rpc\('register_inscription_participant'/);
  assert.match(registrationForm, /QRCodeCanvas/);
});

test('el usuario público sigue en flujo individual y los envíos de equipo no heredan una cuenta anónima', () => {
  const publicRpc = functionBlock(migration, 'CREATE OR REPLACE FUNCTION public.register_participant(', 'ALTER FUNCTION public.register_participant');
  assert.match(publicRpc, /is_anonymous/);
  assert.match(publicRpc, /register_participant_core\(/);
  assert.match(registrationForm, /sb\.rpc\('register_participant', payload\)/);
  assert.match(registrationForm, /registrationSession\.user\.is_anonymous/);
  assert.match(registrationForm, /go\('\/mi-pase'\)/);
  assert.match(registrationForm, /if \(mode === 'team'\) setIssuedPass\(null\)/);
});

test('el máximo VIP es 100 fijo; el agotamiento solo bloquea la asignación VIP', () => {
  assert.match(migration, /CHECK \(vip_quota = 100\)/);
  assert.match(migration, /CHECK \(vip_used BETWEEN 0 AND 100\)/);
  assert.match(migration, /IF v_vip_used >= 100 THEN[\s\S]*?VIP_QUOTA_EXHAUSTED/);
  const confirm = functionBlock(migration, 'CREATE OR REPLACE FUNCTION public.confirm_participant(', '-- La función de cotejo');
  assert.match(confirm, /IF p_make_vip IS TRUE THEN/);
  assert.match(confirm, /ELSE\s+CASE v_participant\.price_category/);
  assert.match(confirm, /No se bloquea la rama no VIP|Ninguna comprobación de cuota bloquea la rama no VIP/);
  assert.match(inscriptionPanel, /const vipRemaining = Math\.max\(0, 100 - vipUsed\)/);
  assert.match(inscriptionPanel, /disabled=\{busy \|\| !canAssignVip\}/);
  assert.match(inscriptionPanel, /Puedes seguir confirmando personas sin asignarles VIP/);
  assert.doesNotMatch(inscriptionPanel, /settings\.vip_quota/);
});

test('altas sin tope global y atributos local se validan sin poner el directorio en la UI', () => {
  assert.match(migration, /local_activities text\[\] NOT NULL DEFAULT ARRAY\[\]::text\[\]/);
  assert.match(registrationForm, /registrationOriginPayload\(originKind, localActivities, mode\)/);
  assert.match(registrationForm, /mode === 'team' && originKind === 'iglesia_local'/);
  assert.match(originHelper, /includeLocalActivities \? \[\.\.\.new Set\(localActivities\)\] : \[\]/);
  assert.match(originHelper, /mode === 'team' && originKind === 'iglesia_local'/);
  assert.match(registrationForm, /localActivities/);
  assert.match(inscriptionPanel, /No hay límite global de personas/);
  assert.doesNotMatch(raifdPanel + registrationForm, /José Ramón González|Anya Cedeño Rasua|Yailenis González Lobelles/);
});

test('el CSV escapa contenido, evita fórmulas y separa los pendientes de cotejo', () => {
  const csv = raifdReportToCsv({
    entries: [{name: '=HYPERLINK("x")', section: 'A;B', status: 'registered', matched_participant_name: 'Ana "Luz"'}],
    participant_review: [{name: 'Nombre pendiente', registration_number: 12, reason: 'no_exact_directory_match'}],
  });
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  assert.match(csv, /"A;B"/);
  assert.match(csv, /"Ana ""Luz"""/);
  assert.match(csv, /Inscripción pendiente de cotejo/);
});
