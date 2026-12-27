import { useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Settings2 } from 'lucide-react';
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import './productivityReference.css';

export default function DashboardLayoutSettings({ panels, configuration, onApply, disabled = false, locked = false, saving = false, compact = false, normalColumns }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ order: [], hidden: [], sizes: {} });
  const [expanded, setExpanded] = useState(false);
  const panelById = new Map(panels.map(panel => [panel.id, panel]));
  const editableOrder = draft.order.filter(id => panelById.has(id));
  const blocked = disabled || locked;
  const changeOpen = value => {
    if (value && (blocked || saving)) return;
    if (value) { setDraft({ order: [...configuration.order], hidden: [...configuration.hidden], sizes: { ...configuration.sizes } }); setExpanded(false); }
    setOpen(value);
  };
  const moveTo = (id, to) => setDraft(previous => {
    const ids = previous.order.filter(value => panelById.has(value));
    const from = ids.indexOf(id);
    if (to < 0 || to >= ids.length || from === to) return previous;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    let index = 0;
    return { ...previous, order: previous.order.map(value => panelById.has(value) ? ids[index++] : value) };
  });
  const row = (id, index) => {
    const title = panelById.get(id).title || id;
    const shown = !draft.hidden.includes(id);
    return <Draggable key={id} draggableId={id} index={index} isDragDisabled={disabled || saving} disableInteractiveElementBlocking>
      {(provided, snapshot) => <div ref={provided.innerRef} {...provided.draggableProps} className={`productivity-layout-row ${snapshot.isDragging ? 'is-dragging' : ''}`} data-panel-id={id} data-visible={shown}>
        <button type="button" {...provided.dragHandleProps} className="productivity-layout-grip" aria-label={`Arrastar ${title}. Pressione espaço e use as setas.`}><GripVertical aria-hidden="true" /></button>
        <span className="productivity-layout-name">{title}<span className="productivity-layout-moves"><button type="button" aria-label={`Mover ${title} para cima`} disabled={disabled || saving || index === 0} onClick={() => moveTo(id, index - 1)}><ArrowUp /></button><button type="button" aria-label={`Mover ${title} para baixo`} disabled={disabled || saving || index === editableOrder.length - 1} onClick={() => moveTo(id, index + 1)}><ArrowDown /></button></span></span>
        <label className="productivity-layout-switch"><input type="checkbox" checked={shown} disabled={disabled || saving} aria-label={`Mostrar ${title}`} onChange={event => setDraft(previous => ({ ...previous, hidden: event.target.checked ? previous.hidden.filter(value => value !== id) : [...previous.hidden, id] }))} /><span aria-hidden="true" /></label>
        {[["half", "Normal"], ["full", "Largura total"]].map(([value, label]) => <label className="productivity-layout-width" key={value}><input type="radio" name={`panel-width-${id}`} aria-label={`${label} de ${title}`} checked={(draft.sizes[id] === 'half' ? 'half' : 'full') === value} disabled={!shown || disabled || saving} onChange={() => setDraft(previous => ({ ...previous, sizes: { ...previous.sizes, [id]: value } }))} /><span>{label}</span></label>)}
      </div>}
    </Draggable>;
  };
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button disabled={blocked || saving} variant="outline" aria-label={compact ? 'Configurar painéis' : undefined} title={locked ? 'Layout travado. Destrave para alterar os painéis.' : compact ? 'Configurar painéis' : undefined} className={`productivity-layout-trigger ${compact ? 'is-compact' : ''}`}><Settings2 className="h-4 w-4" />{!compact && (saving ? 'Salvando…' : 'Layout')}</Button></DialogTrigger>
    <DialogContent className="leoflow-design-dialog productivity-layout-dialog">
      <DialogHeader><DialogTitle>Configurar painéis</DialogTitle><DialogDescription>Escolha quais painéis exibir e defina o tamanho de cada um. A organização é salva no seu perfil.</DialogDescription></DialogHeader>
      <DragDropContext onDragEnd={({ source, destination, draggableId }) => { if (destination && source.index !== destination.index) moveTo(draggableId, destination.index); }}>
        <Droppable droppableId="dashboard-layout-panels">{provided => <div className="productivity-layout-organizer" aria-label="Organização dos painéis" ref={provided.innerRef} {...provided.droppableProps}>
          <div className="productivity-layout-list">{editableOrder.slice(0, 6).map(row)}{provided.placeholder}</div>
          <DialogFooter className="productivity-layout-footer">
            <details className="productivity-layout-options" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
              <summary>Mais opções</summary>
              <div className="productivity-layout-options-content">
                <p className="productivity-layout-hint">Arraste pela alça ou use espaço e as setas. Alturas ajustadas no painel são preservadas.</p>
                {normalColumns && <Button type="button" variant="link" className="productivity-layout-reset" onClick={() => setDraft(previous => ({ ...previous, resetGrid: true }))}>Restaurar grade de {normalColumns} colunas</Button>}
                {draft.resetGrid && <p role="status" className="productivity-layout-hint">Ao salvar, a posição e a altura voltam ao padrão. Sua ordem, visibilidade e escolhas de largura total serão mantidas.</p>}
                {editableOrder.length > 6 && <><p className="productivity-layout-extra-title">Outros indicadores ({editableOrder.length - 6})</p>{expanded && editableOrder.slice(6).map((id, index) => row(id, index + 6))}</>}
              </div>
            </details>
            <Button type="button" variant="outline" onClick={() => changeOpen(false)}>Cancelar</Button><Button type="button" aria-label="Salvar configuração" disabled={disabled || saving || !onApply} onClick={() => { onApply(draft); setOpen(false); }}>Salvar</Button>
          </DialogFooter>
        </div>}</Droppable>
      </DragDropContext>
    </DialogContent>
  </Dialog>;
}
