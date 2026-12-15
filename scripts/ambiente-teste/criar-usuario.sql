-- Cria (ou redefine a senha de) um administrador SÓ do ambiente de teste.
-- psql ... -v email=... -v nome=... -v hash='<bcrypt>' -f scripts/ambiente-teste/criar-usuario.sql
-- A senha nunca entra aqui: só o hash bcrypt, gerado no computador de quem executa.
\set ON_ERROR_STOP on
begin;
select set_config('teste.email', lower(:'email'), true), set_config('teste.nome', :'nome', true), set_config('teste.hash', :'hash', true) \g /dev/null
do $$
declare v_email text := current_setting('teste.email'); v_id uuid;
begin
  if to_regnamespace('capacity_archive_public_20261012') is null and to_regnamespace('capacity_archive_public_20261215') is null then
    raise exception 'Este não é o banco de teste; nada foi criado.';
  end if;
  select id into v_id from auth.users where email = v_email;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, current_setting('teste.hash'), now(),
      '{"provider":"email","providers":["email"]}', jsonb_build_object('name', current_setting('teste.nome')), now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text, 'email', jsonb_build_object('sub', v_id, 'email', v_email, 'email_verified', true), now(), now());
  else
    update auth.users set encrypted_password = current_setting('teste.hash'), updated_at = now() where id = v_id;
  end if;
  update public.profiles set name = current_setting('teste.nome'), role = 'admin', active = true,
    default_sector_id = (select id from public.sectors where name = 'LSM') where id = v_id;
  insert into public.sector_profiles (sector_id, profile_id) select s.id, v_id from public.sectors s
    where not exists (select 1 from public.sector_profiles p where p.sector_id = s.id and p.profile_id = v_id);
end $$;
select p.email, p.role, p.active, (select count(*) from public.sector_profiles s where s.profile_id = p.id) as setores from public.profiles p where p.email = current_setting('teste.email');
commit;
