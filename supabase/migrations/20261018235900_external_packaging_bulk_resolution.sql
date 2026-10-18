begin;
-- Batch only explicit outside-PCP decisions; composition links remain individual.
create function public.resolve_external_packaging_many_v1(p_import_id uuid,p_source_rows integer[],p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare i private.external_packaging_imports; d private.external_packaging_decisions; k text; m jsonb;begin
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Prévia não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 if i.created_by<>auth.uid() or i.state<>'preview' then raise exception 'Revise sua própria prévia.' using errcode='42501';end if;
 if p_source_rows is null or cardinality(p_source_rows) not between 1 and 500
  or cardinality(p_source_rows)<>(select count(distinct x) from unnest(p_source_rows) x)
  or length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then raise exception 'Selecione até 500 linhas distintas e justifique com pelo menos 10 caracteres.';end if;
 if cardinality(p_source_rows)<>(select count(*) from private.external_packaging_decisions where import_id=i.id and source_row=any(p_source_rows) and action='invalid' and match_context->>'resolution_eligible'='true') then
  raise exception 'Uma das linhas não está disponível para resolução. Recalcule a prévia.';end if;
 m:=i.mapping;
 for d in select * from private.external_packaging_decisions where import_id=i.id and source_row=any(p_source_rows) order by source_row loop
  k:=encode(sha256(convert_to(jsonb_build_array(d.match_context->>'source_order',upper(d.source_machining),upper(regexp_replace(btrim(d.source_description),'[[:space:]]+',' ','g')),upper(regexp_replace(btrim(d.source_customer),'[[:space:]]+',' ','g')),d.source_quantity,(d.match_context->>'source_occurrence')::integer)::text,'UTF8')),'hex');
  m:=jsonb_set(m,'{resolutions}',coalesce(m->'resolutions','{}')||jsonb_build_object(k,jsonb_build_object('mode','outside_pcp','root_piece_ids','[]'::jsonb,'reason',btrim(p_reason),'reviewed_by',auth.uid())));
 end loop;
 return private.external_packaging_preview(i.batch_id,i.file_name,encode(i.file_bytes,'base64'),m);
end $$;
revoke all on function public.resolve_external_packaging_many_v1(uuid,integer[],text) from public,anon;
grant execute on function public.resolve_external_packaging_many_v1(uuid,integer[],text) to authenticated;
notify pgrst,'reload schema';
commit;
