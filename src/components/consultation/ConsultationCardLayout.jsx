import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, LayoutGrid, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { CATEGORY_LABELS } from '@/lib/orderConsultationModel.mjs';
import { consultationCardStorageKey, DEFAULT_CONSULTATION_CARDS, moveConsultationCard, normalizeConsultationCards, SUMMARY_CARD_LABELS } from '@/lib/consultationCardLayout.mjs';

const label = id => SUMMARY_CARD_LABELS[id] || CATEGORY_LABELS[id] || id;
export function useConsultationCardLayout(account, sector) {
  const key = consultationCardStorageKey(account, sector);
  const [record, setRecord] = useState(null);
  const [feedback, setFeedback] = useState('');
  const layout = useMemo(() => {
    if (record?.key === key) return record.layout;
    try { return normalizeConsultationCards(key ? JSON.parse(localStorage.getItem(key)) : null); }
    catch { return normalizeConsultationCards(null); }
  }, [key, record]);
  const save = next => {
    const normalized = normalizeConsultationCards(next);
    let persisted = false;
    if (key) { try { localStorage.setItem(key, JSON.stringify(normalized)); persisted = true; } catch { /* session preference remains usable */ } }
    setRecord({ key, layout: normalized });
    setFeedback(persisted ? 'Organização dos cards salva neste navegador para sua conta e setor.' : 'Organização aplicada nesta sessão; armazenamento local indisponível.');
  };
  return { layout, save, feedback, scope: key || 'session' };
}

export function ConsultationCardGrid({ group, order, className, onMove, children }) {
  return <div className={className}>{order.map(id => <div key={id} className="consultation-card-slot relative min-w-0" data-card-id={id}
    onDragOver={event => { if (event.dataTransfer.types.includes('text/plain')) event.preventDefault(); }}
    onDrop={event => { const value = event.dataTransfer.getData('text/plain'); if (value.startsWith(`leoflow-card:${group}:`)) { event.preventDefault(); onMove(value.slice(`leoflow-card:${group}:`.length), id); } }}>
    {children(id)}
    <span className="absolute right-2 top-2 cursor-grab rounded p-1 text-muted-foreground/60 hover:text-foreground" draggable
      title={`Arrastar ${label(id)}; use Organizar cards para mover pelo teclado ou celular`}
      onDragStart={event => { event.dataTransfer.setData('text/plain', `leoflow-card:${group}:${id}`); event.dataTransfer.effectAllowed = 'move'; }} aria-hidden="true"><GripVertical className="h-4 w-4" /></span>
  </div>)}</div>;
}

export default function ConsultationCardOrganizer({ layout, onSave }) {
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(layout);
  const openChange = value => { if (value) setDraft(normalizeConsultationCards(layout)); setOpen(value); };
  return <Dialog open={open} onOpenChange={openChange}>
    <DialogTrigger asChild><Button variant="outline" size="sm" className="gap-2"><LayoutGrid className="h-4 w-4" />Organizar cards</Button></DialogTrigger>
    <DialogContent className="leoflow-design-dialog max-h-[85dvh] max-w-xl overflow-y-auto">
      <DialogHeader><DialogTitle>Organizar cards da consulta</DialogTitle><DialogDescription>Altere a ordem com as setas ou arraste os cards na página. Todas as informações continuam visíveis. A preferência vale para sua conta e setor neste navegador.</DialogDescription></DialogHeader>
      {Object.entries(draft).map(([group, order]) => <section key={group} className="space-y-2" aria-label={group === 'summary' ? 'Ordem do resumo' : 'Ordem das categorias'}>
        <h3 className="text-sm font-semibold">{group === 'summary' ? 'Resumo do lote' : 'Peças que merecem atenção'}</h3>
        <ol className="space-y-1">{order.map((id, index) => <li key={id} className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm"><GripVertical aria-hidden="true" className="h-4 w-4 text-muted-foreground" /><span className="min-w-0 flex-1">{label(id)}</span>
          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={index === 0} aria-label={`Mover ${label(id)} para cima`} onClick={() => setDraft(current => moveConsultationCard(current, group, id, order[index - 1]))}><ArrowUp className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={index === order.length - 1} aria-label={`Mover ${label(id)} para baixo`} onClick={() => setDraft(current => moveConsultationCard(current, group, id, order[index + 1]))}><ArrowDown className="h-4 w-4" /></Button>
        </li>)}</ol>
      </section>)}
      <DialogFooter className="gap-2"><Button variant="ghost" className="gap-2 sm:mr-auto" onClick={() => setDraft(normalizeConsultationCards(DEFAULT_CONSULTATION_CARDS))}><RotateCcw className="h-4 w-4" />Restaurar ordem</Button><Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button><Button onClick={() => { onSave(draft); setOpen(false); }}>Salvar organização</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
