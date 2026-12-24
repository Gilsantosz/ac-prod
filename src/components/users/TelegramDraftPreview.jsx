import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramErrorLabels, telegramReportAction } from '@/lib/telegramReports';
import { describeTelegramSchedule, telegramNextRunText, telegramPreviewDraft, telegramReportKind } from '@/lib/telegramSchedules';
import { Button } from '@/components/ui/button';
import TelegramMessageText from './TelegramMessageText';

const day = value => value ? value.split('-').reverse().slice(0, 2).join('/') : '';

/** Mensagem das escolhas atuais, montada pelo servidor com dados reais. Não salva nem envia. */
export default function TelegramDraftPreview({ draft, sectorName, botUsername }) {
  const { user } = useAuth();
  const context = getWorkspaceContext();
  const kind = telegramReportKind(draft);
  const wanted = useMemo(() => JSON.stringify(telegramPreviewDraft(draft)), [draft]);
  const [settled, setSettled] = useState(wanted);
  useEffect(() => { const timer = setTimeout(() => setSettled(wanted), 600); return () => clearTimeout(timer); }, [wanted]);
  const incomplete = kind !== 'lot_progress' && !draft.shift_filter?.length;
  const preview = useQuery({
    queryKey: ['telegramDraftPreview', context?.id, context?.generation, user?.id, user?.permission_version, settled],
    queryFn: () => telegramReportAction({ action: 'preview_draft', schedule: JSON.parse(settled) }),
    enabled: Boolean(context?.id && user?.id) && !incomplete, staleTime: 60000, gcTime: 120000, retry: false, refetchOnWindowFocus: false,
  });
  const data = preview.data;
  const loading = !incomplete && (preview.isFetching || settled !== wanted);
  const source = !data ? '' : kind === 'lot_progress' ? `Dados reais do ${sectorName}, neste momento.`
    : data.example ? `Ainda sem produção em ${day(data.requestedDate)}. Exemplo com dados reais de ${day(data.productiveDate)}.` : `Dados reais do ${sectorName} em ${day(data.productiveDate)}.`;
  const parts = data?.parts || [];
  const quiet = data?.skipReason && data.skipReason !== 'REPORT_LOT_FULL_SCOPE_REQUIRED';
  return <div className="telegram-draft-preview space-y-3" aria-busy={loading}>
    <div><h3 className="text-sm font-bold">Prévia no Telegram</h3><p className="text-xs text-muted-foreground" role="status">{loading ? <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3 animate-spin" aria-hidden="true" />Atualizando a prévia…</span> : source || 'A mensagem muda conforme as suas escolhas.'}</p></div>
    {incomplete ? <p className="rounded-lg border p-3 text-sm text-muted-foreground">Selecione pelo menos um turno para ver a mensagem.</p>
      : preview.isError ? <div className="space-y-2 rounded-lg border p-3 text-sm"><p>{preview.error.code === 'REPORT_ACTION_INVALID' ? 'A prévia ao vivo ainda está sendo publicada no servidor. Tente de novo em alguns minutos.' : preview.error.message}</p><Button type="button" variant="outline" size="sm" onClick={() => preview.refetch()}>Tentar novamente</Button></div>
        : data && <div className={`telegram-chat ${loading ? 'opacity-60' : ''}`} role="region" aria-label="Mensagem no Telegram">
          <p className="telegram-chat-bot">{botUsername ? `@${botUsername}` : 'Bot do LeoFlow'}</p>
          {quiet && <p className="telegram-chat-note">{telegramErrorLabels[data.skipReason] || 'Com estes dados, a mensagem não seria enviada.'}</p>}
          {parts.map((part, index) => {
            const chart = part.kind === 'photo' ? data.charts?.[part.chartIndex] : null;
            return <div key={part.index} className="telegram-bubble">
              {chart ? <img src={`data:image/png;base64,${chart.pngBase64}`} width={chart.width} height={chart.height} alt={chart.alt} /> : <p className="telegram-bubble-text"><TelegramMessageText text={part.text} /></p>}
              <p className="telegram-bubble-foot">{parts.length > 1 ? `Mensagem ${index + 1} de ${parts.length} · ` : ''}{draft.time_local?.slice(0, 5)}</p>
            </div>;
          })}
          {parts.some(part => part.button === 'lots') && !data.skipReason && <a className="telegram-chat-button" href="https://leoflow.net/consulta-pedidos" target="_blank" rel="noreferrer">Abrir lotes no LeoFlow<ExternalLink className="size-3.5" aria-hidden="true" /></a>}
        </div>}
    <div className="space-y-1 rounded-xl bg-primary/5 p-3 text-sm"><p className="font-semibold">Resumo do envio</p><p>{describeTelegramSchedule(draft)}</p><p className="text-xs text-muted-foreground">{telegramNextRunText(draft)}</p></div>
  </div>;
}
