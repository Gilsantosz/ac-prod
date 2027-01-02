import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import CollectionFullscreenKiosk from '../CollectionFullscreenKiosk';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';

vi.mock('@/components/traceability/TraceabilityScannerPanel', () => ({
  default: ({ modalOpen, volumeEntry }) => <div data-testid="focus-scanner" data-suspended={String(modalOpen)}>{volumeEntry}</div>,
}));
vi.mock('@/components/collection/CollectionRecentReadsPanel', () => ({ default: () => null }));
vi.mock('@/components/collection/ActiveDowntimeBanner', () => ({ default: () => null }));
const props = { open: true, cellName: 'Embalagem', onClose: vi.fn(), onOpenDowntime: vi.fn() };
afterEach(() => { cleanup(); vi.clearAllMocks(); document.documentElement.removeAttribute('data-collection-focus'); });

describe('Ações e sobreposições do modo foco', () => {
  it('ativa a camada só enquanto aberto e restaura o atributo anterior', () => {
    document.documentElement.setAttribute('data-collection-focus', 'previous');
    const { rerender, unmount } = render(<CollectionFullscreenKiosk {...props} open={false} />);
    expect(document.documentElement).toHaveAttribute('data-collection-focus', 'previous');
    rerender(<CollectionFullscreenKiosk {...props} />);
    expect(document.documentElement).toHaveAttribute('data-collection-focus', 'true');
    unmount();
    expect(document.documentElement).toHaveAttribute('data-collection-focus', 'previous');
  });
  it('remove a camada ao fechar sem deixar o fundo travado', () => {
    document.body.style.overflow = 'auto';
    const { rerender } = render(<CollectionFullscreenKiosk {...props} />);
    rerender(<CollectionFullscreenKiosk {...props} open={false} />);
    expect(document.documentElement).not.toHaveAttribute('data-collection-focus');
    expect(document.body.style.overflow).toBe('auto');
  });
  it('Escape sem sobreposição fecha o foco, mas evento consumido não fecha', () => {
    render(<CollectionFullscreenKiosk {...props} />);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    event.preventDefault(); window.dispatchEvent(event);
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
  it('suspende o scanner e ignora Escape quando há formulário aberto', () => {
    render(<CollectionFullscreenKiosk {...props} modalOpen />);
    expect(screen.getByTestId('focus-scanner')).toHaveAttribute('data-suspended', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();
  });
  it('Escape fecha a janela real sem fechar o modo foco', () => {
    function Fixture() {
      const [open, setOpen] = useState(false);
      return <><Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogTitle>Parada teste</DialogTitle><DialogDescription>Dados sintéticos</DialogDescription><input aria-label="Motivo teste" /></DialogContent></Dialog><CollectionFullscreenKiosk {...props} modalOpen={open} onOpenDowntime={() => setOpen(true)} /></>;
    }
    render(<Fixture />);
    fireEvent.click(screen.getByRole('button', { name: /parada/i }));
    expect(screen.getByRole('dialog')).toHaveAttribute('data-ui-layer', 'modal');
    fireEvent.keyDown(screen.getByLabelText('Motivo teste'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('collection-fullscreen-kiosk')).toBeInTheDocument();
  });
  it('reutiliza o formulário de volume com IDs próprios e o mesmo callback', () => {
    const success = vi.fn();
    function Volume({ idPrefix, onSuccess }) { return <button id={`${idPrefix}-quantity`} onClick={onSuccess}>Volume teste</button>; }
    render(<CollectionFullscreenKiosk {...props} volumeEntry={<Volume onSuccess={success} />} />);
    expect(screen.getByRole('button', { name: 'Volume teste' })).toHaveAttribute('id', 'focus-volume-quantity');
    fireEvent.click(screen.getByRole('button', { name: 'Volume teste' }));
    expect(success).toHaveBeenCalledTimes(1);
  });
  it('liga os estados reais da coleta ao foco e limita o CSS ao escopo ativo', () => {
    const read = file => readFileSync(path.resolve(process.cwd(), file), 'utf8');
    const page = read('src/pages/TraceabilityCollection.jsx');
    expect(page).toContain('modalOpen={traceabilityOpen || rejectModalOpen || downtimeDialogOpen || readingOccurrenceOpen || pieceSearchOpen || Boolean(detailPieceId || blockedRead)}');
    expect(page).toContain('volumeEntry={scanner.props.volumeEntry}');
    const css = read('src/styles/collection-focus.css');
    expect(css).toContain(':root[data-collection-focus="true"] [data-ui-layer="modal"]');
    expect(css).toContain('z-index: 10000');
    expect(css).toContain('z-index: 10020');
  });
});
