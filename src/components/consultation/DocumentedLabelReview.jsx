import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { documentedReferenceDimensions } from '@/lib/documentedLabelReference.mjs';

export default function DocumentedLabelReview({ request, onClose, onGenerate }) {
  const [measurements, setMeasurements] = useState(() => Object.fromEntries(request.rows.map(row => [row.id, documentedReferenceDimensions(row)])));
  const [confirmed, setConfirmed] = useState(false);
  const [reviewedAt, setReviewedAt] = useState(null);
  const invalid = Object.values(measurements).some(values => Object.values(values).some(value => value !== null && value !== '' &&
    (!Number.isFinite(Number(value)) || Number(value) <= 0 || Number(value) > 1000000)));
  const change = (id, key, value) => { setConfirmed(false); setReviewedAt(null); setMeasurements(current => ({ ...current, [id]: { ...current[id], [key]: value } })); };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[92dvh] w-[calc(100vw_-_1rem)] max-w-3xl overflow-y-auto">
      <DialogHeader className="text-left"><DialogTitle>Conferir etiquetas dos produtos do CSV</DialogTitle><DialogDescription>Os produtos abaixo não têm peça física individual vinculada. A etiqueta identifica o produto e sua origem, com esquema ilustrativo e sem código de coleta ou programa de usinagem.</DialogDescription></DialogHeader>
      <p className="text-sm">Confira as medidas sugeridas pela descrição. Você pode corrigir ou deixar em branco o que não estiver confirmado; os campos vazios ficam como não informados na etiqueta. Esta revisão vale somente para o PDF.</p>
      <div className="space-y-4">{request.rows.map(row => <section key={row.id} className="space-y-2 rounded-xl border p-3">
        <h3 className="break-words text-sm font-bold">{row.source_item_code || 'Produto do CSV'} · Pedido {row.order_number || 'não informado'}</h3>
        <p className="break-words text-sm">{row.source_description || row.piece_name}</p>
        <p className="break-words text-xs text-muted-foreground">{row.source_file_name} · linha {row.source_row} · quantidade {row.quantity}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{[['length', 'Comprimento'], ['width', 'Largura'], ['thickness', 'Espessura']].map(([key, label]) => <label key={key} className="text-xs font-medium">{label} (mm)<Input type="number" min="0.01" max="1000000" step="any" aria-label={`${label} do item ${row.source_item_code || row.source_row}`} value={measurements[row.id][key] ?? ''} placeholder="Não informada" onChange={event => change(row.id, key, event.target.value)} /></label>)}</div>
      </section>)}</div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={event => { setConfirmed(event.target.checked); setReviewedAt(event.target.checked ? Date.now() : null); }} className="mt-1" />Conferi os produtos e as medidas; quero gerar etiquetas de identificação do CSV com esquema ilustrativo.</label>
      {invalid && <p role="alert" className="text-sm text-destructive">Informe medidas positivas de até 1.000.000 mm ou deixe o campo vazio.</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancelar</Button><Button disabled={!confirmed || invalid} onClick={() => {
        if (!reviewedAt || Date.now() - reviewedAt > 60000) { setConfirmed(false); setReviewedAt(null); return; }
        onGenerate(measurements);
      }}>Gerar etiquetas conferidas</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
