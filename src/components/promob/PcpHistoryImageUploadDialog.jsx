import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import UploadProgress from '@/components/ui/UploadProgress';
import { usePcpImportSession } from '@/hooks/usePcpImportSession';
import { notifyPcpImagesSaved } from '@/lib/pcpImageHistoryQuery';
import PcpImagesPanel from './PcpImagesPanel';

export default function PcpHistoryImageUploadDialog({ batch, onClose }) {
  const imageUpload = usePcpImportSession({ imagesOnly: true });
  const { scope, state } = imageUpload;
  const client = useQueryClient();
  const [images, setImages] = useState([]);
  const [busy, setBusy] = useState(false);
  const hasPendingJob = Boolean(state.fileItems.length && (state.importing || ['paused', 'failed'].includes(state.status)));
  const belongsToBatch = state.fileItems.length > 0
    && state.fileItems.every(item => item.preview?.import_batch_id === batch.id);
  // Reopening the dialog reuses the durable image selection for this batch.
  // A different batch's paused upload must be resumed before starting another.
  useEffect(() => {
    if (belongsToBatch && state.images.length) setImages(state.images);
  }, [belongsToBatch, state.images]);
  const onImagesSaved = useCallback(batchId => notifyPcpImagesSaved({
    accountId: scope.accountId, sectorId: scope.sectorId, generation: scope.generation, batchId,
  }, client), [scope.accountId, scope.sectorId, scope.generation, client]);

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>Carregar imagens do lote {batch.general_lot_code || batch.file_name}</DialogTitle>
        <DialogDescription>
          Selecione a pasta de imagens. O sistema usa as referências do CSV já importado para vincular os desenhos às peças deste lote, preservando a produção registrada.
        </DialogDescription>
      </DialogHeader>
      {state.restoring ? <UploadProgress title="Recuperando o envio de imagens" description="Conferindo se há um envio salvo para retomada." />
        : hasPendingJob && !belongsToBatch ? <p role="status" className="rounded-xl border border-amber-500/30 p-4 text-sm">
          Há um envio de imagens de outro lote em andamento ou aguardando retomada. Conclua esse envio em Importar arquivos antes de iniciar outro.
        </p> : <div className="space-y-4">
          <PcpImagesPanel existingBatch={batch} images={images} setImages={setImages} busy={busy}
            onBusyChange={setBusy} imageUpload={imageUpload} onImagesSaved={onImagesSaved} />
        </div>}
      <DialogFooter className="gap-3 sm:items-center">
        {state.importing && <p className="text-xs text-muted-foreground">O envio continua se você fechar esta janela.</p>}
        <Button variant="outline" onClick={onClose}>Fechar</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
