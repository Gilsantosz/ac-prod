-- Conciliação de faltantes por CSV: divergência de cliente autorizada por
-- supervisor ou administrador.
--
-- Até aqui, uma linha identificada com segurança (código de barras exato ou
-- lote + pedido + Item único, com a mesma descrição) e com o cliente do CSV
-- diferente do cliente do PCP bloqueava o arquivo inteiro. Agora a prévia
-- mostra a divergência (cliente do arquivo x cliente do PCP) e a linha pode ser
-- aceita somente depois que um supervisor ou administrador ativo digita a
-- própria senha. A senha é verificada pelo Auth (login isolado no navegador,
-- sem trocar a sessão do operador); o banco exige que a chamada chegue com o
-- JWT desse supervisor/administrador e com autenticação por senha feita há
-- no máximo 5 minutos (claim amr). A senha nunca chega ao PostgreSQL.
--
-- A autorização vale para o par exato peça física + cliente do arquivo +
-- cliente do PCP, neste lote. Novos arquivos do mesmo lote com a mesma
-- divergência são aceitos sem nova senha; outro cliente, outra peça ou outra
-- descrição continuam bloqueando. Cada autorização fica registrada com quem
-- autorizou, quem solicitou, justificativa e data, e também no log de auditoria.
SET LOCAL lock_timeout='3s';

DO $guard$
BEGIN
  IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE state='applying') THEN
    RAISE EXCEPTION 'UPGRADE_RUNNING: conclua a conciliação em andamento antes de aplicar.';
  END IF;
  IF to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)') IS NULL
    OR to_regprocedure('private.external_packaging_authorize(uuid,boolean)') IS NULL
    OR to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)') IS NULL THEN
    RAISE EXCEPTION 'CUSTOMER_DIVERGENCE_SOURCE_MISSING';
  END IF;
END
$guard$;

