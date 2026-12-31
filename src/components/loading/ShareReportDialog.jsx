import { useEffect, useState } from 'react';
import { ExternalLink, FileDown, FileText, Images, Loader2, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { chromeLink, isSamsungInternet } from '@/lib/shareFile';

const size = bytes => bytes >= 1e6 ? `${(bytes / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1e3)).toLocaleString('pt-BR')} KB`;
const COPY = {
  expired: ['Relatório pronto para enviar', 'Toque em Compartilhar para escolher o aplicativo ou a pessoa. O arquivo não é baixado.'],
  unsupported: ['Este navegador não envia arquivos', 'No celular e no Chrome ou Edge do Windows, o envio abre direto. Aqui, baixe o PDF e anexe na conversa ou no e-mail.'],
};
const refusedCopy = ({ samsung, preparing, ready, pages }) => [
  samsung ? 'O Samsung Internet não envia PDF' : 'O aparelho recusou o PDF',
  [ready || preparing ? 'Envie as páginas em imagens, sem baixar.' : pages ? `São ${pages} páginas, e o celular envia até 10 imagens por vez.` : 'O envio em imagens também não está disponível aqui.',
    samsung ? 'Para mandar o PDF, abra esta tela no Chrome.' : 'Se preferir o PDF, baixe e anexe na conversa.'].join(' '),
];

/** Aparece só quando a lista de aplicativos não abriu: pede um novo toque ou mostra os caminhos que funcionam. */
export default function ShareReportDialog({ pdf, outcome, detail, imagesRefused, onShare, onDownload, onClose }) {
  const [result, setResult] = useState(null), refused = outcome === 'refused', expired = outcome === 'expired', samsung = refused && isSamsungInternet();
  // As imagens ficam prontas antes do toque: o navegador só aceita o envio até 5 segundos depois dele.
  useEffect(() => {
    if (!refused || imagesRefused) return undefined;
    const control = new AbortController();
    import('@/lib/pdfPageImages').then(({ pdfPageImages }) => pdfPageImages(pdf.file, { signal: control.signal }))
      .then(value => { if (!control.signal.aborted) setResult(value); }, () => { if (!control.signal.aborted) setResult({ pages: 0, images: [] }); });
    return () => control.abort();
  }, [pdf, refused, imagesRefused]);
  const preparing = refused && !imagesRefused && !result, images = imagesRefused ? [] : result?.images || [], ready = images.length > 0;
  const [title, description] = refused ? refusedCopy({ samsung, preparing, ready, pages: imagesRefused ? 0 : result?.pages }) : COPY[outcome];
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="leoflow-design-dialog load-dialog load-share-dialog">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <div className="load-share-file"><FileText aria-hidden="true" /><div><strong>{pdf.file.name}</strong><small>{pdf.title}</small><small>{size(pdf.file.size)}{result?.pages > 0 && ` · ${result.pages} ${result.pages === 1 ? 'página' : 'páginas'}`}</small></div></div>
      <DialogFooter className={`flex-col gap-2 sm:space-x-0 ${refused ? 'sm:flex-col' : 'sm:flex-row-reverse sm:justify-start'}`}>
        {expired && <Button type="button" onClick={() => onShare()} autoFocus><Share2 className="size-4" />Compartilhar</Button>}
        {(preparing || ready) && <Button type="button" disabled={preparing} onClick={() => onShare(images)}>
          {preparing ? <><Loader2 className="size-4 animate-spin" />Preparando imagens…</> : <><Images className="size-4" />{images.length === 1 ? 'Enviar em imagem' : `Enviar em ${images.length} imagens`}</>}</Button>}
        {samsung && <Button asChild variant={preparing || ready ? 'outline' : 'default'}><a href={chromeLink()}><ExternalLink className="size-4" />Abrir no Chrome</a></Button>}
        <Button type="button" variant={outcome === 'unsupported' || (refused && !preparing && !ready && !samsung) ? 'default' : 'outline'} onClick={onDownload}><FileDown className="size-4" />Baixar PDF</Button>
      </DialogFooter>
      {detail && <p role="alert" className="load-share-detail">Motivo dado pelo aparelho: {detail}</p>}
    </DialogContent>
  </Dialog>;
}
