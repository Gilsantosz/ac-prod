import { useSyncExternalStore } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

function ProgressRow({ label, completed = 0, total, detail }) {
  const known = Number.isFinite(total) && total > 0;
  const percent = known ? Math.min(100, Math.round(completed / total * 100)) : undefined;
  return <div className="space-y-1.5 min-w-0">
    <div className="flex justify-between gap-3 text-xs font-semibold"><span>{label}</span><span>{known ? `${completed} / ${total} · ${percent}%` : total === 0 ? 'Nenhum arquivo correspondente' : 'Aguardando'}</span></div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      className="h-2 rounded-full bg-secondary overflow-hidden"><div className="h-full bg-[#2d9c4a] transition-all duration-300" style={{ width: `${percent || 0}%` }} /></div>
    {detail && <p className="text-xs text-muted-foreground break-words">{detail}</p>}
  </div>;
}
const titles = {
  completed: 'Importação concluída', partial: 'Importação concluída com pendências',
  cancelled: 'Importação cancelada pelo usuário', error: 'Importação interrompida por erro',
};
const stages = { waiting: 'Aguardando o CSV', matching: 'Conferindo correspondências', validating: 'Validando imagem', uploading: 'Salvando imagem', analyzing: 'Analisando desenho e bordo B1', completed: 'Conferência finalizada', cancelled: 'Envio cancelado' };
export default function PcpImportProgress({ session }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  if (!state.running && ['idle', 'ready'].includes(state.status)) return null;
  const csv = state.importProgress, images = state.imageProgress;
  const cancel = () => {
    if (window.confirm('Cancelar a importação? A etapa já enviada terminará com segurança. Peças e imagens já gravadas serão preservadas.')) session.requestCancel();
  };
  return <Card className="p-4 sm:p-5 border border-[#2d9c4a]/40 bg-[#2d9c4a]/5 space-y-4 min-w-0" aria-label="Andamento da importação PCP">
    <div className="flex items-start justify-between gap-3 flex-wrap">
      <div className="space-y-1 min-w-0"><p role="status" className="text-sm font-semibold flex items-center gap-2">
        {state.running && <RefreshCw className="h-4 w-4 animate-spin shrink-0" />}
        {state.cancelRequested ? 'Cancelamento solicitado — concluindo a etapa em andamento…' : state.running ? state.kind === 'reading' ? 'Lendo e validando arquivos' : state.phase === 'images' ? 'Importando imagens das peças' : 'Importando para produção' : titles[state.status] || state.status}
      </p>{csv?.currentFileName && state.kind === 'production' && <p className="text-xs text-muted-foreground break-all">Arquivo {csv.currentFileIndex} de {csv.totalFiles}: {csv.currentFileName}</p>}</div>
      {state.running && <Button size="sm" variant="outline" disabled={state.cancelRequested} onClick={cancel} className="text-rose-600 gap-1.5"><X className="h-4 w-4" />{state.cancelRequested ? 'Cancelando…' : 'Cancelar importação'}</Button>}
    </div>
    {state.kind === 'reading' ? <p className="text-xs">{state.fileItems.length} / {state.files.length} arquivo(s) analisado(s).</p> : <>
      {state.kind === 'production' && <ProgressRow label="CSV / peças do arquivo atual" completed={csv?.processed} total={csv?.total} detail={state.phase === 'images' ? 'Peças gravadas. A importação continua até finalizar as imagens.' : undefined} />}
      {(state.images.length > 0 || state.kind === 'images') && <ProgressRow label="Imagens do lote atual" completed={images?.completed} total={images?.total} detail={`${stages[images?.stage] || 'Acompanhando imagens'}${images?.fileName ? `: ${images.fileName}` : ''}`} />}
      {images && Number.isFinite(images.total) && <p className="text-xs text-muted-foreground">{images.saved || 0} salva(s) · {images.unchanged || 0} já existente(s) · {images.failed || 0} falha(s){images.pending > 0 ? ` · ${images.pending} pendente(s)` : ''}{images.unmatched > 0 ? ` · ${images.unmatched} sem correspondência` : ''}{images.conflicts > 0 ? ` · ${images.conflicts} nome(s) repetido(s)` : ''}{images.rejected > 0 ? ` · ${images.rejected} ignorada(s)` : ''}</p>}
    </>}
    <p className="text-xs text-muted-foreground">{state.running ? 'Você pode navegar por outras páginas do sistema e voltar ao PCP. Mantenha esta aba aberta e não recarregue o navegador durante o envio.' : state.status === 'cancelled' ? 'Os dados já confirmados foram preservados. Retome os arquivos pendentes ou use “Salvar imagens neste lote”, sem importar as peças novamente.' : state.status === 'partial' ? 'Confira as pendências abaixo. Imagens com falha podem ser reenviadas sem repetir a importação das peças.' : 'Arquivos, resultados e identificadores desta importação permanecem disponíveis até limpar a seleção.'}</p>
  </Card>;
}
