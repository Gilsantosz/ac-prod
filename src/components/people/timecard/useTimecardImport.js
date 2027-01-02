import { useCallback, useEffect, useRef, useState } from 'react';
// O acesso ao banco é carregado sob demanda: a página Ausências abre sem ele.
const store = () => import('@/lib/timecard/timecardStore');

// Quem pode registrar ausências salva cada carga no sistema (setor ativo): a carga nova vira a atual e a anterior
// vai para o histórico. Sem essa permissão, ou se o salvamento falhar, a análise fica só nesta aba do navegador
// (sessionStorage, por usuário e setor), como antes.
const STORAGE_PREFIX = 'leoflow.timecard.v1';

function readStored(key) {
  if (!key) return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key) || 'null');
    return Array.isArray(value?.cards) && value.cards.length ? value : null;
  } catch {
    return null;
  }
}

function writeStored(key, value) {
  if (!key) return false;
  try {
    if (value) window.sessionStorage.setItem(key, JSON.stringify(value));
    else window.sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Carrega a pasta de PDFs do ponto, salva no sistema e dá acesso ao histórico de cargas do setor. */
export function useTimecardImport(ownerKey, { persist = false } = {}) {
  const storageKey = ownerKey ? `${STORAGE_PREFIX}:${ownerKey}` : null;
  const [result, setResult] = useState(() => readStored(storageKey));
  const [history, setHistory] = useState([]);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [progress, setProgress] = useState(null);
  const [failure, setFailure] = useState(null);
  const [notice, setNotice] = useState('');
  // Carga lida que tiraria algo da atual: só é salva depois da confirmação.
  const [replacement, setReplacement] = useState(null);
  const controllerRef = useRef(null);
  const resultRef = useRef(result);
  resultRef.current = result;

  /** Abre a carga atual do setor (sem id) ou uma do histórico. */
  const open = useCallback(async (importId = null) => {
    if (!persist) return null;
    setLoadingSaved(true);
    try {
      const { fetchTimecardImports, resultFromImport } = await store();
      const data = await fetchTimecardImports(importId);
      setHistory(data?.imports || []);
      const saved = resultFromImport(data?.selected);
      if (saved) setResult(saved);
      else if (!importId) setResult(current => (current?.stored ? null : current));
      return saved;
    } catch (error) {
      setNotice(error.message);
      return null;
    } finally {
      setLoadingSaved(false);
    }
  }, [persist]);

  useEffect(() => {
    setFailure(null);
    setNotice('');
    setReplacement(null);
    setResult(readStored(storageKey));
    if (persist && storageKey) open();
  }, [storageKey, persist, open]);
  useEffect(() => () => controllerRef.current?.abort(), []);

  /** Salva a carga lida como a atual do setor; se falhar, a análise fica neste navegador. */
  const save = useCallback(async (next, { confirmed = false } = {}) => {
    try {
      const { fetchTimecardImports, replacementLoss, resultFromImport, saveTimecardImport } = await store();
      if (!confirmed) {
        const current = resultFromImport((await fetchTimecardImports())?.selected);
        const loss = replacementLoss(current?.cards, next.cards);
        if (loss) {
          setReplacement({ next, loss });
          return null;
        }
      }
      const saved = await saveTimecardImport(next);
      writeStored(storageKey, null);
      const reopened = await open(saved.id);
      if (reopened) return reopened;
      setResult({ ...next, importId: saved.id, status: 'current', stored: true, savedAt: new Date().toISOString() });
      return next;
    } catch (error) {
      setNotice(`${error.message} A análise ficou só neste navegador.`);
    }
    writeStored(storageKey, next);
    setResult(next);
    return next;
  }, [storageKey, open]);

  const load = useCallback(async fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return null;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setFailure(null);
    setNotice('');
    setReplacement(null);
    setProgress({ done: 0, total: files.length, current: '' });
    try {
      const { readTimecardFiles } = await import('@/lib/timecard/timecardPdfReader');
      const read = await readTimecardFiles(files, { signal: controller.signal, onProgress: state => { if (!controller.signal.aborted) setProgress(state); } });
      if (controller.signal.aborted) return null;
      if (!read.cards.length) {
        const pdfs = read.files.filter(file => file.status !== 'skipped').length;
        setFailure({
          message: pdfs ? `Nenhum cartão de ponto foi reconhecido em ${pdfs} PDF(s).` : 'A seleção não tem arquivos PDF de cartão de ponto.',
          files: read.files,
        });
        return null;
      }
      const next = { cards: read.cards, files: read.files, duplicates: read.duplicates, loadedAt: new Date().toISOString() };
      if (persist) {
        setProgress({ done: files.length, total: files.length, current: 'Salvando no sistema…' });
        return await save(next);
      }
      writeStored(storageKey, next);
      setResult(next);
      return next;
    } catch (error) {
      if (error?.name === 'AbortError') return null;
      console.error('Falha controlada ao ler o cartão de ponto', { name: error?.name, message: error?.message });
      setFailure({ message: 'Não foi possível ler os arquivos. Confira se são os PDFs do cartão de ponto e tente de novo.', files: [] });
      return null;
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setProgress(null);
      }
    }
  }, [storageKey, persist, save]);

  const confirmReplacement = useCallback(async () => {
    if (!replacement) return;
    setReplacement(null);
    setProgress({ done: 1, total: 1, current: 'Salvando no sistema…' });
    try { await save(replacement.next, { confirmed: true }); } finally { setProgress(null); }
  }, [replacement, save]);
  const cancelReplacement = useCallback(() => {
    setReplacement(null);
    setNotice('A carga nova não foi salva. A carga atual do setor continua como estava.');
  }, []);

  // Lançamentos em Ausências, cadastros escolhidos à mão e jornada padrão ficam junto da carga (no sistema, se salva).
  const update = useCallback((key, patch) => {
    const current = resultRef.current;
    if (!current) return;
    const value = patch(current);
    const next = { ...current, [key]: value };
    setResult(next);
    if (next.importId) {
      store().then(({ updateTimecardState }) => updateTimecardState(next.importId, { [key]: value })).catch(error => setNotice(error.message));
    } else {
      writeStored(storageKey, next);
    }
  }, [storageKey]);
  const markLaunched = useCallback(map => update('launched', current => ({ ...(current.launched || {}), ...map })), [update]);
  const setLinks = useCallback(links => update('links', () => links), [update]);
  const setSettings = useCallback(settings => update('settings', current => ({ ...(current.settings || {}), ...settings })), [update]);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setProgress(null);
  }, []);

  /** Tira a análise da tela. A carga salva no sistema continua no histórico e volta ao abrir a página. */
  const clear = useCallback(() => {
    cancel();
    setResult(null);
    setFailure(null);
    writeStored(storageKey, null);
  }, [cancel, storageKey]);

  return {
    result, history, progress, failure, notice, loadingSaved, persisted: persist,
    busy: !!progress, load, cancel, clear, open, markLaunched, setLinks, setSettings,
    replacement: replacement?.loss || null, confirmReplacement, cancelReplacement,
    dismissFailure: () => setFailure(null), dismissNotice: () => setNotice(''),
  };
}
