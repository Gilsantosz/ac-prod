import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import SortablePanels from './SortablePanels';
vi.mock('react-grid-layout', async importOriginal => ({ ...await importOriginal(),
  useContainerWidth: () => ({ width: 1200, mounted: true, containerRef: { current: null } }),
}));

const panels = [
  { id: 'production', title: 'Produção', node: <section><h2>Produção</h2><button type="button">Abrir detalhes</button></section> },
  { id: 'quality', title: 'Qualidade', node: <section><h2>Qualidade</h2></section> },
];

describe('reposicionamento discreto dos painéis', () => {
  it('mantém o controle de reposicionamento acessível e reordena sem perder o painel', () => {
    const onReorder = vi.fn();
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={onReorder} />);
    const dragHandle = screen.getByRole('button', { name: /Reposicionar Produção/ });
    expect(dragHandle).toHaveClass('panel-move-handle');
    const resizeHandles = [...screen.getByRole('group', { name: 'Painel Produção' }).querySelectorAll('.panel-resize-handle')];
    expect(resizeHandles).toHaveLength(8);
    // Bordas redimensionáveis sem setas desenhadas ao redor do card.
    expect(resizeHandles.every(handle => handle.textContent === '' && !handle.querySelector('.panel-resize-arrow'))).toBe(true);
    // Sem barra de botões sobre o painel: mover, ocultar e redimensionar não têm botões flutuantes.
    expect(screen.queryByRole('group', { name: /Controles de layout/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mover para (cima|baixo)|Ocultar painel|Restaurar tamanho|largura/ })).not.toBeInTheDocument();
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('mantém botões do conteúdo fora da área que inicia o arraste', () => {
    const onReorder = vi.fn();
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={onReorder} />);
    const details = screen.getByRole('button', { name: 'Abrir detalhes' });
    expect(details.closest('.panel-move-handle, .panel-resize-handle')).toBeNull();
    fireEvent.click(details);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('bloqueia edição até que o layout salvo tenha sido carregado', () => {
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={vi.fn()} editable={false} />);
    expect(screen.queryByRole('button', { name: /Reposicionar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Controles de layout/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir detalhes' })).toBeEnabled();
    expect(document.querySelector('.panel-resize-handle')).toBeNull();
  });

  it('não grava ao montar e permite redimensionamento pelo teclado preservando os outros painéis', () => {
    const onCommitGrid = vi.fn();
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={vi.fn()} onCommitGrid={onCommitGrid} />);
    expect(onCommitGrid).not.toHaveBeenCalled();
    const panel = screen.getByRole('group', { name: 'Painel Produção' });
    fireEvent.keyDown(panel.querySelector('.react-resizable-handle-e'), { key: 'ArrowLeft' });
    expect(onCommitGrid).toHaveBeenCalledTimes(1);
    expect(onCommitGrid.mock.lastCall[0].find(item => item.i === 'production')).toMatchObject({ w: 11, x: 0, h: 11 });
    expect(onCommitGrid.mock.lastCall[0].find(item => item.i === 'quality')).toMatchObject({ w: 12, h: 11 });
  });

  it('reposiciona com espaço e setas sem transformar o conteúdo em alça', () => {
    const onReorder = vi.fn();
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={onReorder} />);
    const handle = screen.getByRole('button', { name: /Reposicionar Produção/ });
    fireEvent.keyDown(handle, { key: ' ' });
    expect(handle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(onReorder).toHaveBeenCalledWith(['quality', 'production']);
  });

  it('com o layout travado mantém a grade salva, sem alças de mover nem de redimensionar', () => {
    const onCommitGrid = vi.fn();
    const grid = { production: { x: 0, y: 0, w: 6, h: 9 }, quality: { x: 6, y: 0, w: 6, h: 9 } };
    const { container } = render(<SortablePanels panels={panels} order={['production', 'quality']} grid={grid} locked onReorder={vi.fn()} onCommitGrid={onCommitGrid} />);
    expect(container.querySelector('.dashboard-resizable-grid')).toHaveAttribute('data-locked', 'true');
    // Continua na grade salva (mesma posição e tamanho), não na lista simples.
    expect(screen.getByRole('group', { name: 'Painel Produção' })).toHaveClass('react-grid-item');
    expect(screen.queryByRole('button', { name: /Reposicionar/ })).not.toBeInTheDocument();
    expect(container.querySelector('.panel-resize-handle')).toBeNull();
    expect(screen.getByRole('button', { name: 'Abrir detalhes' })).toBeEnabled();
    expect(onCommitGrid).not.toHaveBeenCalled();
  });
});
