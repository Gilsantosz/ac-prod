import assert from 'node:assert/strict';
import { read, value } from './setup.mjs';

export const performanceMigration = '20261027210228_consultation_completion_performance.sql';
export const streamMigration = '20261027210701_stream_admin_completion_plan.sql';
export const routeStatesMigration = '20261027210854_group_admin_completion_route_states.sql';
export async function rollbackPerformance(db, nested = false) {
  for (const name of [routeStatesMigration, streamMigration, performanceMigration]) {
    let sql = await read(`supabase/rollbacks/${name}`);
    if (nested) sql = sql.replace(/^BEGIN;\n/, '').replace(/COMMIT;\n$/, '');
    await db.exec(sql);
  }
}
export async function installPerformance(db) {
  const rollback = await read(`supabase/rollbacks/${performanceMigration}`);
  // Reproduce the exact pre-change function bodies, including subsequent
  // reconciliation patches, in the synthetic database. No remote data is used.
  for (const [, definition] of rollback.matchAll(/EXECUTE \$definition\$([\s\S]*?)\$definition\$;/g)) {
    await db.exec(definition);
  }
  await db.exec('REVOKE ALL ON FUNCTION public.get_general_lot_consultation_v1(uuid) FROM PUBLIC,anon,service_role;GRANT EXECUTE ON FUNCTION public.get_general_lot_consultation_v1(uuid) TO authenticated');
  const facts = () => value(db, `SELECT jsonb_build_object('pieces',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM production_pieces p), 'jobs',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY id),'[]') FROM private.external_packaging_imports i))`);
  const metadata = () => value(db, `SELECT jsonb_object_agg(p.oid::regprocedure::text,to_jsonb(p)-ARRAY['oid','prosrc']) FROM pg_proc p WHERE p.oid IN('private.admin_batch_completion_plan(uuid)'::regprocedure,'private.admin_batch_completion_apply(uuid)'::regprocedure,'private.external_packaging_apply(uuid)'::regprocedure,'public.get_general_lot_consultation_v1(uuid)'::regprocedure)`);
  const beforeFacts = await facts(), beforeMetadata = await metadata();
  const migration = await read(`supabase/migrations/${performanceMigration}`);
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(await read(`supabase/migrations/${streamMigration}`));
  await db.exec(await read(`supabase/migrations/${streamMigration}`));
  await db.exec(await read(`supabase/migrations/${routeStatesMigration}`));
  await db.exec(await read(`supabase/migrations/${routeStatesMigration}`));
  assert.deepEqual(await facts(), beforeFacts, 'installation never changes operational data');
  assert.deepEqual(await metadata(), beforeMetadata, 'all grants/owners/security/settings preserved');
}
