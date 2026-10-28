import { describe, expect, it } from 'vitest';
import { mesAlertFullDetailTarget, mesAlertFullDetailUrl } from './mesAlertDetailNavigation';

const pieceId = '11111111-1111-4111-8111-111111111111';
const otherPieceId = '22222222-2222-4222-8222-222222222222';
const lotId = '33333333-3333-4333-8333-333333333333';
const orderId = '44444444-4444-4444-8444-444444444444';
const target = input => {
  const path = mesAlertFullDetailUrl(input);
  if (!path) return null;
  const url = new URL(path, 'https://leoflow.net');
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) };
};

describe('MES canonical full detail navigation', () => {
  it('resolves in-page detail identities independently of browser navigation', () => {
    expect(mesAlertFullDetailTarget({ piece: { id: pieceId, lot_id: lotId }, lot: { id: lotId } })).toEqual({ kind: 'piece', id: pieceId });
    expect(mesAlertFullDetailTarget({ lot: { id: lotId }, alert: { metadata: { production_order_id: orderId } } })).toEqual({ kind: 'lot', id: lotId });
    expect(mesAlertFullDetailTarget({ alert: { metadata: { production_order_id: orderId } } })).toEqual({ kind: 'order', id: orderId });
  });
  it('keeps valid fallback identities and rejects display codes for in-page details', () => {
    expect(mesAlertFullDetailTarget({ piece: { id: 'display-code' }, alert: { metadata: { original_piece_id: otherPieceId } } })).toEqual({ kind: 'piece', id: otherPieceId });
    expect(mesAlertFullDetailTarget({ piece: { id: 'display-code', lot_id: 'LOTE-1' }, alert: { metadata: { production_order_id: 'PEDIDO-2' } } })).toBeNull();
    expect(mesAlertFullDetailTarget()).toBeNull();
  });
  it('opens the validated piece consultation detail, preferring the explicitly displayed piece', () => {
    expect(target({ piece: { id: pieceId, lot_id: lotId }, alert: { metadata: { piece_id: otherPieceId, production_order_id: orderId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'piece', id: pieceId, detail: '1' });
  });

  it.each(['piece_id', 'original_piece_id'])('can identify the piece from %s alert metadata', field => {
    expect(target({ alert: { metadata: { [field]: pieceId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'piece', id: pieceId, detail: '1' });
  });

  it('skips an invalid displayed piece identifier and uses valid piece metadata before falling back to the lot', () => {
    expect(target({ piece: { id: 'display-code', lot_id: lotId }, alert: { metadata: { piece_id: pieceId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'piece', id: pieceId, detail: '1' });
  });

  it('uses a valid original piece identifier after an invalid metadata piece identifier', () => {
    expect(target({ alert: { metadata: { piece_id: 'display-code', original_piece_id: pieceId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'piece', id: pieceId, detail: '1' });
  });

  it('skips invalid lot candidates and retains the lot priority over the order', () => {
    expect(target({ piece: { lot_id: 'display-lot' }, lot: { id: 'other-display-lot' }, alert: { metadata: { client_lot_id: lotId, production_order_id: orderId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'lot', id: lotId });
  });

  it('uses valid order metadata after an invalid piece order identifier', () => {
    expect(target({ piece: { production_order_id: 'display-order' }, alert: { metadata: { production_order_id: orderId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'order', id: orderId });
  });

  it('uses the loaded lot when an alert represents multiple pieces', () => {
    expect(target({ lot: { id: lotId }, alert: { metadata: { piece_ids: [pieceId, otherPieceId], production_order_id: orderId } } }))
      .toEqual({ path: '/consulta-pedidos', kind: 'lot', id: lotId });
  });

  it.each([
    { piece: { lot_id: lotId } },
    { alert: { metadata: { client_lot_id: lotId } } },
    { alert: { metadata: { lot_id: lotId } } },
  ])('falls back to a canonical lot identifier: %j', input => {
    expect(target(input)).toEqual({ path: '/consulta-pedidos', kind: 'lot', id: lotId });
  });

  it.each([
    { piece: { production_order_id: orderId } },
    { alert: { metadata: { production_order_id: orderId } } },
  ])('falls back to a canonical order identifier: %j', input => {
    expect(target(input)).toEqual({ path: '/consulta-pedidos', kind: 'order', id: orderId });
  });

  it.each([
    undefined,
    {},
    { alert: { metadata: { piece_id: 'piece-display-code', lot_id: 'LOTE-1', production_order_id: 'PEDIDO-2' } } },
    { piece: { id: 'javascript:alert(1)', lot_id: '../1', production_order_id: 'x&id=y' } },
  ])('does not invent canonical identifiers or routes from display codes: %j', input => {
    expect(mesAlertFullDetailUrl(input)).toBeNull();
  });
});
