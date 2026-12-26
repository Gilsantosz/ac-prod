import { AlertTriangle, CheckCircle2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Resultado da conferência da planilha de metas: o que está pronto, o que está errado em cada linha e o que fazer. */
export default function GoalSheetCheck({ sheet, saving, onImport, onChooseAnother, onClose }) {
  const ready = sheet.goals.length, wrong = sheet.problems.length;
  return (
    <section role="alert" aria-label="Conferência da planilha de metas" className="col-span-full overflow-hidden rounded-2xl border border-amber-300 bg-card shadow-sm dark:border-amber-500/40">
      <header className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-500/30 dark:bg-amber-500/10">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-500 text-white"><AlertTriangle className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-foreground">A planilha tem {plural(wrong, 'linha para corrigir', 'linhas para corrigir')}</p>
          <p className="truncate text-xs text-muted-foreground">{sheet.file} · nada foi gravado ainda</p>
        </div>
        <Button type="button" size="icon" variant="ghost" aria-label="Fechar conferência" onClick={onClose}><X className="size-4" aria-hidden="true" /></Button>
      </header>
      <div className="grid gap-4 p-4 sm:grid-cols-[12rem_1fr]">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-1">
          <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 className="mb-1 size-4" aria-hidden="true" /><strong className="block text-2xl leading-none tabular-nums">{ready}</strong><span className="text-xs">{ready === 1 ? 'meta pronta' : 'metas prontas'}</span></p>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"><AlertTriangle className="mb-1 size-4" aria-hidden="true" /><strong className="block text-2xl leading-none tabular-nums">{wrong}</strong><span className="text-xs">com erro</span></p>
        </div>
        <ol className="max-h-56 divide-y overflow-y-auto rounded-xl border">
          {sheet.problems.map((problem) => <li key={`${problem.line}-${problem.text}`} className="flex gap-3 px-3 py-2 text-sm"><span className="shrink-0 self-start rounded-md bg-muted px-2 py-0.5 text-xs font-bold tabular-nums">Linha {problem.line}</span><span className="min-w-0">{problem.text}</span></li>)}
        </ol>
      </div>
      <footer className="flex flex-wrap gap-2 border-t px-4 py-3">
        <Button type="button" onClick={onChooseAnother} disabled={saving}><Upload className="size-4" aria-hidden="true" />Escolher a planilha corrigida</Button>
        {ready ? <Button type="button" variant="outline" onClick={onImport} disabled={saving}>Importar só {ready === 1 ? 'a linha pronta' : `as ${ready} prontas`}</Button> : null}
      </footer>
    </section>
  );
}
