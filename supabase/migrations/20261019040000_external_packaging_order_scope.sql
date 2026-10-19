begin;
-- Official missing lists can identify a finished Marcenaria product by its
-- lot/order even when this cutting PCP contains only the assembly components.
-- Keep that source item pending at order level; never invent a physical UID,
-- composition, scan, measurement or component replacement from this fallback.
do $upgrade$
declare definition text; anchor text; replacement text;
begin
 if exists(select 1 from private.external_packaging_imports where state='applying') then raise exception 'UPGRADE_RUNNING';end if;
 if md5(pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure)) is distinct from '352920341d9a2a6cd5b3ee6ebf9ef3dc'
  or (select proacl::text from pg_proc where oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) is distinct from '{postgres=X/postgres}' then raise exception 'ORDER_SCOPE_SOURCE_DRIFT';end if;
 definition:=pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure);
 anchor:=$old$ -- Unit references remain exclusive. Distinct overlapping groups are rejected$old$;
 replacement:=$new$ -- A structurally valid unmatched source item is accepted under the official
 -- lot + order rule. Stronger matches and reviewed compositions above win.
 -- The source item remains a pending finished product of this order, separate
 -- from the PCP units. Only the physical complement receives completion.
 for v in select * from pg_temp.external_packaging_requests
  where reason='Não há um único grupo de especificações compatíveis no lote e pedido.' loop
  if not exists(select 1 from pg_temp.external_packaging_population x where x.order_number=v.order_code) then continue;end if;
  -- Known physical Items with incompatible groups still require their actual
  -- quantity/specification resolution; do not turn them into external products.
  if exists(select 1 from pg_temp.external_packaging_population x where x.order_number=v.order_code
    and upper(btrim(x.machining_code))=upper(v.source_machining)) then continue;end if;
  source_key:=encode(sha256(convert_to(jsonb_build_array(v.order_code,upper(v.source_machining),v.description_key,v.customer_key,v.source_quantity::integer,v.source_occurrence)::text,'UTF8')),'hex');
  -- A stale explicitly reviewed composition must be reviewed again, rather
  -- than silently discarded by an automatic fallback.
  if resolution_map ? source_key or exists(select 1 from private.external_packaging_imports i
    where i.batch_id=p_batch_id and i.state='completed' and i.mapping->'resolutions' ? source_key) then continue;end if;
  update pg_temp.external_packaging_requests set reason=null,match_method='order_scope',
   resolution=jsonb_build_object('association','official_lot_order','source_key',source_key,'source_lot',lot_code,
    'source_order',v.order_code,'unit_identity_proven',false,'physical_component_linked',false,
    'reason','Faltante do relatório oficial associado por lote + pedido; sem vínculo físico de componente no PCP.')
   where source_row=v.source_row;
 end loop;
 -- Unit references remain exclusive. Distinct overlapping groups are rejected$new$;
 if position(anchor in definition)=0 then raise exception 'ORDER_SCOPE_ANCHOR_DRIFT';end if;
 definition:=replace(definition,anchor,replacement);
 anchor:=$old$source_quantity::integer,null,'outside_pcp',resolution,'external',null
 from pg_temp.external_packaging_requests where reason is null and match_method='outside_pcp'$old$;
 replacement:=$new$source_quantity::integer,null,match_method,resolution,'external',null
 from pg_temp.external_packaging_requests where reason is null and match_method in('outside_pcp','order_scope')$new$;
 if position(anchor in definition)=0 then raise exception 'ORDER_SCOPE_EXTERNAL_DRIFT';end if;
 definition:=replace(definition,anchor,replacement);
 anchor:=$old$  'manual_component_count',count(*) filter(where e->>'match_method'='manual_components'),$old$;
 replacement:=$new$  'order_scope_missing_count',coalesce(sum((e->>'source_quantity')::integer) filter(where e->>'action'='external' and e->>'match_method'='order_scope'),0),
  'outside_pcp_missing_count',coalesce(sum((e->>'source_quantity')::integer) filter(where e->>'action'='external' and e->>'match_method'='outside_pcp'),0),
  'matching_rule_version','official_lot_order_v1',
  'manual_component_count',count(*) filter(where e->>'match_method'='manual_components'),$new$;
 if position(anchor in definition)=0 then raise exception 'ORDER_SCOPE_SUMMARY_DRIFT';end if;
 execute replace(definition,anchor,replacement);
end $upgrade$;
notify pgrst,'reload schema';
commit;
