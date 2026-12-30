import { FileDown, FileText, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const size = bytes => bytes >= 1e6 ? `${(bytes / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1e3)).toLocaleString('pt-BR')} KB`;

/** Aparece só quando a lista de aplicativos não pôde abrir sozinha: pede um novo toque ou oferece o arquivo. */
export default function ShareReportDialog({ pdf, supported, error, onShare, onDownload, onClose }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="leoflow-design-dialog load-dialog">
      <DialogHeader><DialogTitle>{supported ? 'Relatório pronto para enviar' : 'Este navegador não envia arquivos'}</DialogTitle>
        <DialogDescription>{supported ? 'Toque em Compartilhar para escolher o aplicativo ou a pessoa. O arquivo não é baixado.'
          : 'No celular e no Chrome ou Edge do Windows, o envio abre direto. Aqui, baixe o PDF e anexe na conversa ou no e-mail.'}</DialogDescription></DialogHeader>
      <div className="load-share-file"><FileText aria-hidden="true" /><div><strong>{pdf.file.name}</strong><small>{pdf.title} · {size(pdf.file.size)}</small></div></div>
      {error && <p role="alert" className="load-form-error">{error}</p>}
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button type="button" variant={supported ? 'outline' : 'default'} onClick={onDownload}><FileDown className="size-4" />Baixar PDF</Button>
        {supported && <Button type="button" onClick={onShare} autoFocus><Share2 className="size-4" />Compartilhar</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
