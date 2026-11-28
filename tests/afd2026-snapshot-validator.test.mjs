import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateSnapshot, validateSnapshotPath, EXPECTED_REAL_COVERAGE, manifestObjectIds, objectIdentity } = require('../scripts/validate-afd2026-snapshot.cjs');
const expectedSnapshot = path.resolve('supabase/snapshots/RECONSTRUCTED_afd2026_schema_2026-11-28.json');

function fixture(overrides = {}) {
  const tables = [{ id: 'public.sample', schema: 'public', name: 'sample', rlsEnabled: false, forceRls: false, columns: [{ id: 'public.sample.id', name: 'id', type: 'uuid', nullable: false }] }];
  const functions = [{ id: 'public.touch()', schema: 'public', name: 'touch', args: '', returns: 'trigger', language: 'plpgsql', securityDefiner: false, owner: 'postgres', settings: [], acl: null, source: 'BEGIN INSERT INTO audit_log VALUES (1); RETURN NEW; END;' }];
  const data = {
    status: 'PARTIAL STRUCTURAL INVENTORY / NOT AN APPROVED BASELINE / NOT FOR APPLYING; INVENTARIO ESTRUCTURAL PARCIAL; LÍNEA BASE NO APROBADA; NO APLICAR',
    source: 'Documentary reconstruction from reviewed definitions; no live execution asserted.',
    coverage: { tables: 1, columns: 1, constraints: 0, indexes: 0, functions: 1, triggers: 1, eventTriggers: 0, policies: 0, tablePrivilegeRows: 0, routinePrivilegeRows: 0, sequencePrivilegeRows: 0, explicitColumnAclObjects: 0, defaultAclEntries: 0, schemaAclObjects: 0 },
    tables, columns: [{ id: 'public.sample.id', schema: 'public', table: 'sample', name: 'id', type: 'uuid' }],
    constraints: [], indexes: [], functions,
    triggers: [{ id: 'public.sample.sample_touch', schema: 'public', table: 'sample', name: 'sample_touch', definition: 'EXECUTE FUNCTION public.touch()' , functionSchema: 'public', functionName: 'touch' }],
    eventTriggers: [], policies: [], explicitColumnAclObjects: [],
    grants: { tablePrivileges: [], routinePrivileges: [], sequencePrivileges: [], defaultAcls: [], schemaAcls: [] },
  };
  const merged = { ...data, ...overrides };
  merged.manifest = overrides.manifest || { formatVersion: 1, objectIds: manifestObjectIds(merged) };
  return merged;
}

const errorsFor = data => validateSnapshot(data).errors.join('\n');

test('accepts structurally valid documentary snapshot; function source is not executed', () => {
  const result = validateSnapshot(fixture());
  assert.equal(result.valid, true, result.errors.join('\n'));
});

test('rejects migration path and missing snapshot/README', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'afd-snapshot-'));
  try {
    const migration = path.join(root, 'supabase/migrations/reconstructed.json');
    fs.mkdirSync(path.dirname(migration), { recursive: true });
    fs.writeFileSync(migration, JSON.stringify(fixture()));
    assert.match(validateSnapshotPath(migration, { projectRoot: root }).errors.join('\n'), /outside supabase\/migrations/);
    const absent = validateSnapshotPath(path.join(root, 'supabase/snapshots/missing.json'), { projectRoot: root });
    assert.equal(absent.valid, false);
    assert.match(absent.errors.join('\n'), /does not exist/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects destructive DROP and TRUNCATE statements in documentary files', () => {
  const base = fixture();
  const result = validateSnapshot(base, { documents: [{ name: 'notes.md', text: 'DROP TABLE public.sample;' }, { name: 'other.txt', text: 'TRUNCATE TABLE public.sample;' }] });
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /Destructive SQL statement/);
  assert.doesNotMatch(errorsFor(fixture({ source: 'BEGIN INSERT INTO temp_work VALUES (1); UPDATE temp_work SET id = 2; RETURN NEW; END;' })), /Destructive SQL statement/);
});

test('rejects DML rows outside functions[].source but permits function definition bodies', () => {
  assert.match(errorsFor(fixture({ seedData: 'INSERT INTO public.sample VALUES (1);' })), /Top-level DML/);
  assert.equal(validateSnapshot(fixture()).valid, true);
});

