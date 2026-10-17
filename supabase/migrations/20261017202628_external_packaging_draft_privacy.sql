begin;
-- A rejected/unconfirmed upload may contain data from a wrongly selected lot.
-- It is not shared with other managers until the full-scope confirmation passes.
do $patch$
declare source text:=pg_get_functiondef('private.external_packaging_file(uuid)'::regprocedure);
 marker text:=$old$ if i.state not in('completed','stopped') then perform private.external_packaging_authorize(i.batch_id,true);end if;$old$;
begin
 if md5(source)<>'36c77a52fcb88918c6c020a60f65cc12' then raise exception 'EXTERNAL_PACKAGING_FILE_SOURCE_DRIFT';end if;
 if position(marker in source)=0 then raise exception 'EXTERNAL_PACKAGING_FILE_PATCH_MISMATCH';end if;
 execute replace(source,marker,marker||$new$
 if i.state='preview' and i.created_by<>auth.uid() then
  raise exception 'O arquivo de uma prévia ainda não validada é privado de quem a carregou.' using errcode='42501';
 end if;$new$);
end $patch$;
notify pgrst,'reload schema';
commit;
