import { useState, useEffect } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { EyeOff, Columns2, Square, ArrowUp, ArrowDown } from 'lucide-react';

/** Only the corner hit areas initiate dragging; the chart remains interactive. */
export default function SortablePanels({
  panels, order, sizes = {}, onReorder, onToggleHide, onToggleSize, editable = true,
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const ordered = order.map((id) => panels.find((panel) => panel.id === id)).filter(Boolean);

  const movePanel = (index, destination) => {
    if (destination < 0 || destination >= ordered.length || index === destination) return;
    const ids = ordered.map((panel) => panel.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(destination, 0, moved);
    onReorder(ids);
  };
  const handleDragEnd = ({ source, destination }) => {
    if (destination) movePanel(source.index, destination.index);
  };
  const colClass = (id) => sizes[id] === 'half' ? 'col-span-1' : 'col-span-1 md:col-span-2';

  function renderPanelControls(panel, index, dragHandleProps) {
    if (!editable) return null;
    const title = panel.title || panel.id;
    return <>
      {dragHandleProps && <div
        {...dragHandleProps}
        className="panel-corner-handle"
        aria-label={`Reposicionar ${title}. Pressione espaço, use as setas e pressione espaço para soltar.`}
        title="Arraste pelo canto para reposicionar"
      >
        {['top-left', 'top-right', 'bottom-left', 'bottom-right'].map((corner) => <span aria-hidden="true" key={corner} className={`panel-drag-corner panel-drag-corner--${corner}`} />)}
      </div>}
      <div className="panel-keyboard-controls" role="group" aria-label={`Controles de layout: ${title}`}>
        <button type="button" aria-label={`Mover para cima: ${title}`} disabled={index === 0} onClick={() => movePanel(index, index - 1)}><ArrowUp aria-hidden="true" className="h-4 w-4" /></button>
        <button type="button" aria-label={`Mover para baixo: ${title}`} disabled={index === ordered.length - 1} onClick={() => movePanel(index, index + 1)}><ArrowDown aria-hidden="true" className="h-4 w-4" /></button>
        {onToggleSize && <button type="button" aria-label={`${sizes[panel.id] === 'half' ? 'Expandir' : 'Dividir'} largura: ${title}`} onClick={() => onToggleSize(panel.id)}>{sizes[panel.id] === 'half' ? <Square aria-hidden="true" className="h-4 w-4" /> : <Columns2 aria-hidden="true" className="h-4 w-4" />}</button>}
        {onToggleHide && <button type="button" aria-label={`Ocultar painel: ${title}`} onClick={() => onToggleHide(panel.id)}><EyeOff aria-hidden="true" className="h-4 w-4" /></button>}
      </div>
    </>;
  }

  if (!ready) return <div className="dashboard-panel-grid grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
    {ordered.map((panel) => <div key={panel.id} className={`dashboard-sortable-panel relative min-w-0 ${colClass(panel.id)}`}>{panel.node}</div>)}
  </div>;

  return <DragDropContext onDragEnd={handleDragEnd} dragHandleUsageInstructions="Pressione espaço para segurar o painel. Use as setas para mover, espaço para soltar ou Escape para cancelar.">
    <Droppable droppableId="dashboard-panels">
      {(provided) => <div ref={provided.innerRef} {...provided.droppableProps} className="dashboard-panel-grid grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
        {ordered.map((panel, index) => <Draggable isDragDisabled={!editable} key={panel.id} draggableId={panel.id} index={index}>
          {(prov, snapshot) => <div ref={prov.innerRef} {...prov.draggableProps} className={`dashboard-sortable-panel relative min-w-0 ${colClass(panel.id)} ${snapshot.isDragging ? 'is-dragging z-50' : ''}`}>
            {renderPanelControls(panel, index, prov.dragHandleProps)}
            {panel.node}
          </div>}
        </Draggable>)}
        {provided.placeholder}
      </div>}
    </Droppable>
  </DragDropContext>;
}
