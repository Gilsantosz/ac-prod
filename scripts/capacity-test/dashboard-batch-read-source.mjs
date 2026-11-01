import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Generates only new read APIs from the reviewed v1 source; no database connection.
export function buildDashboardBatchReadSql(source,emptyTemplate){
 assert.equal(createHash('md5').update(source.split('$function$')[1]).digest('hex'),'922d2731ecb1823d871bf0a59d3bb6cf');
 const empty={...emptyTemplate};delete empty.from;delete empty.to;
const contract='dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf';
const scope=` ), scope_context AS MATERIALIZED (
 SELECT jsonb_build_object('contract','${contract}','from',p_from,'to',p_to,'sector',selected,
  'actor',(SELECT jsonb_build_object('id',p.id,'active',p.active,'role',p.role,'permissions',p.permissions,'permission_version',to_jsonb(p)->'permission_version') FROM public.profiles p WHERE p.id=auth.uid()),
  'global',(SELECT global_cells FROM actor_scope),
  'cells',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY step_code) FROM cell_map c),'[]'::jsonb)) value
 ), scope_import_groups AS MATERIALIZED (
 SELECT batch_id,jsonb_agg(to_jsonb(i) ORDER BY import_id) items FROM scoped_imports i GROUP BY batch_id
 ), scope_lot_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(l) ORDER BY id) items FROM scoped_lots l GROUP BY pcp_import_batch_id
 ), scope_piece_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(p) ORDER BY id) items FROM scoped_pieces p GROUP BY pcp_import_batch_id
 ), batch_scopes AS MATERIALIZED (
 SELECT i.batch_id,encode(sha256(convert_to((context.value||jsonb_build_object('imports',i.items,'lots',l.items,'pieces',coalesce(p.items,'[]'::jsonb)))::text,'UTF8')),'hex') scope_token
 FROM scope_import_groups i JOIN scope_lot_groups l ON l.batch_id=i.batch_id
 LEFT JOIN scope_piece_groups p ON p.batch_id=i.batch_id CROSS JOIN scope_context context
`;
const digest=(relation,where)=>`encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM ${relation} r WHERE coalesce((${where}),false)),''),'UTF8')),'hex')`;
const batches='SELECT batch_id FROM batch_scopes';
const imports=`SELECT import_id FROM scoped_imports WHERE batch_id IN(${batches})`;
const manual=`coalesce(r.approval_status,'valid') IN('valid','approved')
 AND (coalesce(r.is_manual,false) OR coalesce(r.entry_mode,'manual') IN('manual','manual_entry','aggregate','manual_lot') OR r.source IN('manual','manual_entry'))
 AND greatest(coalesce(r.produced,0),coalesce(r.realized_quantity,0),coalesce(r.edge_meters,0),coalesce(r.sheet_count,0))>0
 AND EXISTS(SELECT 1 FROM scoped_lots l WHERE r.lot_id=l.id OR r.production_order_id=coalesce(l.production_order_id,l.order_id)
  OR (r.pcp_import_batch_id=l.pcp_import_batch_id AND r.lot_id IS NULL AND r.production_order_id IS NULL))`;
const codeNames=['private.dashboard_external_completion_metrics_v1(date,date)','public.get_dashboard_external_completion_metrics_v1(date,date)',
 'public.normalize_route_step_code(text)','private.external_completion_snapshot_projection_v1(jsonb,boolean)',
 'private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)','private.refresh_external_completion_decision_projection_v1()',
 'public.current_profile_readable_lot_ids()','public.current_profile_has_global_cell_access()','public.profile_can_access_cell(text)',
 'public.has_permission(text)','private.ws_requested_sector()','private.sector_can_read(uuid)','private.ws_matches_in_sector(uuid,text,jsonb)',
 'private.dashboard_external_completion_batch_v2(date,date,uuid)','private.dashboard_external_completion_manifest_v2(date,date)',
 'public.get_dashboard_external_completion_batch_v2(date,date,uuid)','public.get_dashboard_external_completion_manifest_v2(date,date)'];
const codeSet=codeNames.map(s=>`to_regprocedure('${s}')`).join(',');
const snapshot=` ), eligible_keys AS MATERIALIZED (
 SELECT d.id,d.import_id,d.piece_id FROM scoped_imports i JOIN private.external_packaging_decisions d ON d.import_id=i.import_id
 WHERE d.processed AND d.action='complete' AND d.result='externally_completed' AND i.batch_id IN(${batches})
 AND coalesce((i.batch_id,d.piece_id) IN(SELECT pcp_import_batch_id,id FROM scoped_pieces),false)
 ), source_headers AS MATERIALIZED (
 SELECT CASE WHEN EXISTS(SELECT 1 FROM batch_scopes) THEN jsonb_build_object(
 'imports',${digest('private.external_packaging_imports',`r.id IN(${imports})`)},
 'projections',${digest('private.external_completion_decision_projections','r.decision_id IN(SELECT id FROM eligible_keys)')},
 'decision_times',encode(sha256(convert_to(coalesce((SELECT string_agg(CASE WHEN r.id IN(SELECT id FROM eligible_keys) THEN r.id::text||':'||coalesce(extract(epoch FROM r.processed_at)::text,'null') END,'/' ORDER BY r.id)
  FROM private.external_packaging_decisions r WHERE r.processed AND r.action IN('complete','missing')),''),'UTF8')),'hex'),
 'evidence',${digest('private.external_packaging_evidence','coalesce((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys),false)')},
 'origin',${digest('public.pcp_import_rows',`r.batch_id IN(${batches})`)},
 'images',${digest('public.pcp_piece_images',`r.batch_id IN(${batches})`)},
 'items',${digest('public.production_lot_items','r.id IN(SELECT legacy_production_lot_item_id FROM scoped_pieces) AND r.lot_id IN(SELECT id FROM scoped_lots)')},
 'readings',${digest('public.production_stage_readings',"r.status='approved' AND r.piece_id IN(SELECT piece_id FROM eligible_keys)")},
 'lot_events',${digest('public.lot_step_events',"r.event_type='finish' AND r.quantity>0 AND r.lot_id IN(SELECT id FROM scoped_lots)")},
 'manual',${digest('public.production_entries',manual)},
 'routing',${digest('public.routing_steps','true')},'cells',${digest('public.cells','true')},
 'code',(SELECT string_agg(oid::text||':'||xmin::text,'/' ORDER BY oid) FROM pg_proc WHERE oid IN(${codeSet}))
 ) ELSE '{}'::jsonb END value
 ), source_snapshot AS MATERIALIZED (
 SELECT encode(sha256(convert_to(jsonb_build_object('contract','${contract}','headers',value,
  'batches',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY batch_id) FROM batch_scopes s),'[]'::jsonb))::text,'UTF8')),'hex') value FROM source_headers
`;
const prefix=source.slice(source.indexOf(' WITH readable_lots AS MATERIALIZED'),source.indexOf(' ), scoped_decisions AS MATERIALIZED'));
const manifestQuery=prefix+scope+snapshot+` )
 SELECT jsonb_build_object('version',2,'contract','${contract}','ordering','unicode-codepoint/1','from',p_from,'to',p_to,'sector_id',selected,
  'source_snapshot',(SELECT value FROM source_snapshot),
  'batches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',batch_id,'scope',scope_token) ORDER BY batch_id) FROM batch_scopes),'[]'::jsonb),
  'empty',$empty_metrics$${JSON.stringify(empty)}$empty_metrics$::jsonb||jsonb_build_object('from',p_from,'to',p_to))`;
let batch=source.replace('private.dashboard_external_completion_metrics_v1(p_from date, p_to date)','private.dashboard_external_completion_batch_v2(p_from date, p_to date, p_batch_id uuid)');
assert.notEqual(batch,source);
const prune='WHERE sector_id=selected AND (';assert.equal(batch.split(prune).length,2);batch=batch.replace(prune,'WHERE sector_id=selected AND batch_id=p_batch_id AND (');
const scopeMarker=' ), scoped_decisions AS MATERIALIZED (';batch=batch.replace(scopeMarker,scope+scopeMarker);
const select=" SELECT jsonb_build_object('version',1,'source',CASE";assert.equal(batch.split(select).length,2);
batch=batch.replace(select,` SELECT jsonb_build_object('version',2,'contract','${contract}','batch_id',p_batch_id,'from',p_from,'to',p_to,'sector_id',selected,
  'scope_token',(SELECT scope_token FROM batch_scopes WHERE batch_id=p_batch_id),
  'observed_sources',coalesce((SELECT jsonb_agg(source_kind ORDER BY source_kind) FROM origin_presence),'[]'::jsonb),
  'edge_meters_decimal',coverage.value->>'edge_meters','metrics',jsonb_build_object('version',1,'source',CASE`);
const end=' END INTO result FROM coverage;';assert.equal(batch.split(end).length,2);batch=batch.replace(end,' END) INTO result FROM coverage;');
const header=source.slice(0,source.indexOf(' WITH readable_lots AS MATERIALIZED')).replace('private.dashboard_external_completion_metrics_v1','private.dashboard_external_completion_manifest_v2');
const manifest=header+manifestQuery+' INTO result;\n RETURN result;\nEND\n$function$;\n';
const publicSql=`CREATE FUNCTION public.get_dashboard_external_completion_batch_v2(p_from date,p_to date,p_batch_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $wrapper$SELECT private.dashboard_external_completion_batch_v2(p_from,p_to,p_batch_id)$wrapper$;
CREATE FUNCTION public.get_dashboard_external_completion_manifest_v2(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $wrapper$SELECT private.dashboard_external_completion_manifest_v2(p_from,p_to)$wrapper$;
`;
const signatures=['private.dashboard_external_completion_batch_v2(date,date,uuid)','private.dashboard_external_completion_manifest_v2(date,date)','public.get_dashboard_external_completion_batch_v2(date,date,uuid)','public.get_dashboard_external_completion_manifest_v2(date,date)'];
const permissions=signatures.map(s=>`ALTER FUNCTION ${s} OWNER TO postgres;REVOKE ALL ON FUNCTION ${s} FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION ${s} TO authenticated;`).join('\n');
const sql=batch.trim().replace(/;?$/,';')+'\n'+manifest+'\n'+publicSql+permissions+'\n';
return {sql,manifestQuery,signatures,contract};
}
