BEGIN;
-- A dedicated projection for a selected report recipient. The generic manual
-- report RPC and the HR API retain their existing contracts and permissions.
CREATE FUNCTION public.report_recipient_manual_source_v1(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_date date,p_cells text[],p_shifts text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE allowed text[]; registry text[]; result jsonb; body jsonb; item jsonb; projected jsonb:='[]';
 canonical text; canonical_id uuid; candidates text[];
BEGIN
 PERFORM private.telegram_service_guard();
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 allowed:=public.report_message_recipient_cells_v1(p_actor,p_sector,p_profile,p_contact);
 IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 100 OR NOT p_cells<@allowed
  OR array_position(p_cells,NULL) IS NOT NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 IF p_date IS NULL OR p_shifts IS NULL OR cardinality(p_shifts) NOT BETWEEN 1 AND 3
  OR array_position(p_shifts,NULL) IS NOT NULL OR NOT p_shifts<@ARRAY['1º Turno','2º Turno','3º Turno'] THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 SELECT r.body INTO body FROM private.manual_daily_reports r WHERE r.sector_id=p_sector AND r.productive_date=p_date;
 IF body IS NULL THEN RETURN NULL; END IF;
 -- This existing RPC is already an explicit production-field projection. Its
 -- production rows remain subject to the recipient renderer's cell/shift cut.
 result:=public.telegram_manual_report_v1(p_date);
 registry:=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active);
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(body->'absences','[]')) LOOP
  IF NOT coalesce(item->>'shift'=ANY(p_shifts),false) THEN CONTINUE; END IF;
  canonical:=NULL; canonical_id:=NULL;
  IF nullif(item->>'cell_id','') IS NOT NULL THEN
   -- A supplied ID is authoritative; a foreign/stale ID must never fall back
   -- to a coincidentally permitted display name.
   SELECT c.id,c.name INTO canonical_id,canonical FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
    WHERE c.id::text=item->>'cell_id' AND sc.sector_id=p_sector AND c.active;
  ELSE
   candidates:=ARRAY(SELECT name FROM unnest(registry) name WHERE private.recipient_report_cell_allowed_v1(item->>'cell_name',ARRAY[name],registry));
   IF cardinality(candidates)=1 THEN
    canonical:=candidates[1];
    SELECT c.id INTO canonical_id FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
     WHERE c.name=canonical AND sc.sector_id=p_sector AND c.active;
   END IF;
  END IF;
  IF canonical IS NULL OR NOT canonical=ANY(p_cells) THEN CONTINUE; END IF;
  projected:=projected||jsonb_build_array(jsonb_build_object(
   'name',item->'name','reason',item->'reason','type',item->'type','cell_id',canonical_id,'cell_name',canonical,
   'shift',item->'shift','hours',item->'hours','started_on',item->'started_on','ended_on',item->'ended_on'));
 END LOOP;
 RETURN jsonb_set(result,'{report,absences}',projected)||jsonb_build_object('absenceDetails',true);
END $$;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v1(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v1(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
