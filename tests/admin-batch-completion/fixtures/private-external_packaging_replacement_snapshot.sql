CREATE OR REPLACE FUNCTION private.external_packaging_replacement_snapshot(p_root uuid, p_leaf uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare ids uuid[]:=array[p_leaf]; cursor_id uuid:=p_leaf; parent_id uuid; orders jsonb;
begin
 -- Follow actual replacement links backwards; do not infer links from a barcode.
 while cursor_id is distinct from p_root loop
  if cardinality(ids)>16 then raise exception 'Cadeia de reposição excede o limite de conciliação.';end if;
  select r.original_piece_id into parent_id from public.replacement_orders r
   where r.replacement_piece_id=cursor_id and r.status not in('cancelled','Cancelada')
   order by coalesce(r.updated_at,r.created_at) desc,r.id desc limit 1;
  if parent_id is null or parent_id=any(ids) then raise exception 'O vínculo da reposição mudou; recalcule a prévia.' using errcode='40001';end if;
  ids:=array_append(ids,parent_id);cursor_id:=parent_id;
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,
  'original_piece_id',r.original_piece_id,'replacement_piece_id',r.replacement_piece_id) order by r.id),'[]'::jsonb)
 into orders from public.replacement_orders r
 where r.original_piece_id=any(ids) and (r.replacement_piece_id is null or r.replacement_piece_id=any(ids))
  and r.status not in('completed','cancelled','Finalizada','Cancelada');
 return jsonb_build_object('piece_ids',ids,'orders',orders);
end $function$
