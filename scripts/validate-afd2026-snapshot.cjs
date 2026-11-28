'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ARRAY_FIELDS = [
  'tables', 'columns', 'constraints', 'indexes', 'functions', 'triggers',
  'eventTriggers', 'policies', 'explicitColumnAclObjects',
];
const GRANT_ARRAY_FIELDS = ['tablePrivileges', 'routinePrivileges', 'sequencePrivileges', 'defaultAcls', 'schemaAcls'];
const COUNT_FIELDS = [
  'tables', 'columns', 'constraints', 'indexes', 'functions', 'triggers',
  'eventTriggers', 'policies', 'tablePrivilegeRows', 'routinePrivilegeRows',
  'sequencePrivilegeRows', 'explicitColumnAclObjects', 'defaultAclEntries', 'schemaAclObjects',
];
const EXPECTED_REAL_COVERAGE = Object.freeze({
  tables: 28, columns: 242, constraints: 136, indexes: 70, functions: 26,
  triggers: 37, eventTriggers: 7, policies: 52, tablePrivilegeRows: 492,
  routinePrivilegeRows: 84, sequencePrivilegeRows: 8, explicitColumnAclObjects: 135,
  defaultAclEntries: 6, schemaAclObjects: 2,
});
const OBJECT_FIELDS = ['constraints', 'indexes', 'triggers', 'policies'];
const FORBIDDEN_STATUS = /partial\s+structural\s+inventory|inventario\s+estructural\s+parcial/i;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function objectIdentity(field, obj) {
  if (!isRecord(obj)) return null;
  const key = (...values) => values.every(value => value !== undefined && value !== null) ? values.map(String).join('.') : null;
  switch (field) {
    case 'tables': return key(obj.schema, obj.name);
    case 'columns': return key(obj.schema, obj.table, obj.name);
    case 'constraints': case 'indexes': case 'triggers': case 'policies': return key(obj.schema, obj.table, obj.name);
    case 'functions': return key(obj.schema, obj.name) === null || typeof obj.args !== 'string' ? null : `${obj.schema}.${obj.name}(${obj.args})`;
    case 'eventTriggers': return typeof obj.name === 'string' && obj.name ? `global.${obj.name}` : null;
    case 'explicitColumnAclObjects': return key(obj.schema, obj.table, obj.column || obj.name);
    case 'grants.tablePrivileges': return key(obj.table_schema, obj.table_name, obj.grantee, obj.privilege_type, obj.is_grantable);
    case 'grants.routinePrivileges': {
      const signature = typeof obj.identity_args === 'string' ? obj.identity_args : obj.specific_name;
      return typeof signature === 'string' ? key(obj.routine_schema, obj.routine_name, signature, obj.grantee, obj.privilege_type, obj.is_grantable) : null;
    }
    case 'grants.sequencePrivileges': return key(obj.sequence_schema, obj.sequence_name, obj.grantee, obj.privilege_type, obj.is_grantable);
    case 'grants.defaultAcls': return key(typeof obj.schema === 'string' ? obj.schema : '', obj.owner, obj.objectType || obj.object_type);
    case 'grants.schemaAcls': return key(obj.schema);
    default: return null;
  }
}

function manifestObjectIds(data) {
  const ids = {};
  for (const field of ARRAY_FIELDS) ids[field] = (Array.isArray(data?.[field]) ? data[field] : []).map(row => objectIdentity(field, row)).sort();
  for (const field of GRANT_ARRAY_FIELDS) ids[`grants.${field}`] = (Array.isArray(data?.grants?.[field]) ? data.grants[field] : []).map(row => objectIdentity(`grants.${field}`, row)).sort();
  return ids;
}

function walk(value, visit, trail = []) {
  visit(value, trail);
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, visit, trail.concat(index)));
  } else if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) walk(child, visit, trail.concat(key));
  }
}

