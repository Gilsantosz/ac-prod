import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import SortablePanels from './SortablePanels';

const panels = [
  { id: 'production', title: 'Produção', node: <section><h2>Produção</h2><button type="button">Abrir detalhes</button></section> },
  { id: 'quality', title: 'Qualidade', node: <section><h2>Qualidade</h2></section> },
];

describe('reposicionamento discreto dos painéis', () => {
  it('mantém o controle de reposicionamento acessível e reordena sem perder o painel', () => {
    const onReorder = vi.fn();
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={onReorder} />);
    const dragHandle = screen.getByRole('button', { name: /Reposicionar Produção/ });
    expect(dragHandle).toHaveAttribute('tabindex', '0');
    expect(dragHandle.querySelectorAll('.panel-drag-corner')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Mover para baixo: Produção' }));
    expect(onReorder).toHaveBeenCalledWith(['quality', 'production']);
  });

  it('mantém botões do conteúdo fora da área que inicia o arraste', () => {
    const onReorder = vi.fn();
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={onReorder} />);
    const details = screen.getByRole('button', { name: 'Abrir detalhes' });
    expect(details.closest('[data-rfd-drag-handle-draggable-id]')).toBeNull();
    fireEvent.click(details);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('bloqueia edição até que o layout salvo tenha sido carregado', () => {
    render(<SortablePanels panels={panels} order={['production', 'quality']} onReorder={vi.fn()} editable={false} />);
    expect(screen.queryByRole('button', { name: /Reposicionar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Controles de layout/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir detalhes' })).toBeEnabled();
  });
});
