// Comprobaciones estáticas y documentales. No ejecutan ni validan SQL, PostgreSQL, RLS o grants reales.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const statusPath = 'docs/proposals/UNAPPLIED_registration_qr_implementation_status.md';
const contractPath = 'docs/proposals/UNAPPLIED_registration_qr_review_contract.md';
const proposalPath = 'supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql';
const historicalPath = 'supabase/proposals/UNAPPLIED_registration_qr_review_contract.sql';
const oldDesignPath = 'docs/DISEÑO_CONTRATO_BACKEND_QR_INSCRIPCION.md';
const status = readFileSync(statusPath, 'utf8');
const contract = readFileSync(contractPath, 'utf8');
const sql = readFileSync(proposalPath, 'utf8');
const historicalSql = readFileSync(historicalPath, 'utf8');
const oldDesign = readFileSync(oldDesignPath, 'utf8');
const sqlBody = sql.replace(/--[^\n]*/g, ' ');
const lookup = sql.match(/CREATE FUNCTION public\.lookup_registration_qr\([\s\S]*?END;\n\$function\$;/)?.[0] || '';
const approval = sql.match(/CREATE FUNCTION public\.approve_registration_qr\([\s\S]*?END;\n\$function\$;/)?.[0] || '';

const flags = [
  'price_local_configured',
  'price_general_configured',
  'price_raifd_configured',
  'price_vip_configured',
];

test('estado documental: PR #10-#12 fusionadas y aplicación informada por el propietario, no verificada aquí', () => {
  assert.match(status, /PR #10, #11 y #12 aparecen fusionadas/);
  assert.match(status, /origin\/main` en `4806aa21f027a8d5124fc7c7799701f04ab600ad/);
  assert.match(status, /Estado informado por el propietario, no comprobado independientemente/);
  assert.match(status, /lookup_registration_qr`, `approve_registration_qr` y la versión reforzada de `confirm_participant`/);
  assert.match(status, /no consultó Supabase, no ejecutó SQL ni verificó el catálogo remoto/);
  assert.match(status, /registration_price_configuration_flags` ya estaba aplicada/);
  assert.match(status, /boolean NOT NULL DEFAULT false/);
  assert.match(status, /filas históricas en `false`/);
  assert.match(status, /sin backfill/);
  assert.match(status, /no hubo DDL, migración, escritura, lectura directa/);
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
  assert.match(status, /permanece bajo `proposals`, no en `supabase\/migrations`/);
  assert.match(contract, /El propietario informó que `lookup_registration_qr` y `approve_registration_qr` ya se aplicaron/);
  assert.doesNotMatch(contract, /permanece sin aplicar/);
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
  assert.match(contract, /El escaneo solo consulta y nunca confirma/);
});

test('aprobación requiere preinscripción activa, precios con flags, cuota bloqueada e idempotencia', () => {
  assert.match(approval, /FOR UPDATE/);
  assert.match(approval, /status IS DISTINCT FROM 'active'[\s\S]*confirmation_status IS DISTINCT FROM 'preinscrito'/);
  for (const flag of flags) assert.ok(approval.includes(flag), `${flag} must guard a price`);
  assert.match(approval, /IF p_make_vip IS TRUE THEN[\s\S]*price_vip_configured[\s\S]*price_vip[\s\S]*vip_used[\s\S]*vip_used >= 100/);
  assert.doesNotMatch(approval, /v_settings\.vip_quota/);
  assert.match(approval, /already_confirmed[\s\S]*CONFLICT/);
  assert.match(approval, /GET DIAGNOSTICS v_rows = ROW_COUNT/);
  assert.match(contract, /Una repetición con la misma decisión es idempotente/);
  assert.match(contract, /VIP.*(reemplaza|sustituye)/i);
});

test('documentación distingue snapshot parcial, ausencia de event triggers y falta de prueba PostgreSQL/RLS', () => {
  assert.match(status, /instantánea previa a los flags/);
  assert.match(status, /siete event triggers/);
  assert.match(status, /No prueban PostgreSQL, RLS, grants efectivos/);
  assert.match(contract, /inventario parcial previo a los flags, no una baseline aprobada/);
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

test('el diseño QR antiguo se identifica como histórico y distingue el contrato local actual', () => {
  assert.match(oldDesign, /Vigencia: diseño conceptual histórico/);
  assert.match(oldDesign, /lookup_participant_by_qr\(p_event, p_qr\)/);
  assert.match(oldDesign, /lookup_registration_qr\(p_event, p_qr_token\)/);
  assert.match(oldDesign, /approve_registration_qr\(p_event, p_qr_token, p_make_vip\)/);
  assert.match(oldDesign, /no consultó Supabase ni verificó esas firmas o respuestas/);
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
