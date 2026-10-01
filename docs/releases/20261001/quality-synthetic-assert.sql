do $$ begin
 begin update public.quality_nonconformities set status='closed',notes='   '; raise exception 'Blank closure accepted'; exception when raise_exception then if sqlerrm='Blank closure accepted' then raise; end if; end;
 insert into public.quality_actions(nonconformity_id,what,who_owner_name,when_deadline,status,efficacy_verified) values ('00000000-0000-0000-0000-000000000002','Ajuste sintético','Responsável sintético',now(),'pending',false);
 begin update public.quality_nonconformities set status='closed',notes='Encerramento sintético'; raise exception 'Pending action accepted'; exception when raise_exception then if sqlerrm='Pending action accepted' then raise; end if; end;
 begin update public.quality_actions set status='verified',efficacy_verified=true; raise exception 'No evidence accepted'; exception when raise_exception then if sqlerrm='No evidence accepted' then raise; end if; end;
 update public.quality_actions set status='verified',efficacy_verified=true,result_notes='Evidência sintética; eficácia confirmada após revisão';
 update public.quality_nonconformities set status='closed',notes='Encerramento sintético com eficácia verificada';
 if not exists(select 1 from public.quality_nonconformities where closed_by=auth.uid() and closed_at is not null) then raise exception 'No server audit stamp'; end if;
 begin update public.quality_actions set status='pending'; raise exception 'Closed NC edited'; exception when raise_exception then if sqlerrm='Closed NC edited' then raise; end if; end;
end $$;
