import { useMemo, useState } from 'react';
import GridLayout, { useContainerWidth, verticalCompactor } from 'react-grid-layout';
import { EyeOff, Columns2, Square, ArrowUp, ArrowDown, GripHorizontal, RotateCcw } from 'lucide-react';
import { buildPanelGrid, resizePanelWithKey, RESIZE_DIRECTIONS } from '@/lib/dashboardPanelLayout';
import { ResizablePanelContext } from './PanelResponsiveContainer';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';

const directionNames = { n: 'superior', ne: 'superior direito', e: 'direita', se: 'inferior direito', s: 'inferior', sw: 'inferior esquerdo', w: 'esquerda', nw: 'superior esquerdo' };

/** Moving uses the top grip; resizing uses the edges, leaving chart interactions free. */
export default function SortablePanels({
  panels, order, sizes = {}, grid = {}, onReorder, onToggleHide, onToggleSize, onCommitGrid, onResetSize, editable = true, layoutOptions, fillHeight = false,
}) {
  const { width, containerRef, mounted } = useContainerWidth({ initialWidth: 1200 });
  const [keyboardMoving, setKeyboardMoving] = useState(null);
  const ordered = useMemo(() => order.map(id => panels.find(panel => panel.id === id)).filter(Boolean), [order, panels]);
  const desktopLayout = useMemo(() => buildPanelGrid(ordered.map(panel => panel.id), sizes, grid, false, layoutOptions), [ordered, sizes, grid, layoutOptions]);
  const fourColumns = layoutOptions?.normalWidth === 3;
  const mobile = width < (fourColumns ? 660 : 768);
  const twoColumns = fourColumns && !mobile && width < 1080;
  const responsive = mobile || twoColumns;
  const layout = useMemo(() => {
    if (!responsive) return desktopLayout;
    // At intermediate widths, four desktop cards become two readable cards.
    let row = 0, column = 0, rowHeight = 0;
    return desktopLayout.map(item => {
      const full = mobile || item.w > 6;
      if (full && column) { row += rowHeight; column = 0; rowHeight = 0; }
      const next = { ...item, x: column, y: row, w: mobile ? 1 : full ? 2 : 1, minW: 1, maxW: mobile ? 1 : 2 };
      if (full || column === 1) { row += Math.max(item.h, rowHeight); column = 0; rowHeight = 0; }
      else { column = 1; rowHeight = item.h; }
      return next;
    });
  }, [desktopLayout, mobile, responsive]);

  const movePanel = (index, destination) => {
    if (destination < 0 || destination >= ordered.length || index === destination) return;
    const ids = ordered.map(panel => panel.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(destination, 0, moved);
    onReorder(ids);
  };
  const commit = next => {
    const normalized = responsive ? desktopLayout.map(item => ({ ...item, h: next.find(value => value.i === item.i)?.h ?? item.h })) : next;
    if (onCommitGrid) onCommitGrid(normalized);
    else onReorder([...normalized].sort((a, b) => a.y - b.y || a.x - b.x).map(item => item.i));
  };
  const resizeHandle = (direction, ref) => <span ref={ref} role="button" tabIndex={0}
    className={`react-resizable-handle react-resizable-handle-${direction} panel-resize-handle`}
    aria-label={`Redimensionar pela borda ${directionNames[direction]}. Use as setas do teclado.`}
    title="Arraste para redimensionar ou use as setas do teclado"
    onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const id = event.currentTarget.closest('[data-panel-id]')?.dataset.panelId;
      commit(resizePanelWithKey(layout, id, direction, event.key));
    }}><span className="panel-resize-arrow" aria-hidden="true">↔</span></span>;

  const controls = (panel, index) => {
    const title = panel.title || panel.id;
    return <>
      <button type="button" className="panel-move-handle" aria-pressed={keyboardMoving === panel.id}
        aria-label={`Reposicionar ${title}. Pressione espaço e use as setas.`}
        title="Arraste esta alça para mover o painel"
        onKeyDown={event => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault(); setKeyboardMoving(value => value === panel.id ? null : panel.id);
          } else if (event.key === 'Escape') setKeyboardMoving(null);
          else if (keyboardMoving === panel.id && ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'].includes(event.key)) {
            event.preventDefault(); movePanel(index, index + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1));
          }
        }}><GripHorizontal aria-hidden="true" className="h-4 w-5" /></button>
      <div className="panel-keyboard-controls" role="group" aria-label={`Controles de layout: ${title}`}>
        <button type="button" aria-label={`Mover para cima: ${title}`} disabled={index === 0} onClick={() => movePanel(index, index - 1)}><ArrowUp aria-hidden="true" className="h-4 w-4" /></button>
        <button type="button" aria-label={`Mover para baixo: ${title}`} disabled={index === ordered.length - 1} onClick={() => movePanel(index, index + 1)}><ArrowDown aria-hidden="true" className="h-4 w-4" /></button>
        {onToggleSize && <button type="button" aria-label={`${sizes[panel.id] === 'half' ? 'Expandir' : 'Dividir'} largura: ${title}`} onClick={() => onToggleSize(panel.id)}>{sizes[panel.id] === 'half' ? <Square aria-hidden="true" className="h-4 w-4" /> : <Columns2 aria-hidden="true" className="h-4 w-4" />}</button>}
        {onResetSize && <button type="button" aria-label={`Restaurar tamanho: ${title}`} onClick={() => onResetSize(panel.id)}><RotateCcw aria-hidden="true" className="h-4 w-4" /></button>}
        {onToggleHide && <button type="button" aria-label={`Ocultar painel: ${title}`} onClick={() => onToggleHide(panel.id)}><EyeOff aria-hidden="true" className="h-4 w-4" /></button>}
      </div>
    </>;
  };

  return <div ref={containerRef} className="dashboard-resizable-grid">
    {!editable || !mounted ? <div className="dashboard-panel-grid grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
      {ordered.map(panel => <div key={panel.id} data-panel-id={panel.id} data-panel-size={sizes[panel.id] === 'half' ? 'half' : 'full'} className={`dashboard-sortable-panel relative min-w-0 ${sizes[panel.id] === 'half' ? 'col-span-1' : 'col-span-1 md:col-span-2'}`}><div className="dashboard-panel-content"><ResizablePanelContext.Provider value={fillHeight}>{panel.node}</ResizablePanelContext.Provider></div></div>)}
    </div> : <GridLayout width={width} layout={layout} compactor={verticalCompactor}
      gridConfig={{ cols: mobile ? 1 : twoColumns ? 2 : 12, rowHeight: layoutOptions?.rowHeight ?? 20,
        margin: [layoutOptions?.gap ?? 12, layoutOptions?.gap ?? 12], containerPadding: [0, 0] }}
      dragConfig={{ enabled: !responsive, handle: '.panel-move-handle', cancel: '.panel-resize-handle' }}
      resizeConfig={{ enabled: true, handles: responsive ? ['n', 's'] : RESIZE_DIRECTIONS, handleComponent: resizeHandle }}
      onDragStop={commit} onResizeStop={commit}>
      {ordered.map((panel, index) => <div key={panel.id} data-panel-id={panel.id} role="group" aria-label={`Painel ${panel.title || panel.id}`}
        className="dashboard-sortable-panel relative min-w-0">
        {controls(panel, index)}
        <div className="dashboard-panel-content"><ResizablePanelContext.Provider value={true}>{panel.node}</ResizablePanelContext.Provider></div>
      </div>)}
    </GridLayout>}
  </div>;
}
