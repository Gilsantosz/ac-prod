import { projectScopedStorageKey } from './runtimeEnvironment';

const DATABASE = projectScopedStorageKey('leoflow_pcp_import_jobs');
let opening;
function database() {
  if (!opening) opening = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('O navegador não disponibilizou o armazenamento da importação.')); return; }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      for (const name of ['payloads', 'checkpoints']) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Feche abas antigas para habilitar a retomada da importação.'));
    request.onsuccess = () => resolve(request.result);
  }).catch(error => { opening = null; throw error; });
  return opening;
}
async function transact(store, key, value, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, operation === 'get' ? 'readonly' : 'readwrite');
    const request = operation === 'get' ? transaction.objectStore(store).get(key)
      : operation === 'delete' ? transaction.objectStore(store).delete(key) : transaction.objectStore(store).put(value, key);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error || request.error);
    transaction.onabort = () => reject(transaction.error || new Error('Não foi possível guardar a retomada da importação.'));
  });
}
export const pcpImportPersistence = {
  async load(key) {
    const [payload, checkpoint] = await Promise.all([transact('payloads', key, null, 'get'), transact('checkpoints', key, null, 'get')]);
    return payload ? { ...payload, checkpoint } : null;
  },
  savePayload: (key, value) => transact('payloads', key, value, 'put'),
  saveCheckpoint: (key, value) => transact('checkpoints', key, value, 'put'),
  async replaceDraft(key, payload, checkpoint) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['payloads', 'checkpoints'], 'readwrite');
      transaction.objectStore('payloads').put(payload, key);
      transaction.objectStore('checkpoints').put(checkpoint, key);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('Não foi possível atualizar a retomada da importação.'));
    });
  },
  clear: key => Promise.all([transact('payloads', key, null, 'delete'), transact('checkpoints', key, null, 'delete')]),
};
