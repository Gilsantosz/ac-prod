import { describe, expect, it } from 'vitest';
import { stationFailureMessage, stationText, STATION_RETRY_MESSAGE } from './replacementStationText';

describe('textos do Posto de Reposição', () => {
  it('acentua as mensagens que o banco devolve', () => {
    expect(stationText('Corte concluida. Peca liberada para Borda.')).toBe('Corte concluída. Peça liberada para Borda.');
    expect(stationText('Etapa anterior pendente. A proxima baixa obrigatoria e Corte.')).toBe('Etapa anterior pendente. A próxima baixa obrigatória é Corte.');
    expect(stationText('Maquina inativa ou nao habilitada para reposicao.')).toBe('Máquina inativa ou não habilitada para reposição.');
    expect(stationText('Reposicao ja concluida.')).toBe('Reposição já concluída.');
  });

  it('não mexe em texto já correto nem em códigos', () => {
    expect(stationText('Borda concluída. Reposição finalizada com rastreabilidade.')).toBe('Borda concluída. Reposição finalizada com rastreabilidade.');
    expect(stationText('REP-20261220-5997')).toBe('REP-20261220-5997');
    expect(stationText(null)).toBe('');
  });

  it('troca o erro técnico de tempo-limite por um aviso que o operador entende', () => {
    expect(stationFailureMessage(new Error('canceling statement due to statement timeout'))).toBe(STATION_RETRY_MESSAGE);
    expect(stationFailureMessage(new Error('Failed to fetch'))).toBe(STATION_RETRY_MESSAGE);
    expect(stationFailureMessage(new Error('Sessao operacional expirada. Realize novo login.'))).toBe('Sessão operacional expirada. Realize novo login.');
    expect(stationFailureMessage({})).toMatch(/continua na fila/);
  });
});
