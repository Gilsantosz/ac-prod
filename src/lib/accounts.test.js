import { describe, it, expect } from 'vitest';
import { visibleAccounts, ACCOUNT_DELETE_CONFIRMATION } from './accounts';

describe('contas arquivadas', () => {
  it('somem da lista de contas, inclusive as inativas comuns continuam', () => {
    const list = [{ id: 'a', active: true }, { id: 'b', active: false }, { id: 'c', active: false, deleted_at: '2026-12-06T12:00:00Z' }];
    expect(visibleAccounts(list).map(account => account.id)).toEqual(['a', 'b']);
  });
  it('lista vazia ou inválida não quebra a tela', () => {
    expect(visibleAccounts(null)).toEqual([]);
    expect(visibleAccounts(undefined)).toEqual([]);
  });
  it('a confirmação explica o que acontece com o histórico', () => {
    expect(ACCOUNT_DELETE_CONFIRMATION).toMatch(/histórico/);
    expect(ACCOUNT_DELETE_CONFIRMATION).toMatch(/e-mail fica livre/);
  });
});
