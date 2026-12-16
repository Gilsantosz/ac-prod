import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const sql = (pasta, nome) => readFileSync(`supabase/${pasta}/${nome}.sql`, 'utf8');
const KPIS = '20261215170000_operator_shift_kpis_cell_scope_once_v1';
const EQUIPES = '20261215173000_collection_event_teams_single_lookup_v1';
const md5 = texto => [...new Set(texto.match(/'[0-9a-f]{32}'/g))].sort();

describe('custo das consultas pedidas a cada peça lida', () => {
  it('confere a permissão da célula uma vez por célula, não a cada leitura do turno', () => {
    const migracao = sql('migrations', KPIS);
    expect(migracao).toContain("new_filter constant text:='(v_all_cells OR event.cell_name = ANY(v_cells))'");
    // Sem o OFFSET 0 o banco empurra a conferência para dentro do DISTINCT e volta a fazê-la linha por linha.
    expect(migracao).toMatch(/SELECT DISTINCT event\.cell_name[\s\S]*?OFFSET 0\) scope\\n\s+WHERE private\.sector_can_read_cell\(scope\.cell_name\)/);
    expect(migracao).toContain('public.get_operator_shift_kpis_v2(text,timestamptz)');
    expect(migracao).toContain('public.get_operator_shift_kpis_v2(uuid,timestamptz)');
  });

  it('busca as equipes do histórico uma vez só, sem deixar de exigir usuário e limite de 100', () => {
    const depois = sql('migrations', EQUIPES).match(/\$after\$([\s\S]*?)\$after\$/)[1];
    expect(depois.match(/sector_workspace\.collection_work_teams/g)).toHaveLength(1);
    expect(depois).toContain('team AS MATERIALIZED');
    expect(depois).toContain('auth.uid() IS NOT NULL');
    expect(depois).toContain('p_event_ids[1:100]');
    expect(depois).toContain('cardinality(p_event_ids)<=100');
  });

  it.each([KPIS, EQUIPES])('%s só troca a versão conhecida e tem reversão exata', nome => {
    const ida = sql('migrations', nome), volta = sql('rollbacks', nome);
    expect(md5(ida)).toEqual(md5(volta));
    for (const texto of [ida, volta]) {
      expect(texto).toMatch(/_DRIFT/);
      expect(texto).toMatch(/_POSTFLIGHT/);
      expect(texto).toContain("SET LOCAL lock_timeout='3s'");
      expect(texto).not.toMatch(/\b(GRANT|REVOKE|SECURITY DEFINER)\b/);
    }
    expect(createHash('md5').update(ida).digest('hex')).not.toBe(createHash('md5').update(volta).digest('hex'));
  });
});
