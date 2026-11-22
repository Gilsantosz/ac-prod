-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728144728 / nome hot_retention_90_days. Registro histórico: NÃO reaplicar.

-- Keep 90 days of detailed production data in the hot database. Historical
-- detail remains available from the verified archive for 36 months.

do $$
declare
  v_signature regprocedure;
  v_definition text;
begin
  foreach v_signature in array array[
    'public.enqueue_production_archive_jobs(integer)'::regprocedure,
    'public.archive_production_lot_payload(uuid)'::regprocedure,
    'public.purge_archived_production_lot_detail(uuid)'::regprocedure
  ]
  loop
    select pg_get_functiondef(v_signature)
    into v_definition;

    v_definition := replace(
      v_definition,
      'interval ''60 days''',
      'interval ''90 days'''
    );

    execute v_definition;
  end loop;

  select pg_get_functiondef(
    'public.get_acprod_capacity_health()'::regprocedure
  )
  into v_definition;

  v_definition := replace(
    v_definition,
    '''hot_detail_days'', 60',
    '''hot_detail_days'', 90'
  );

  execute v_definition;
end;
$$;
