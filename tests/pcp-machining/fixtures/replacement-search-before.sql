CREATE OR REPLACE FUNCTION public.search_replacement_orders_by_name_v1(p_search text, p_include_other_fields boolean DEFAULT false)
 RETURNS SETOF replacement_orders
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT orders.* FROM public.replacement_orders orders
 WHERE char_length(btrim(p_search)) BETWEEN 1 AND 80
 AND (
  EXISTS(SELECT 1 FROM public.production_pieces piece
   WHERE piece.id IN(orders.original_piece_id,orders.replacement_piece_id)
    AND (
     strpos(translate(upper(coalesce(piece.piece_name,'')),
       'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ','AAAAAEEEEIIIIOOOOOUUUUC'),
       translate(upper(btrim(p_search)),
       'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ','AAAAAEEEEIIIIOOOOOUUUUC'))>0
     OR (p_include_other_fields AND (
       piece.traceability_code=btrim(p_search) OR piece.piece_uid=btrim(p_search)
       OR upper(piece.piece_code)=upper(btrim(p_search))))
    ))
  OR (p_include_other_fields AND (
    orders.replacement_barcode=btrim(p_search)
    OR EXISTS(SELECT 1 FROM unnest(ARRAY[orders.replacement_code,orders.reason,
      orders.lot_code,orders.general_lot_code,orders.order_number,orders.customer_name]) field(value)
      WHERE strpos(upper(coalesce(field.value,'')),upper(btrim(p_search)))>0)
  ))
 );
$function$

