import { FileDown, FileText, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const size = bytes => bytes >= 1e6 ? `${(bytes / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1e3)).toLocaleString('pt-BR')} KB`;
const COPY = {
  expired: ['Relatório pronto para enviar', 'Toque em Compartilhar para escolher o aplicativo ou a pessoa. O arquivo não é baixado.'],
  refused: ['O aparelho recusou o envio', 'O PDF está pronto. Baixe, toque em Abrir no aviso do celular e use o Compartilhar do leitor de PDF.'],
  unsupported: ['Este navegador não envia arquivos', 'No celular e no Chrome ou Edge do Windows, o envio abre direto. Aqui, baixe o PDF e anexe na conversa ou no e-mail.'],
};

/** Aparece só quando a lista de aplicativos não abriu: pede um novo toque ou mostra o caminho que funciona. */
export default function ShareReportDialog({ pdf, outcome, detail, onShare, onDownload, onClose }) {
  const [title, description] = COPY[outcome], expired = outcome === 'expired';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="leoflow-design-dialog load-dialog">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <div className="load-share-file"><FileText aria-hidden="true" /><div><strong>{pdf.file.name}</strong><small>{pdf.title}</small><small>{size(pdf.file.size)}</small></div></div>
      {detail && <p role="alert" className="load-share-detail"><b>Motivo dado pelo aparelho</b>{detail}</p>}
      <DialogFooter className="gap-2 sm:space-x-0">
        {outcome === 'refused' && <Button type="button" variant="outline" onClick={onShare}><Share2 className="size-4" />Tentar de novo</Button>}
        <Button type="button" variant={expired ? 'outline' : 'default'} onClick={onDownload}><FileDown className="size-4" />Baixar PDF</Button>
        {expired && <Button type="button" onClick={onShare} autoFocus><Share2 className="size-4" />Compartilhar</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
