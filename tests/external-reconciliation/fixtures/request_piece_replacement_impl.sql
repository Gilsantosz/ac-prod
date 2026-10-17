-- Captured from Supabase uozuzdfvnufsjsonswag, 2026-10-17. Source MD5: b3b01b1031f307ffaf5165564debb857
CREATE OR REPLACE FUNCTION public.request_piece_replacement_impl(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_original_piece_id uuid;
  v_piece record;
  v_reason text;
  v_priority text;
  v_notes text;
  v_replacement_code text;
  v_order_id uuid;
  v_existing_id uuid;
  v_route text[];
BEGIN
  v_original_piece_id := (p_payload->>'original_piece_id')::uuid;
  v_reason := COALESCE(p_payload->>'reason', 'Solicitação de reposição');
  v_priority := COALESCE(p_payload->>'priority', 'high');
  v_notes := p_payload->>'notes';

  IF v_original_piece_id IS NULL THEN
    RAISE EXCEPTION 'original_piece_id é obrigatório';
  END IF;

  SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = v_original_piece_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Peça não encontrada: %', v_original_piece_id; END IF;

  SELECT id INTO v_existing_id FROM sector_workspace.replacement_orders
  WHERE original_piece_id = v_original_piece_id AND status NOT IN ('completed','cancelled') LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    SELECT replacement_code INTO v_replacement_code FROM sector_workspace.replacement_orders WHERE id = v_existing_id;
    RETURN jsonb_build_object('success',true,'idempotent',true,'replacement_order_id',v_existing_id,'replacement_code',v_replacement_code);
  END IF;

  -- Definir rota completa para a nova peça de reposição (sequência lógica completa)
  IF v_piece.route_steps IS NOT NULL AND array_length(v_piece.route_steps, 1) > 0 THEN
    v_route := v_piece.route_steps;
  ELSE
    v_route := ARRAY['Corte', 'Borda', 'Furação', 'Separação', 'Embalagem'];
  END IF;

  -- Marcar status da peça original como reposição solicitada
  UPDATE public.production_pieces
  SET status = 'replacement_requested',
      replacement_status = 'requested',
      updated_at = now()
  WHERE id = v_original_piece_id;

  v_replacement_code := 'REP-' || to_char(now(),'YYYYMMDD') || '-' || lpad(floor(random()*8999+1000)::text,4,'0');

  INSERT INTO public.replacement_orders (
    replacement_code, original_piece_id, reason, priority, lot_id, production_order_id,
    status, created_by, lot_code, order_number, customer_name, environment_name, requester_id, notes, route_steps
  ) VALUES (
    v_replacement_code, v_original_piece_id, v_reason, v_priority, v_piece.lot_id,
    v_piece.production_order_id, 'requested', v_user_id, v_piece.lot_code, v_piece.order_number,
    v_piece.customer_name, v_piece.environment_name, v_user_id, v_notes, v_route
  ) RETURNING id INTO v_order_id;

  RETURN jsonb_build_object('success',true,'replacement_order_id',v_order_id,'replacement_code',v_replacement_code);
END;
$function$
