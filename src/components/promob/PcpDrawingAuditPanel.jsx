import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ClipboardCopy, FileArchive, ImageDown, Play, ScanSearch, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { downloadBlob } from '@/lib/reportBranding';
import { isDrawingAuditProblem } from '@/lib/drawingAudit.mjs';
import { DRAWING_AUDIT_SAMPLE, drawingAuditReportText, drawingAuditSheet, drawingAuditZip, runDrawingAudit } from '@/lib/drawingAuditService';

const number = value => Number(value || 0).toLocaleString('pt-BR');
const clock = ms => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${Math.floor(seconds / 3600)} h ${Math.round(seconds % 3600 / 60)} min`;
};
const stamp = () => new Date().toISOString().slice(0, 16).replace(/\D/g, '');

/** Resumo do relatório para a tela: lidos, recusados e os motivos que pedem olhar o desenho. */
export function drawingAuditSummary(report) {
  const read = report.entries.filter(entry => entry.key.startsWith('leitura: '));
  const ok = read.filter(entry => entry.key.startsWith('leitura: candidate')).reduce((sum, entry) => sum + entry.n, 0);
  const problems = report.entries.filter(entry => isDrawingAuditProblem(entry.key) || entry.key.startsWith('arquivo não baixado')).sort((a, b) => b.n - a.n);
  return { ok, refused: read.reduce((sum, entry) => sum + entry.n, 0) - ok, problems };
}

export default function PcpDrawingAuditPanel({ sectorId = '', sectorName = '' }) {
  const [mode, setMode] = useState('sample');
  const [progress, setProgress] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const controller = useRef(null);
  const running = Boolean(controller.current) && progress?.phase !== 'fim';
  const text = useMemo(() => report ? drawingAuditReportText(report, { sectorName }) : '', [report, sectorName]);
  const summary = useMemo(() => report ? drawingAuditSummary(report) : null, [report]);

  useEffect(() => () => controller.current?.abort(), []);
  // Trocar de setor no meio misturaria desenhos de dois setores: para e descarta.
  useEffect(() => {
    const active = controller.current;
    controller.current = null; active?.abort(); setReport(null); setProgress(null); setError('');
  }, [sectorId]);
  useEffect(() => {
    if (!running) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  const start = async () => {
    const abort = new AbortController();
    controller.current = abort;
    setReport(null); setError(''); setProgress({ phase: 'lista', processed: 0, expected: 0, elapsedMs: 0 });
    try {
      const result = await runDrawingAudit({ mode, signal: abort.signal, onProgress: setProgress });
      if (controller.current !== abort) return;
      setReport(result);
      toast.success(result.cancelled ? 'Conferência interrompida: o relatório mostra o que já foi conferido.' : 'Conferência concluída.');
    } catch (failure) {
      if (controller.current === abort) setError(failure?.message || 'Não foi possível concluir a conferência.');
    } finally {
      if (controller.current === abort) controller.current = null;
      setProgress(current => current && { ...current, phase: 'fim' });
    }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast.success('Relatório copiado. Cole na conversa com o Claude.'); }
    catch { toast.error('Não foi possível copiar. Selecione o texto do relatório abaixo e copie.'); }
  };
  const save = async (kind) => {
    setBusy(kind);
    try {
      if (kind === 'sheet') downloadBlob(await drawingAuditSheet(report, { sectorName }), `conferencia-desenhos-${stamp()}.png`);
      else downloadBlob(drawingAuditZip(report, text), `conferencia-desenhos-${stamp()}.zip`);
    } catch (failure) {
      toast.error(failure?.message || 'Não foi possível gerar o arquivo.');
    } finally { setBusy(''); }
  };

  const percent = progress?.expected ? Math.min(100, progress.processed / progress.expected * 100) : 0;
  const eta = progress?.processed > 5 && progress.expected > progress.processed
    ? progress.elapsedMs / progress.processed * (progress.expected - progress.processed) : null;

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-5">
        <div className="flex items-start gap-3">
          <ScanSearch className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <h2 className="text-base font-semibold">Conferir os desenhos com o leitor do 3D</h2>
            <p className="text-sm text-muted-foreground">
              Abre cada desenho importado {sectorName ? <>no setor <strong>{sectorName}</strong></> : 'neste setor'} com o mesmo leitor do 3D e mostra quais ele não consegue ler e por quê.
              Somente leitura: nada é alterado. Roda neste navegador; deixe esta aba aberta até terminar.
            </p>
          </div>
        </div>
        <fieldset className="grid gap-2 sm:grid-cols-2" disabled={running}>
          <legend className="sr-only">Quantos desenhos conferir</legend>
          {[
            ['sample', `Amostra: ${number(DRAWING_AUDIT_SAMPLE)} mais recentes`, 'Alguns minutos. Pode rodar no turno.'],
            ['all', 'Todos os desenhos', 'Pode levar mais de 1 hora. Prefira fora do turno.'],
          ].map(([value, label, hint]) => (
            <label key={value} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${mode === value ? 'border-primary bg-primary/5' : 'border-border'}`}>
              <input type="radio" name="drawing-audit-mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="mt-1" />
              <span><strong className="block font-semibold">{label}</strong><span className="text-xs text-muted-foreground">{hint}</span></span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          {running
            ? <Button variant="outline" onClick={() => controller.current?.abort()}><Square className="mr-2 h-4 w-4" />Parar</Button>
            : <Button onClick={start}><Play className="mr-2 h-4 w-4" />Iniciar conferência</Button>}
        </div>
        {progress && (
          <div className="space-y-2" aria-live="polite">
            <Progress value={progress.phase === 'lista' ? 0 : percent} aria-label="Andamento da conferência" />
            <p className="text-xs text-muted-foreground">
              {progress.phase === 'lista' ? 'Listando os lotes do setor…'
                : `${number(progress.processed)}${progress.expected >= progress.processed ? ` de ${number(progress.expected)}` : ''} desenhos · lotes ${number(progress.batchesDone)} de ${number(progress.batchesTotal)} · ${clock(progress.elapsedMs)}${running && eta ? ` · faltam cerca de ${clock(eta)}` : ''}`}
            </p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </Card>

      {report && summary && (
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Resultado{report.cancelled ? ' (interrompida)' : ''}</h3>
            <span className="text-xs text-muted-foreground">Leitor {report.reader}</span>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-center">
            {[['Conferidos', report.processed], ['Lidos', summary.ok], ['Não lidos', summary.refused]].map(([label, value]) => (
              <div key={label} className="rounded-lg border p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-lg font-semibold">{number(value)}</dd></div>
            ))}
          </dl>
          {summary.problems.length ? (
            <ul className="divide-y rounded-lg border text-sm">
              {summary.problems.slice(0, 15).map(entry => (
                <li key={entry.key} className="flex items-start justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 break-words">{entry.key}</span><strong className="shrink-0 tabular-nums">{number(entry.n)}</strong>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Nenhum desenho com problema.</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={copy}><ClipboardCopy className="mr-2 h-4 w-4" />Copiar relatório</Button>
            <Button variant="outline" disabled={Boolean(busy)} onClick={() => save('sheet')}><ImageDown className="mr-2 h-4 w-4" />{busy === 'sheet' ? 'Gerando…' : 'Baixar prancha (PNG)'}</Button>
            <Button variant="outline" disabled={Boolean(busy)} onClick={() => save('zip')}><FileArchive className="mr-2 h-4 w-4" />{busy === 'zip' ? 'Gerando…' : 'Baixar tudo (.zip)'}</Button>
          </div>
          <p className="text-xs text-muted-foreground">Para análise, mande o relatório copiado e a prancha (ou o .zip, que traz os desenhos de exemplo).</p>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">Ver o relatório em texto</summary>
            <textarea readOnly value={text} aria-label="Relatório da conferência" className="mt-3 h-64 w-full rounded-md border bg-muted/30 p-2 font-mono text-xs" onFocus={event => event.target.select()} />
          </details>
        </Card>
      )}
    </div>
  );
}
