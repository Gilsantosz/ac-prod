CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NOT NULL AND coalesce(nullif(current_setting('test.authorized',true),''),'true')::boolean$$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
CREATE FUNCTION private.sector_can_read(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=private.ws_requested_sector() AND public.can_view_order_consultation()$$;
CREATE FUNCTION private.ws_matches_in_sector(uuid,text,jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=(($3)->>'test_sector')::uuid AND private.sector_can_read($1)$$;
CREATE TABLE public.production_pieces(__PIECE_COLUMNS__,test_sector uuid NOT NULL);
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,general_lot_code text,file_name text,created_at timestamptz,production_archived boolean DEFAULT false,production_closed_at timestamptz,documented_missing_parts bigint DEFAULT 0,test_sector uuid NOT NULL);
CREATE TABLE public.production_lots(id uuid PRIMARY KEY,lot_code text,order_number text,production_order_id uuid,order_id uuid,pcp_import_batch_id uuid,general_lot_code text,customer_name text,created_at timestamptz,detail_archived_at timestamptz,status text,current_status text,test_sector uuid NOT NULL);
CREATE TABLE public.production_orders(id uuid PRIMARY KEY,order_code text,order_number text,customer_order_number text,system_order_number text,customer_name text,created_at timestamptz,test_sector uuid NOT NULL);
CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY,lot_id uuid,product_code text);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,active boolean,role text,permissions jsonb);
CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,PRIMARY KEY(relation_name,resource_id));
CREATE TABLE private.external_packaging_imports(id uuid PRIMARY KEY,batch_id uuid,sector_id uuid,file_name text,state text,created_at timestamptz DEFAULT now(),completed_at timestamptz,summary jsonb,is_active boolean,source_kind text);
CREATE TABLE private.external_packaging_decisions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,import_id uuid,root_piece_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,source_description text,source_customer text,source_quantity integer,match_method text,action text,processed boolean,result text,match_context jsonb);
CREATE FUNCTION private.external_packaging_authorize(uuid,boolean) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE selected uuid:=private.ws_requested_sector(); BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=$1 AND b.test_sector=selected)
 THEN RAISE EXCEPTION 'ACCESS_DENIED' USING errcode='42501'; END IF; RETURN selected; END$$;
GRANT USAGE ON SCHEMA public,private,auth TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
