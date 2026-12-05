// Prueba estática de contrato: NO valida RLS real, ACL efectivas, PostgreSQL ni permisos remotos.
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const migrationPath = 'supabase/migrations/20261205151324_finance_admin_lodging_books_admin_raifd_access.sql';
const docsPath = 'docs/CONFIRMACION_HOSPEDAJE.md';
const panel = read('src/features/team/LodgingPanel.tsx');
const access = read('src/features/team/access.tsx');
const app = read('src/app/App.tsx');
const types = read('src/lib/supabase/database.types.ts');
const migration = existsSync(migrationPath) ? read(migrationPath) : null;
const docs = existsSync(docsPath) ? read(docsPath) : null;
const legacyEditor = read('src/features/team/Directories.tsx');
const legacyPublicPage = read('src/features/public/DirectoryPages.tsx');

test('la ruta activa carga el padrón y actualiza la marca exclusivamente mediante las RPC nuevas', () => {
  assert.match(app, /path="\/equipo\/hospedaje" element=\{<LodgingPanel\/>\}/);
  assert.match(panel, /rpc\('get_lodging_confirmation_roster'/);
  assert.match(panel, /rpc\('set_lodging_confirmation'/);
  assert.doesNotMatch(panel, /\.from\(['"]participants['"]\)/);
  assert.doesNotMatch(panel, /\.from\(['"]lodgings['"]\)|lodging_assignments/);
});

test('solo lodging y finance_admin muestran controles; Coordinación permanece de solo lectura y hay confirmación explícita', () => {
  assert.match(panel, /const canEdit = .*!coordinator.*financeAdmin.*isLodging/);
  assert.match(panel, /window\.confirm\(prompt\)/);
  assert.match(panel, /p_confirmed: confirmed/);
  assert.match(panel, /hospedaje_confirmado/);
  assert.match(access, /a\.coordinator\|\|a\.financeAdmin\|\|a\.commissions\.some\(c=>c\.scope==='lodging'\)/);
});

test('los tipos reflejan la columna y las dos firmas RPC', () => {
  assert.match(types, /hospedaje_confirmado: boolean/);
  assert.match(types, /get_lodging_confirmation_roster: \{ Args: \{ p_event: string \}; Returns: Json \}/);
  assert.match(types, /set_lodging_confirmation:[\s\S]*Args: \{ p_confirmed: boolean; p_event: string; p_participant: string \}[\s\S]*Returns: boolean/);
});

test('los componentes huérfanos no muestran cupos y se conservan las columnas del esquema', () => {
  assert.doesNotMatch(legacyEditor, /capacity_(available|total)|cupos/i);
  assert.doesNotMatch(legacyPublicPage, /capacity_(available|total)|Disponibles/);
  assert.match(types, /capacity_available: number/);
  assert.match(types, /capacity_total: number/);
  if (migration) {
    assert.doesNotMatch(migration, /ALTER\s+TABLE\s+public\.lodgings[\s\S]*?DROP\s+COLUMN/i);
    assert.doesNotMatch(migration, /(?:UPDATE|DELETE\s+FROM)\s+public\.lodgings/i);
  }
});

test('la migración local conserva sus avisos de seguridad cuando forma parte del checkout', (t) => {
  if (!migration || !docs) {
    t.skip('El commit base no contiene la migración ni la documentación local; esta prueba no verifica la aplicación remota.');
    return;
  }
  assert.match(migration.split('\n').slice(0, 4).join('\n'), /migración aplicada/i);
  assert.match(migration.split('\n').slice(0, 4).join('\n'), /20261205151324/);
  assert.match(migration.split('\n').slice(0, 4).join('\n'), /finance_admin_lodging_books_admin_raifd_access/);
  assert.doesNotMatch(migration.split('\n').slice(0, 4).join('\n'), /NO APLICAR/i);
  assert.match(docs, /participants_staff_select/i);
  assert.match(docs, /get_commission_roster/i);
  assert.match(docs, /No prueba RLS real/i);
});
