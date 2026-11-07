import { describe, expect, it } from 'vitest';
import { generateOperatorLogin } from './peopleOperatorLink';

describe('login gerado do operador', () => {
  it('uses the first letter of the name and the work station, without accents or spaces', () => {
    expect(generateOperatorLogin('João da Silva', 'Seccionadora 1')).toBe('jseccionadora1');
    expect(generateOperatorLogin('Ângela', 'Furação')).toBe('afuracao');
  });
  it('adds a number when another operator already uses the login, keeping its own', () => {
    expect(generateOperatorLogin('José', 'Corte', ['jcorte', 'JCORTE2'])).toBe('jcorte3');
    expect(generateOperatorLogin('José', 'Corte', ['jcorte'], 'jcorte')).toBe('jcorte');
  });
  it('needs a name and a station', () => {
    expect(generateOperatorLogin('', 'Corte')).toBe('');
    expect(generateOperatorLogin('Ana', '')).toBe('');
  });
});
