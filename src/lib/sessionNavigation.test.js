import { describe, expect, it, vi } from 'vitest';
import { clearSessionNavigation, readSessionNavigation, resumablePath, saveSessionNavigation, SESSION_NAVIGATION_KEY } from './sessionNavigation';

const user = { id: 'one', role: 'admin', active: true };

describe('navegação da sessão', () => {
  it('guarda a rota completa da conta, incluindo consulta e âncora', () => {
    saveSessionNavigation(user, '/pcp/historico?consulta=16001#arquivos');
    expect(readSessionNavigation(user)).toBe('/pcp/historico?consulta=16001#arquivos');
    expect(readSessionNavigation({ ...user, id: 'two' })).toBeNull();
  });

  it.each(['/login', '/forgot-password', '/reset-password#access_token=secret', '/guia-montagem#acesso=secret',
    '/missing', '/embalagem', '//outside.test/pcp', '/\\outside.test', 'https://outside.test/pcp',
    '/pcp?access_token=secret', '/pcp#refresh_token=secret', '/pcp?code=secret', '/pcp\n'])('não restaura endereço inválido/público/sensível: %s', path => {
    expect(resumablePath(path, user)).toBeNull();
  });

  it('valida a permissão atual, sem confiar na rota gravada', () => {
    saveSessionNavigation(user, '/pcp?tab=history');
    expect(readSessionNavigation({ ...user, role: 'operator', permissions: { view_pcp: false } })).toBeNull();
    expect(readSessionNavigation({ ...user, active: false })).toBeNull();
  });

  it('restaura o visualizador de desenho somente com acesso à consulta', () => {
    const path = '/consulta-mobile/guia?piece=123';
    saveSessionNavigation(user, path);
    expect(readSessionNavigation(user)).toBe(path);
    expect(readSessionNavigation({ ...user, role: 'operator', permissions: { view_order_consultation: false } })).toBeNull();
  });

  it('ignora conteúdo corrompido', () => {
    localStorage.setItem(SESSION_NAVIGATION_KEY, '{broken');
    expect(readSessionNavigation(user)).toBeNull();
  });

  it('limpa o destino em ambos os armazenamentos sem remover dados pendentes', () => {
    localStorage.setItem('pending-collection', 'keep');
    saveSessionNavigation(user, '/coleta');
    clearSessionNavigation();
    expect(readSessionNavigation(user)).toBeNull();
    expect(sessionStorage.getItem(SESSION_NAVIGATION_KEY)).toBeNull();
    expect(localStorage.getItem('pending-collection')).toBe('keep');
  });

  it('não recupera o destino antigo da aba após outra aba limpar a persistência', () => {
    saveSessionNavigation(user, '/coleta');
    localStorage.removeItem(SESSION_NAVIGATION_KEY);
    expect(readSessionNavigation(user)).toBeNull();
  });

  it('continua funcionando se o navegador bloquear armazenamento', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => saveSessionNavigation(user, '/coleta')).not.toThrow();
    expect(readSessionNavigation(user)).toBeNull();
    expect(() => clearSessionNavigation()).not.toThrow();
  });
});
