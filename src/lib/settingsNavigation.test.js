import { describe, expect, it } from 'vitest';
import { settingsPageLocation, settingsWorkspaceSearch } from './settingsNavigation.mjs';

describe('links e navegação das Configurações',()=>{
 it('leva links antigos do Drive à aba interna correta preservando os parâmetros do retorno',()=>{
  const result=new URL(settingsPageLocation('backups','?tab=drive&status=connected'), 'https://leoflow.net');
  expect(result.pathname).toBe('/configuracoes');
  expect(Object.fromEntries(result.searchParams)).toEqual({tab:'backups',backupTab:'drive',status:'connected'});
 });
 it('conserva o destino das duas páginas de logs',()=>{
  expect(settingsPageLocation('system-logs')).toBe('/configuracoes?tab=system-logs');
  expect(settingsPageLocation('integrity-logs')).toBe('/configuracoes?tab=integrity-logs');
 });
 it('mantém só a navegação autorizada ao trocar de setor',()=>{
  expect(settingsWorkspaceSearch('?tab=backups&backupTab=drive&lot=15944&sector=old')).toBe('?tab=backups&backupTab=drive');
  expect(settingsWorkspaceSearch('?tab=integrity-logs&piece=old')).toBe('?tab=integrity-logs');
  expect(settingsWorkspaceSearch('?tab=unknown&backupTab=drive')).toBe('');
 });
});
