import { RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/card';

const PHASE_LABELS = {
  preparing: 'Preparando a importação…',
  archiving: 'Salvando o arquivo original…',
  production: 'Confirmando peças para produção…',
  images: 'Produção confirmada. Processando imagens…',
  completed: 'Importação concluída',
  partial: 'Importação concluída com pendências',
  error: 'Importação interrompida',
};
const IMAGE_PHASE_LABELS = {
  waiting: 'Aguardando a confirmação das peças',
  blocked: 'Imagens não enviadas. Corrija a importação das peças para continuar',
  preparing: 'Conferindo imagens já salvas',
  checking: 'Validando imagem',
  uploading: 'Enviando imagem',
  linking: 'Associando imagem ao lote',
  analyzing: 'Conferindo bordos da imagem',
  processing: 'Processando imagens',
  completed: 'Envio de imagens concluído',
  no_matches: 'Nenhuma imagem enviada para este arquivo',
  partial: 'Imagens com pendências',
  error: 'Envio de imagens interrompido',
};

function ProgressBar({ label, value, text }) {
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={value} aria-valuetext={text} className="h-2 w-full overflow-hidden rounded-full bg-secondary">
    <div className="h-full bg-[#2d9c4a] transition-all duration-300" style={{ width: `${value}%` }} />
  </div>;
}

export default function PcpImportUploadProgress({ progress, images, busy }) {
  if (!progress) return null;
  const piecePercent = progress.total > 0 ? Math.min(100, Math.floor(progress.processed / progress.total * 100)) : 0;
  const confirmedImages = (images?.saved || 0) + (images?.unchanged || 0);
  const imagesSettled = ['completed', 'partial', 'error', 'no_matches'].includes(images?.phase);
  // 100% is reserved for confirmed image records after all upload workers settle.
  const imagePercent = images?.total > 0
    ? Math.min(imagesSettled ? 100 : 99, Math.floor(confirmedImages / images.total * 100)) : 0;
  return <Card className="space-y-4 border border-[#2d9c4a]/40 bg-[#2d9c4a]/5 p-5" aria-label="Andamento da importação PCP">
    <div className="space-y-1" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-sm font-semibold">
        {busy && <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[#2d9c4a]" />}
        {PHASE_LABELS[progress.phase]}
      </p>
      <p className="break-words text-xs text-muted-foreground">Arquivo {progress.currentFileIndex} de {progress.totalFiles}: {progress.currentFileName}</p>
      {progress.message && <p className="text-xs">{progress.message}</p>}
    </div>
    <div className="space-y-2">
      <p className="flex flex-wrap justify-between gap-2 text-xs"><span>CSV / planilha: {progress.processed} / {progress.total} peças confirmadas</span><strong>{piecePercent}%</strong></p>
      <ProgressBar label="Progresso das peças" value={piecePercent} text={`${progress.processed} de ${progress.total} peças confirmadas`} />
    </div>
    {images && <div className="space-y-2 border-t border-border/60 pt-3" role="status" aria-live="polite">
      <p className="flex flex-wrap justify-between gap-2 text-xs"><span>Imagens: {images.completed} / {images.total} processadas</span><strong>{imagePercent}% confirmadas</strong></p>
      <ProgressBar label="Progresso das imagens" value={imagePercent} text={`${confirmedImages} de ${images.total} imagens confirmadas; ${images.failed || 0} falhas`} />
      <p className="break-words text-xs">{IMAGE_PHASE_LABELS[images.phase]}{images.currentFile ? `: ${images.currentFile}` : ''}</p>
      {images.total === 0 && images.phase !== 'waiting' && <p className="text-xs">Nenhuma imagem correspondente para este arquivo.</p>}
      <p className="text-xs">{images.saved || 0} salva(s) · {images.unchanged || 0} já existente(s) · {images.failed || 0} falha(s)</p>
      {(images.unmatched > 0 || images.conflicts > 0 || images.rejected > 0) && <p className="text-xs text-amber-700 dark:text-amber-400">
        {images.unmatched || 0} sem correspondência · {images.conflicts || 0} nomes repetidos · {images.rejected || 0} ignoradas
      </p>}
      {images.error && <p role="alert" className="break-words text-xs text-amber-700 dark:text-amber-400">{images.error}</p>}
    </div>}
  </Card>;
}
