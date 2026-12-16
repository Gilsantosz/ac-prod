import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = (pasta, nome) => readFileSync(`supabase/${pasta}/${nome}.sql`, 'utf8');
const PECA = '20261216040000_collection_piece_lot_scope_current_v1';
const REPOSICAO = '20261216041500_replacement_orders_read_scope_once_v1';

describe('caminho rápido da peça', () => {
  const ida = sql('migrations', PECA);

  it('usa a regra de lotes atual, limitada aos lotes das peças pedidas, em vez de uma cópia', () => {
    expect(ida).toContain('private.current_profile_readable_lot_ids_among_v1(ARRAY(SELECT c.id FROM candidate_lots c))');
    // Cada fonte da regra tem de ficar presa aos lotes pedidos; sem isso volta a ler a fábrica inteira.
    for (const fonte of ['item', 'route', 'reading', 'event']) expect(ida).toContain(`AND ${fonte}.lot_id=ANY(p_lots)'`);
    expect(ida).toContain('FROM sector_workspace.production_lots WHERE id=ANY(p_lots))');
  });

  it('não abre a regra interna para usuários e recusa contrato com mudança não revisada', () => {
    expect(ida).toContain('REVOKE ALL ON FUNCTION private.current_profile_readable_lot_ids_among_v1(uuid[]) FROM PUBLIC,anon,authenticated,service_role');
    expect(ida).not.toMatch(/\bGRANT\b/);
    expect(ida).toContain("drift<>'public.current_profile_readable_order_ids()' THEN RAISE EXCEPTION");
    expect(ida).toContain('PIECE_SCOPE_CONTRACT_STILL_INVALID');
    // A ordem em que o banco guarda as permissões não é mudança de acesso; o conjunto é.
    expect(ida).toContain('SELECT array_agg(a::text ORDER BY a::text) FROM unnest(p.proacl) a');
  });
});

describe('leitura das reposições', () => {
  const ida = sql('migrations', REPOSICAO), volta = sql('rollbacks', REPOSICAO);

  it('pergunta cada permissão uma vez e usa a posse indexada, sem conferir linha por linha', () => {
    for (const p of ['view_replacements', 'manage_replacements', 'approve_replacements', 'view_quality', 'manage_quality']) {
      expect(ida).toContain(`(SELECT public.has_permission('${p}'))`);
    }
    expect(ida.slice(ida.indexOf('ALTER POLICY'))).not.toContain('ws_matches_in_sector');
    expect(ida).toContain("a.relation_name='replacement_orders' AND a.resource_id=replacement_orders.id::text");
  });

  it('mantém a conferência de célula e só troca as duas políticas de leitura', () => {
    expect(ida).toContain('origin_cell_name IS NULL OR public.profile_can_access_cell(origin_cell_name)');
    expect(ida.match(/ALTER POLICY (\w+)/g)).toEqual(['ALTER POLICY sector_read_boundary', 'ALTER POLICY replacement_orders_scoped_select']);
    expect(ida).not.toMatch(/\b(GRANT|REVOKE|DISABLE ROW LEVEL SECURITY|DROP POLICY)\b/);
  });

  it('só aceita a versão conhecida e tem reversão exata', () => {
    for (const impressao of ['d74701ae63c475982d84f2661b6a4f4a', 'db58d2151b996129d055afd26e5965ad']) {
      expect(ida).toContain(impressao);
      expect(volta).toContain(impressao);
    }
  });
});
