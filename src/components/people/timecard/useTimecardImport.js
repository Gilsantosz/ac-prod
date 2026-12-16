import { useCallback, useEffect, useRef, useState } from 'react';

// A análise fica só nesta aba do navegador (sessionStorage), separada por usuário e setor:
// sobrevive a recarregar a página e a navegar pelo sistema, e some ao fechar a aba ou ao limpar.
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

/** Carrega a pasta de PDFs do ponto e guarda o resultado da leitura para a página Ausências. */
export function useTimecardImport(ownerKey) {
  const storageKey = ownerKey ? `${STORAGE_PREFIX}:${ownerKey}` : null;
  const [result, setResult] = useState(() => readStored(storageKey));
  const [progress, setProgress] = useState(null);
  const [failure, setFailure] = useState(null);
  const controllerRef = useRef(null);

  useEffect(() => { setResult(readStored(storageKey)); setFailure(null); }, [storageKey]);
  useEffect(() => () => controllerRef.current?.abort(), []);

  const load = useCallback(async fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return null;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setFailure(null);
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
      const stored = writeStored(storageKey, next);
      setResult({ ...next, stored });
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
  }, [storageKey]);

  // Lançamentos em Ausências e cadastros escolhidos à mão ficam junto da análise.
  const update = useCallback(patch => setResult(current => {
    if (!current) return current;
    const next = { ...current, ...patch(current) };
    writeStored(storageKey, next);
    return next;
  }), [storageKey]);
  const markLaunched = useCallback(map => update(current => ({ launched: { ...(current.launched || {}), ...map } })), [update]);
  const setLinks = useCallback(links => update(() => ({ links })), [update]);
  const setSettings = useCallback(settings => update(current => ({ settings: { ...(current.settings || {}), ...settings } })), [update]);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setProgress(null);
  }, []);

  const clear = useCallback(() => {
    cancel();
    setResult(null);
    setFailure(null);
    writeStored(storageKey, null);
  }, [cancel, storageKey]);

  return { result, progress, failure, busy: !!progress, load, cancel, clear, markLaunched, setLinks, setSettings, dismissFailure: () => setFailure(null) };
}
