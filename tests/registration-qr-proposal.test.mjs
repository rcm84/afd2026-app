// Valida que el borrador local cubra los requisitos acordados y permanezca inerte.
// No ejecuta ni valida funciones SQL, grants o RLS del backend real.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const docPath = 'docs/proposals/UNAPPLIED_registration_qr_review_contract.md';
const sqlPath = 'supabase/proposals/UNAPPLIED_registration_qr_review_contract.sql';
const doc = readFileSync(docPath, 'utf8');
const sql = readFileSync(sqlPath, 'utf8');

test('propuesta QR está marcada como no aplicada y no está en migrations', () => {
  assert.match(doc, /BORRADOR LOCAL[\s\S]*NO APLICADO/i);
  assert.match(sql.split('\n')[0], /PROPUESTA NO APLICADA — NO EJECUTAR/i);
  assert.equal(sqlPath.includes('/migrations/'), false);
  assert.ok(sql.split('\n').every((line) => !line.trim() || line.trimStart().startsWith('--')));
});

test('lookup se limita al par exacto evento + token y autoriza solo scopes de Inscripción', () => {
  assert.match(doc, /participants\.event_id = p_event AND participants\.qr_token = p_qr_token/);
  assert.match(doc, /inscription_admin.*inscription_ops/s);
  assert.match(doc, /Existe `event_memberships` para ese usuario y ese evento con `active=true`/);
  assert.match(doc, /`commission_members`.*`commissions\.scope`.*`inscription_admin`.*`inscription_ops`/s);
  assert.match(doc, /`staff` o `coordinator`, por sí solo, no concede acceso/);
  assert.match(doc, /Membresía de evento inactiva/);
  assert.match(doc, /Miembro activo de `general`/);
  assert.match(doc, /Rol SQL `anon`/);
  assert.match(doc, /autenticada anónima/);
});

test('respuesta y aprobación minimizan datos y validan estado, cuota y tarifa en servidor', () => {
  assert.match(doc, /No devuelve `id`, `qr_token`, C\.I\., WhatsApp\/teléfono/);
  assert.match(doc, /confirmation_status='preinscrito'/);
  assert.match(doc, /valid[aá] el cupo VIP bajo concurrencia/i);
  assert.match(doc, /VIP configurada sustituye a la tarifa de categoría/);
  assert.match(doc, /no se mutan/i);
});

test('bloqueos de baseline y permisos se documentan sin declarar cobertura RLS real', () => {
  assert.match(doc, /`list_migrations` devolvió `migrations: \[\]`/);
  assert.match(doc, /`confirm_participant` y `afd_is_event_staff` son `SECURITY DEFINER`/);
  assert.match(doc, /`participants_staff_select`, `participants_staff_update` y `participants_staff_insert`.*`PUBLIC`/s);
  assert.match(doc, /cuerpo real de `confirm_participant` solo valida `afd_is_event_staff\(p_event\)`/);
  assert.match(doc, /cualquier `staff` o `coordinator` activo del evento/);
  assert.match(doc, /no verifica `inscription_admin`\/`inscription_ops`/);
  assert.match(doc, /`participants_qr_token_key UNIQUE \(qr_token\)`/);
  assert.match(doc, /`inscription_settings_pkey PRIMARY KEY \(event_id\)`/);
  assert.match(doc, /se recuperaron cuerpos de las funciones.*constraints.*índices.*triggers.*policies.*grants/i);
  assert.match(doc, /event triggers.*solo por metadatos.*no se inventó DDL/i);
  assert.match(doc, /no hay trigger por fila sobre `inscription_settings`/i);
  assert.match(doc, /no contiene cuerpos ejecutables de RPC/i);
  assert.match(sql, /el archivo debe permanecer comment-only/i);
  assert.match(sql, /no representa una[\s\S]*implementación lista para ejecutar/i);
  assert.match(doc, /no evidencia de seguridad del backend actual/i);
});

test('el borrador añade cuatro flags default false y deja pendientes los cuerpos RPC', () => {
  const status = readFileSync('docs/proposals/UNAPPLIED_registration_qr_implementation_status.md', 'utf8');
  const rpcSql = readFileSync('supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql', 'utf8');
  assert.match(rpcSql, /ALTER TABLE public\.inscription_settings/);
  for (const flag of [
    'price_local_configured',
    'price_general_configured',
    'price_raifd_configured',
    'price_vip_configured',
  ]) {
    assert.match(rpcSql, new RegExp(`ADD COLUMN IF NOT EXISTS ${flag} boolean NOT NULL DEFAULT false`));
    assert.ok(status.includes(flag), `${flag} must be documented`);
  }
  assert.match(rpcSql, /filas previas quedan sin configurar/);
  assert.match(rpcSql, /no reciben backfill/i);
  assert.doesNotMatch(rpcSql, /UPDATE\s+public\.inscription_settings/i);
  assert.match(rpcSql, /p_make_vip=false[\s\S]*flag correspondiente no es TRUE[\s\S]*price_\*/);
  assert.match(rpcSql, /p_make_vip=true[\s\S]*price_vip_configured IS TRUE[\s\S]*price_vip/);
  assert.match(rpcSql, /VIP sustituye la tarifa base/);
  assert.match(rpcSql, /Idempotencia antes de exigir flags\/precio/);
  assert.match(rpcSql, /sin baseline completa[\s\S]*no inventar[\s\S]*cuerpos/);
  assert.doesNotMatch(rpcSql, /CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
  assert.match(status, /No son pruebas de PostgreSQL ni de RLS/i);
});

test('propuesta no reutiliza el manifiesto ni la mutación amplia para el flujo QR', () => {
  assert.match(doc, /El flujo nuevo no debe llamar esa RPC/);
  assert.match(doc, /No se alteran las políticas existentes de Check-in/);
  assert.match(sql, /el flujo QR no debe invocarlo/i);
  assert.match(sql, /get_checkin_manifest, submit_checkin y cola offline sin modificaciones/);
});

test('no hay copia ejecutable del esquema de abonos/pagos en ninguna migration', () => {
  const migrationsDir = path.resolve('supabase/migrations');
  if (!existsSync(migrationsDir)) return;
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory)) {
      const absolute = path.join(directory, entry);
      if (statSync(absolute).isDirectory()) visit(absolute);
      else files.push(absolute);
    }
  };
  visit(migrationsDir);
  for (const file of files) {
    const sqlBody = readFileSync(file, 'utf8')
      .replace(/--[^\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ');
    assert.doesNotMatch(sqlBody, /\bparticipant_payment_entries\b/i, `${file} must not contain the unapplied payment-entry schema`);
  }
});
