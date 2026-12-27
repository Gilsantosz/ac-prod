-- Reversão de 20261207230000_external_packaging_customer_divergence_authorization_v1.
-- Restaura o planejador original (divergência de cliente volta a bloquear o
-- arquivo) e remove as RPCs novas. A tabela de autorizações é mantida como
-- registro de auditoria; nada é apagado.
SET LOCAL lock_timeout='3s';
DO $guard$
BEGIN
  IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE state='applying') THEN
    RAISE EXCEPTION 'UPGRADE_RUNNING: conclua a conciliação em andamento antes de reverter.';
  END IF;
END
$guard$;
DO $migration$
DECLARE
  plan_fn regprocedure := 'private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure;
  d text;
  before_meta jsonb;
  k integer;
  news text[] := ARRAY[
$o1$source_key text; reused_import_id uuid;
begin
$o1$,
$o2$  failure:=null;physical_count:=0;item_count:=0;physical_id:=null;v_candidate_ids:=null;reference_spec:=null;
$o2$,
$o3$null::uuid[] candidate_ids,null::jsonb specification,null::text reason,null::jsonb resolution
 from parsed;$o3$,
$o4$      elsif ref.customer_key is distinct from v.customer_key then failure:='Cliente divergente da origem da peça física.';
      else
       reference_spec:=ref.specification;
$o4$,
$o5$    elsif coalesce((p_mapping->>'customer')::integer,-1)>=0 and v.customer_key is distinct from ref.customer_key then failure:='Cliente divergente da origem da peça física.';end if;
$o5$,
$o6$  if failure is not null then update pg_temp.external_packaging_requests set reason=failure where source_row=v.source_row;end if;
 end loop;
$o6$,
$o7$source_quantity::integer,1,match_method,'{}'::jsonb
 from pg_temp.external_packaging_requests where reason is null and root_piece_id is not null;$o7$,
$o8$     group_context||jsonb_build_object('source_quantity',request_row.source_quantity,'source_unit',unit)
$o8$,
$o9$'resolution_eligible',reason='Não há um único grupo de especificações compatíveis no lote e pedido.'),'invalid',reason$o9$,
$o10$  'manual_component_count',count(*) filter(where e->>'match_method'='manual_components'),
$o10$
  ];
  olds text[] := ARRAY[
$n1$source_key text; reused_import_id uuid;
 v_customer_override jsonb; v_customer_divergence jsonb;
begin
$n1$,
$n2$  failure:=null;physical_count:=0;item_count:=0;physical_id:=null;v_candidate_ids:=null;reference_spec:=null;v_customer_override:=null;v_customer_divergence:=null;
$n2$,
$n3$null::uuid[] candidate_ids,null::jsonb specification,null::text reason,null::jsonb resolution,null::jsonb customer_divergence,null::jsonb customer_override
 from parsed;$n3$,
$n4$      elsif ref.customer_key is distinct from v.customer_key and private.external_packaging_customer_authorization_v1(p_batch_id,ref.root_piece_id,v.customer_key,ref.customer_key) is null then failure:='Cliente divergente da origem da peça física.';
       v_customer_divergence:=jsonb_build_object('root_piece_id',ref.root_piece_id,'traceability_code',ref.root_barcode,'machining_code',ref.machining_code,
        'pcp_description',ref.original_description,'pcp_customer',ref.original_customer,'pcp_customer_key',ref.customer_key,
        'source_customer',v.source_customer,'source_customer_key',v.customer_key,'match_scope','group');
      else
       -- A supervisor or administrator accepted this exact customer pair for the reference piece.
       if ref.customer_key is distinct from v.customer_key then
        v_customer_override:=private.external_packaging_customer_authorization_v1(p_batch_id,ref.root_piece_id,v.customer_key,ref.customer_key);end if;
       reference_spec:=ref.specification;
$n4$,
$n5$    elsif coalesce((p_mapping->>'customer')::integer,-1)>=0 and v.customer_key is distinct from ref.customer_key then
     -- Only the customer differs on an identified piece: accept it only with an
     -- authorization typed by a supervisor or administrator for this exact pair.
     v_customer_override:=private.external_packaging_customer_authorization_v1(p_batch_id,ref.root_piece_id,v.customer_key,ref.customer_key);
     if v_customer_override is null then failure:='Cliente divergente da origem da peça física.';
      v_customer_divergence:=jsonb_build_object('root_piece_id',ref.root_piece_id,'traceability_code',ref.root_barcode,'machining_code',ref.machining_code,
       'pcp_description',ref.original_description,'pcp_customer',ref.original_customer,'pcp_customer_key',ref.customer_key,
       'source_customer',v.source_customer,'source_customer_key',v.customer_key,'match_scope','exact');end if;
    end if;
$n5$,
$n6$  if failure is not null then update pg_temp.external_packaging_requests set reason=failure,customer_divergence=v_customer_divergence where source_row=v.source_row;
  elsif v_customer_override is not null then update pg_temp.external_packaging_requests set customer_override=v_customer_override where source_row=v.source_row;end if;
 end loop;
$n6$,
$n7$source_quantity::integer,1,match_method,coalesce(customer_override,'{}'::jsonb)
 from pg_temp.external_packaging_requests where reason is null and root_piece_id is not null;$n7$,
$n8$     group_context||jsonb_build_object('source_quantity',request_row.source_quantity,'source_unit',unit)||coalesce(request_row.customer_override,'{}'::jsonb)
$n8$,
$n9$'resolution_eligible',reason='Não há um único grupo de especificações compatíveis no lote e pedido.')
   ||case when customer_divergence is not null and reason='Cliente divergente da origem da peça física.' then jsonb_build_object('customer_divergence',customer_divergence) else '{}'::jsonb end,'invalid',reason$n9$,
$n10$  'customer_divergence_count',count(*) filter(where e->'match_context' ? 'customer_divergence'),
  'customer_authorized_count',count(*) filter(where e->'match_context' ? 'customer_authorization_id'),
  'manual_component_count',count(*) filter(where e->>'match_method'='manual_components'),
$n10$
  ];
BEGIN
  d := pg_get_functiondef(plan_fn);
  IF position('private.external_packaging_customer_authorization_v1(' in d) = 0 THEN RETURN; END IF;
  FOR k IN 1..cardinality(olds) LOOP
    IF (length(d) - length(replace(d, olds[k], ''))) / length(olds[k]) <> 1 THEN
      RAISE EXCEPTION 'EXTERNAL_PLAN_SOURCE_CHANGED: trecho % não encontrado exatamente uma vez', k;
    END IF;
  END LOOP;
  SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = plan_fn;
  FOR k IN 1..cardinality(olds) LOOP
    d := replace(d, olds[k], news[k]);
  END LOOP;
  EXECUTE d;
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = plan_fn) IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'EXTERNAL_PLAN_METADATA_CHANGED';
  END IF;
END
$migration$;
DROP FUNCTION IF EXISTS public.authorize_external_packaging_customer_divergence_v1(uuid,integer[],text);
DROP FUNCTION IF EXISTS public.get_external_packaging_customer_divergences_v1(uuid);
DROP FUNCTION IF EXISTS private.external_packaging_fresh_password_v1();
DROP FUNCTION IF EXISTS private.external_packaging_customer_authorization_v1(uuid,uuid,text,text);
NOTIFY pgrst, 'reload schema';