CREATE TABLE IF NOT EXISTS private.external_packaging_customer_authorizations(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
  root_piece_id uuid NOT NULL REFERENCES public.production_pieces(id) ON DELETE CASCADE,
  import_id uuid,
  source_row integer,
  order_number text,
  traceability_code text,
  machining_code text,
  source_description text,
  source_customer text NOT NULL,
  source_customer_key text NOT NULL,
  pcp_customer text,
  pcp_customer_key text,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 1000),
  requested_by uuid,
  authorized_by uuid NOT NULL,
  authorized_by_name text,
  authorized_role text NOT NULL CHECK (authorized_role IN ('supervisor','admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid
);
CREATE INDEX IF NOT EXISTS external_packaging_customer_authorizations_lookup
  ON private.external_packaging_customer_authorizations(batch_id, root_piece_id, source_customer_key)
  WHERE revoked_at IS NULL;
ALTER TABLE private.external_packaging_customer_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.external_packaging_customer_authorizations FROM PUBLIC, anon, authenticated;

-- Authorization that the planner consults. Only an exact, non-revoked pair for
-- this lot and physical piece is accepted.
CREATE OR REPLACE FUNCTION private.external_packaging_customer_authorization_v1(
  p_batch_id uuid, p_root_piece_id uuid, p_source_customer_key text, p_pcp_customer_key text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select jsonb_build_object('customer_divergence_authorized',true,'customer_authorization_id',a.id,
  'source_customer',a.source_customer,'pcp_customer',a.pcp_customer,
  'authorized_by',a.authorized_by,'authorized_by_name',a.authorized_by_name,'authorized_role',a.authorized_role,
  'authorized_at',a.created_at,'authorization_reason',a.reason,
  'reason','Cliente divergente aceito por '||coalesce(nullif(btrim(a.authorized_by_name),''),'responsável')
   ||case when a.authorized_role='admin' then ' (administrador)' else ' (supervisor)' end
   ||'. CSV: '||a.source_customer||' · PCP: '||coalesce(a.pcp_customer,'sem cliente')||'. '||a.reason)
 from private.external_packaging_customer_authorizations a
 where p_root_piece_id is not null and p_source_customer_key is not null
  and a.batch_id=p_batch_id and a.root_piece_id=p_root_piece_id and a.source_customer_key=p_source_customer_key
  and a.pcp_customer_key is not distinct from p_pcp_customer_key and a.revoked_at is null
 order by a.created_at desc,a.id desc limit 1
$function$;
REVOKE ALL ON FUNCTION private.external_packaging_customer_authorization_v1(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;

-- The caller's JWT must come from a password sign-in made in the last
-- 5 minutes. A long-lived session cannot authorize without typing the password.
CREATE OR REPLACE FUNCTION private.external_packaging_fresh_password_v1()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select coalesce((
  select bool_or(case when a->>'method'='password' and coalesce(a->>'timestamp','') ~ '^[0-9]{9,12}$'
   then (a->>'timestamp')::bigint between extract(epoch from now())::bigint-300 and extract(epoch from now())::bigint+60
   else false end)
  from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr')='array' then auth.jwt()->'amr' else '[]'::jsonb end) a
 ),false)
$function$;
REVOKE ALL ON FUNCTION private.external_packaging_fresh_password_v1() FROM PUBLIC, anon, authenticated;

-- Lists the customer divergences of the caller's own preview.
CREATE OR REPLACE FUNCTION public.get_external_packaging_customer_divergences_v1(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare i private.external_packaging_imports;
begin
 if exists(select 1 from private.external_packaging_imports where id=p_import_id and source_kind='admin_confirmation') then
  raise exception 'Use o fluxo administrativo de encerramento.' using errcode='42501'; end if;
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Prévia não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 if i.created_by<>auth.uid() or i.state<>'preview' then raise exception 'Revise sua própria prévia.' using errcode='42501';end if;
 return jsonb_build_object('import_id',i.id,'rows',(select coalesce(jsonb_agg(jsonb_build_object(
   'source_row',d.source_row,'source_identifier',d.identifier,'order_number',d.match_context->>'source_order',
   'source_machining',d.source_machining,'source_description',d.source_description,'source_customer',d.source_customer,
   'pcp_customer',d.match_context->'customer_divergence'->>'pcp_customer',
   'traceability_code',d.match_context->'customer_divergence'->>'traceability_code',
   'machining_code',d.match_context->'customer_divergence'->>'machining_code',
   'pcp_description',d.match_context->'customer_divergence'->>'pcp_description',
   'match_scope',d.match_context->'customer_divergence'->>'match_scope') order by d.source_row),'[]'::jsonb)
  from (select * from private.external_packaging_decisions x where x.import_id=i.id and x.action='invalid'
   and x.match_context ? 'customer_divergence' order by x.source_row limit 500) d));
end $function$;

-- Called with the supervisor's or administrator's own JWT, obtained by typing
-- the password in an isolated sign-in. It records the authorization only; the
-- operator then recalculates the preview with their own session.
CREATE OR REPLACE FUNCTION public.authorize_external_packaging_customer_divergence_v1(
  p_import_id uuid, p_source_rows integer[], p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare i private.external_packaging_imports; actor public.profiles; d private.external_packaging_decisions;
 c jsonb; current_key text; current_customer text; root_id uuid; new_id uuid; ids uuid[]:='{}'; total integer:=0;
begin
 if exists(select 1 from private.external_packaging_imports where id=p_import_id and source_kind='admin_confirmation') then
  raise exception 'Use o fluxo administrativo de encerramento.' using errcode='42501'; end if;
 select * into actor from public.profiles where id=auth.uid() and active is true;
 if actor.id is null or actor.role is null or actor.role not in('supervisor','admin') then
  raise exception 'Somente um supervisor ou administrador ativo pode autorizar divergência de cliente.' using errcode='42501'; end if;
 if not private.external_packaging_fresh_password_v1() then
  raise exception 'Digite a senha do supervisor ou administrador para autorizar.' using errcode='42501'; end if;
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Prévia não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 select * into i from private.external_packaging_imports where id=p_import_id;
 if i.state<>'preview' then raise exception 'Esta prévia não está mais em revisão. Gere uma nova prévia.';end if;
 if p_source_rows is null or cardinality(p_source_rows) not between 1 and 500 or array_position(p_source_rows,null) is not null
  or cardinality(p_source_rows)<>(select count(distinct x) from unnest(p_source_rows) x)
  or length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then
  raise exception 'Selecione de 1 a 500 linhas e justifique com pelo menos 10 caracteres.';end if;
 if cardinality(p_source_rows)<>(select count(*) from private.external_packaging_decisions
   where import_id=i.id and source_row=any(p_source_rows) and action='invalid' and match_context ? 'customer_divergence') then
  raise exception 'Uma das linhas não tem divergência de cliente pendente. Recalcule a prévia.';end if;
 for d in select * from private.external_packaging_decisions where import_id=i.id and source_row=any(p_source_rows)
   and action='invalid' and match_context ? 'customer_divergence' order by source_row loop
  c:=d.match_context->'customer_divergence';
  if coalesce(c->>'root_piece_id','') !~ '^[0-9a-fA-F-]{36}$' or nullif(c->>'source_customer_key','') is null then
   raise exception 'Divergência sem peça de referência. Recalcule a prévia.';end if;
  root_id:=(c->>'root_piece_id')::uuid;
  -- The PCP must still hold the customer that was shown in the preview.
  select coalesce(nullif(btrim(r.customer_name),''),nullif(btrim(ro.customer_name),'')) into current_customer
   from public.production_pieces r left join public.production_lots rl on rl.id=r.lot_id
   left join public.production_orders ro on ro.id=coalesce(r.production_order_id,rl.production_order_id,rl.order_id)
   where r.id=root_id and r.pcp_import_batch_id=i.batch_id;
  if not found then raise exception 'A peça da linha % não pertence mais a este lote. Recalcule a prévia.',d.source_row;end if;
  current_key:=upper(regexp_replace(current_customer,'[[:space:]]+',' ','g'));
  if current_key is distinct from nullif(c->>'pcp_customer_key','') then
   raise exception 'O cliente do PCP mudou após a prévia (linha %). Recalcule a prévia.',d.source_row;end if;
  insert into private.external_packaging_customer_authorizations(batch_id,root_piece_id,import_id,source_row,order_number,traceability_code,
   machining_code,source_description,source_customer,source_customer_key,pcp_customer,pcp_customer_key,reason,requested_by,
   authorized_by,authorized_by_name,authorized_role)
  values(i.batch_id,root_id,i.id,d.source_row,d.match_context->>'source_order',c->>'traceability_code',c->>'machining_code',
   d.source_description,coalesce(d.source_customer,c->>'source_customer'),c->>'source_customer_key',current_customer,current_key,btrim(p_reason),
   i.created_by,actor.id,actor.name,actor.role)
  returning id into new_id;
  ids:=ids||new_id;total:=total+1;
 end loop;
 insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 values(actor.id,'external_packaging.customer_divergence_authorized','promob_import_batches',i.batch_id::text,
  jsonb_build_object('import_id',i.id,'file_name',i.file_name,'source_rows',to_jsonb(p_source_rows),'authorization_ids',to_jsonb(ids),
   'requested_by',i.created_by,'authorized_role',actor.role,'reason',btrim(p_reason)),true);
 return jsonb_build_object('import_id',i.id,'authorized_count',total,'authorized_by',actor.id,
  'authorized_by_name',actor.name,'authorized_role',actor.role);
end $function$;

REVOKE ALL ON FUNCTION public.get_external_packaging_customer_divergences_v1(uuid),
  public.authorize_external_packaging_customer_divergence_v1(uuid,integer[],text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_external_packaging_customer_divergences_v1(uuid),
  public.authorize_external_packaging_customer_divergence_v1(uuid,integer[],text) TO authenticated;

-- Planner: a customer-only divergence on an identified piece is reported with
-- the PCP data and accepted when an authorization for that exact pair exists.
DO $migration$
DECLARE
  plan_fn regprocedure := 'private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure;
  d text;
  before_meta jsonb;
  k integer;
  olds text[] := ARRAY[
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
  news text[] := ARRAY[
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
  IF position('private.external_packaging_customer_authorization_v1(' in d) > 0 THEN RETURN; END IF;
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

NOTIFY pgrst, 'reload schema';
