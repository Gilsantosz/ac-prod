create role authenticated;
create role anon;
create table public.alert_logs(id uuid default gen_random_uuid() primary key, cell text, severity text, resolved boolean, metadata jsonb, signature text, message text,triggered_at timestamptz, created_at timestamptz default now());
alter table public.alert_logs enable row level security;
grant select on public.alert_logs to authenticated;
create policy test_scope on public.alert_logs to authenticated using(cell='Corte');
insert into public.alert_logs(cell,severity,resolved,metadata,signature,message,triggered_at)
select case when g%2=0 then 'Corte' else 'Bordo' end,'critical',false,'{"type":"stuck_pieces_group","piece_count":2,"customer_name":"Cliente sintético"}','stuck_pieces_group:test','Teste sintético',now() from generate_series(1,22000) g;
