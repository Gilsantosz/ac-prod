-- Rollback: remove as RPCs atômicas. O front volta a falhar ao chamá-las,
-- portanto reverta também o commit do front que passou a usá-las.
drop function if exists public.release_shipment_v1(uuid, text);
drop function if exists public.release_packaging_to_shipping_v1(uuid, uuid);
drop function if exists public.reopen_packing_volume_v1(uuid);
drop function if exists public.close_packing_volume_v1(uuid);
drop function if exists private.assert_lot_status_ok_v1(jsonb, uuid);
