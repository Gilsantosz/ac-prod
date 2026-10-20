import { describe, expect, it } from 'vitest';
import { buildLotFlowAlertUrl, parseLotFlowAlertContext } from './mesAlertContext';

const clientLot = '10000000-0000-4000-8000-000000000001';
describe('contexto exato do Alerta de Fluxo', () => {
  it('preserva lote, pedido, identidade e retorno ao pedido aberto sem busca textual ampla', () => {
    const url = buildLotFlowAlertUrl({ generalLot: '0015921', batchId: 'batch-one', clientLot, order: '00146390 / A' });
    const scope = parseLotFlowAlertContext(url.split('?')[1]);
    expect(scope).toMatchObject({ clientLot, generalLot: '0015921', order: '00146390 / A' });
    const back = new URL(scope.backUrl, 'https://synthetic.example');
    expect(back.searchParams.get('clientLot')).toBe(clientLot);
    expect(back.searchParams.get('batchId')).toBe('batch-one');
  });
  it('a central normal continua global dentro das permissões; identidade inválida não amplia a consulta', () => {
    expect(parseLotFlowAlertContext('')).toBe(null);
    expect(parseLotFlowAlertContext('?clientLot=foreign.eq.anything')).toEqual({ invalid: true });
    expect(parseLotFlowAlertContext('?clientLot=&generalLot=15921&order=146390')).toEqual({ invalid: true });
    expect(parseLotFlowAlertContext('?generalLot=15921&order=146390')).toEqual({ invalid: true });
  });
});