function validateSnapshot(data, options = {}) {
  const errors = [];
  const add = (message) => errors.push(message);
  const hasExpectedCatalogCoverage = isRecord(options.expectedCoverage) && COUNT_FIELDS.every(field => options.expectedCoverage[field] === EXPECTED_REAL_COVERAGE[field]);
  if (!isRecord(data)) return { valid: false, errors: ['Snapshot must be a JSON object.'] };

  if (typeof data.status !== 'string' || !FORBIDDEN_STATUS.test(data.status)) {
    add('status must explicitly identify a partial structural inventory.');
  } else {
    for (const phrase of ['not an approved baseline', 'not for applying', 'inventario estructural parcial', 'línea base no aprobada', 'no aplicar']) {
      if (!new RegExp(phrase, 'i').test(data.status)) add(`status must include “${phrase}”.`);
    }
  }
  if (data.source === undefined || data.source === null || (typeof data.source === 'string' && !data.source.trim())) {
    add('source metadata is required.');
  }
  if (!isRecord(data.coverage)) add('coverage must be an object of counts.');
  else {
    for (const field of COUNT_FIELDS) {
      if (!Number.isInteger(data.coverage[field]) || data.coverage[field] < 0) add(`coverage.${field} must be a non-negative integer.`);
    }
    if (isRecord(options.expectedCoverage)) {
      for (const [field, expected] of Object.entries(options.expectedCoverage)) {
        if (data.coverage[field] !== expected) add(`coverage.${field} (${data.coverage[field]}) does not match verified expected count (${expected}).`);
      }
    }
  }
  for (const field of ARRAY_FIELDS) {
    if (!Array.isArray(data[field])) {
      add(`${field} must be a top-level array.`);
      continue;
    }
    if (isRecord(data.coverage) && Number.isInteger(data.coverage[field]) && data.coverage[field] !== data[field].length) {
      add(`coverage.${field} (${data.coverage[field]}) does not match ${field}.length (${data[field].length}).`);
    }
  }
  for (const field of ARRAY_FIELDS) {
    const seen = new Set();
    for (const obj of Array.isArray(data[field]) ? data[field] : []) {
      const expectedId = objectIdentity(field, obj);
      if (!expectedId) add(`${field} contains an object without enough catalog fields for a stable ID.`);
      else {
        if (obj.id !== expectedId) add(`${field} id does not match catalog identity ${expectedId}.`);
        if (seen.has(expectedId)) add(`Duplicate ${field} ID: ${expectedId}.`);
        seen.add(expectedId);
      }
    }
  }
  for (const field of ['tablePrivilegeRows', 'routinePrivilegeRows', 'sequencePrivilegeRows']) {
    if (Object.hasOwn(data, field)) add(`${field} must be a count in coverage only, not a top-level data array/value.`);
  }

  const tables = Array.isArray(data.tables) ? data.tables : [];
  const tableKeys = new Set();
  const tableNames = new Set();
  const columnRows = [];
  for (const table of tables) {
    if (!isRecord(table) || typeof table.schema !== 'string' || typeof table.name !== 'string') {
      add('Each table must have schema and name strings.'); continue;
    }
    const key = `${table.schema}.${table.name}`;
    if (tableKeys.has(key)) add(`Duplicate table: ${key}.`);
    tableKeys.add(key); tableNames.add(key);
    if (!Array.isArray(table.columns)) add(`Table ${key} must contain a columns array.`);
    else {
      const local = new Set();
      for (const col of table.columns) {
        if (!isRecord(col) || typeof col.name !== 'string' || typeof col.type !== 'string' || typeof col.nullable !== 'boolean') {
          add(`Columns in ${key} need name, type, and boolean nullable.`); continue;
        }
        if (local.has(col.name)) add(`Duplicate column: ${key}.${col.name}.`);
        local.add(col.name);
        const identity = objectIdentity('columns', { schema: table.schema, table: table.name, name: col.name });
        if (col.id !== identity) add(`Nested column id does not match its catalog identity (${identity}).`);
        columnRows.push({ schema: table.schema, table: table.name, name: col.name, id: identity });
      }
    }
  }
  if (isRecord(data.coverage) && Number.isInteger(data.coverage.columns) && columnRows.length !== data.coverage.columns) {
    add(`coverage.columns (${data.coverage.columns}) does not match nested table columns (${columnRows.length}).`);
  }
  const nestedColumnIds = columnRows.map(col => col.id).sort();
  const flatColumnIds = (Array.isArray(data.columns) ? data.columns : []).map(col => objectIdentity('columns', col)).sort();
  if (JSON.stringify(nestedColumnIds) !== JSON.stringify(flatColumnIds)) add('Top-level columns IDs do not exactly match the nested table-column IDs.');

  const uniqueNames = ['constraints', 'indexes', 'functions', 'triggers', 'policies'];
  for (const field of uniqueNames) {
    const seen = new Set();
    for (const obj of Array.isArray(data[field]) ? data[field] : []) {
      if (!isRecord(obj) || typeof obj.schema !== 'string' || typeof obj.name !== 'string') {
        add(`Each ${field} object must have schema and name strings.`); continue;
      }
      const signature = field === 'functions' ? `(${obj.args ?? ''})` : '';
      const identity = `${obj.schema}.${obj.table || ''}.${obj.name}${signature}`;
      if (seen.has(identity)) add(`Duplicate ${field} name: ${identity}.`);
      seen.add(identity);
    }
  }
  for (const field of OBJECT_FIELDS) {
    for (const obj of Array.isArray(data[field]) ? data[field] : []) {
      if (!isRecord(obj) || typeof obj.definition !== 'string') add(`Each ${field} object must include a definition string.`);
    }
  }
  for (const eventTrigger of Array.isArray(data.eventTriggers) ? data.eventTriggers : []) {
    if (!isRecord(eventTrigger) || eventTrigger.definition !== null || eventTrigger.definitionStatus !== 'NOT RECOVERED') {
      add('Event-trigger records must retain metadata only and mark definition as NOT RECOVERED.');
    }
  }
  for (const field of ['constraints', 'indexes', 'triggers', 'policies']) {
    for (const obj of Array.isArray(data[field]) ? data[field] : []) {
      if (!isRecord(obj)) continue;
      if (typeof obj.table !== 'string' || !tableNames.has(`${obj.schema}.${obj.table}`)) add(`${field} refers to missing table ${obj.schema}.${obj.table}.`);
    }
  }
  for (const p of Array.isArray(data.policies) ? data.policies : []) {
    if (!Array.isArray(p.roles) || typeof p.command !== 'string' || !Object.hasOwn(p, 'using') || !Object.hasOwn(p, 'check')) add('Each policy must be grouped as an object with roles array, command, using, and check.');
  }
  for (const trigger of Array.isArray(data.triggers) ? data.triggers : []) {
    const fnSchema = trigger.functionSchema || trigger.function_schema || trigger.function?.schema || trigger.schema;
    const fnName = trigger.functionName || trigger.function_name || trigger.function?.name || trigger.function;
    if (typeof fnName === 'string' && ! (Array.isArray(data.functions) ? data.functions : []).some(fn => fn.schema === (fnSchema || 'public') && fn.name === fnName)) {
      add(`Trigger ${trigger.name} refers to uncaptured function ${fnSchema || 'public'}.${fnName}.`);
    } else if (typeof fnName !== 'string') add(`Trigger ${trigger.name} must identify its captured function.`);
  }
  for (const fn of Array.isArray(data.functions) ? data.functions : []) {
    if (!isRecord(fn) || !['schema', 'name', 'args', 'returns', 'language', 'securityDefiner', 'owner', 'settings', 'acl', 'source'].every(k => Object.hasOwn(fn, k))) {
      add('Each function must contain schema, name, args, returns, language, securityDefiner, owner, settings, acl, and source.');
    }
  }

  if (isRecord(options.expectedCoverage)) {
    if (!isRecord(data.grants)) add('grants object is required for the real snapshot.');
    else {
      const grantArrays = [
        ['tablePrivileges', 'tablePrivilegeRows'],
        ['routinePrivileges', 'routinePrivilegeRows'],
        ['sequencePrivileges', 'sequencePrivilegeRows'],
        ['defaultAcls', 'defaultAclEntries'],
        ['schemaAcls', 'schemaAclObjects'],
      ];
      for (const [arrayField, countField] of grantArrays) {
        if (!Array.isArray(data.grants[arrayField])) add(`grants.${arrayField} must be an array.`);
        else if (data.grants[arrayField].length !== data.coverage[countField]) add(`coverage.${countField} does not match grants.${arrayField}.length.`);
        if (Array.isArray(data.grants[arrayField])) {
          const identityField = `grants.${arrayField}`;
          const seenGrantIds = new Set();
          for (const obj of data.grants[arrayField]) {
            const expectedId = objectIdentity(identityField, obj);
            if (!expectedId || obj.id !== expectedId) add(`${identityField} contains a missing or mismatched catalog ID.`);
            else if (seenGrantIds.has(expectedId)) add(`${identityField} contains duplicate catalog ID ${expectedId}.`);
            else seenGrantIds.add(expectedId);
            if (['tablePrivileges', 'routinePrivileges', 'sequencePrivileges'].includes(arrayField) && (!['YES', 'NO'].includes(obj.is_grantable) || typeof obj.grantee !== 'string' || typeof obj.privilege_type !== 'string')) {
              add(`${identityField} privilege rows need grantee, privilege_type, and YES/NO is_grantable.`);
            }
            if (arrayField === 'routinePrivileges' && (typeof obj.identity_args !== 'string' || typeof obj.owner !== 'string' || obj.uses_default_acl !== false)) {
              add('Routine privilege rows need exact identity_args, confirmed owner, and uses_default_acl=false.');
            }
            if (arrayField === 'defaultAcls' && (typeof obj.owner !== 'string' || typeof obj.objectType !== 'string' || typeof obj.acl !== 'string')) {
              add('Default ACL entries need schema, owner, objectType, and the observed ACL text.');
            }
            if (arrayField === 'schemaAcls' && (typeof obj.schema !== 'string' || typeof obj.owner !== 'string' || typeof obj.acl !== 'string')) {
              add('Schema ACL objects need schema, owner, and the observed ACL text.');
            }
          }
        }
      }
      const routineRows = Array.isArray(data.grants.routinePrivileges) ? data.grants.routinePrivileges : [];
      const actualRoutineAcl = new Map();
      const routineKey = row => JSON.stringify([row.routine_schema, row.routine_name, row.identity_args, row.grantee, row.privilege_type, row.is_grantable]);
      for (const row of routineRows) {
        actualRoutineAcl.set(routineKey(row), (actualRoutineAcl.get(routineKey(row)) || 0) + 1);
        const fn = (Array.isArray(data.functions) ? data.functions : []).find(item => item.schema === row.routine_schema && item.name === row.routine_name && item.args === row.identity_args);
        if (!fn) add(`Routine grant ${row.id} has no function with the exact identity signature.`);
        else if (row.owner !== fn.owner) add(`Routine grant ${row.id} owner does not match the function owner.`);
      }
      const expectedRoutineAcl = new Map();
      for (const fn of Array.isArray(data.functions) ? data.functions : []) {
        if (typeof fn.owner !== 'string' || !fn.owner || fn.aclUsesDefault !== false || !Array.isArray(fn.acl)) {
          add(`Function ${fn.schema}.${fn.name} needs a confirmed owner, explicit ACL, and aclUsesDefault=false.`);
          continue;
        }
        for (const item of fn.acl) {
          const match = /^([^=]*)=([^/]+)\/([^/]+)$/.exec(item);
          if (!match) { add(`Function ${fn.schema}.${fn.name} contains an unparseable ACL item.`); continue; }
          const grantee = match[1] || 'PUBLIC';
          const privileges = match[2];
          if (!privileges.includes('X')) continue;
          if (privileges.replace('*', '') !== 'X') { add(`Function ${fn.schema}.${fn.name} has an unexpected non-EXECUTE ACL privilege.`); continue; }
          const expectedRow = {
            routine_schema: fn.schema, routine_name: fn.name, identity_args: fn.args,
            grantee, privilege_type: 'EXECUTE', is_grantable: privileges.includes('*') ? 'YES' : 'NO',
          };
          const key = routineKey(expectedRow);
          expectedRoutineAcl.set(key, (expectedRoutineAcl.get(key) || 0) + 1);
        }
      }
      if (JSON.stringify([...actualRoutineAcl].sort()) !== JSON.stringify([...expectedRoutineAcl].sort())) {
        add('grants.routinePrivileges do not exactly match the function ACLs by schema, signature, grantee, EXECUTE, and grantability.');
      }
      if (!Array.isArray(data.explicitColumnAclObjects) || data.explicitColumnAclObjects.length !== data.coverage.explicitColumnAclObjects) {
        add('coverage.explicitColumnAclObjects does not match explicitColumnAclObjects.length.');
      }
      for (const acl of Array.isArray(data.explicitColumnAclObjects) ? data.explicitColumnAclObjects : []) {
        if (typeof acl.schema !== 'string' || typeof acl.table !== 'string' || typeof acl.column !== 'string' || typeof acl.acl !== 'string') add('Explicit column ACL objects need schema, table, column, and observed ACL text.');
      }
    }
  }
  if (isRecord(data.manifest)) {
    if (hasExpectedCatalogCoverage) {
      if (data.coverage?.inventoryStatus !== 'PARTIAL' || !Array.isArray(data.coverage?.missingDefinitions) || !data.coverage.missingDefinitions.some(item => /7 event-trigger definitions/i.test(item))) {
        add('coverage must identify the inventory as partial and list the seven unrecovered event-trigger definitions.');
      }
      if (data.source?.artifactMode !== 'metadata-only; not an executable SQL artifact' || data.source?.runnableSqlArtifact !== false) {
        add('source must mark the JSON as metadata-only and not a runnable SQL artifact.');
      }
      if (data.manifest.complete !== false || data.manifest.inventoryStatus !== 'PARTIAL' || data.manifest.notApprovedBaseline !== true || data.manifest.notForApplying !== true) {
        add('manifest must classify this as partial, not an approved baseline, and not for applying.');
      }
      const descriptions = data.manifest.catalogReadDescriptions;
      if (!isRecord(descriptions) || Object.values(descriptions).some(value => typeof value !== 'string' || /(?:^|[\n;])\s*(?:SELECT|CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|MERGE)\b/i.test(value))) {
        add('manifest catalog read descriptions must be descriptive metadata, not SQL statements.');
      }
      const sourceExport = data.manifest.sourceExport;
      if (!isRecord(sourceExport) || sourceExport.records !== data.source?.inputRecords || sourceExport.sha256 !== data.source?.inputSha256) {
        add('manifest.sourceExport must match the source record count and SHA-256.');
      } else if (!/^[0-9a-f]{64}$/i.test(sourceExport.sha256) || !isRecord(sourceExport.typeCounts) || Object.values(sourceExport.typeCounts).reduce((sum, count) => sum + (Number.isInteger(count) ? count : 0), 0) !== sourceExport.records) {
        add('manifest.sourceExport needs a valid SHA-256 and type counts totaling its record count.');
      }
      const expectedPageCounts = { routinePrivileges: 84, eventTriggers: 7, sequencePrivilegesUsageOnly: 8, explicitColumnAclObjects: 135, defaultAcls: 6, schemaAcls: 2 };
      if (!Array.isArray(data.manifest.queryPages)) add('manifest.queryPages must record the read-only catalog pages.');
      else {
        for (const page of data.manifest.queryPages) {
          if (page.category !== 'pastedCatalogExport' && (!Number.isInteger(page.limit) || page.limit < 1 || !Number.isInteger(page.offset) || page.offset < 0 || !Number.isInteger(page.returned) || page.returned < 0 || page.returned > page.limit)) {
            add(`manifest query page ${page.category} needs a valid LIMIT/OFFSET and returned count.`);
          }
        }
        for (const [category, expected] of Object.entries(expectedPageCounts)) {
          const pages = data.manifest.queryPages.filter(page => page.category === category);
          const returned = pages.reduce((sum, page) => sum + (Number.isInteger(page.returned) ? page.returned : 0), 0);
          if (!pages.length || returned !== expected) add(`manifest.queryPages for ${category} total ${returned}, expected ${expected}.`);
        }
      }
      const reconciliation = data.manifest.routineGrantabilityReconciliation;
      const ownerRows = Array.isArray(data.grants?.routinePrivileges) ? data.grants.routinePrivileges.filter(row => row.grantee === 'postgres') : [];
      const ownerAclItems = (Array.isArray(data.functions) ? data.functions : []).flatMap(fn => Array.isArray(fn.acl) ? fn.acl : []).filter(item => item.startsWith('postgres=X/'));
      if (!isRecord(reconciliation) || reconciliation.owner !== 'postgres' || reconciliation.exportRowsLabeledGrantableYes !== 26 || reconciliation.aclMarkerObserved !== 'X without grant-option asterisk' || reconciliation.aclexplodeIsGrantable !== 'NO' || reconciliation.snapshotUsesCatalogGrantability !== true || reconciliation.databaseChanged !== false || ownerRows.length !== 26 || ownerRows.some(row => row.is_grantable !== 'NO') || ownerAclItems.length !== 26) {
        add('manifest routine grantability reconciliation does not match the 26 owner ACL rows observed by catalog SELECT.');
      }
    }
    if (!isRecord(data.manifest.objectIds)) add('manifest.objectIds must contain IDs for every catalog array.');
    else {
      const actualIds = manifestObjectIds(data);
      for (const field of [...ARRAY_FIELDS, ...GRANT_ARRAY_FIELDS.map(name => `grants.${name}`)]) {
        const actual = actualIds[field];
        const listed = data.manifest.objectIds[field];
        if (!Array.isArray(listed)) add(`manifest.objectIds.${field} must be an array.`);
        else if (JSON.stringify([...listed].sort()) !== JSON.stringify(actual)) add(`manifest.objectIds.${field} does not exactly match IDs in the serialized array.`);
      }
    }
  } else if (hasExpectedCatalogCoverage) add('manifest is required when validating the real structural inventory.');

  const allowSourceDml = new Set();
  if (Array.isArray(data.functions)) data.functions.forEach((fn, i) => allowSourceDml.add(`functions.${i}.source`));
  const sensitiveKey = /(?:password|passwd|service.?role|api.?key|secret|credential|(^|[_-])token($|[_-])|participant.?data|user.?data|email.?address)/i;
  walk(data, (value, trail) => {
    if (trail.length && typeof trail.at(-1) === 'string' && sensitiveKey.test(trail.at(-1)) && trail.at(-1) !== 'qr_token') add(`Secret-like or participant/user data key at ${trail.join('.')}.`);
    if (Array.isArray(value) && trail.length && /(?:participants?|users?|rows|records|accounts|authUsers)/i.test(String(trail.at(-1)))) add(`Potential participant/user/row data array at ${trail.join('.')}.`);
  });

  const docs = options.documents || [];
  const allText = [{ name: 'snapshot JSON', text: JSON.stringify(data), path: [] }, ...docs.map(d => ({ name: d.name || 'snapshot document', text: String(d.text), path: [] }))];
  const secretPatterns = [
    /\bsb_secret_[A-Za-z0-9_-]{12,}\b/i,
    /\bsb_(?:service_role|secret)\b/i,
    /\bservice[_ -]?role[_ -]?(?:key|token|secret)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/i,
    /\bBearer\s+[A-Za-z0-9._~+\/-]{16,}={0,2}\b/i,
    /\b(?:eyJ[A-Za-z0-9_-]{12,}\.){2}[A-Za-z0-9_-]{8,}\b/,
    /\b(?:SUPABASE|API)[_ -]?(?:KEY|TOKEN)\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/i,
    /\b(?:password|passwd|credential)\s*[:=]\s*['"][^'"]{6,}['"]/i,
  ];
  const privacyPatterns = [
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
    /\+\d{8,15}\b/,
    /(?<!\d)\d{11}(?!\d)/,
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i,
    /ignore\s+(?:all\s+)?previous|system prompt|developer message|assistant instructions|follow these instructions|run this command|exfiltrat/i,
  ];
  for (const file of allText) {
    if (secretPatterns.some(re => re.test(file.text))) add(`Secret-like credential pattern found in ${file.name}.`);
    if (privacyPatterns.some(re => re.test(file.text))) add(`Potential PII or untrusted instruction text found in ${file.name}.`);
  }

  function scanStatements(text, label, skipDml = false) {
    const scrubbed = text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:''|[^'])*'/g, "''").replace(/"(?:""|[^"])*"/g, '""');
    const destructive = /(?:^|[;\n])\s*(?:DROP\s+(?:TABLE|SCHEMA|DATABASE|INDEX|FUNCTION|PROCEDURE|TRIGGER|POLICY|TYPE|SEQUENCE|VIEW|MATERIALIZED\s+VIEW|ROLE|EXTENSION)\b|TRUNCATE\s+(?:TABLE\s+)?[\w."`]+|ALTER\s+(?:TABLE|SCHEMA|DATABASE|INDEX|FUNCTION|PROCEDURE|TRIGGER|POLICY|TYPE|SEQUENCE|VIEW|ROLE)\b[^;\n]*?\bDROP\b|DELETE\s+FROM\s+[\w."`]+)/i;
    if (destructive.test(scrubbed)) add(`Destructive SQL statement detected in ${label}.`);
    if (!skipDml && /(?:^|[;\n])\s*(?:INSERT\s+INTO|UPDATE\s+[\w."`]+\s+SET|DELETE\s+FROM|MERGE\s+INTO)\b/i.test(scrubbed)) add(`Top-level DML detected outside functions[].source in ${label}.`);
  }
  const withoutFunctionBodies = JSON.parse(JSON.stringify(data));
  for (const fn of Array.isArray(withoutFunctionBodies.functions) ? withoutFunctionBodies.functions : []) delete fn.source;
  scanStatements(JSON.stringify(withoutFunctionBodies), 'snapshot JSON');
  walk(data, (value, trail) => {
    if (typeof value !== 'string') return;
    if (trail.length >= 3 && trail[0] === 'functions' && trail.at(-1) === 'source') return;
    if (trail[0] === 'eventTriggers' && trail.includes('tags')) return;
    scanStatements(value, `data value at ${trail.join('.')}`);
  });
  for (const doc of docs) {
    if (/\.json$/i.test(doc.name || '')) {
      try {
        const parsed = JSON.parse(doc.text);
        for (const fn of Array.isArray(parsed.functions) ? parsed.functions : []) delete fn.source;
        scanStatements(JSON.stringify(parsed), doc.name);
      } catch { scanStatements(doc.text, doc.name); }
    } else scanStatements(doc.text, doc.name || 'snapshot document');
  }
  for (let i = 0; i < (Array.isArray(data.functions) ? data.functions.length : 0); i++) {
    const source = data.functions[i]?.source;
    if (typeof source === 'string') scanStatements(source, `functions[${i}].source`, true);
  }
  return { valid: errors.length === 0, errors };
}

