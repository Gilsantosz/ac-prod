import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

// Explicit dependency closure for the existing 2026-10-14 capacity-test schema.
// This generator does not connect to a database or execute SQL.
export const CAPACITY_REF = 'smnsihksrhzbkhcbdjfu';
export const PREREQUISITE_VERSIONS = [
  '20261015155356', '20261015170925', '20261016022741', '20261016042120', '20261016043047', '20261016212243',
  '20261017005002', '20261017013115', '20261017013355', '20261017014124', '20261017014322',
  '20261017025128', '20261017025403', '20261017025904', '20261017033248', '20261017033532',
  '20261017163500', '20261017172000', '20261017202241', '20261017202313', '20261017202628',
  '20261018044039', '20261018044057', '20261018050929', '20261018053112', '20261018054832',
  '20261018062119', '20261018234500', '20261018235500', '20261018235900',
  '20261019000100', '20261019021000', '20261019025000', '20261019025136', '20261019030000',
  '20261019031000', '20261019040000', '20261019041000', '20261019042000', '20261019030639',
  '20261020001236', '20261020010658', '20261020011304', '20261020153857', '20261020223335', '20261020225321',
  '20261021031041', '20261021031132', '20261022001910', '20261023162227',
  '20261024224715', '20261024225303', '20261026003334', '20261026005745', '20261026010631',
  '20261027210228', '20261027210503', '20261027210701', '20261027210854',
  '20261029010126', '20261029010344', '20261029010744', '20261029134900', '20261029153711',
];
const hash = value => createHash('sha256').update(value).digest('hex');
const literal = value => `'${String(value).replaceAll("'", "''")}'`;

