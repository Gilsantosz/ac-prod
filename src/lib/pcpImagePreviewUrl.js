import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';

const keyFor = (context, path) => JSON.stringify([context?.accountId, context?.id, context?.generation, path]);
export function createPcpImagePreviewSigner({ signMany = paths => supabase.storage.from('pcp-piece-images').createSignedUrls(paths, 600),
  context = getWorkspaceContext, limit = 24, concurrency = 2 } = {}) {
  const queue = [];
  let active = 0, scheduled = false;
  const pump = () => {
    scheduled = false;
    while (active < concurrency && queue.length) {
      const scope = queue[0].scope, tasks = [];
      for (let index = 0; index < queue.length && tasks.length < limit;) {
        if (queue[index].scope === scope) tasks.push(...queue.splice(index, 1)); else index += 1;
      }
      if (keyFor(context(), '') !== scope) {
        tasks.forEach(task => task.reject(new Error('O setor mudou. Consulte a imagem novamente.'))); continue;
      }
      active += 1;
      Promise.resolve().then(() => signMany(tasks.map(task => task.path))).then(({ data, error }) => {
        if (error) throw error;
        const byPath = new Map((data || []).map(row => [row.path, row]));
        for (const task of tasks) {
          const row = byPath.get(task.path);
          task.resolve(row?.signedUrl && !row.error ? { data: { signedUrl: row.signedUrl }, error: null }
            : { data: null, error: new Error(row?.error || 'Prévia indisponível.') });
        }
      }).catch(error => tasks.forEach(task => task.reject(error))).finally(() => { active -= 1; pump(); });
    }
  };
  return path => new Promise((resolve, reject) => {
    queue.push({ path, scope: keyFor(context(), ''), resolve, reject });
    if (!scheduled) { scheduled = true; queueMicrotask(pump); }
  });
}
const signPcpPreviews = createPcpImagePreviewSigner();
/** Reusing a still-valid URL avoids signing every visible thumbnail again on
 * pagination/remount. Keys include authorization scope; entries are bounded. */
export function createPcpImagePreviewUrls({ sign = signPcpPreviews,
  context = getWorkspaceContext, now = () => Date.now(), limit = 96, ttlMs = 300000 } = {}) {
  const cache = new Map();
  return async path => {
    const captured = context(), key = keyFor(captured, path);
    const assertCurrent = () => { if (keyFor(context(), path) !== key) throw new Error('O setor mudou. Consulte a imagem novamente.'); };
    if (!captured?.id || !path) throw new Error('Selecione um setor para consultar a imagem.');
    const previous = cache.get(key);
    if (previous && previous.expires > now()) { cache.delete(key); cache.set(key, previous); return previous.promise; }
    const entry = { expires: now() + ttlMs };
    entry.promise = Promise.resolve().then(() => { assertCurrent(); return sign(path); }).then(({ data, error }) => {
      assertCurrent();
      if (error || typeof data?.signedUrl !== 'string' || !data.signedUrl) throw error || new Error('Prévia indisponível.');
      return data.signedUrl;
    }).catch(error => { if (cache.get(key) === entry) cache.delete(key); throw error; });
    cache.set(key, entry);
    while (cache.size > limit) cache.delete(cache.keys().next().value);
    return entry.promise;
  };
}
export const pcpImagePreviewUrl = createPcpImagePreviewUrls();
