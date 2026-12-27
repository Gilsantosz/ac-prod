-- Descoberta automática do Copilot: tabelas, visões e funções que o usuário
-- atual pode ler aparecem sozinhas, sem editar o Worker. Só lê o catálogo do
-- Postgres; não concede acesso novo (RLS e permissões continuam valendo).
create or replace function public.copilot_discover_v1(
  p_terms text default '',
  p_name text default '',
  p_limit integer default 12
) returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $function$
with params as (
  select
    '(pass|senha|(^|_)pin($|_)|secret|token|credential|hash|api_?key|email|phone|telefone|whatsapp|cpf|chat_id|webhook|cookie|(^|_)otp($|_)|auth_user_id)'::text as hidden_column,
    '(secret|token|credential|email|telegram|webhook|session|vault|recipient|report_contacts|provider_config|integration)'::text as hidden_relation,
    '(password|senha|(^|_)pin($|_)|secret|token|credential|login|logout|auth|session|webhook|api_?key|vault|email|telegram|recipient)'::text as hidden_function,
    '^(_|trg_|create|update|delete|insert|upsert|set|save|register|record|apply|approve|reject|cancel|release|close|finalize|enqueue|dequeue|process|claim|requeue|retry|reset|archive|purge|cleanup|import|ingest|assign|remove|add|mark|start|stop|finish|complete|send|run|sync|refresh|rebuild|recalculate|backfill|reconcile|move|merge|reopen|acknowledge|resolve|revoke|grant|enable|disable|lock|unlock|heartbeat)(_|$)'::text as write_function,
    array(select distinct t from regexp_split_to_table(lower(coalesce(left(p_terms, 200), '')), '[^a-z0-9_]+') t where length(t) >= 3 limit 12) as terms,
    lower(btrim(coalesce(p_name, ''))) as name,
    least(greatest(coalesce(p_limit, 12), 1), 30) as max_items
),
relations as (
  select c.relname::text as name,
    case when c.relkind in ('v', 'm') then 'visao' else 'tabela' end as kind,
    coalesce(obj_description(c.oid, 'pg_class'), '') as description,
    (select jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod)) order by a.attnum)
       from pg_attribute a
      where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        and a.attname !~* params.hidden_column
        and has_column_privilege(c.oid, a.attnum, 'select')) as columns
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join params
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm')
    and not c.relispartition
    and has_any_column_privilege(c.oid, 'select')
    -- Só o que respeita o RLS de quem pergunta.
    and (c.relkind in ('r', 'p') and c.relrowsecurity
      or c.relkind = 'v' and coalesce(c.reloptions::text, '') ~* 'security_invoker=(true|on|1)')
    and c.relname !~* params.hidden_relation
    and (params.name = '' or c.relname = params.name)
),
functions as (
  select p.proname::text as name,
    coalesce(obj_description(p.oid, 'pg_proc'), '') as description,
    coalesce((select jsonb_agg(jsonb_build_object(
        'name', p.proargnames[i],
        'type', format_type((coalesce(p.proallargtypes, p.proargtypes::oid[]))[(case when p.proallargtypes is null then i - 1 else i end)], null),
        'required', i <= p.pronargs - p.pronargdefaults) order by i)
      from generate_series(1, p.pronargs) i
     where p.proargmodes is null or p.proargmodes[i] in ('i', 'b', 'v')), '[]'::jsonb) as args,
    pg_get_function_result(p.oid) as returns
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join params
  where n.nspname = 'public'
    and p.prokind = 'f'
    and has_function_privilege(p.oid, 'execute')
    and p.prorettype not in ('pg_catalog.trigger'::regtype, 'pg_catalog.event_trigger'::regtype)
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
    and p.proname !~* params.hidden_function
    and p.proname !~* params.write_function
    and p.proname <> 'copilot_discover_v1'
    -- PostgREST só chama por GET funções com todos os parâmetros nomeados.
    and (p.pronargs = 0 or p.proargnames is not null and array_position(p.proargnames[1:p.pronargs], '') is null)
    and (params.name = '' or p.proname = params.name)
),
ranked as (
  select item.*, coalesce((select sum(
        case when item.name like '%' || t || '%' then 3 else 0 end
      + case when item.description ilike '%' || t || '%' then 2 else 0 end
      + case when item.detail ilike '%' || t || '%' then 1 else 0 end)
      from unnest(params.terms) t), 0) as score
  from (
    select 'relation' as type, name, description, coalesce(columns::text, '') as detail,
      jsonb_build_object('name', name, 'kind', kind, 'description', description, 'columns', coalesce(columns, '[]'::jsonb)) as body
    from relations where columns is not null
    union all
    select 'function', name, description, args::text || ' ' || returns,
      jsonb_build_object('name', name, 'description', description, 'args', args, 'returns', left(returns, 600))
    from functions
  ) item cross join params
),
chosen as (
  select r.type, r.body, r.score, r.name,
    row_number() over (partition by r.type order by r.score desc, length(r.name), r.name) as position,
    count(*) over (partition by r.type) as matches
  from ranked r cross join params
  where params.name <> '' or cardinality(params.terms) = 0 or r.score > 0
)
select jsonb_build_object(
  'relations', coalesce(jsonb_agg(c.body order by c.position) filter (where c.type = 'relation'), '[]'::jsonb),
  'functions', coalesce(jsonb_agg(c.body order by c.position) filter (where c.type = 'function'), '[]'::jsonb),
  'relations_found', coalesce(max(c.matches) filter (where c.type = 'relation'), 0),
  'functions_found', coalesce(max(c.matches) filter (where c.type = 'function'), 0))
from chosen c cross join params
where c.position <= params.max_items;
$function$;

revoke all on function public.copilot_discover_v1(text, text, integer) from public, anon;
grant execute on function public.copilot_discover_v1(text, text, integer) to authenticated, service_role;
comment on function public.copilot_discover_v1(text, text, integer) is
  'Copilot: lista tabelas, visões e funções de leitura disponíveis ao usuário atual, filtradas por termos ou nome. Sem dados de acesso.';

notify pgrst, 'reload schema';
