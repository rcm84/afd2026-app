// Regresión estática de contrato. No ejecuta SQL ni valida PostgreSQL, RLS, ACL o concurrencia real.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const proposalPath = 'supabase/proposals/UNAPPLIED_confirm_participant_hardening.sql';
const sql = readFileSync(proposalPath, 'utf8');
const body = sql.replace(/--[^\n]*/g, ' ');
const functionSql = sql.match(/CREATE OR REPLACE FUNCTION public\.confirm_participant\([\s\S]*?END;\n\$function\$;/)?.[0] || '';
const functionBody = functionSql.replace(/--[^\n]*/g, ' ');
const panel = readFileSync('src/features/team/InscriptionPanel.tsx', 'utf8');
const confirmOne = panel.match(/async function confirmOne\(p, makeVip = false\) \{[\s\S]*?\n  \}/)?.[0] || '';
const qrSql = readFileSync('supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql', 'utf8')
  .replace(/--[^\n]*/g, ' ');

const priceFlags = [
  'price_local_configured',
  'price_general_configured',
  'price_raifd_configured',
  'price_vip_configured',
];

test('la propuesta es local, no aplicada, y conserva firma/default/retorno usados por la UI', () => {
  assert.match(sql.split('\n')[0], /NO EJECUTAR SIN VALIDAR.*AUTORIZACIÓN EXPLÍCITA/i);
  assert.equal(proposalPath.includes('/migrations/'), false);
  assert.match(functionSql, /CREATE OR REPLACE FUNCTION public\.confirm_participant\(\s*p_event uuid,\s*p_participant uuid,\s*p_make_vip boolean DEFAULT false\s*\)\s*RETURNS jsonb/is);
  assert.match(functionBody, /SECURITY DEFINER/);
  assert.match(functionBody, /SET search_path = ''/);
  for (const key of ['participant_id', 'confirmation_status', 'is_vip', 'price_category', 'amount_due', 'vip_remaining']) {
    assert.ok(functionSql.includes(`'${key}'`), `${key} remains in the JSON response`);
  }
  assert.match(body, /REVOKE ALL ON FUNCTION public\.confirm_participant/);
  assert.match(body, /GRANT EXECUTE ON FUNCTION public\.confirm_participant\(uuid, uuid, boolean\) TO authenticated/);
});

test('la autorización exige sesión, membresía activa y scope exacto del mismo evento', () => {
  assert.match(functionBody, /auth\.uid\(\)/);
  assert.match(functionBody, /auth\.jwt\(\).*is_anonymous/);
  assert.match(functionBody, /event_memberships[\s\S]*em\.active IS TRUE/);
  assert.match(functionBody, /commission_members[\s\S]*commissions/);
  assert.match(functionBody, /cm\.event_id = p_event[\s\S]*cm\.user_id = v_actor[\s\S]*c\.event_id = p_event/);
  assert.match(functionBody, /c\.scope IN \('inscription_admin', 'inscription_ops'\)/);
  assert.doesNotMatch(functionBody, /afd_is_event_staff/);
});

test('participante y settings se bloquean en orden estable y solo se confirma un preinscrito activo', () => {
  const participantLock = functionBody.indexOf('FROM public.participants AS p');
  const settingsLock = functionBody.lastIndexOf('FROM public.inscription_settings AS s');
  assert.ok(participantLock >= 0 && settingsLock > participantLock);
  assert.match(functionBody, /p\.id = p_participant[\s\S]*p\.event_id = p_event[\s\S]*FOR UPDATE/);
  assert.match(functionBody, /FROM public\.inscription_settings AS s[\s\S]*FOR UPDATE/);
  assert.match(functionBody, /status IS DISTINCT FROM 'active'[\s\S]*confirmation_status IS DISTINCT FROM 'preinscrito'/);
  assert.match(functionBody, /p\.status = 'active'[\s\S]*p\.confirmation_status = 'preinscrito'[\s\S]*p\.is_vip IS FALSE/);
});

test('precio requiere su flag; 0 es válido y VIP sustituye el precio de categoría', () => {
  for (const flag of priceFlags) assert.ok(functionBody.includes(flag), `${flag} must be checked`);
  assert.match(functionBody, /price_vip_configured IS DISTINCT FROM TRUE[\s\S]*price_vip < 0/);
  for (const [flag, price] of [
    ['price_local_configured', 'price_local'],
    ['price_general_configured', 'price_general'],
    ['price_raifd_configured', 'price_raifd'],
  ]) {
    assert.match(functionBody, new RegExp(`${flag} IS DISTINCT FROM TRUE[\\s\\S]*${price} < 0`));
  }
  assert.doesNotMatch(functionBody, /price_(?:local|general|raifd)\s*\+\s*price_vip/);
  assert.match(functionBody, /v_category := 'vip'[\s\S]*v_amount := v_settings\.price_vip/);
});

test('retry igual no escribe; decisión distinta da conflicto; VIP consume una plaza una sola vez bajo lock', () => {
  const idempotencyStart = functionBody.indexOf("IF v_participant.confirmation_status = 'confirmado' THEN");
  const idempotencyEnd = functionBody.indexOf("IF v_participant.status IS DISTINCT FROM 'active'", idempotencyStart);
  const idempotency = functionBody.slice(idempotencyStart, idempotencyEnd);
  assert.ok(idempotencyStart >= 0 && idempotencyEnd > idempotencyStart);
  assert.match(idempotency, /v_participant\.is_vip IS DISTINCT FROM p_make_vip[\s\S]*MESSAGE = 'CONFLICT'/);
  assert.doesNotMatch(idempotency, /UPDATE public\./);
  assert.match(functionBody, /IF v_settings\.vip_used >= v_settings\.vip_quota THEN[\s\S]*VIP_QUOTA_EXHAUSTED/);
  assert.match(functionBody, /SET vip_used = s\.vip_used \+ 1/);
  assert.match(functionBody, /GET DIAGNOSTICS v_rows = ROW_COUNT[\s\S]*v_rows <> 1[\s\S]*MESSAGE = 'CONFLICT'/);
});

test('la pantalla mantiene su invocación actual; las dos RPC QR siguen separadas', () => {
  assert.ok(confirmOne, 'confirmOne handler must remain present');
  assert.match(confirmOne, /if \(!isOps \|\| !data\.value\) return;/);
  assert.match(confirmOne, /sb\.rpc\('confirm_participant',\s*\{/);
  assert.match(confirmOne, /p_event:\s*data\.value\.ev\.id/);
  assert.match(confirmOne, /p_participant:\s*p\.id/);
  assert.match(confirmOne, /p_make_vip:\s*makeVip/);
  assert.match(panel, /onClick=\{\(\) => confirmOne\(p, false\)\}/);
  assert.match(panel, /onClick=\{\(\) => confirmOne\(p, true\)\}/);
  assert.match(qrSql, /CREATE FUNCTION public\.lookup_registration_qr/);
  assert.match(qrSql, /CREATE FUNCTION public\.approve_registration_qr/);
  assert.doesNotMatch(qrSql, /confirm_participant/);
  assert.doesNotMatch(body, /CREATE POLICY|ALTER POLICY|ALTER TABLE|get_checkin_manifest|submit_checkin|checkin_attempts|\bcheckins\b/i);
});
