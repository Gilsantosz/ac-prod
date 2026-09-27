import { describe, expect, it } from 'vitest';
import {
  getAlertIssueTraceabilityCode,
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

  it('usa o código bruto da coleta quando a peça não foi cadastrada', () => {
    expect(getAlertIssueTraceabilityCode({
      kind: 'unregistered',
      source: { raw_value: '09908881', result_status: 'not_found' },
      piece: null,
    })).toBe('09908881');
  });

  it('resolve pedido e cliente vindos da leitura ou evento do alerta', () => {
    const source = {
      order_number: 'PED-778899',
      customer_name: 'CLIENTE ALERTA',
    };

    expect(getPieceOrderLabel(null, null, source)).toBe('PED-778899');
    expect(getPieceCustomerLabel(null, null, null, source)).toBe('CLIENTE ALERTA');
  });
});
