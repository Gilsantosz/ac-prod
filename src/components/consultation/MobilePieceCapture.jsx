import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CameraScannerAdapter from '@/lib/readers/CameraScannerAdapter';
import { createMobileLabelRecognizer } from '@/lib/mobileLabelRecognitionService';
import { assertPiecePhoto, parsePieceLabelText, mobilePhotoSearchPlan } from '@/lib/mobilePieceRecognition.mjs';

export default function MobilePieceCapture({ onReference, onClose, mode = 'label' }) {
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [recognized, setRecognized] = useState(null);
  const [text, setText] = useState('');
  const [photoName, setPhotoName] = useState('');
  const [preview, setPreview] = useState('');
  const previewUrl = useRef(null);
  const video = useRef(null);
  const adapter = useRef(null);
  const photo = useRef(null);
  const recognizer = useRef(null);
  const operation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; operation.current += 1; photo.current?.abort(); recognizer.current?.dispose(); void adapter.current?.disconnect(); if (previewUrl.current) URL.revokeObjectURL(previewUrl.current); previewUrl.current = null; };
  }, []);

  useEffect(() => {
    if (!camera || !video.current) return undefined;
    let alive = true;
    let detected = false;
    const scanner = new CameraScannerAdapter({ videoElement: video.current, onError: cause => { if (alive) setError(cause.message || 'Não foi possível ler pela câmera. Escolha uma imagem ou digite a referência.'); } });
    adapter.current = scanner;
    scanner.onTagRead(async reading => {
      if (!alive || detected) return;
      detected = true;
      await scanner.disconnect();
      if (!alive) return;
      onReference({ query: reading.rawValue, filters: {}, origin: 'barcode_camera' });
    });
    setMessage('Solicitando acesso à câmera…'); setError('');
    void (async () => {
      try {
        await scanner.connect();
        if (!alive) { await scanner.disconnect(); return; }
        await scanner.startReading();
        if (alive) setMessage('Aponte para um código de barras. A leitura inicia a consulta; confira a peça encontrada antes de salvar ou imprimir.');
      } catch (cause) {
        await scanner.disconnect();
        if (alive && cause?.name !== 'AbortError') setError(cause?.message || 'Não foi possível abrir a câmera. Use uma foto ou digite a referência.');
      }
    })();
    return () => { alive = false; void scanner.disconnect(); if (adapter.current === scanner) adapter.current = null; };
  }, [camera, onReference]);

  const recognize = async event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    try { assertPiecePhoto(file); } catch (cause) { setError(cause.message); return; }
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
    setPreview(previewUrl.current || ''); setPhotoName(file.name || 'Foto selecionada');
    setCamera(false); void adapter.current?.disconnect();
    photo.current?.abort(); recognizer.current?.dispose();
    const turn = ++operation.current, controller = new AbortController();
    photo.current = controller;
    const reader = createMobileLabelRecognizer(); recognizer.current = reader;
    setBusy(true); setError(''); setRecognized(null); setText(''); setMessage('Preparando foto neste aparelho…');
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
      const result = await reader.recognize(file, { signal: controller.signal,
        preferMeasures: mode === 'measures',
        onProgress: value => { if (mounted.current && operation.current === turn) setMessage(value); },
        onBarcodes: values => { if (mounted.current && operation.current === turn && values.length) setRecognized({ barcodes: values, text: '', hasReferences: true }); },
      });
      if (!mounted.current || operation.current !== turn || controller.signal.aborted) return;
      setRecognized(result); setText(result.text); setMessage('Confira as informações extraídas antes de consultar.');
      if (!result.hasReferences && !result.barcodes.length) setError('Nenhuma referência legível foi encontrada. Recorte a etiqueta, melhore a iluminação ou informe medidas e referências manualmente.');
    } catch (cause) {
      if (mounted.current && operation.current === turn) setError(cause?.name === 'AbortError' ? 'Leitura interrompida. Tente uma foto menor ou digite a referência.' : cause.message);
    } finally {
      clearTimeout(timeout); reader.dispose();
      if (mounted.current && operation.current === turn) setBusy(false);
    }
  };
  const useText = () => {
    const result = parsePieceLabelText(text, { measureOnly: mode === 'measures' });
    if (!result.hasReferences) { setError('O texto não contém referências identificadas. Digite os dados nos filtros da consulta.'); return; }
    if (mode === 'measures' && result.measureCandidates.length === 1) {
      onReference({ query: '', filters: {}, measureSearch: result.measureCandidates[0], origin: 'measure_photo' }); return;
    }
    if (mode === 'measures' && result.measureCandidates.length !== 1) { setError('Escolha uma das medidas identificadas ou corrija o texto.'); return; }
    const searchPlan = mobilePhotoSearchPlan(result);
    if (!searchPlan.length) { setError('Confira os códigos identificados ou corrija os campos legíveis antes de consultar.'); return; }
    onReference({ ...searchPlan[0], searchPlan, suggestedFilters: result.suggestedFilters, origin: 'label_text', unassignedCodes: result.unassignedCodes });
  };
  const readableMeasures = parsePieceLabelText(text, { measureOnly: mode === 'measures' }).measureCandidates;
  return <section className="space-y-4" aria-label="Leitura de etiqueta no celular">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-bold">{mode === 'measures' ? 'Ler medidas por foto' : 'Ler etiqueta'}</h2><p className="mt-1 text-sm text-muted-foreground">Foto e reconhecimento ficam neste aparelho. Confira textos e códigos antes da busca.</p></div><Button type="button" variant="ghost" size="icon" aria-label="Fechar leitura" onClick={onClose}><X /></Button></div>
    <div className="grid gap-2 sm:grid-cols-2"><Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => { setCamera(value => !value); setRecognized(null); }}><Camera className="mr-2 h-4 w-4" />{camera ? 'Desligar câmera' : 'Ler código ao vivo'}</Button>
      <label className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-input px-3 py-2 text-sm font-medium ${busy ? 'pointer-events-none opacity-50' : ''}`}><Camera className="mr-2 h-4 w-4" />Tirar foto<input className="sr-only" aria-label={mode === 'measures' ? 'Tirar foto das medidas' : 'Tirar foto da etiqueta'} type="file" accept="image/jpeg,image/png,image/webp,image/bmp" capture="environment" disabled={busy} onChange={recognize} /></label>
      <label className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-input px-3 py-2 text-sm font-medium ${busy ? 'pointer-events-none opacity-50' : ''}`}><ImagePlus className="mr-2 h-4 w-4" />Escolher da galeria<input className="sr-only" aria-label={mode === 'measures' ? 'Escolher imagem das medidas' : 'Escolher imagem da etiqueta'} type="file" accept="image/jpeg,image/png,image/webp,image/bmp" disabled={busy} onChange={recognize} /></label></div>
    {photoName && <div className="space-y-2"><p className="break-words text-xs text-muted-foreground">Imagem selecionada: {photoName}</p>{preview && <img src={preview} alt="Prévia local da etiqueta selecionada" className="max-h-48 w-full rounded-xl border border-border object-contain" />}</div>}
    <p className="text-xs text-muted-foreground">Enquadre a etiqueta ou os números das medidas, com boa iluminação e sem reflexos. Se houver dois códigos, escolha o que deseja consultar; nenhum número será corrigido ou completado automaticamente.</p>
    {camera && <div className="overflow-hidden rounded-xl bg-black"><video ref={video} muted playsInline className="aspect-[4/3] w-full object-cover" /></div>}
    {(message || busy) && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">{busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}{message}</p>}
    {busy && <Button type="button" variant="outline" onClick={() => photo.current?.abort()}>Cancelar reconhecimento</Button>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</p>}
    {recognized && <div className="space-y-3">
      {readableMeasures.length > 0 && <div className="space-y-2"><p className="text-sm font-semibold">Medidas lidas na foto · confira e escolha</p>{readableMeasures.map(measure => <Button key={measure} type="button" variant="outline" className="h-auto min-h-11 w-full whitespace-normal" onClick={() => onReference({ query: '', filters: {}, measureSearch: measure, origin: 'measure_photo' })}>Buscar medidas {measure}</Button>)}</div>}
      {recognized.warning && <p className="text-sm text-muted-foreground">{recognized.warning}</p>}
      {recognized.barcodes.length > 0 && <div className="space-y-2"><p className="text-sm font-semibold">Códigos extraídos da foto · escolha a referência para consultar</p>{busy && <p className="text-xs text-muted-foreground">Já é possível consultar um destes códigos sem aguardar o texto.</p>}{recognized.barcodes.map(code => <Button key={code} type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal break-all text-left font-mono" onClick={() => { photo.current?.abort(); recognizer.current?.dispose(); onReference({ query: code, filters: {}, origin: 'barcode_photo' }); }}>{code}</Button>)}</div>}
      <label className="block space-y-2 text-sm font-medium">Texto extraído da etiqueta<textarea className="min-h-40 w-full rounded-xl border border-input bg-background p-3 text-sm font-normal" maxLength={6000} value={text} onChange={event => setText(event.target.value)} /></label>
      <Button type="button" className="w-full" disabled={!text.trim()} onClick={useText}>Consultar referências do texto</Button>
    </div>}
    <p className="text-xs text-muted-foreground">Fotografe as medidas escritas ou impressas, com os números nítidos. Confira os decimais antes de consultar. Uma foto da peça sem medidas legíveis não permite determinar seu tamanho em milímetros.</p>
  </section>;
}

