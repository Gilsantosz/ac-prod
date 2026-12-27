import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = path => readFileSync(path, 'utf8');
const name = '20261217150000_replacement_station_live_notices_v1.sql';
const migration = read(`supabase/migrations/${name}`);
const rollback = read(`supabase/rollbacks/${name}`);
const proof = read('tests/workspace-scope/replacement-station-live-notices.sql');
const service = read('src/lib/replacementService.js');
const BEFORE = '4e60239477eabbe799068a0c68dd1293';
const AFTER = '04e705ee76375986ace4132d46bfbacc';

describe('avisos ao vivo do Posto de Reposição', () => {
  it('aceita a sessão aberta no posto, com as mesmas exigências da leitura', () => {
    for (const rule of [
      's.auth_user_id=auth.uid()', "p_topic='replacement:cell:'||s.cell_id::text", 's.ended_at IS NULL', 's.revoked_at IS NULL',
      's.expires_at>clock_timestamp()', 'o.replacement_enabled IS TRUE', 'o.active IS TRUE', 'a.active IS TRUE',
      'private.sector_can_read_cell(c.name)', 'private.sector_can_read_operator(o.id)',
    ]) expect(migration).toContain(rule);
  });

  it('não expõe a função interna a quem não entrou no sistema', () => {
    expect(migration).toContain('REVOKE ALL ON FUNCTION private.can_hear_replacement_cell_v1(text) FROM PUBLIC,anon;');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION private.can_hear_replacement_cell_v1(text) TO authenticated;');
  });

  it('só acrescenta à regra anterior e recusa uma versão desconhecida', () => {
    expect(migration).toContain('USING ((%s) OR (');
    for (const text of [BEFORE, AFTER]) {
      expect(migration).toContain(text);
      expect(rollback).toContain(text);
    }
    expect(rollback).toContain('DROP FUNCTION private.can_hear_replacement_cell_v1(text);');
  });

  it('usa o mesmo nome de canal da tela', () => {
    expect(service).toContain('`replacement:cell:${cellId}`');
  });

  it('tem prova de quem recebe e de quem não recebe', () => {
    for (const item of ['sessão encerrada', 'sessão revogada', 'sessão vencida', 'canal de outra célula', 'conta sem acesso ao setor']) {
      expect(proof).toContain(item);
    }
    expect(proof.trimEnd().endsWith('ROLLBACK;')).toBe(true);
  });
});