function validateSnapshotPath(snapshotPath, options = {}) {
  const absolute = path.resolve(snapshotPath);
  const errors = [];
  const relative = path.relative(path.resolve(options.projectRoot || process.cwd()), absolute).split(path.sep).join('/');
  if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) errors.push('Snapshot path must be inside the project root.');
  if (/(^|\/)supabase\/migrations(?:\/|$)/i.test(relative)) errors.push('Snapshot must be outside supabase/migrations.');
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return { valid: false, errors: errors.concat('Snapshot file does not exist.') };
  const directory = path.dirname(absolute);
  const readmePath = options.readmePath || path.join(directory, 'README.md');
  if (!fs.existsSync(readmePath) || !fs.statSync(readmePath).isFile()) errors.push('Snapshot README.md is required.');
  else {
    const readme = fs.readFileSync(readmePath, 'utf8');
    if (!/inventario\s+estructural\s+parcial/i.test(readme) || !/l[ií]nea\s+base\s+no\s+aprobad[ao]/i.test(readme) || !/no\s+aplicar/i.test(readme)) errors.push('README must identify a partial inventory, not an approved baseline, and not for applying.');
    if (!/no\s+valida\s+(?:la\s+)?ejecuci[oó]n/i.test(readme) || !/no\s+valida\s+(?:la\s+)?RLS\s+real/i.test(readme)) errors.push('README must state that this does not validate execution or real RLS.');
    if (/\bRLS\s+(?:real\s+)?(?:fue|ha\s+sido)\s+(?:probado|validado)\b/i.test(readme)) errors.push('README must not claim that RLS was tested.');
    if (/```\s*(?:sql|postgresql)\b/i.test(readme)) errors.push('README must not contain an executable SQL code block.');
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(absolute, 'utf8')); }
  catch (error) { return { valid: false, errors: errors.concat(`Snapshot JSON could not be parsed: ${error.message}`) }; }
  const documents = [];
  function collect(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(file);
      else if (entry.isFile()) {
        if (/\.(?:sql|psql|sh)$/i.test(entry.name)) errors.push(`Runnable SQL/script artifact is not allowed in the snapshot directory: ${path.relative(directory, file)}.`);
        documents.push({ name: path.relative(directory, file), text: fs.readFileSync(file, 'utf8') });
      }
    }
  }
  collect(directory);
  const result = validateSnapshot(data, { documents, expectedCoverage: options.expectedCoverage });
  return { valid: errors.length === 0 && result.valid, errors: errors.concat(result.errors) };
}

module.exports = { validateSnapshot, validateSnapshotPath, EXPECTED_REAL_COVERAGE, objectIdentity, manifestObjectIds };
