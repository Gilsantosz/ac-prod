import { describe, expect, it } from 'vitest';
import { pieceMachining, pieceMachiningText } from './pieceMachining.mjs';
describe('programas PCP separados do Item N e da etiqueta O', () => {
  it.each([['0000123A','0000123B'],['ONLY-A',''],['','ONLY-B'],['','']])('lê P=%s e Q=%s sem usar N, O ou valores antigos', (a,b) => {
    const raw = Object.assign(Array(33).fill(''), {13:'ITEM-N',14:'00000888',15:a,16:b});
    expect(pieceMachining({ piece_code:'WRONG-N',machining_code:'WRONG-OLD' },{raw_cells:raw,normalized_payload:{machiningCode:'WRONG-N'}}))
      .toEqual({machiningSideA:a,machiningSideB:b,machiningCode:a||b,machiningSource:'pcp:P/Q'});
  });
  it('mantém lado B, espaços externos e zeros no cadastro quando a origem está indisponível', () => {
    const p={piece_code:'ITEM-N',machining_side_a:null,machining_side_b:' 000045B ',machining_code:'WRONG'};
    expect(pieceMachining(p)).toMatchObject({machiningSideA:'',machiningSideB:'000045B',machiningCode:'000045B'});
    expect(pieceMachiningText(p)).toBe('B: 000045B');
  });
  it('não inventa programa para cadastro sem usinagem', () => {
    expect(pieceMachining({piece_code:'ITEM-N',pcp_item:{product_code:'WRONG'}}).machiningCode).toBe('');
    expect(pieceMachining({machining_code:'STALE',machining_side_a:null,machining_side_b:null,machining_source:'pcp:P/Q'}).machiningCode).toBe('');
  });
});
