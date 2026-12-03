import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import CameraScannerAdapter from '@/lib/readers/CameraScannerAdapter';

// Leitura única de um código de peça pela câmera do celular. A câmera só liga
// enquanto o diálogo está aberto e é liberada na primeira leitura válida, ao
// fechar ou ao desmontar. Quem chama decide o que fazer com o código lido.
function CameraView({ onDetected, onClose }) {
  const video = useRef(null);
  const [status, setStatus] = useState('starting');
  const [message, setMessage] = useState('Solicitando acesso à câmera…');
  // A câmera não reinicia quando a página pai renderiza de novo.
  const detectedRef = useRef(onDetected);
  detectedRef.current = onDetected;

  useEffect(() => {
    if (!video.current) return undefined;
    let alive = true;
    let detected = false;
    const scanner = new CameraScannerAdapter({
      videoElement: video.current,
      onError: cause => { if (alive) { setStatus('error'); setMessage(cause?.message || 'Não foi possível ler pela câmera. Digite ou bipe o código no campo.'); } },
    });
    scanner.onTagRead(async reading => {
      const code = String(reading?.rawValue ?? reading?.raw_value ?? reading?.tagValue ?? '').trim();
      if (!alive || detected || !code) return;
      detected = true;
      navigator.vibrate?.(80);
      await scanner.disconnect();
      if (alive) detectedRef.current(code);
    });
    void (async () => {
      try {
        await scanner.connect();
        if (!alive) { await scanner.disconnect(); return; }
        await scanner.startReading();
        if (alive) { setStatus('reading'); setMessage('Aponte para o código de barras ou QR Code da etiqueta da peça.'); }
      } catch (cause) {
        await scanner.disconnect();
        if (!alive || cause?.name === 'AbortError') return;
        const denied = cause?.name === 'NotAllowedError' || /permiss/i.test(cause?.message || '');
        setStatus('error');
        setMessage(denied ? 'Permita o acesso à câmera no navegador ou digite o código no campo.' : cause?.message || 'Não foi possível abrir a câmera. Digite ou bipe o código no campo.');
      }
    })();
    return () => { alive = false; void scanner.disconnect(); };
  }, []);

  return <>
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-md bg-black">
      <video ref={video} muted playsInline className="h-full w-full object-cover" aria-label="Imagem da câmera" />
      {status === 'starting' && <div className="absolute inset-0 grid place-items-center text-white"><Loader2 aria-hidden="true" className="size-6 animate-spin" /></div>}
    </div>
    <p role={status === 'error' ? 'alert' : 'status'} className="text-sm text-muted-foreground">{message}</p>
    <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{status === 'error' ? 'Digitar o código' : 'Cancelar'}</Button></DialogFooter>
  </>;
}

export default function PieceCodeCameraDialog({ open, onOpenChange, onDetected }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto p-4">
      <DialogHeader className="text-left">
        <DialogTitle className="flex items-center gap-2"><Camera aria-hidden="true" className="size-5" />Ler peça pela câmera</DialogTitle>
        <DialogDescription>A leitura localiza o lote, o pedido e a peça, como ao bipar com o leitor.</DialogDescription>
      </DialogHeader>
      {open && <CameraView onDetected={code => { onOpenChange(false); onDetected(code); }} onClose={() => onOpenChange(false)} />}
    </DialogContent>
  </Dialog>;
}
