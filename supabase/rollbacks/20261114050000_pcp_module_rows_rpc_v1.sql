-- Rollback of 20261114050000_pcp_module_rows_rpc_v1 (client falls back to the table read).
drop function if exists public.get_pcp_module_rows_v1(uuid,text,text);
