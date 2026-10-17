import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { RefreshCw, X } from 'lucide-react';

const phases = { waiting: 'Aguardando confirmação do CSV', preparing: 'Conferindo correspondências',
  checking: 'Verificando imagem', uploading: 'Enviando imagem', linking: 'Vinculando à peça',
  analyzing: 'Analisando desenho e bordos', processing: 'Processando imagens', completed: 'Imagens processadas',
  partial: 'Imagens com pendências', cancelled: 'Envio de imagens interrompido pelo usuário', error: 'Imagens pendentes de reenvio' };
function ProgressBar({ label, completed = 0, total }) {
  const percent = total > 0 ? Math.min(100, Math.round(completed / total * 100)) : 0;
  return <div className="space-y-1">
    <div className="flex justify-between gap-3 text-xs font-semibold"><span>{label}</span><span>{total == null ? 'Aguardando' : `${completed} / ${total}${total > 0 ? ` · ${percent}%` : ''}`}</span></div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={total == null ? undefined : percent} className="h-2 overflow-hidden rounded-full bg-secondary">
      <div className="h-full bg-[#2d9c4a] transition-all duration-300" style={{ width: `${percent}%` }} />
    </div>
  </div>;
}
export default function PcpImportProgress({ importing, progress, images, cancelRequested, outcome, onCancel }) {
  if (!importing && !outcome) return null;
  const titles = { completed: 'Importação concluída', partial: 'Importação concluída com pendências',
    cancelled: 'Importação cancelada pelo usuário', paused: 'Importação interrompida: confirme sua sessão', error: 'Importação com erro' };
  return <Card className="p-5 border border-[#2d9c4a]/40 bg-[#2d9c4a]/5 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="flex items-center gap-2 text-sm font-semibold">
        {importing && <RefreshCw className="w-4 h-4 animate-spin text-[#2d9c4a]" />}
        {importing ? cancelRequested ? 'Cancelando após finalizar o envio em andamento…' : 'Importação em andamento' : titles[outcome] || 'Importação finalizada'}
      </p>
      {importing && <Button size="sm" variant="outline" onClick={onCancel} disabled={cancelRequested}><X className="w-4 h-4 mr-1" />Cancelar importação</Button>}
    </div>
    <p className="text-xs break-words">Arquivo {progress.currentFileIndex || 0} de {progress.totalFiles || 0}: {progress.currentFileName || 'Preparando…'}</p>
    <ProgressBar label="CSV / planilha — peças confirmadas" completed={progress.processed} total={progress.total} />
    {images && <div className="space-y-2 border-t border-border pt-3">
      <ProgressBar label="Imagens deste lote — envio e vinculação" completed={images.completed} total={images.total} />
      <p role="status" className="text-xs break-words">{phases[images.phase] || 'Preparando imagens'}{images.currentFile ? `: ${images.currentFile}` : ''}</p>
      {images.error && <p role="alert" className="text-xs text-rose-600">{images.error}</p>}
      <p className="text-xs text-muted-foreground">Salvas: {images.saved || 0} · Já existentes: {images.unchanged || 0} · Falhas: {images.failed || 0} · Conflitos: {images.conflicts || 0} · Sem correspondência neste lote: {images.unmatched || 0}</p>
    </div>}
    <p className="text-xs text-muted-foreground">Você pode navegar pelas páginas do sistema e voltar ao PCP. Mantenha esta aba do navegador aberta. O cancelamento manual preserva peças e imagens já confirmadas.</p>
    {outcome === 'partial' && <p className="text-xs">Confira as pendências. Para reenviar somente imagens, use “Salvar imagens neste lote”, sem importar as peças novamente.</p>}
  </Card>;
}
