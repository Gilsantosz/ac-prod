import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MachineDeleteDialog from './MachineDeleteDialog';

describe('excluir célula ou máquina', () => {
  it('pergunta antes e só exclui no botão da célula', () => {
    const onDelete = vi.fn(), cell = { id: 'c1', name: 'Solda', active: true };
    render(<MachineDeleteDialog kind="cell" machine={cell} onClose={vi.fn()} onDelete={onDelete} onDeactivate={vi.fn()} />);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Excluir a célula "Solda"?');
    fireEvent.click(screen.getByRole('button', { name: 'Excluir célula' }));
    expect(onDelete).toHaveBeenCalledWith(cell);
  });
  it('célula em uso mostra o motivo e oferece desativar', () => {
    const onDeactivate = vi.fn(), cell = { id: 'c1', name: 'Corte', active: true };
    render(<MachineDeleteDialog kind="cell" machine={cell} inUse={['machines', 'production']} onClose={vi.fn()} onDelete={vi.fn()} onDeactivate={onDeactivate} />);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('A célula "Corte" não pode ser excluída');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Máquinas ou postos cadastrados nela: mova ou exclua antes', 'Produção ou coletas registradas nela']);
    fireEvent.click(screen.getByRole('button', { name: 'Desativar célula' }));
    expect(onDeactivate).toHaveBeenCalledWith(cell);
  });
  it('máquina continua com o texto dela', () => {
    render(<MachineDeleteDialog machine={{ id: 'm1', name: 'Serra', cell_name: 'Corte', active: false }} inUse={['teams']} onClose={vi.fn()} onDelete={vi.fn()} onDeactivate={vi.fn()} />);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('A máquina "Serra" não pode ser excluída');
    expect(screen.queryByRole('button', { name: 'Desativar máquina' })).not.toBeInTheDocument();
  });
});