test('rejects secret-like keys and credential patterns without flagging qr_token/access references', () => {
  assert.match(errorsFor(fixture({ api_key: 'placeholder-not-a-secret' })), /Secret-like|Top-level/);
  assert.match(errorsFor(fixture({ notes: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789' })), /Secret-like credential/);
  const safe = fixture({ columns: [{ schema: 'public', table: 'sample', name: 'qr_token', type: 'text' }], reference: 'access qr_token' });
  assert.doesNotMatch(errorsFor(safe), /Secret-like or participant\/user data key/);
});

test('rejects inconsistent coverage and duplicate names/references', () => {
  assert.match(errorsFor(fixture({ coverage: { ...fixture().coverage, tables: 7 } })), /coverage\.tables/);
  const duplicated = fixture({ tables: [...fixture().tables, ...fixture().tables] });
  assert.match(errorsFor(duplicated), /Duplicate table/);
});

test('requires manifest IDs to match serialized objects and nested columns exactly', () => {
  const data = fixture();
  assert.equal(validateSnapshot(data).valid, true);
  data.manifest.objectIds.tables = ['public.not_sample'];
  assert.match(errorsFor(data), /manifest\.objectIds\.tables does not exactly match/);
  const badNestedColumn = fixture();
  badNestedColumn.tables[0].columns[0].id = 'public.sample.other';
  assert.match(errorsFor(badNestedColumn), /Nested column id|Top-level columns IDs/);
});

test('ACL identity uses overload signatures and object-level default/schema ACL keys', () => {
  const base = { routine_schema: 'public', routine_name: 'register_participant', identity_args: 'p_event uuid', grantee: 'PUBLIC', privilege_type: 'EXECUTE', is_grantable: 'NO' };
  const overload = { ...base, identity_args: 'p_event uuid, p_name text' };
  assert.notEqual(objectIdentity('grants.routinePrivileges', base), objectIdentity('grants.routinePrivileges', overload));
  assert.equal(objectIdentity('grants.routinePrivileges', { ...base, identity_args: undefined }), null);
  assert.equal(objectIdentity('grants.defaultAcls', { schema: 'public', owner: 'postgres', objectType: 'r', acl: '{}' }), 'public.postgres.r');
  assert.equal(objectIdentity('grants.schemaAcls', { schema: 'afd_private', owner: 'postgres', acl: '{}' }), 'afd_private');
});

test('routine ACL rows match their exact function signature and owner', () => {
  const original = fixture();
  const grant = { routine_schema: 'public', routine_name: 'touch', identity_args: '', owner: 'postgres', uses_default_acl: false, grantee: 'PUBLIC', privilege_type: 'EXECUTE', is_grantable: 'NO', id: 'public.touch..PUBLIC.EXECUTE.NO' };
  const data = fixture({
    functions: [{ ...original.functions[0], acl: ['=X/postgres'], aclUsesDefault: false }],
    grants: { ...original.grants, routinePrivileges: [grant] },
    coverage: { ...original.coverage, routinePrivilegeRows: 1 },
  });
  assert.equal(validateSnapshot(data, { expectedCoverage: { routinePrivilegeRows: 1 } }).valid, true);
  data.grants.routinePrivileges[0].owner = 'supabase_admin';
  assert.match(validateSnapshot(data, { expectedCoverage: { routinePrivilegeRows: 1 } }).errors.join('\n'), /Routine grant .* owner does not match/);
});

test('event-trigger definitions remain unrecovered and tags are metadata, not SQL', () => {
  const eventTrigger = {
    id: 'global.ensure_rls', name: 'ensure_rls', definition: null, definitionStatus: 'NOT RECOVERED',
    event: 'ddl_command_end', enabled: 'O', owner: 'postgres', functionSchema: 'public', functionName: 'rls_auto_enable', tags: ['CREATE TABLE', 'DROP EXTENSION'],
  };
  const data = fixture({ eventTriggers: [eventTrigger], coverage: { ...fixture().coverage, eventTriggers: 1 } });
  assert.equal(validateSnapshot(data).valid, true);
  data.eventTriggers[0].definition = 'CREATE EVENT TRIGGER ...';
  assert.match(errorsFor(data), /event-trigger records must retain metadata only/i);
});

test('README explicitly disclaims execution and real RLS validation and does not claim RLS was tested', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'afd-readme-'));
  try {
    const dir = path.join(root, 'supabase/snapshots');
    fs.mkdirSync(dir, { recursive: true });
    const json = path.join(dir, 'RECONSTRUCTED_afd2026_schema_2026-11-28.json');
    fs.writeFileSync(json, JSON.stringify(fixture()));
    const readme = path.join(dir, 'README.md');
    fs.writeFileSync(readme, 'Inventario estructural parcial. Línea base no aprobada; no aplicar. Este documento no valida la ejecución y no valida la RLS real. No se probó RLS real.');
    const result = validateSnapshotPath(json, { projectRoot: root });
    assert.equal(result.valid, true, result.errors.join('\n'));
    fs.writeFileSync(readme, 'RLS real fue validado.');
    assert.match(validateSnapshotPath(json, { projectRoot: root }).errors.join('\n'), /must state|must not claim/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('validates the real snapshot with exact verified catalog coverage (not skipped)', () => {
  assert.ok(fs.existsSync(expectedSnapshot), `Real snapshot missing: ${expectedSnapshot}`);
  const result = validateSnapshotPath(expectedSnapshot, { projectRoot: process.cwd(), expectedCoverage: EXPECTED_REAL_COVERAGE });
  assert.equal(result.valid, true, result.errors.join('\n'));
});

test('rejects executable SQL artifacts in the snapshot directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'afd-sql-artifact-'));
  try {
    const dir = path.join(root, 'supabase/snapshots');
    fs.mkdirSync(dir, { recursive: true });
    const json = path.join(dir, 'RECONSTRUCTED_afd2026_schema_2026-11-28.json');
    fs.writeFileSync(json, JSON.stringify(fixture()));
    fs.writeFileSync(path.join(dir, 'README.md'), 'Inventario estructural parcial. Línea base no aprobada; no aplicar. No valida la ejecución ni la RLS real.');
    fs.writeFileSync(path.join(dir, 'replay.sql'), 'CREATE TABLE example(id integer);');
    const result = validateSnapshotPath(json, { projectRoot: root });
    assert.equal(result.valid, false);
    assert.match(result.errors.join('\n'), /SQL\/script artifact is not allowed/i);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
