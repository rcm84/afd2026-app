import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const access = read('src/features/team/access.tsx');
const form = read('src/features/registration/RegistrationForm.tsx');
const origin = read('src/features/registration/registrationOrigin.js');
const inscription = read('src/features/team/InscriptionPanel.tsx');
const books = read('src/features/team/BookSales.tsx');
const finance = read('src/features/team/FinancePanel.tsx');
const lodging = read('src/features/team/LodgingPanel.tsx');
const raifd = read('src/features/team/RaifdPanel.tsx');
const raifdMigration = read('supabase/migrations/20261205161647_coordinator_readonly_raifd_report.sql');

test('el formulario muestra el encabezado y etiquetas solicitados sin cambiar claves internas', () => {
  assert.match(form, /<legend>Red Apostólica\/ Denominación<\/legend>/);
  assert.match(origin, /value: 'raifd', label: 'RAIFD \(cobertura directa\)'/);
  assert.match(origin, /value: 'iglesia_local', label: 'Local \(Iglesia Fuego y Dinámica\)'/);
  assert.match(origin, /value: 'general', label: 'Otras redes y congregaciones'/);
  assert.match(origin, /p_origin: originKind/);
  assert.match(origin, /originKind === 'iglesia_local'/);
});

test('Coordinación ve los paneles de consulta sin heredar permisos de escritura por su rol', () => {
  for (const line of [
    "if(a.coordinator||a.financeAdmin||a.commissions.some(c=>c.scope==='lodging')) links.push(['/equipo/hospedaje','Hospedaje']);",
    "if(a.coordinator||a.inscriptionAdmin||a.inscriptionOps) links.push(['/equipo/participantes','Participantes']);",
    "if(a.coordinator||a.inscriptionAdmin||a.inscriptionOps) links.push(['/equipo/inscripcion-comision','Inscripción']);",
    "if(a.coordinator||a.booksAdmin||a.booksSell) links.push(['/equipo/venta-libros','Venta de libros']);",
    "if(a.coordinator||a.financeAdmin||a.financeOps) links.push(['/equipo/finanzas','Finanzas']);",
  ]) assert.ok(access.includes(line), `Falta enlace de consulta: ${line}`);
  assert.match(access, /const booksAdmin=!coordinator&&scopes\.has\('books_admin'\)/);
  assert.match(access, /const booksSell=!coordinator&&scopes\.has\('books_sell'\)/);
  assert.match(access, /const financeAdmin=!coordinator&&scopes\.has\('finance_admin'\)/);
  assert.match(access, /const financeOps=!coordinator&&scopes\.has\('finance_ops'\)/);
});

test('Coordinación consulta Inscripción con datos mínimos y sin controles de operación', () => {
  assert.match(inscription, /const canAccess = coordinator \|\| isAdmin \|\| isOps/);
  assert.match(inscription, /const canOperate = isAdmin \|\| isOps/);
  assert.ok(inscription.includes(": 'id,full_name,cobertura,province,hospedaje,origin_kind,is_vip,confirmation_status,registration_number,created_at,status'"));
  assert.match(inscription, /if \(access\.value\.coordinator\) \{\s*return \{ev: \{id: eventId\}, rows, settings: null, priceConfigSchemaAvailable: false\};/);
  assert.match(inscription, /canAccess && !coordinator && <Link[^>]*to="\/equipo\/inscripcion-qr"/);
  assert.match(inscription, /Coordinación: vista de solo lectura\./);
});

test('Libros y Finanzas muestran lecturas a Coordinación, no venta, administración ni altas', () => {
  assert.match(books, /const isAdmin = !!\(!coordinator && access\.value\?\.booksAdmin\)/);
  assert.match(books, /const canSell = !!\(!coordinator && \(access\.value\?\.booksSell \|\| access\.value\?\.booksAdmin\)\)/);
  assert.match(books, /const visibleTab = coordinator \? 'resumen' : tab/);
  assert.match(books, /Coordinación: consulta de solo lectura\./);
  assert.match(finance, /const isAdmin = !!\(!coordinator && access\.value\?\.financeAdmin\)/);
  assert.match(finance, /const canView = !!\(coordinator \|\| access\.value\?\.financeAdmin \|\| access\.value\?\.financeOps\)/);
  assert.match(finance, /\{isAdmin && \(/);
  assert.match(finance, /Coordinación: consulta de solo lectura\./);
});

test('Hospedaje mantiene a Coordinación solo lectura y el reporte RAIFD permite coordinación activa', () => {
  assert.match(lodging, /const canEdit = !!\(access\.value && !coordinator && \(access\.value\.financeAdmin \|\| isLodging\)\)/);
  assert.match(lodging, /Coordinación consulta el estado de confirmación en modo de solo lectura\./);
  assert.match(raifd, /access\.value\.coordinator \|\| access\.value\.commissions\.some\(\(commission\) => commission\.scope === 'raifd'\)/);
  assert.match(raifd, /Coordinación activa del evento/);
});

test('la migración RAIFD limita el bypass a coordinadores activos del evento sin cambiar grants', () => {
  assert.match(raifdMigration, /afd_private\.is_coordinator\(p_event\) IS NOT TRUE/);
  assert.match(raifdMigration, /em\.event_id = p_event[\s\S]*em\.active IS TRUE[\s\S]*em\.role IN \('staff', 'coordinator'\)/);
  assert.match(raifdMigration, /c\.scope = 'raifd'/);
  assert.doesNotMatch(raifdMigration, /\b(GRANT|REVOKE|INSERT INTO|UPDATE\s+public|DELETE FROM)\b/i);
});
