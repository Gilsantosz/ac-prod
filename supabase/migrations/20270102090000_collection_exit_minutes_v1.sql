-- Configurações > Acessos e sessões: por quantos minutos o operador continua
-- identificado depois de sair da Coleta para ver outra tela. 0 encerra na hora,
-- como era até aqui. O limite acompanha as 8 horas da sessão do operador.
begin;
set local lock_timeout = '4s';

alter table public.system_settings
  add column if not exists collection_exit_minutes integer not null default 30;
alter table public.system_settings
  drop constraint if exists system_settings_collection_exit_minutes_check;
alter table public.system_settings
  add constraint system_settings_collection_exit_minutes_check check (collection_exit_minutes between 0 and 480);

comment on column public.system_settings.collection_exit_minutes is
  'Minutes an identified operator may stay out of the collection page before a new login is required; 0 ends the operator session on exit.';

-- save_system_settings foi reescrita no banco pelo isolamento por setor (20261001171651):
-- lê perfis e células por sector_workspace. Só os três pontos do campo novo mudam aqui;
-- o restante da função, o dono e as permissões ficam como estão.
do $do$
declare
  v_target constant regprocedure := 'public.save_system_settings(jsonb,bigint)'::regprocedure;
  v_sql text := pg_get_functiondef(v_target);
  v_edit text[];
  v_edits constant text[][] := array[
    array[
      $old$where k.key <> all(array['default_timeout_minutes', 'warning_seconds', 'role_timeouts', 'cell_timeouts', 'sectors'])) then$old$,
      $new$where k.key <> all(array['default_timeout_minutes', 'warning_seconds', 'role_timeouts', 'cell_timeouts', 'sectors',
        'collection_exit_minutes'])) then$new$
    ],
    array[
      $old$  foreach v_key in array array['default_timeout_minutes', 'warning_seconds'] loop$old$,
      $new$  -- Opcional: telas abertas antes desta versão não enviam o campo, e o valor salvo fica como está.
  if p_settings ? 'collection_exit_minutes' then
    v_value := p_settings -> 'collection_exit_minutes';
    if jsonb_typeof(v_value) is distinct from 'number' then
      raise exception using errcode = '22023', message = 'O tempo fora da Coleta deve ser um número inteiro.';
    end if;
    v_number := v_value::text::numeric;
    if v_number <> trunc(v_number) or v_number not between 0 and 480 then
      raise exception using errcode = '22023', message = 'O tempo fora da Coleta deve estar entre 0 e 480 minutos.';
    end if;
  end if;

  foreach v_key in array array['default_timeout_minutes', 'warning_seconds'] loop$new$
    ],
    array[
      $old$    sectors = v_sectors,$old$,
      $new$    sectors = v_sectors,
    collection_exit_minutes = coalesce((p_settings ->> 'collection_exit_minutes')::numeric::integer, v_before.collection_exit_minutes),$new$
    ]
  ];
begin
  if position('collection_exit_minutes' in v_sql) > 0 then return; end if;
  foreach v_edit slice 1 in array v_edits loop
    if (length(v_sql) - length(replace(v_sql, v_edit[1], ''))) <> length(v_edit[1]) then
      raise exception 'save_system_settings diferente do esperado; nada foi alterado. Trecho: %', left(v_edit[1], 80);
    end if;
    v_sql := replace(v_sql, v_edit[1], v_edit[2]);
  end loop;
  execute v_sql;
end
$do$;

notify pgrst, 'reload schema';
commit;
