import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, MessageSquareText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ABSENCE_TYPES, REPORT_SHIFTS, REPORT_UNITS } from '@/lib/manualDailyReport';
import { MANUAL_IMPORT_MAX_TEXT, applyManualProductionImport, automaticManualImportIssue, parseManualProductionSource } from '@/lib/manualProductionImport';
import { assertPiecePhoto } from '@/lib/mobilePieceRecognition.mjs';
import { chooseManualImportPerson, manualImportPersonKey } from '@/lib/manualProductionImportPeople';

const control = 'min-h-11 w-full min-w-0 rounded-lg border border-input bg-background p-2 text-base sm:text-sm';
export default function ManualProductionImport({ report, sectorName, onApply, onRegister, onResolvePeople, disabled, active = true }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [analysis, setAnalysis] = useState(null);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const [photo, setPhoto] = useState(null);
  const [registering, setRegistering] = useState(false);
  const operation = useRef(0), controller = useRef(null), photoUrl = useRef(null), mounted = useRef(true);
  const latest = useRef(null); latest.current = { report, sectorName, onRegister, onResolvePeople };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; operation.current += 1; controller.current?.abort(); if (photoUrl.current) URL.revokeObjectURL(photoUrl.current); };
  }, []);
  useEffect(() => { if (!active || disabled) { operation.current += 1; controller.current?.abort(); setBusy(false); setStatus(''); } }, [active, disabled]);
  const analyze = async (value, signal, turn) => {
    let resolving = false;
    try {
      const current = latest.current;
      let parsed = parseManualProductionSource(value, { rows: current.report.rows, shift: current.report.shift, sectorName: current.sectorName });
      if (current.onResolvePeople && !parsed.errors.length && parsed.date && parsed.absences.length) {
        resolving = true; setBusy(true); setStatus('Buscando colaboradores no cadastro do turno…');
        parsed = await current.onResolvePeople(parsed, { signal });
      }
      if (!mounted.current || signal?.aborted || turn !== operation.current) return null;
      setAnalysis(parsed); setError(''); setStatus(''); return parsed;
    }
    catch (cause) { if (mounted.current && turn === operation.current && !signal?.aborted) { setAnalysis(null); setStatus(''); setError(cause.message); } }
    finally { if (resolving && mounted.current && turn === operation.current) setBusy(false); }
  };
  const analyzeMessage = () => {
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    void analyze(text, abort.signal, ++operation.current);
  };
  const register = async (parsed, signal) => {
    setRegistering(true); setBusy(true); setError('');
    const targetDate = parsed.date || latest.current.report.date;
    setStatus('Registrando produção de ' + targetDate.split('-').reverse().join('/') + '…');
    try {
      const result = await latest.current.onRegister(parsed, { signal });
      if (!mounted.current) return;
      setAnalysis(null); setText(''); setPhoto(null);
      if (photoUrl.current) { URL.revokeObjectURL(photoUrl.current); photoUrl.current = null; }
      const summary = result?.importSummary;
      setStatus(summary?.registered === 0 ? 'Esses dados já estão registrados. Nenhuma quantidade foi adicionada. Pronto para outra imagem.' : 'Produção registrada em ' + targetDate.split('-').reverse().join('/') + '.' + (summary?.skipped ? ` ${summary.skipped} registro(s) já lançado(s) preservado(s).` : '') + ' Pronto para outra imagem.');
    } catch (cause) {
      if (mounted.current) { if (cause.analysis) setAnalysis(cause.analysis); setStatus(''); setError(cause.message || 'Não foi possível registrar. Os dados reconhecidos foram mantidos para tentar novamente.'); }
    } finally { if (mounted.current) { setRegistering(false); setBusy(false); } }
  };
  const chooseImage = async event => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || disabled) return;
    try { assertPiecePhoto(file); } catch (cause) { setError(cause.message); return; }
    controller.current?.abort();
    const turn = ++operation.current, abort = new AbortController(); controller.current = abort;
    if (photoUrl.current) URL.revokeObjectURL(photoUrl.current);
    photoUrl.current = URL.createObjectURL(file); setPhoto({ name: file.name, url: photoUrl.current });
    setBusy(true); setError(''); setAnalysis(null); setStatus('Abrindo imagem…');
    try {
      const { readManualReportImage } = await import('@/lib/manualReportImageText');
      if (abort.signal.aborted) return;
      const result = await readManualReportImage(file, { signal: abort.signal, onProgress: message => { if (mounted.current && turn === operation.current) setStatus(message); } });
      if (!mounted.current || turn !== operation.current) return;
      setText(result);
      const parsed = await analyze(result, abort.signal, turn);
      if (parsed && latest.current.onRegister) {
        const issue = automaticManualImportIssue(parsed, latest.current.report);
        if (issue) setStatus(issue + ' Confira os dados abaixo.');
        else await register(parsed, abort.signal);
      }
    } catch (cause) {
      if (mounted.current && turn === operation.current) { setStatus(''); setError(cause.name === 'AbortError' ? 'Leitura cancelada. Você pode escolher outra imagem ou colar a mensagem.' : cause.message); }
    } finally { if (mounted.current && turn === operation.current) setBusy(false); }
  };
  const changeEntry = (id, update) => { setError(''); setAnalysis(old => ({ ...old, entries: old.entries.map(entry => entry.id === id ? { ...entry, ...update } : entry) })); };
  const changeAbsence = (id, update, selectedPerson = false) => { setError(''); setAnalysis(old => ({ ...old, absences: old.absences.map(item => {
    if (item.id !== id) return item;
    const changedIdentity = !selectedPerson && item.personMatch && ['name', 'cell_name', 'shift'].some(key => key in update);
    return { ...item, ...(changedIdentity ? { employee_id: null, operator_id: null, registration: '', sourceName: update.name || item.sourceName || item.name, personMatch: 'pending', personCandidates: [], registeredCell: '', matchFrom: '' } : {}), ...update };
  }) })); };
  const apply = () => {
    try {
      onApply(applyManualProductionImport(report, analysis)); setAnalysis(null);
      setError(''); setStatus('Dados preenchidos. Revise e clique em Salvar / atualizar relatório para registrar.');
    } catch (cause) { setError(cause.message); }
  };
  const selected = analysis?.entries.filter(entry => entry.selected) || [];
  const selectedCount = selected.length + (analysis?.absences || []).filter(item => item.selected !== false).length + ['atrLots', 'evidencePattern', 'notes'].filter(field => analysis?.[field]).length;
  const dateMismatch = !onRegister && analysis?.date && analysis.date !== report.date;
  return <section className="min-w-0 rounded-xl border border-border" aria-label="Importar produção de imagem ou mensagem">
    <Button type="button" variant="ghost" className="h-auto w-full justify-start whitespace-normal p-3 text-left" aria-expanded={open} disabled={disabled || busy} onClick={() => { if (open) controller.current?.abort(); setOpen(value => !value); }}><ImagePlus className="mr-2 size-5 shrink-0" />Importar imagem ou mensagem</Button>
    {open && <div className="manual-import-columns border-t p-3 sm:p-4"><div className="manual-import-source"><h3 className="mb-3 font-bold">1. Origem da informação</h3>
      <p className="text-sm text-muted-foreground">{onRegister ? 'Escolha uma foto/print: o sistema identifica e registra automaticamente a produção na data e nos turnos informados na imagem. Preenche somente o que ainda não foi lançado; turnos já registrados são preservados. Se algum dado precisar de correção, confira abaixo antes de registrar.' : 'Escolha uma foto/print da produção ou cole a mensagem. A leitura da imagem acontece neste aparelho. Confira os dados antes de preencher; o registro é feito pelo botão Salvar / atualizar relatório.'}</p>
      <fieldset disabled={disabled || busy} className="grid gap-2 sm:grid-cols-2 disabled:opacity-60">
        <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border p-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring"><ImagePlus className="mr-2 size-4" />Escolher imagem / galeria<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/bmp" aria-label="Imagem da produção manual" onChange={chooseImage} /></label>
        <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border p-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring"><Camera className="mr-2 size-4" />Tirar foto<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/bmp" capture="environment" aria-label="Fotografar produção manual" onChange={chooseImage} /></label>
      </fieldset>
      <p className="text-xs text-muted-foreground">JPG, PNG, WebP ou BMP · até 12 MB. Na primeira leitura, o aparelho carrega o leitor de texto. Enquadre somente o relatório, com boa iluminação.</p>
      {photo && <details className="min-w-0 text-sm"><summary className="cursor-pointer break-words">Ver imagem: {photo.name}</summary><img src={photo.url} alt="Prévia da imagem de produção escolhida" className="mt-2 max-h-72 w-full rounded-lg border object-contain" /></details>}
      {busy && !registering && <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>Cancelar leitura da imagem</Button>}
      <label className="block space-y-2 text-sm font-semibold"><span className="flex items-center gap-2"><MessageSquareText className="size-4" />Mensagem ou texto extraído da imagem</span><textarea aria-label="Mensagem de produção para importar" className={control + ' min-h-40 font-normal'} placeholder={'Data: 21/10/2026\nTurno: 2º\nSupervisor: Gil\nPeças embaladas: 1.089 peças'} maxLength={MANUAL_IMPORT_MAX_TEXT} value={text} disabled={disabled || busy} onChange={event => { setText(event.target.value); setAnalysis(null); setError(''); setStatus(''); }} /></label>
      <p className="text-xs text-muted-foreground">{onRegister ? 'A importação preenche apenas itens e turnos ainda sem lançamento nesta data. Quantidades já registradas, inclusive zero, são mantidas. O total diário é calculado pela soma dos turnos.' : `Sem turno indicado, a prévia usa ${report.shift}. Quantidades preenchidas substituem o mesmo item e turno; os demais campos são mantidos. O total diário é recalculado pela soma dos turnos.`}</p>
      <div role="group" aria-label="Ações de importação da produção" className={onRegister ? 'grid grid-cols-2 items-stretch gap-2 sm:flex sm:flex-wrap' : 'flex'}>
        <Button type="button" variant="outline" className="h-auto min-h-11 min-w-0 whitespace-normal" disabled={disabled || busy || !text.trim()} onClick={analyzeMessage}>Analisar mensagem</Button>
        {onRegister && <Button type="button" className="h-auto min-h-11 min-w-0 whitespace-normal" disabled={disabled || busy || !analysis?.date || Boolean(analysis?.errors.length) || !selectedCount} onClick={() => register(analysis)}>Registrar produção reconhecida</Button>}
      </div>
      {status && <p role="status" className="flex items-center gap-2 text-sm">{busy && <Loader2 className="size-4 shrink-0 animate-spin" />}{status}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div><div className="manual-import-review"><h3 className="mb-3 font-bold">2. Confira os dados reconhecidos</h3>{!analysis && <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">Escolha uma imagem ou analise uma mensagem para conferir os itens, as quantidades e as ausências reconhecidas.</p>}
      {analysis && <div className="min-w-0 space-y-3 rounded-xl border p-3" role="region" aria-label="Conferir produção reconhecida">
        <h3 className="font-semibold">Confira os dados reconhecidos</h3>
        {onRegister ? <label className="block text-sm font-semibold">Data da produção<Input type="date" aria-label="Data da produção reconhecida" value={analysis.date || ''} disabled={disabled || busy} onChange={event => setAnalysis(old => ({ ...old, date: event.target.value }))} /><span className="font-normal text-xs text-muted-foreground">{analysis.date ? 'O registro será feito nesta data, mesmo que outro dia esteja aberto no Resumo Diário.' : 'A imagem não informou uma data. Selecione o dia da produção.'}</span></label> : <p className="text-sm">Data do relatório: <strong>{report.date.split('-').reverse().join('/')}</strong>{analysis.date && ` · Data encontrada: ${analysis.date.split('-').reverse().join('/')}`}</p>}
        {dateMismatch && <p role="alert" className="text-sm text-destructive">Selecione no relatório a data encontrada antes de importar. Copie o texto acima para usá-lo na data correta.</p>}
        {analysis.errors.map(message => <p key={message} role="alert" className="text-sm text-destructive">{message}</p>)}
        {analysis.warnings.map(message => <p key={message} className="break-words text-xs text-muted-foreground">{message}</p>)}
        {Object.entries(analysis.supervisors).map(([shift, name]) => <label key={shift} className="block text-xs font-semibold">Supervisor · {shift}<Input aria-label={`Supervisor reconhecido · ${shift}`} className="mt-1 min-h-11 text-base sm:text-sm" value={name} maxLength={120} disabled={disabled} onChange={event => setAnalysis(old => ({ ...old, supervisors: { ...old.supervisors, [shift]: event.target.value } }))} /></label>)}
        {Object.keys(analysis.supervisors).length > 0 && <p className="text-xs text-muted-foreground">O supervisor será preenchido somente nos turnos das quantidades selecionadas.</p>}
        {['atrLots', 'evidencePattern', 'notes'].filter(field => analysis[field]).map(field => <label key={field} className="block text-sm">{({ atrLots: 'Lotes em operação no ATR', evidencePattern: 'Padrão da Linha Evidência', notes: 'Observações' })[field]}<Input value={analysis[field]} disabled={disabled || busy} onChange={event => setAnalysis(old => ({ ...old, [field]: event.target.value }))} /></label>)}
        {analysis.entries.map((entry, index) => {
          const row = report.rows.find(row => row.key === entry.rowKey), current = row?.values?.[entry.shift];
          return <fieldset key={entry.id} disabled={disabled} className="min-w-0 space-y-2 rounded-lg border p-3">
            <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4 shrink-0" aria-label={`Importar linha ${index + 1}`} checked={entry.selected} onChange={event => changeEntry(entry.id, { selected: event.target.checked })} /><span className="min-w-0 break-words">{entry.source}</span></label>
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <label className="min-w-0 text-xs">Item<select className={control + ' mt-1'} aria-label={`Item reconhecido ${index + 1}`} value={entry.rowKey} onChange={event => changeEntry(entry.id, { rowKey: event.target.value })}><option value="">Selecione o item</option>{report.rows.map(item => <option key={item.key} value={item.key}>{item.section} · {item.label} ({REPORT_UNITS[item.unit]})</option>)}</select></label>
              <label className="min-w-0 text-xs">Turno<select className={control + ' mt-1'} aria-label={`Turno reconhecido ${index + 1}`} value={entry.shift} onChange={event => changeEntry(entry.id, { shift: event.target.value })}><option value="">Selecione o turno</option>{REPORT_SHIFTS.map(shift => <option key={shift}>{shift}</option>)}</select></label>
              <label className="min-w-0 text-xs">Quantidade ({REPORT_UNITS[row?.unit || entry.unit] || 'unidade a conferir'})<Input aria-label={`Quantidade reconhecida ${index + 1}`} className="mt-1 min-h-11 text-base sm:text-sm" type="number" min="0" max="999999999" step={row?.unit === 'meters' ? '.01' : '1'} inputMode={row?.unit === 'meters' ? 'decimal' : 'numeric'} value={entry.value} onChange={event => changeEntry(entry.id, { value: event.target.value })} /></label>
            </div>
            {(!onRegister || analysis.date === report.date) && current !== '' && current != null && <p className="text-xs text-muted-foreground">Valor atual neste item/turno: {Number(current).toLocaleString('pt-BR')}. {onRegister ? 'Lançamentos confirmados no banco serão preservados.' : 'Será substituído pela quantidade revisada.'}</p>}
          </fieldset>;
        })}
        {(analysis.absences || []).map((item, index) => <fieldset key={item.id} disabled={disabled || busy} className="min-w-0 space-y-2 rounded-lg border p-3">
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={item.selected !== false} onChange={event => changeAbsence(item.id, { selected: event.target.checked })} />Absenteísmo · {item.name}</label>
          {item.personMatch === 'matched' ? <p className="text-xs text-muted-foreground">Colaborador encontrado no {item.shift}{item.registration ? ` · Matrícula ${item.registration}` : ''}.{item.registeredCell && item.registeredCell !== item.cell_name ? ` Cadastro: ${item.registeredCell}. Célula informada no relatório: ${item.cell_name}.` : ''}</p>
            : item.personMatch ? <p className="text-sm text-destructive">{item.personMatch === 'ambiguous' ? 'Mais de um colaborador encontrado. Escolha a pessoa correta.' : 'Confira o nome cadastrado para este turno.'}</p>
              : <p className="text-xs text-muted-foreground">O nome será mantido como informado, sem vincular automaticamente uma pessoa pelo primeiro nome.</p>}
          {item.personCandidates?.length > 0 && <label className="block text-xs">Colaborador do cadastro<select className={control} aria-label={`Colaborador do cadastro ${index + 1}`} value={item.personMatch === 'matched' ? manualImportPersonKey(item) : ''} onChange={event => {
            const person = item.personCandidates.find(candidate => manualImportPersonKey(candidate) === event.target.value);
            if (person) changeAbsence(item.id, chooseManualImportPerson(item, person), true);
          }}><option value="">Selecione o colaborador</option>{item.personCandidates.map(person => <option key={manualImportPersonKey(person)} value={manualImportPersonKey(person)}>{person.name}{person.registration ? ` · ${person.registration}` : ''}</option>)}</select></label>}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs">Nome<Input aria-label={`Nome da ausência reconhecida ${index + 1}`} value={item.name} onChange={event => changeAbsence(item.id, { name: event.target.value })} /></label>
            <label className="text-xs">Célula<Input aria-label={`Célula da ausência reconhecida ${index + 1}`} value={item.cell_name} onChange={event => changeAbsence(item.id, { cell_name: event.target.value })} /></label>
            <label className="text-xs">Turno<select className={control} aria-label={`Turno da ausência reconhecida ${index + 1}`} value={item.shift} onChange={event => changeAbsence(item.id, { shift: event.target.value, shiftExplicit: true })}>{REPORT_SHIFTS.map(shift => <option key={shift}>{shift}</option>)}</select></label>
            <label className="text-xs">Tipo<select className={control} aria-label={`Tipo da ausência reconhecida ${index + 1}`} value={item.type} onChange={event => changeAbsence(item.id, { type: event.target.value })}>{Object.entries(ABSENCE_TYPES).filter(([type]) => type !== 'ausencia').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          </div>
          {item.type === 'parcial' && <label className="block text-xs">Horas de falta parcial<Input type="number" min=".01" max="24" step=".25" aria-label={`Horas da ausência reconhecida ${index + 1}`} value={item.hours} onChange={event => changeAbsence(item.id, { hours: event.target.value })} /></label>}
          <label className="block text-xs">Justificativa informada<Input aria-label={`Justificativa da ausência reconhecida ${index + 1}`} value={item.reason} onChange={event => changeAbsence(item.id, { reason: event.target.value })} /></label>
        </fieldset>)}
        {!onRegister && <Button type="button" className="h-auto min-h-11 w-full whitespace-normal sm:w-auto" disabled={disabled || busy || (analysis.date && analysis.date !== report.date) || Boolean(analysis.errors.length) || !selectedCount} onClick={apply}>Preencher relatório com {selected.length} quantidade(s){selectedCount > selected.length ? ' e ocorrências' : ''}</Button>}
      </div>}</div>
    </div>}
  </section>;
}

