import { useState } from 'react';
import { ArrowDown, ArrowUp, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

export default function DashboardLayoutSettings({ panels, configuration, onApply, disabled = false, saving = false }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ order: [], hidden: [], sizes: {} });
  const panelById = new Map(panels.map(panel => [panel.id, panel]));
  const editableOrder = draft.order.filter(id => panelById.has(id));
  const changeOpen = value => {
    if (value && (disabled || saving)) return;
    if (value) setDraft({ order: [...configuration.order], hidden: [...configuration.hidden], sizes: { ...configuration.sizes } });
    setOpen(value);
  };
  const move = (id, delta) => setDraft(previous => {
    const visibleIds = previous.order.filter(value => panelById.has(value));
    const from = visibleIds.indexOf(id);
    const to = from + delta;
    if (to < 0 || to >= visibleIds.length) return previous;
    [visibleIds[from], visibleIds[to]] = [visibleIds[to], visibleIds[from]];
    let index = 0;
    return { ...previous, order: previous.order.map(value => panelById.has(value) ? visibleIds[index++] : value) };
  });
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button disabled={disabled || saving} variant="outline" className="gap-2 bg-card border-border/80 text-foreground hover:bg-secondary/60 rounded-lg shadow-sm"><Settings2 className="h-4 w-4" />{saving ? 'Salvando…' : 'Layout'}</Button></DialogTrigger>
    <DialogContent className="leoflow-design-dialog max-h-[90dvh] max-w-2xl overflow-y-auto rounded-xl p-5 sm:p-6">
      <DialogHeader><DialogTitle>Configurar painéis</DialogTitle><DialogDescription>Escolha os painéis, ajuste a largura e use as setas para organizar a ordem. As alterações serão aplicadas ao salvar.</DialogDescription></DialogHeader>
      <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1" aria-label="Organização dos painéis">
        {editableOrder.map((id, index) => {
          const title = panelById.get(id).title || id;
          const shown = !draft.hidden.includes(id);
          return <div key={id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border/70 bg-secondary/10 p-3" data-panel-id={id}>
            <span className="w-4 shrink-0 text-center text-xs font-semibold tabular-nums text-muted-foreground" aria-hidden="true">{index + 1}</span>
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={shown} disabled={disabled || saving} aria-label={`Mostrar ${title}`} className="h-4 w-4 accent-[hsl(var(--primary))]" onChange={event => setDraft(previous => ({ ...previous, hidden: event.target.checked ? previous.hidden.filter(value => value !== id) : [...previous.hidden, id] }))} /><span>{title}</span></label>
            <div className="ml-auto flex items-center gap-2">
              <select aria-label={`Largura de ${title}`} value={draft.sizes[id] === 'half' ? 'half' : 'full'} disabled={disabled || saving} onChange={event => setDraft(previous => ({ ...previous, sizes: { ...previous.sizes, [id]: event.target.value } }))} className="h-9 max-w-[155px] rounded-lg border border-input bg-background px-2 text-xs"><option value="half">Normal</option><option value="full">Largura total</option></select>
              <Button type="button" variant="outline" size="icon" className="h-9 w-9 rounded-lg" aria-label={`Mover ${title} para cima`} disabled={disabled || saving || index === 0} onClick={() => move(id, -1)}><ArrowUp className="h-4 w-4" /></Button>
              <Button type="button" variant="outline" size="icon" className="h-9 w-9 rounded-lg" aria-label={`Mover ${title} para baixo`} disabled={disabled || saving || index === editableOrder.length - 1} onClick={() => move(id, 1)}><ArrowDown className="h-4 w-4" /></Button>
            </div>
          </div>;
        })}
      </div>
      <p className="text-xs text-muted-foreground">A posição e a altura ajustadas no dashboard são preservadas. Mudar a ordem ou a largura reorganiza os painéis para evitar sobreposição.</p>
      <DialogFooter className="gap-2"><Button type="button" variant="outline" onClick={() => changeOpen(false)}>Cancelar</Button><Button type="button" disabled={disabled || saving || !onApply} onClick={() => { onApply(draft); setOpen(false); }}>Salvar configuração</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
