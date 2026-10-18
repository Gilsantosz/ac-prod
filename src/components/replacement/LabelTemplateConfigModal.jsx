import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';

export default function LabelTemplateConfigModal({ open, onOpenChange }) {
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-lg rounded-2xl">
    <DialogHeader><DialogTitle>Modelo atual · {PIECE_LABEL_FORMAT.label}</DialogTitle><DialogDescription>Reposição e Consulta usam o mesmo gerador vetorial validado.</DialogDescription></DialogHeader>
    <div className="space-y-3 text-sm"><p>Pedido e lote em destaque, data e hora, dados reais da peça, material e cor, roteiro, desenho e códigos de usinagem e rastreabilidade.</p><p>Sem desenho real, o esquema recebe a advertência “DESENHO NÃO OFICIAL”, também na impressão.</p><p className="text-muted-foreground">A posição do papel é escolhida na emissão. Cadastre na Zebra o mesmo tamanho de papel e use Tamanho real / 100% no PDF. O navegador não altera o driver da impressora.</p></div>
    <DialogFooter><Button onClick={() => onOpenChange(false)}>Fechar</Button></DialogFooter>
  </DialogContent></Dialog>;
}
