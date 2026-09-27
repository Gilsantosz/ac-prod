import { describe, expect, it } from 'vitest';
import {
  formatPieceMeasure,
  getPieceCustomerLabel,
  getPieceOrderLabel,
  getPieceTraceabilityCode,
} from './OperationalAlertsPanel';

describe('OperationalAlertsPanel helpers', () => {
  it('prioriza o código de rastreabilidade físico de 8 dígitos', () => {
    expect(getPieceTraceabilityCode({
      piece_uid: 'PECA-INTERNA-1',
      traceability_code: '09907624',
    })).toBe('09907624');
  });

  it('formata medida industrial com largura, espessura e comprimento', () => {
    expect(formatPieceMeasure({
      width: 450,
      thickness: 15,
      length: 720,
    })).toBe('450 x 15 x 720 mm');
  });

  it('resolve pedido e cliente a partir das relações carregadas no detalhe da retenção', () => {
    const piece = {
      production_orders: {
        order_number: 'PED-143332',
        customer_trade_name: 'MARINA MARIA PASETTI DE SOUZA CATANZARO',
      },
    };

    expect(getPieceOrderLabel(piece, null)).toBe('PED-143332');
    expect(getPieceCustomerLabel(piece, null, null)).toBe('MARINA MARIA PASETTI DE SOUZA CATANZARO');
  });
});
