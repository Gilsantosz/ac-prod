// Produção: Supabase self-hosted na Hostinger desde a virada de 05/12/2026 (docs/migracao-hostinger.md).
// O ref é o primeiro rótulo do host (https://srv2241651.hstgr.cloud).
export const PRODUCTION_PROJECT_REF = 'srv2241651';
// Projeto gerenciado anterior (mantido intacto durante o prazo de rollback). Os testes de navegador ainda
// simulam a API nesse host; ele continua tratado como produção nas chaves locais e nas telas só de produção.
export const LEGACY_PRODUCTION_PROJECT_REF = 'uozuzdfvnufsjsonswag';

export function isProductionProjectRef(projectRef) {
  return projectRef === PRODUCTION_PROJECT_REF || projectRef === LEGACY_PRODUCTION_PROJECT_REF;
}
// Teste: instância isolada no mesmo servidor da produção desde 02/01/2027 (docs/migracao-hostinger.md, seção 18).
// Antes era o branch capacity-test (smnsihksrhzbkhcbdjfu) do Supabase gerenciado, já desligado.
export const TEST_API_HOST = 'teste.189-12-103-2.sslip.io';
export const TEST_PROJECT_REF = 'teste';
export const TEST_ENVIRONMENT_STORAGE_KEY = 'ac-prod-runtime-environment';
export const PRODUCTION_SITE_URL = 'https://leoflow.net/';

// Chaves publishable são públicas por definição e podem ser usadas no navegador.
// A service_role nunca é enviada ao cliente.
const TEST_PUBLISHABLE_KEY = [
  'sb',
  'publishable',
  'p_',
  'FLMgkkrtgQrpHgejFSy',
  'zDNtn9Mj',
].join('_');

const TEST_ENVIRONMENT = Object.freeze({
  kind: 'test',
  name: 'capacity-test',
  label: 'Ambiente de teste isolado',
  lockedByBuild: false,
  projectRef: TEST_PROJECT_REF,
  supabaseUrl: `https://${TEST_API_HOST}`,
  supabaseAnonKey: TEST_PUBLISHABLE_KEY,
  isTest: true,
});

// Site de teste (teste.leoflow.net): o próprio build fixa o banco de teste. Nem a
// URL nem o armazenamento do navegador conseguem levar esse site à produção.
const LOCKED_TEST_ENVIRONMENT = Object.freeze({ ...TEST_ENVIRONMENT, lockedByBuild: true });

function projectRefFromUrl(url) {
  try {
    return new URL(url).hostname.split('.')[0] || 'unconfigured';
  } catch {
    return 'unconfigured';
  }
}

function readSelection(storage) {
  try {
    return storage?.getItem(TEST_ENVIRONMENT_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function persistSelection(storage, value) {
  try {
    if (value) storage?.setItem(TEST_ENVIRONMENT_STORAGE_KEY, value);
    else storage?.removeItem(TEST_ENVIRONMENT_STORAGE_KEY);
  } catch {
    // Navegadores em modo privado podem bloquear sessionStorage.
  }
}

export function resolveRuntimeEnvironment({
  search = '',
  storage,
  productionUrl = '',
  productionAnonKey = '',
  buildEnvironment = '',
} = {}) {
  if (buildEnvironment === 'teste') return LOCKED_TEST_ENVIRONMENT;

  const requested = new URLSearchParams(search).get('ambiente')?.trim().toLowerCase();

  if (requested === 'teste' || requested === 'test') {
    persistSelection(storage, TEST_PROJECT_REF);
  } else if (requested === 'producao' || requested === 'production') {
    persistSelection(storage, null);
  }

  const testSelected = requested === 'teste'
    || requested === 'test'
    || (requested !== 'producao'
      && requested !== 'production'
      && readSelection(storage) === TEST_PROJECT_REF);

  if (testSelected) return TEST_ENVIRONMENT;

  return Object.freeze({
    kind: 'production',
    name: 'production',
    label: 'Produção',
    projectRef: projectRefFromUrl(productionUrl),
    supabaseUrl: productionUrl,
    supabaseAnonKey: productionAnonKey,
    lockedByBuild: false,
    isTest: false,
  });
}

const browserStorage = (() => {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
})();
const browserSearch = typeof window === 'undefined' ? '' : window.location.search;

export const runtimeEnvironment = resolveRuntimeEnvironment({
  search: browserSearch,
  storage: browserStorage,
  productionUrl: import.meta.env.VITE_SUPABASE_URL,
  productionAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
  buildEnvironment: import.meta.env.VITE_APP_ENVIRONMENT,
});

export function storageKeyForProject(baseKey, projectRef) {
  if (isProductionProjectRef(projectRef) || projectRef === 'unconfigured') return baseKey;
  return `${baseKey}:${projectRef}`;
}

export function projectScopedStorageKey(baseKey) {
  return storageKeyForProject(baseKey, runtimeEnvironment.projectRef);
}
