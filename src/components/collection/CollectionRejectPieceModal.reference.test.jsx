import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CollectionRejectPieceModal from './CollectionRejectPieceModal';
const catalog = vi.hoisted(() => vi.fn());
vi.mock('@/lib/qualityService', () => ({ getDefectCatalog: catalog }));
vi.mock('@/lib/pieceFormat', () => ({ formatPieceOrientingHeader: () => '500 × 300 mm' }));
const defect = { id: 'uuid-real', code: 'DEF-101', name: 'Furo deslocado', six_m_category: 'Máquina', default_severity: 'high' };
describe('rejeição: aguardar catálogo e confirmação do banco', () => {
  beforeEach(() => catalog.mockReset().mockResolvedValue([defect]));
  it('mantém a seleção e o modal aberto quando a gravação falha', async () => {
    const onOpenChange = vi.fn(), onSubmit = vi.fn().mockRejectedValue(new Error('Banco indisponível'));
    render(<CollectionRejectPieceModal open piece={{ id: 'piece-1' }} onOpenChange={onOpenChange} onSubmit={onSubmit} />);
    const user = userEvent.setup();
    await screen.findByRole('option', { name: '[DEF-101] Furo deslocado (Máquina)' });
    await user.click(screen.getByRole('button', { name: 'Confirmar Rejeição' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Banco indisponível');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ defect_id: defect.id, defect_name: defect.name, six_m_category: 'Máquina', severity: 'high' }));
  });
  it('não permite rejeitar usando motivo fictício quando o catálogo está vazio', async () => {
    catalog.mockResolvedValue([]);
    const onSubmit = vi.fn();
    render(<CollectionRejectPieceModal open piece={{ id: 'piece-1' }} onOpenChange={vi.fn()} onSubmit={onSubmit} />);
    expect(await screen.findByRole('status')).toHaveTextContent('Nenhum defeito ativo');
    expect(screen.getByRole('button', { name: 'Confirmar Rejeição' })).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

