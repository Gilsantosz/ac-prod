-- Histórico do PCP: as referências de imagem de cada lote ficam pré-calculadas.
-- Antes, cada consulta relia todas as linhas importadas (≈92 mil linhas largas,
-- 7 s lidos do disco no plano Micro) e às vezes passava do limite de 8 s,
-- mostrando "Não foi possível consultar as imagens dos lotes".
-- As linhas importadas mudam pouco; gatilhos por instrução mantêm a contagem exata.

create table if not exists private.pcp_batch_image_refs_v1 (
  batch_id uuid not null,
  file_key text not null,
  pieces integer not null,
  primary key (batch_id, file_key)
);
revoke all on private.pcp_batch_image_refs_v1 from public, anon, authenticated;

-- Mesma normalização do nome do arquivo usada pelo histórico.
create or replace function private.pcp_row_image_key_v1(p_raw_cells jsonb, p_payload jsonb)
returns text language sql immutable parallel safe set search_path to 'pg_catalog' as $$
  select upper(btrim(regexp_replace(replace(trim(both '"' from btrim(coalesce(
    nullif(p_payload->>'imageFileName',''), p_raw_cells->>23, p_payload->'raw_cells'->>23, ''))), chr(92), '/'), '^.*/', '')))
$$;

create or replace function private.pcp_batch_image_refs_sync_v1()
returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    with gone as (
      select o.batch_id, private.pcp_row_image_key_v1(o.raw_cells, o.normalized_payload) as file_key, count(*)::integer as n
      from pcp_image_old_rows o where o.batch_id is not null group by 1, 2
    )
    update private.pcp_batch_image_refs_v1 r set pieces = r.pieces - gone.n
      from gone where r.batch_id = gone.batch_id and r.file_key = gone.file_key;
    delete from private.pcp_batch_image_refs_v1 where pieces <= 0;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into private.pcp_batch_image_refs_v1 as r (batch_id, file_key, pieces)
    select s.batch_id, s.file_key, count(*)::integer
      from (select n.batch_id, private.pcp_row_image_key_v1(n.raw_cells, n.normalized_payload) as file_key
              from pcp_image_new_rows n where n.batch_id is not null) s
     where s.file_key <> ''
     group by 1, 2
    on conflict (batch_id, file_key) do update set pieces = r.pieces + excluded.pieces;
  end if;
  return null;
end $$;
revoke all on function private.pcp_batch_image_refs_sync_v1() from public, anon, authenticated;

-- Bloqueia escritas concorrentes enquanto preenche e liga os gatilhos.
lock table public.pcp_import_rows in share row exclusive mode;

drop trigger if exists pcp_batch_image_refs_insert_v1 on public.pcp_import_rows;
drop trigger if exists pcp_batch_image_refs_update_v1 on public.pcp_import_rows;
drop trigger if exists pcp_batch_image_refs_delete_v1 on public.pcp_import_rows;
create trigger pcp_batch_image_refs_insert_v1 after insert on public.pcp_import_rows
  referencing new table as pcp_image_new_rows for each statement execute function private.pcp_batch_image_refs_sync_v1();
create trigger pcp_batch_image_refs_update_v1 after update on public.pcp_import_rows
  referencing old table as pcp_image_old_rows new table as pcp_image_new_rows for each statement execute function private.pcp_batch_image_refs_sync_v1();
create trigger pcp_batch_image_refs_delete_v1 after delete on public.pcp_import_rows
  referencing old table as pcp_image_old_rows for each statement execute function private.pcp_batch_image_refs_sync_v1();

truncate private.pcp_batch_image_refs_v1;
insert into private.pcp_batch_image_refs_v1 (batch_id, file_key, pieces)
select batch_id, file_key, count(*)::integer
  from (select batch_id, private.pcp_row_image_key_v1(raw_cells, normalized_payload) as file_key
          from public.pcp_import_rows where batch_id is not null) s
 where file_key <> ''
 group by 1, 2;

-- Leitura só dos lotes que a função chamadora já confirmou como visíveis ao usuário.
create or replace function private.pcp_batch_image_refs_for_v1(p_batch_ids uuid[])
returns table(batch_id uuid, file_key text, pieces bigint)
language sql stable security definer set search_path to 'pg_catalog' as $$
  select r.batch_id, r.file_key, r.pieces::bigint from private.pcp_batch_image_refs_v1 r where r.batch_id = any(p_batch_ids)
$$;
revoke all on function private.pcp_batch_image_refs_for_v1(uuid[]) from public, anon;
grant execute on function private.pcp_batch_image_refs_for_v1(uuid[]) to authenticated;

create or replace function private.pcp_history_image_status_compute_v1(p_batch_ids uuid[])
 returns table(batch_id uuid, referenced_images bigint, matched_images bigint, saved_images bigint, missing_images bigint, referenced_pieces bigint, pieces_with_images bigint, total_bytes bigint, last_uploaded_at timestamp with time zone)
 language plpgsql
 stable
 set search_path to ''
as $function$
begin
 if auth.uid() is null or not coalesce(public.has_permission('view_pcp') or public.has_permission('manage_pcp')
   or public.get_my_role() in ('admin','manager'),false) then
   raise exception 'Sem permissão para consultar o histórico do PCP.' using errcode='42501';
 end if;
 if p_batch_ids is null or cardinality(p_batch_ids)>100 or array_position(p_batch_ids,null) is not null then
   raise exception 'Selecione até 100 importações válidas.' using errcode='22023';
 end if;
 return query
 with visible_batches as materialized (
   select b.id from sector_workspace.promob_import_batches b where b.id=any(p_batch_ids)
 ), refs as materialized (
   select r.batch_id,r.file_key,r.pieces from private.pcp_batch_image_refs_for_v1(array(select v.id from visible_batches v)) r
 ), images as materialized (
   select i.batch_id,i.file_key,i.byte_size,i.created_at from public.pcp_piece_images i join visible_batches b on b.id=i.batch_id
 ), reference_totals as (
   select r.batch_id,count(*) expected,sum(r.pieces)::bigint pieces from refs r group by r.batch_id
 ), image_totals as (
   select i.batch_id,count(*) saved,sum(i.byte_size)::bigint bytes,max(i.created_at) latest from images i group by i.batch_id
 ), matched_totals as (
   select r.batch_id,count(*) matched,sum(r.pieces)::bigint pieces from refs r join images i using(batch_id,file_key) group by r.batch_id
 )
 select b.id,coalesce(r.expected,0),coalesce(m.matched,0),coalesce(i.saved,0),
   coalesce(r.expected,0)-coalesce(m.matched,0),coalesce(r.pieces,0),coalesce(m.pieces,0),coalesce(i.bytes,0),i.latest
 from visible_batches b left join reference_totals r on r.batch_id=b.id
 left join image_totals i on i.batch_id=b.id left join matched_totals m on m.batch_id=b.id;
end $function$;
revoke all on function private.pcp_history_image_status_compute_v1(uuid[]) from public, anon;
grant execute on function private.pcp_history_image_status_compute_v1(uuid[]) to authenticated;
