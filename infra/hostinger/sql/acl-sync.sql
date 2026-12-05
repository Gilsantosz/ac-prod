-- ACLs dos objetos e privilégios padrão do papel postgres nos schemas do app: deixa o DESTINO igual à ORIGEM.
-- Rodado por `leoflow migrate acl-sync [check]` DEPOIS do restore, na mesma sessão que carregou lf_acl com a lista da origem:
--   k='r' relação (tabela, view, matview, sequência, tabela externa), k='f' função/procedimento, k='d' privilégio padrão
--   o = identidade (schema.nome; função com os tipos dos argumentos; para k='d' o schema), ow = dono (k='d': tipo r/S/f/T),
--   acl = ACL da origem em texto (NULL = padrão do Postgres).
-- Por quê: o pg_restore só SOMA grants por cima dos privilégios padrão do destino, e o init do Supabase dá anon/authenticated/
-- service_role em tudo que o postgres cria no public. No ensaio de 05/12 as 447 funções e as 155 tabelas do public saíram
-- com acesso para anon (na origem: 35 funções e 1 tabela).
-- Compara conjuntos (quem, privilégio, grant option), ignorando o dono (da origem e do destino) e o grantor.
-- lf.apply = 'apply' corrige; 'check' só conta e falha se houver diferença.
create function pg_temp.lf_set(a aclitem[], ex oid[]) returns text[] language sql immutable as $$
  select coalesce(array_agg(x order by x), '{}') from (
    select format('%s:%s:%s', e.grantee, e.privilege_type, e.is_grantable) x from aclexplode(a) e where e.grantee <> all(ex)) q
$$;
create function pg_temp.lf_who(g oid) returns text language sql immutable as $$
  select case when g = 0 then 'public' else quote_ident(pg_get_userbyid(g)) end
$$;
do $$
declare
  r record; e record; own oid; sown oid; kw text; ch "char"; d aclitem[]; s aclitem[]; fix int := 0; dfix int := 0; miss int := 0;
  pg oid := 'postgres'::regrole;
  ap boolean := current_setting('lf.apply') = 'apply';
  sch text[] := string_to_array(current_setting('lf.sch'), ',');
begin
  -- 1) privilégios padrão do postgres por schema do app (o que o postgres criar DEPOIS da virada)
  for r in select ns.nspname s, t.t, dd.defaclacl da, (select l.acl::aclitem[] from lf_acl l where l.k = 'd' and l.o = ns.nspname and l.ow = t.t) sa
             from pg_namespace ns cross join unnest(array['r','S','f','T']) t(t)
             left join pg_default_acl dd on dd.defaclrole = pg and dd.defaclnamespace = ns.oid and dd.defaclobjtype = t.t::"char"
            where ns.nspname = any(sch) loop
    continue when pg_temp.lf_set(r.da, array[pg]) = pg_temp.lf_set(r.sa, array[pg]);
    dfix := dfix + 1;
    continue when not ap;
    kw := case r.t when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' else 'types' end;
    for e in select distinct x.grantee from aclexplode(r.da) x where x.grantee <> pg loop
      execute format('alter default privileges for role postgres in schema %I revoke all on %s from %s', r.s, kw, pg_temp.lf_who(e.grantee));
    end loop;
    for e in select x.grantee, x.privilege_type p, x.is_grantable g from aclexplode(r.sa) x where x.grantee <> pg loop
      execute format('alter default privileges for role postgres in schema %I grant %s on %s to %s%s', r.s, e.p, kw,
                     pg_temp.lf_who(e.grantee), case when e.g then ' with grant option' else '' end);
    end loop;
  end loop;
  -- 2) ACL de cada objeto
  for r in select * from lf_acl where k in ('r', 'f') loop
    own := null;
    if r.k = 'f' then
      select p.proacl, p.proowner, case p.prokind when 'p' then 'procedure' else 'function' end, 'f'
        into d, own, kw, ch from pg_proc p where p.oid = to_regprocedure(r.o);
    else
      select c.relacl, c.relowner, case c.relkind when 'S' then 'sequence' else 'table' end, case c.relkind when 'S' then 's' else 'r' end
        into d, own, kw, ch from pg_class c where c.oid = to_regclass(r.o);
    end if;
    if own is null then miss := miss + 1; raise notice 'acl: % não encontrado no destino', r.o; continue; end if;
    sown := coalesce(to_regrole(r.ow)::oid, own);
    begin
      s := coalesce(r.acl::aclitem[], acldefault(ch, sown));
    exception when others then
      raise notice 'acl: % ignorado (%)', r.o, sqlerrm; continue;
    end;
    d := coalesce(d, acldefault(ch, own));
    continue when pg_temp.lf_set(s, array[own, sown]) = pg_temp.lf_set(d, array[own, sown]);
    fix := fix + 1;
    continue when not ap;
    for e in select distinct x.grantee from aclexplode(d) x where x.grantee <> all(array[own, sown]) loop
      execute format('revoke all on %s %s from %s', kw, r.o, pg_temp.lf_who(e.grantee));
    end loop;
    for e in select x.grantee, x.privilege_type p, x.is_grantable g from aclexplode(s) x where x.grantee <> all(array[own, sown]) loop
      execute format('grant %s on %s %s to %s%s', e.p, kw, r.o, pg_temp.lf_who(e.grantee), case when e.g then ' with grant option' else '' end);
    end loop;
  end loop;
  if not ap and fix + dfix + miss > 0 then
    raise exception 'acl: % objeto(s) e % privilégio(s) padrão DIFERENTES da origem; % não encontrado(s) (rode: leoflow migrate acl-sync)', fix, dfix, miss;
  end if;
  raise notice 'acl: % objeto(s) e % privilégio(s) padrão %; % não encontrado(s)', fix, dfix, case when ap then 'corrigidos para ficar iguais à origem' else 'diferentes (0 = igual)' end, miss;
end $$;
