import { describe, expect, it } from 'vitest';
import { savedMessage } from './PeopleRecordEditor';
describe('aviso depois de salvar em Pessoas', () => {
  it('ausência diz de quem e de quando, mesmo fora do período filtrado', () => {
    expect(savedMessage('absence', { name: 'Ana Prado', payload: { starts_at: '2026-12-28T10:00:00Z', ends_at: '2026-12-28T18:00:00Z' } })).toBe('Ausência registrada: Ana Prado, 28/12/2026.');
    expect(savedMessage('absence', { name: 'Ana Prado', editing: true, payload: { starts_at: '2026-12-28T10:00:00Z', ends_at: '2026-12-30T18:00:00Z' } })).toBe('Ausência atualizada: Ana Prado, 28/12/2026 a 30/12/2026.');
  });
  it('os outros cadastros confirmam o que foi salvo', () => {
    expect(savedMessage('employer', { name: 'Unidade Sul' })).toBe('Empregador / estabelecimento · Unidade Sul: cadastro salvo.');
    expect(savedMessage('schedule', { bulk: 4 })).toBe('Jornada individual: 4 registros salvos.');
  });
});
