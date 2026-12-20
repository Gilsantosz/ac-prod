import { describe, expect, it } from 'vitest';
import { postgrestSearchTerm } from './postgrestSearchTerm';

describe('postgrestSearchTerm', () => {
  it('troca os separadores do filtro por espaço', () => {
    expect(postgrestSearchTerm('QA,2013')).toBe('QA 2013');
    expect(postgrestSearchTerm(' Lote (carga) "A"\\B% ')).toBe('Lote carga A B');
  });

  it('mantém o que o usuário digita normalmente', () => {
    expect(postgrestSearchTerm('  REP-20261220-5997 ')).toBe('REP-20261220-5997');
    expect(postgrestSearchTerm('João & Maria Ltda.')).toBe('João & Maria Ltda.');
  });

  it('devolve vazio quando só há separadores ou nada', () => {
    expect(postgrestSearchTerm(',()')).toBe('');
    expect(postgrestSearchTerm(null)).toBe('');
  });
});
