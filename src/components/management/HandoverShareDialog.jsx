import { useEffect, useState } from 'react';
import { ClipboardCopy, Download, ExternalLink, Loader2, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { handoverCaption } from '@/lib/shiftCenterAttention';
import { handoverImageFile } from '@/lib/shiftHandoverImage';
import { canShareFiles, shareFiles } from '@/lib/shareFile';
import { whatsappLink } from '@/lib/whatsappLink';

const isTouch = () => window.matchMedia?.('(pointer: coarse)')?.matches === true;
const pasteHint = () => (isTouch() ? 'cole (toque e segure no campo da mensagem)' : `cole com ${/Mac/i.test(navigator.platform || navigator.userAgent || '') ? 'Cmd + V' : 'Ctrl + V'}`);

function download({ file, url }) {
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = file.name; anchor.click();
}
async function copyImage(file) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]); return true; } catch { return false; }
}

/**
 * Envio da passagem de turno: mostra a imagem exata que vai para a conversa. No celular
 * ela segue com a legenda pela lista de aplicativos; no computador o link do WhatsApp só
 * aceita texto, então a imagem é copiada para colar na conversa.
 */
export default function HandoverShareDialog({ summary, onClose }) {
  const [image, setImage] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const caption = handoverCaption(summary), link = whatsappLink(caption);

  // A imagem fica pronta antes do toque: o navegador só aceita o envio até 5 segundos depois dele.
  useEffect(() => {
    let active = true, url = '';
    handoverImageFile(summary).then(file => {
      if (!active) return;
      url = URL.createObjectURL(file); setImage({ file, url });
    }, () => { if (active) setError('Não foi possível montar a imagem. Use Copiar para enviar o texto.'); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [summary]);

  const direct = Boolean(image) && isTouch() && canShareFiles([image.file]);
  const share = async () => {
    const { outcome, detail } = await shareFiles([image.file], 'Passagem de turno', caption);
    if (outcome === 'shared') { onClose(); return; }
    if (outcome === 'expired') setNotice('Toque em Compartilhar imagem mais uma vez.');
    else if (outcome !== 'cancelled') setNotice(`O aparelho não abriu o envio. Baixe a imagem e anexe na conversa.${detail ? ` Motivo: ${detail}` : ''}`);
  };
  const copyAndOpen = async () => {
    const copied = await copyImage(image.file);
    if (!copied) download(image);
    setNotice(copied ? `Imagem copiada. Escolha a conversa no WhatsApp e ${pasteHint()}.` : 'Imagem baixada. Escolha a conversa no WhatsApp e anexe o arquivo.');
    const opened = window.open(link, '_blank');
    if (opened) opened.opener = null;
  };

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="leoflow-design-dialog lf-handover-share">
      <DialogHeader>
        <DialogTitle>Enviar passagem de turno</DialogTitle>
        <DialogDescription>{isTouch() ? 'Confira a imagem e escolha a conversa ou o grupo.' : `A imagem vai copiada e o WhatsApp abre com a legenda. Escolha a conversa e ${pasteHint()}.`}</DialogDescription>
      </DialogHeader>
      {error ? <p role="alert" className="lf-shift-unchecked">{error}</p> : <figure className="lf-handover-share-preview" aria-busy={!image}>
        {image ? <img src={image.url} alt={`Imagem da passagem de turno de ${summary.sectorName}, ${summary.day}, gerada às ${summary.generatedAt}`} />
          : <p role="status"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Montando a imagem…</p>}
        <figcaption>{caption.replaceAll('*', '')}</figcaption>
      </figure>}
      {notice && <p role="status" className="lf-handover-share-notice">{notice}{!direct && <> <a href={link} target="_blank" rel="noopener noreferrer">Abrir o WhatsApp<ExternalLink aria-hidden="true" /></a></>}</p>}
      <DialogFooter className="flex-col gap-2 sm:flex-row-reverse sm:justify-start sm:space-x-0">
        {direct ? <Button type="button" onClick={share}><Share2 className="size-4" />Compartilhar imagem</Button>
          : <Button type="button" disabled={!image} onClick={copyAndOpen}><ClipboardCopy className="size-4" />Copiar e abrir o WhatsApp</Button>}
        <Button type="button" variant="outline" disabled={!image} onClick={() => download(image)}><Download className="size-4" />Baixar imagem</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
