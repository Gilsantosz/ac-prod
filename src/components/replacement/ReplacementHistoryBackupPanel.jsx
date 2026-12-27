import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudUpload, ExternalLink, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { backupReplacementHistory, getReplacementHistoryBackupStatus, replacementBackupDue } from '@/lib/replacementHistoryBackupService';

const savedAt = value => new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const DRIVE_PROBLEMS = {
  not_configured: 'Configure a pasta do Google Drive em Downloads e Backups para salvar o histórico.',
  connection_required: 'Reconecte o Google Drive em Downloads e Backups para salvar o histórico.',
  unavailable: 'O Google Drive não respondeu agora. O backup será tentado de novo no próximo acesso.',
};

/**
 * Mounted for administrators and managers on the Replacement page: it saves
 * the closed year (and, weekly, the current one) without anyone opening it.
 * `visible` only controls the panel in the history tab.
 */
export default function ReplacementHistoryBackupPanel({ currentYear, visible }) {
  const queryClient = useQueryClient();
  const attempted = useRef(new Set());
  const status = useQuery({
    queryKey: ['replacement-history-backup', currentYear],
    queryFn: () => getReplacementHistoryBackupStatus([currentYear - 1, currentYear]),
    staleTime: 10 * 60_000, refetchOnWindowFocus: false, retry: false,
  });
  const backup = useMutation({
    mutationFn: ({ year }) => backupReplacementHistory(year),
    onSuccess: data => {
      queryClient.invalidateQueries({ queryKey: ['replacement-history-backup'] });
      if (data.status === 'saved') toast.success(`Histórico de reposições de ${data.year} salvo no Google Drive (${data.rows.toLocaleString('pt-BR')} registros).`);
    },
    onError: (error, { auto }) => { if (!auto) toast.error(error.message); },
  });
  const due = replacementBackupDue(status.data);
  useEffect(() => {
    if (!due || backup.isPending || attempted.current.has(due)) return;
    attempted.current.add(due);
    backup.mutate({ year: due, auto: true });
  }, [due, backup]);

  if (!visible) return null;
  const drive = status.data?.drive;
  return <section aria-label="Backup anual do histórico" className="space-y-2 rounded-lg border border-border/60 bg-secondary/10 p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 text-sm font-bold"><CloudUpload className="h-4 w-4 text-primary" />Backup anual no Google Drive</p>
      {status.data?.folder?.webViewLink && <a className="inline-flex items-center gap-1 font-semibold text-primary underline" href={status.data.folder.webViewLink} target="_blank" rel="noopener noreferrer">Abrir pasta no Drive<ExternalLink className="h-3.5 w-3.5" /></a>}
    </div>
    <p className="text-muted-foreground">A contagem do histórico zera em 1º de janeiro. Antes disso o ano fica salvo em planilha Excel (.xlsx, editável) na pasta do Drive configurada em Downloads e Backups: a cópia do ano em andamento é atualizada toda semana e a do ano encerrado é feita no primeiro acesso de janeiro. Os registros continuam no sistema e podem ser filtrados por ano e mês abaixo.</p>
    {status.isPending ? <p role="status" className="flex items-center gap-2"><RefreshCw className="h-3.5 w-3.5 animate-spin" />Consultando o backup no Drive…</p>
      : status.isError ? <p role="status" className="text-amber-800 dark:text-amber-200">{status.error.message}</p>
      : <>
        {DRIVE_PROBLEMS[drive] && <p role="status" className="text-amber-800 dark:text-amber-200">{DRIVE_PROBLEMS[drive]} <Link className="font-semibold underline" to="/downloads-backups">Abrir Downloads e Backups</Link></p>}
        <ul className="space-y-1.5">{status.data.years.map(entry => {
          const running = backup.isPending && backup.variables?.year === entry.year;
          return <li key={entry.year} className="flex flex-col gap-2 rounded-md bg-card p-2 sm:flex-row sm:items-center sm:justify-between">
            <span><strong className="tabular-nums">{entry.year}</strong>{entry.complete_year ? ' (encerrado)' : ' (em andamento)'} · {entry.rows.toLocaleString('pt-BR')} reposições concluídas ou canceladas · {running ? 'salvando no Drive…'
              : entry.file ? <>salvo em {savedAt(entry.file.modifiedTime)} ({entry.file.complete ? 'ano completo' : 'parcial'}){entry.file.webViewLink && <> · <a className="font-semibold text-primary underline" href={entry.file.webViewLink} target="_blank" rel="noopener noreferrer">abrir planilha</a></>}</>
              : entry.rows ? 'ainda não salvo' : 'nada a salvar'}</span>
            <Button size="sm" variant="outline" className="h-8 shrink-0" disabled={!entry.rows || backup.isPending || drive !== 'connected'}
              onClick={() => backup.mutate({ year: entry.year, auto: false })}>{running ? 'Salvando…' : `Salvar ${entry.year} agora`}</Button>
          </li>;
        })}</ul>
        {backup.isError && backup.variables?.auto && <p role="status" className="text-amber-800 dark:text-amber-200">O backup automático não foi concluído: {backup.error.message}</p>}
      </>}
  </section>;
}
