create schema auth;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
create table public.quality_nonconformities(id uuid primary key,status text,notes text,closed_at timestamptz,closed_by uuid);
create table public.quality_actions(id uuid primary key default gen_random_uuid(),nonconformity_id uuid references public.quality_nonconformities,what text,who_owner_name text,when_deadline timestamptz,status text,result_notes text,efficacy_verified boolean,efficacy_verified_at timestamptz,efficacy_verified_by uuid);
insert into public.quality_nonconformities(id,status) values ('00000000-0000-0000-0000-000000000002','open');
