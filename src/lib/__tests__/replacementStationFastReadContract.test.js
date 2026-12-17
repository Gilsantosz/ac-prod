import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = (pasta, nome) => readFileSync(`supabase/${pasta}/${nome}.sql`, 'utf8');
const impressoes = (texto) => [...new Set(texto.match(/'[0-9a-f]{32}'/g))].sort();

describe('leitura no Posto de Reposição', () => {
  const nome = '20261217140000_replacement_station_fast_read_v1';
  const ida = sql('migrations', nome);
  const volta = sql('rollbacks', nome);
  // Só o texto novo de cada função: o antigo aparece entre $f$ e o novo entre $t$.
  const novo = [...ida.matchAll(/\$t\$([\s\S]*?)\$t\$/g)].map((trecho) => trecho[1]).join('\n');

  it('acha o código pelos índices, sem comparar com todas as peças da fábrica', () => {
    for (const coluna of ['piece_uid', 'traceability_code', 'piece_code']) {
      expect(novo).toContain(`select piece.id from public.production_pieces piece where piece.${coluna} = v_code`);
    }
    expect(novo).not.toMatch(/piece\.id::text = v_code/);
    expect(ida).toContain('ON public.replacement_orders(replacement_barcode)');
    expect(ida).toContain('ON public.replacement_orders(replacement_code)');
  });

  it('quem decide o acesso à ordem e à peça continua sendo a regra de setor, conferida ponto a ponto', () => {
    expect(novo).toContain('from sector_workspace.replacement_orders replacement');
    expect(novo).toContain('from sector_workspace.production_pieces piece where piece.id = replacement.replacement_piece_id offset 0');
    expect(novo).toContain('from sector_workspace.production_pieces original_piece where original_piece.id = replacement.original_piece_id offset 0');
  });

  it('adia só o progresso do lote geral, só na baixa do posto, e nenhum pedido se perde', () => {
    expect(novo).toContain("set_config('acprod.replacement_station_read', 'on', true)");
    // O trabalho adiado para o fechamento da gravação também é do posto: a marca não pode ser desligada antes.
    expect(novo).not.toContain("'acprod.replacement_station_read', 'off'");
    expect(novo).toContain('OLD.pcp_import_batch_id IS NOT DISTINCT FROM NEW.pcp_import_batch_id');
    expect(novo).toContain('delete from private.collection_batch_refresh_requests_v1 where batch_id = v_target');
    expect(novo).toContain('exists (select 1 from private.collection_batch_refresh_requests_v1)');
    expect(ida).toContain("job_cadence_wake_trigger_v1('refresh-stale-collection-snapshots-v1')");
    expect(volta.indexOf('INSERT INTO private.collection_batch_refresh_pending_v1'))
      .toBeLessThan(volta.indexOf('DROP TABLE private.collection_batch_refresh_requests_v1'));
    expect(volta).toContain('INSERT INTO private.collection_batch_refresh_pending_v1');
  });

  it('confere o fechamento do lote na hora só quando a peça termina a rota; nas outras etapas, a tarefa confere', () => {
    expect(novo).toContain("if current_setting('acprod.replacement_station_read', true) = 'on' and not v_is_complete then return; end if;");
    expect(novo).toContain('if v_station then perform public.reconcile_general_lot_completion(v_target); end if;');
    expect(novo.indexOf('perform public.refresh_pcp_batch_progress(v_target)')).toBeLessThan(novo.indexOf('if v_station then'));
  });

  it('não abre a fila interna para usuários e não muda permissões', () => {
    expect(ida).toContain('REVOKE ALL ON private.collection_batch_refresh_requests_v1 FROM PUBLIC,anon,authenticated,service_role');
    expect(ida).toContain('ALTER TABLE private.collection_batch_refresh_requests_v1 ENABLE ROW LEVEL SECURITY');
    expect(ida).not.toMatch(/\bGRANT\b|DISABLE ROW LEVEL SECURITY|DROP POLICY|ALTER POLICY/);
  });

  it('só aceita as versões conhecidas e tem reversão exata', () => {
    expect(impressoes(ida)).toHaveLength(12);
    expect(impressoes(volta)).toEqual(impressoes(ida));
  });
});

describe('painel da coleta sem lote ativo', () => {
  const nome = '20261217141000_collection_panel_without_lot_v1';
  const ida = sql('migrations', nome);
  const volta = sql('rollbacks', nome);

  it('não soma a fábrica inteira: sem lote, os indicadores ficam em branco, não zerados', () => {
    expect(ida).toContain('IF v_target_lot_id IS NULL AND v_target_batch_id IS NULL THEN');
    expect(ida).toContain('v_expected := NULL; v_approved := NULL; v_rejected := NULL;');
    expect(ida).toContain('v_pending := NULL; v_rework := NULL; v_replacement := NULL;');
  });

  it('vale para administrador e para os demais perfis, com reversão exata', () => {
    expect(ida.match(/v_context\.active_pcp_import_batch_id IS NULL AND v_context\.active_lot_id IS NULL/g)).toHaveLength(2);
    expect(ida).not.toMatch(/\b(GRANT|REVOKE|DROP POLICY|ALTER POLICY)\b/);
    expect(impressoes(ida)).toHaveLength(4);
    expect(impressoes(volta)).toEqual(impressoes(ida));
  });
});
