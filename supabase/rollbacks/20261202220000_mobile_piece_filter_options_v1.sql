-- Desfaz 20261202220000: remove a lista de opções opcionais da consulta pelo celular.
drop function if exists public.list_mobile_piece_filter_options_v1(text, text, text, integer);
