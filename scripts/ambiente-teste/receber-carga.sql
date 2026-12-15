-- Porta temporária para a carga, aplicada SÓ no banco de teste. Troque __SHA256_DO_CODIGO__
-- pelo sha256 (hex) de um código aleatório de uso único. Ao final: drop schema carga_teste cascade
-- e drop function public.carga_teste_receber(text,integer,text).
create schema carga_teste;
revoke all on schema carga_teste from public, anon, authenticated;
create table carga_teste.partes (seq integer primary key, parte text not null);
create function public.carga_teste_receber(p_codigo text, p_seq integer, p_parte text) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if encode(extensions.digest(p_codigo, 'sha256'), 'hex') <> '__SHA256_DO_CODIGO__' then raise exception 'recusado' using errcode = '42501'; end if;
  insert into carga_teste.partes values (p_seq, p_parte) on conflict (seq) do update set parte = excluded.parte;
  return p_seq;
end $$;
revoke all on function public.carga_teste_receber(text, integer, text) from public, authenticated;
grant execute on function public.carga_teste_receber(text, integer, text) to anon;
notify pgrst, 'reload schema';
