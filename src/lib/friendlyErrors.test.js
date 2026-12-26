import { describe, expect, it, vi } from 'vitest';
import { friendlyErrorMessage, installFriendlyToasts, translateTechnicalText } from './friendlyErrors';

describe('mensagens do banco em português', () => {
  it('nome repetido vira frase que diz o que está repetido', () => {
    const duplicate = (name) => ({ code: '23505', message: `duplicate key value violates unique constraint "${name}"` });
    expect(friendlyErrorMessage(duplicate('production_machines_name_cell_name_key'))).toBe('Já existe uma máquina ou posto com este nome nesta célula.');
    expect(friendlyErrorMessage(duplicate('cells_sector_canonical_name_key'))).toBe('Já existe uma célula com este nome neste setor.');
    expect(friendlyErrorMessage(duplicate('uma_regra_nova_key'))).toMatch(/^Já existe um cadastro igual/);
  });
  it('códigos do sistema viram o que fazer, e o desconhecido continua rastreável', () => {
    expect(friendlyErrorMessage({ message: 'WORKSPACE_WRITE_DENIED' })).toMatch(/outro setor/);
    expect(friendlyErrorMessage({ message: 'HR_STALE_REVISION' })).toMatch(/Outra pessoa alterou/);
    expect(friendlyErrorMessage({ message: 'CAP_CODIGO_NOVO' })).toMatch(/código CAP_CODIGO_NOVO/);
  });
  it('mensagem do próprio sistema em português passa intacta', () => {
    expect(friendlyErrorMessage({ code: 'P0001', message: 'A meta do turno já foi fechada.' })).toBe('A meta do turno já foi fechada.');
    expect(friendlyErrorMessage(null)).toBe('Não foi possível concluir. Tente de novo.');
    expect(friendlyErrorMessage({ code: '42703', message: 'column x does not exist' })).toBe('Não foi possível concluir. Tente de novo.');
  });
  it('sem internet diz que o preenchido continua na tela', () => {
    expect(friendlyErrorMessage(new TypeError('Failed to fetch'))).toMatch(/Sem conexão.*continua na tela/);
  });
  it('mantém o começo da frase da tela', () => {
    expect(translateTechnicalText('Erro ao salvar: duplicate key value violates unique constraint "cells_name_key"')).toBe('Erro ao salvar: Já existe uma célula com este nome.');
  });
  it('protege todos os avisos de erro uma vez só', () => {
    const shown = vi.fn(), toast = { error: shown };
    installFriendlyToasts(toast); installFriendlyToasts(toast);
    toast.error('permission denied for table cells', { description: 'JWT expired' });
    expect(shown).toHaveBeenCalledTimes(1);
    expect(shown).toHaveBeenCalledWith('Seu perfil não tem permissão para esta ação neste setor.', { description: 'Sua sessão expirou. Entre de novo.' });
  });
});
