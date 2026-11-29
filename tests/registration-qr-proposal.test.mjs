// Comprobaciones estáticas y documentales. No ejecutan ni validan SQL, PostgreSQL, RLS o grants reales.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const statusPath = 'docs/proposals/UNAPPLIED_registration_qr_implementation_status.md';
const contractPath = 'docs/proposals/UNAPPLIED_registration_qr_review_contract.md';
const proposalPath = 'supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql';
const historicalPath = 'supabase/proposals/UNAPPLIED_registration_qr_review_contract.sql';
const status = readFileSync(statusPath, 'utf8');
const contract = readFileSync(contractPath, 'utf8');
const sql = readFileSync(proposalPath, 'utf8');
const historicalSql = readFileSync(historicalPath, 'utf8');
const sqlBody = sql.replace(/--[^\n]*/g, ' ');
const lookup = sql.match(/CREATE FUNCTION public\.lookup_registration_qr\([\s\S]*?END;\n\$function\$;/)?.[0] || '';
const approval = sql.match(/CREATE FUNCTION public\.approve_registration_qr\([\s\S]*?END;\n\$function\$;/)?.[0] || '';

const flags = [
  'price_local_configured',
  'price_general_configured',
  'price_raifd_configured',
  'price_vip_configured',
];

test('estado documental: PR #9 fusionada y flags aplicados según confirmación del propietario', () => {
  assert.match(status, /PR #9[\s\S]*fusionada a `main`/);
  assert.match(status, /871d6b347a26f8c5bfdf23a3ab14fc2c38b37374/);
  assert.match(status, /60a057bcd09519458cb4bad24f54d49f0a6270f2/);
  assert.match(status, /registration_price_configuration_flags` se aplicó correctamente/);
  assert.match(status, /boolean NOT NULL DEFAULT false/);
  assert.match(status, /filas históricas siguen en `false`/);
  assert.match(status, /no hubo backfill ni ningún otro DDL/);
  assert.match(status, /no se llamó a Supabase ni se ejecutó SQL/);
  for (const flag of flags) assert.ok(status.includes(flag), `${flag} must be documented`);
});

test('borrador tiene dos RPC nuevas, queda en proposals y no contiene DDL de tabla/policies', () => {
  assert.match(sql.split('\n')[0], /NO EJECUTAR SIN REVISIÓN Y AUTORIZACIÓN EXPLÍCITA/i);
  assert.equal(proposalPath.includes('/migrations/'), false);
  assert.ok(lookup && approval, 'both proposed function bodies must be present');
  assert.equal((sqlBody.match(/CREATE FUNCTION public\./g) || []).length, 2);
  assert.doesNotMatch(sqlBody, /\bALTER\s+TABLE\b|\bCREATE\s+TABLE\b|\bCREATE\s+POLICY\b|\bALTER\s+POLICY\b/i);
  assert.doesNotMatch(sqlBody, /confirm_participant|get_checkin_manifest|submit_checkin/i);
  assert.doesNotMatch(sqlBody, /\bADD\s+COLUMN\b/i);
  assert.match(status, /no se agregaron a `supabase\/migrations`/);
  assert.match(contract, /permanece sin aplicar/);
});

test('ambas funciones exigen usuario autenticado y scope exacto en el mismo evento', () => {
  for (const body of [lookup, approval]) {
    assert.match(body, /auth\.uid\(\)/);
    assert.match(body, /auth\.jwt\(\).*is_anonymous/);
    assert.match(body, /event_memberships/);
    assert.match(body, /em\.active IS TRUE/);
    assert.match(body, /commission_members/);
    assert.match(body, /commissions/);
    assert.match(body, /cm\.event_id = p_event/);
    assert.match(body, /c\.event_id = p_event/);
    assert.match(body, /scope IN \('inscription_admin', 'inscription_ops'\)/);
  }
  assert.match(approval, /FOR SHARE OF em/);
  assert.match(approval, /FOR SHARE OF cm, c/);
  assert.match(contract, /No hay bypass por staff genérico/);
});

test('lookup es exacto, de solo lectura y proyecta solo campos permitidos', () => {
  assert.match(lookup, /p\.event_id = p_event[\s\S]*p\.qr_token = p_qr_token/);
  assert.doesNotMatch(lookup, /SELECT\s+p\.\*/i);
  assert.doesNotMatch(lookup, /\b(INSERT|UPDATE|DELETE)\b/i);
  const returned = lookup.slice(lookup.indexOf('RETURN pg_catalog.jsonb_build_object'));
  for (const field of [
    'registration_number', 'full_name', 'status', 'confirmation_status', 'price_category',
    'is_vip', 'expected_amount_cup', 'vip_amount_cup', 'currency',
  ]) assert.ok(returned.includes(`'${field}'`), `${field} should be an approved response field`);
  assert.doesNotMatch(returned, /'id'|'qr_token'|'carnet_identidad'|'whatsapp'|'phone'/i);
  assert.match(contract, /El lookup no escribe ni confirma/);
});

test('aprobación requiere preinscripción activa, precios con flags, cuota bloqueada e idempotencia', () => {
  assert.match(approval, /FOR UPDATE/);
  assert.match(approval, /status IS DISTINCT FROM 'active'[\s\S]*confirmation_status IS DISTINCT FROM 'preinscrito'/);
  for (const flag of flags) assert.ok(approval.includes(flag), `${flag} must guard a price`);
  assert.match(approval, /IF p_make_vip IS TRUE THEN[\s\S]*price_vip_configured[\s\S]*price_vip[\s\S]*vip_used[\s\S]*vip_quota/);
  assert.match(approval, /already_confirmed[\s\S]*CONFLICT/);
  assert.match(approval, /GET DIAGNOSTICS v_rows = ROW_COUNT/);
  assert.match(contract, /sin `UPDATE` ni consumo extra de cuota/);
  assert.match(contract, /VIP.*reemplaza/i);
});

test('documentación distingue snapshot parcial, ausencia de event triggers y falta de prueba PostgreSQL/RLS', () => {
  assert.match(status, /instantánea previa a la migración/);
  assert.match(status, /siete event triggers/);
  assert.match(status, /No validan sintaxis\/ejecución en PostgreSQL, RLS, grants efectivos/);
  assert.match(contract, /inventario parcial, no una baseline aprobada/);
  assert.match(contract, /No prueban PostgreSQL, RLS, grants reales/);
  const snapshotReadme = readFileSync('supabase/snapshots/README.md', 'utf8');
  assert.match(snapshotReadme, /históricos al 2026-11-28/);
  assert.match(snapshotReadme, /filas históricas siguen `false`/);
  assert.match(snapshotReadme, /bloquea evaluar o aplicar DDL ejecutable/);
});

test('SQL anterior queda comment-only y remite a la propuesta vigente', () => {
  assert.ok(historicalSql.split('\n').every((line) => !line.trim() || line.trimStart().startsWith('--')));
  assert.match(historicalSql, /UNAPPLIED_registration_qr_rpc_contract\.sql/);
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
    const migrationBody = readFileSync(file, 'utf8')
      .replace(/--[^\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ');
    assert.doesNotMatch(migrationBody, /\bparticipant_payment_entries\b/i, `${file} must not contain the unapplied payment-entry schema`);
  }
});
