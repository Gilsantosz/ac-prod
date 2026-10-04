"""Real PostgreSQL concurrency, exclusively in a disposable localhost database.

JWT identities/workspace are injected into the fixture's session contracts;
this does not claim to test Supabase Auth or authenticated deployed browsers.
"""
import concurrent.futures
import json
import os
from pathlib import Path
import re
import time
import uuid

import psycopg

if os.environ.get('PCP_DISPOSABLE_POSTGRES') != '1':
    raise SystemExit('Requires an explicitly disposable local PostgreSQL service')

def connect():
    return psycopg.connect(host='127.0.0.1', port=5432, dbname='pcp_v3_isolated',
                          user='postgres', password=os.environ['PCP_TEST_POSTGRES_PASSWORD'], autocommit=True)

sector, user, second_user, batch, order, machine = [str(uuid.uuid4()) for _ in range(6)]
root_ids = [str(uuid.uuid4()) for _ in range(2)]
checks = []

def session(connection, actor=user):
    connection.execute("SELECT set_config('request.jwt.claim.sub',%s,false),set_config('test.sector',%s,false)", (actor, sector))
    connection.execute('SET ROLE authenticated')

def scalar(connection, sql, args=()):
    return connection.execute(sql, args).fetchone()[0]

def mutate(connection, action, plan=None, tasks=None, reason=None):
    return scalar(connection, 'SELECT public.mutate_pcp_v3_plan(%s,%s,%s,%s,%s,%s,%s,%s,%s)',
                  (sector, action, str(uuid.uuid4()), plan and plan['plan_id'], batch,
                   plan and plan['revision_id'], plan['version'] if plan else 0,
                   json.dumps(tasks or []), reason))

with connect() as db:
    db.execute(Path('tests/pcp-v3/schema.sql').read_text())
    for file, names in [
        ('20260728143000_flexible_routes_optional_finish_stages.sql', ['normalize_production_name']),
        ('20260728145000_optimize_route_stage_progress.sql', ['canonical_production_stage_name', 'canonicalize_production_route']),
        ('057_fix_piece_route_helper_search_path.sql', ['piece_requires_routing_step']),
        ('20260926152704_collection_projection_read_latency.sql', ['production_piece_accounting_for_scope']),
    ]:
        source = Path('supabase/migrations', file).read_text()
        for name in names:
            sql = source if name == 'piece_requires_routing_step' else re.search(
                rf'create or replace function public\.{name}[\s\S]*?\$function\$;', source, re.I).group(0)
            db.execute(sql)
    db.execute(Path('supabase/migrations/20261004140637_pcp_v3_persistent_revisions.sql').read_text())
    for actor in (user, second_user):
        db.execute('INSERT INTO auth.users VALUES(%s)', (actor,))
        db.execute("INSERT INTO public.profiles VALUES(%s,'manager',true,'{\"view_pcp\":true,\"manage_pcp\":true}')", (actor,))
    db.execute("INSERT INTO public.sectors VALUES(%s,'LSM',true)", (sector,))
    db.execute('INSERT INTO public.sector_profiles VALUES(%s,%s),(%s,%s)', (sector, user, sector, second_user))
    db.execute("INSERT INTO public.promob_import_batches VALUES(%s,'isolated.csv','ISOLATED','imported',0,'synthetic/original.csv',null)", (batch,))
    db.execute("INSERT INTO public.production_orders VALUES(%s,'Concurrent order','imported')", (order,))
    db.execute("INSERT INTO public.production_machines VALUES(%s,'Furadeira','Furação','pieces',true,ARRAY['1º Turno'])", (machine,))
    for relation, identity in [('promob_import_batches', batch), ('production_orders', order), ('production_machines', machine)]:
        db.execute('INSERT INTO test.ownership VALUES(%s,%s,%s)', (relation, identity, sector))
    for identity in root_ids:
        db.execute("INSERT INTO public.production_pieces(id,production_order_id,pcp_import_batch_id,route_steps,completed_steps,status,is_replacement,is_blocked) VALUES(%s,%s,%s,ARRAY['cut','drill'],ARRAY['cut'],'imported',false,false)", (identity, order, batch))
        db.execute("INSERT INTO test.ownership VALUES('production_pieces',%s,%s)", (identity, sector))
    db.execute('UPDATE private.pcp_v3_rollout SET enabled=true,sector_ids=ARRAY[%s::uuid]', (sector,))
    session(db)
    def draft(quantity):
        row = scalar(db, "SELECT public.get_pcp_v3_orders(%s,%s,'drill','pieces')", (sector, batch))['rows'][0]
        return mutate(db, 'save', tasks=[dict(id=str(uuid.uuid4()), orderId=order, machineId=machine,
                      date='2026-10-05', stage='drill', unit='pieces', shift='1º Turno',
                      priority=5, sequence=1, quantity=quantity, snapshot_token=row['snapshot_token'])])
    plans = [draft(2), draft(2)]
    from threading import Barrier
    start = Barrier(2)
    def publish(actor, plan):
        with connect() as client:
            session(client, actor)
            start.wait(timeout=5)
            try:
                return {'published': mutate(client, 'publish', plan)}
            except psycopg.Error as error:
                return {'error': error.diag.message_primary}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        jobs = [executor.submit(publish, actor, plan) for actor, plan in zip((user, second_user), plans)]
        results = [job.result(timeout=15) for job in jobs]
    assert sum('published' in result for result in results) == 1, results
    assert [result['error'] for result in results if 'error' in result] == ['PCP_PUBLICATION_CONFLICT'], results
    winner = next(result['published'] for result in results if 'published' in result)
    assert scalar(db, 'SELECT count(*) FROM public.pcp_plan_allocations') == 2
    checks.append('Independent users publishing concurrently cannot overcommit the same two operations')
    mutate(db, 'cancel', winner, reason='Isolated next scenario')
    pending = draft(1)
    with connect() as production, connect() as publisher:
        production.execute('BEGIN')
        production.execute("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','drill'],updated_at=clock_timestamp() WHERE id=%s", (root_ids[0],))
        session(publisher)
        pid = scalar(publisher, 'SELECT pg_backend_pid()')
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            waiting = executor.submit(mutate, publisher, 'publish', pending)
            db.execute('RESET ROLE')
            deadline = time.monotonic() + 1.5
            while time.monotonic() < deadline:
                if scalar(db, "SELECT coalesce(wait_event_type='Lock',false) FROM pg_stat_activity WHERE pid=%s", (pid,)):
                    break
                time.sleep(0.01)
            else:
                raise AssertionError('Publication did not coordinate with the production row lock')
            production.execute('COMMIT')
            try:
                waiting.result(timeout=10)
                raise AssertionError('Publication accepted a snapshot predating the committed confirmation')
            except psycopg.Error as error:
                assert error.diag.message_primary == 'PCP_PUBLICATION_CONFLICT', error
    session(db)
    assert scalar(db, 'SELECT count(*) FROM public.pcp_plan_revisions WHERE status=\'published\'') == 0
    assert scalar(db, "SELECT count(*) FROM public.production_pieces WHERE 'drill'=ANY(completed_steps)") == 1
    checks.append('Publication waiting for production locks rereads the committed confirmation and rolls back')
    report = dict(status='passed', engine=scalar(db, 'SELECT version()'), checks=checks,
                  limitation='Disposable PostgreSQL with injected identities; deployed Supabase Auth/Realtime remain homologation checks')
    Path('docs/validation/pcp-v3/concurrency-result.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))
