CREATE OR REPLACE FUNCTION private.external_packaging_preview(p_batch_id uuid, p_file_name text, p_file_base64 text, p_mapping jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; bytes bytea; plan jsonb; import_id uuid; hash text;
begin
 if p_mapping ? 'resolutions' then
  if jsonb_typeof(p_mapping->'resolutions') is distinct from 'object' then raise exception 'Resoluções inválidas.';end if;
  p_mapping:=jsonb_set(p_mapping,'{resolutions}',coalesce((select jsonb_object_agg(key,value||jsonb_build_object('reviewed_by',private.file_job_actor_v1())) from jsonb_each(p_mapping->'resolutions')),'{}'));
 end if;
 selected:=private.external_packaging_authorize(p_batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||p_batch_id::text,0));
 if length(p_file_base64)>2796204 then raise exception 'Selecione um CSV de até 2 MB.';end if;
 bytes:=decode(p_file_base64,'base64');hash:=encode(sha256(bytes),'hex');
 select id into import_id from private.external_packaging_imports where batch_id=p_batch_id and file_hash=hash and mapping=p_mapping and (is_active or state='applying') order by created_at desc limit 1;
 if import_id is not null then return private.external_packaging_summary(import_id);end if;
 plan:=private.external_packaging_plan(p_batch_id,bytes,p_mapping);
 insert into private.external_packaging_imports(batch_id,sector_id,file_name,file_hash,file_bytes,mapping,created_by,summary,fingerprint)
 values(p_batch_id,selected,p_file_name,hash,bytes,p_mapping,private.file_job_actor_v1(),plan->'summary',plan->>'fingerprint') returning id into import_id;
 insert into private.external_packaging_decisions(import_id,root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity,source_unit,match_method,match_context,action,reason,before_state,route_prefix)
 select import_id,x.root_piece_id,x.piece_id,x.source_row,x.identifier,x.source_machining,x.source_description,x.source_customer,x.source_quantity,x.source_unit,x.match_method,x.match_context,x.action,x.reason,x.before_state,x.route_prefix
 from jsonb_to_recordset(plan->'decisions') as x(root_piece_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,source_description text,source_customer text,source_quantity integer,source_unit integer,match_method text,match_context jsonb,action text,reason text,before_state jsonb,route_prefix text[]);
 return private.external_packaging_summary(import_id);
end $function$