/** Split top-level SQL while preserving function bodies and quoted comments. */
export function statements(sql) {
  const out = []; let start = 0, index = 0, state = 'normal', tag = '', depth = 0;
  while (index < sql.length) {
    const pair = sql.slice(index, index + 2), char = sql[index];
    if (state === 'line') { if (char === '\n') state = 'normal'; index++; continue; }
    if (state === 'block') {
      if (pair === '/*') { depth++; index += 2; }
      else if (pair === '*/') { if (!--depth) state = 'normal'; index += 2; }
      else index++;
      continue;
    }
    if (state === 'dollar') { if (sql.startsWith(tag, index)) { index += tag.length; state = 'normal'; } else index++; continue; }
    if (state === 'single' || state === 'double') {
      const quote = state === 'single' ? "'" : '"';
      if (char === quote && sql[index + 1] === quote) index += 2;
      else if (char === quote) { state = 'normal'; index++; }
      else if (char === '\\' && state === 'single') index += 2;
      else index++;
      continue;
    }
    if (pair === '--') { state = 'line'; index += 2; continue; }
    if (pair === '/*') { state = 'block'; depth = 1; index += 2; continue; }
    if (char === "'" || char === '"') { state = char === "'" ? 'single' : 'double'; index++; continue; }
    const dollar = char === '$' ? sql.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/)?.[0] : null;
    if (dollar) { tag = dollar; state = 'dollar'; index += dollar.length; continue; }
    if (char === ';') { out.push(sql.slice(start, index + 1)); start = index + 1; }
    index++;
  }
  if (!['normal', 'line'].includes(state)) throw new Error(`Unterminated SQL ${state}`);
  if (sql.slice(start).trim()) out.push(sql.slice(start));
  return out;
}
const uncomment = value => value.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '').trim();
export function transactionalBody(sql) {
  return statements(sql).filter(statement => !/^(?:BEGIN|START TRANSACTION|COMMIT|END)\s*;?$/i.test(uncomment(statement)))
    .map(statement => {
      const command = uncomment(statement);
      if (/^(?:BEGIN|COMMIT|ROLLBACK|END|TRUNCATE|DROP\s+(?:SCHEMA|TABLE))\b/i.test(command)) throw new Error('Unexpected destructive or transaction-control statement');
      if (/\b(?:cron\.schedule|net\.http_post|http_post\s*\()/.test(command)) throw new Error('External scheduler requires a separate explicit review');
      return statement;
    }).join('\n');
}

export async function buildUpgrade({ root, output, manifestPath, apply = false }) {
  const authority = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (authority.project_ref !== CAPACITY_REF || !/^cap100-[A-Za-z0-9-]+$/.test(authority.run_tag)
    || !/^[0-9a-f-]{36}$/.test(authority.guard_nonce)) throw new Error('An existing staging fixture authority is required');
  const folder = resolve(root, 'supabase/migrations'), entries = await readdir(folder), files = [];
  for (const version of PREREQUISITE_VERSIONS) {
    const matches = entries.filter(name => name.startsWith(`${version}_`) && name.endsWith('.sql'));
    if (matches.length !== 1) throw new Error(`Ambiguous prerequisite ${version}`);
    const name = matches[0], sql = await readFile(resolve(folder, name), 'utf8'), body = transactionalBody(sql);
    if (version === '20261018054832') {
      const bridge = await readFile(resolve(root, 'scripts/capacity-test/fixtures/readable-lot-scope-lineage.sql'), 'utf8');
      files.push({ version: 'staging-read-scope-bridge-v1', name: 'staging-only-read-scope-lineage-v1.sql', sha256: hash(bridge), body: transactionalBody(bridge) });
    }
    if (version === '20261021031041') {
      const bridge = await readFile(resolve(root, 'scripts/capacity-test/fixtures/legacy-rpc-acl-lineage.sql'), 'utf8');
      files.push({ version: 'staging-legacy-rpc-acl-v1', name: 'staging-only-legacy-rpc-acl-v1.sql', sha256: hash(bridge), body: transactionalBody(bridge) });
    }
    if (version === '20261029153711') {
      const bridge = await readFile(resolve(root, 'scripts/capacity-test/fixtures/image-rpc-acl-lineage.sql'), 'utf8');
      files.push({ version: 'staging-image-rpc-acl-v1', name: 'staging-only-image-rpc-acl-v1.sql', sha256: hash(bridge), body: transactionalBody(bridge) });
    }
    files.push({ version, name, sha256: hash(sql), body });
  }
  const guard = `DO $capacity_guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${literal(authority.run_tag)}
 AND project_ref=${literal(CAPACITY_REF)} AND guard_nonce=${literal(authority.guard_nonce)}::uuid)
 THEN RAISE EXCEPTION 'CAPACITY_STAGING_IDENTITY_MISMATCH'; END IF;
 END $capacity_guard$;`;
  const blocks = files.map((file, index) => {
    const quote = `$cap_migration_${index}$`;
    if (file.body.includes(quote)) throw new Error('SQL delimiter collision');
    return `SELECT set_config('search_path','"$user", public, extensions',true);
DO $cap_block_${index}$ BEGIN
 IF EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version=${literal(file.version)}) THEN
   RAISE EXCEPTION 'CAPACITY_PREREQUISITE_ALREADY_RECORDED: ${file.name}';
 END IF;
 EXECUTE ${quote}${file.body}${quote};
 INSERT INTO private.leoflow_capacity_prerequisites_v1(version,file_name,sha256) VALUES(${literal(file.version)},${literal(file.name)},${literal(file.sha256)});
 EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'CAPACITY_UPGRADE_FAILED ${file.name}: % [%]',SQLERRM,SQLSTATE
 USING DETAIL=coalesce((SELECT jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_object('definition_md5',md5(pg_get_functiondef(p.oid)),'body_md5',md5(p.prosrc),'acl',p.proacl))::text FROM pg_proc p
 WHERE p.oid IN(to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)'),to_regprocedure('private.external_packaging_apply(uuid)'),to_regprocedure('public.enforce_replacement_approval_permission()'),to_regprocedure((regexp_match(SQLERRM,'([a-zA-Z_]+[.][a-zA-Z_]+[(][^)]*[)])'))[1]))),'{}');
 END $cap_block_${index}$;`;
  });
  const sql = `BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='90s';\n${guard}\n
CREATE TABLE private.leoflow_capacity_prerequisites_v1(version text PRIMARY KEY,file_name text NOT NULL,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE private.leoflow_capacity_prerequisites_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.leoflow_capacity_prerequisites_v1 FROM PUBLIC,anon,authenticated,service_role;
${blocks.join('\n')}\n${apply ? 'COMMIT' : 'ROLLBACK'};\n`;
  await mkdir(output, { recursive: true });
  const name = apply ? 'prerequisites-apply.sql' : 'prerequisites-preflight.sql';
  await writeFile(resolve(output, name), sql, { mode: 0o600 });
  const manifest = { project_ref: CAPACITY_REF, run_tag: authority.run_tag, mode: apply ? 'apply' : 'rollback_preflight',
    generated_at: new Date().toISOString(), files: files.map(({ body: _body, ...file }) => file), sql_sha256: hash(sql), sql_bytes: Buffer.byteLength(sql),
    preserves_existing_rows: true, production_allowed: false, remote_operations_executed: false };
  await writeFile(resolve(output, 'prerequisites-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).filter(arg => arg.includes('=')).map(arg => { const at = arg.indexOf('='); return [arg.slice(0, at), arg.slice(at + 1)]; }));
  if (!args['--authority'] || !args['--output']) throw new Error('Use --authority=auth-manifest.json --output=/private/tmp/... [--apply]');
  const result = await buildUpgrade({ root: process.cwd(), output: args['--output'], manifestPath: args['--authority'], apply: process.argv.includes('--apply') });
  console.log(JSON.stringify({ mode: result.mode, project_ref: result.project_ref, files: result.files.length, sql_bytes: result.sql_bytes, sql_sha256: result.sql_sha256, manifest: basename(args['--authority']) }));
}
