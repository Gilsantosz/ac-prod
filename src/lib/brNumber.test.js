import { describe, expect, it } from 'vitest';
import { brNumber, withoutThousands } from './brNumber';

describe('número escrito em português', () => {
  it('ponto de milhar nunca vira decimal', () => {
    expect(['1.650', '12.000', '1.234.567', '1.650,5', '1650,5', '1650.5', ' 300 ', 300].map(brNumber)).toEqual([1650, 12000, 1234567, 1650.5, 1650.5, 1650.5, 300, 300]);
  });
  it('vazio e texto não viram zero', () => {
    expect(['', '  ', null, undefined, 'abc', NaN].map(brNumber)).toEqual([null, null, null, null, null, null]);
  });
  it('no campo só troca o que é claramente milhar', () => {
    expect(['1.650', '1.65', '1.', '0.5', '0.125', '', 12].map(withoutThousands)).toEqual(['1650', '1.65', '1.', '0.5', '0.125', '', 12]);
  });
});
