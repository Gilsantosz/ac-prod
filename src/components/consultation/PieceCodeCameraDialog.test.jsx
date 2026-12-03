import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({ instances: [], failure: null }));
vi.mock('@/lib/readers/CameraScannerAdapter', () => ({ default: class {
  constructor(config) { this.config = config; this.disconnected = 0; state.instances.push(this); }
  onTagRead(handler) { this.handler = handler; }
  async connect() { if (state.failure) throw state.failure; }
  async startReading() {}
  async disconnect() { this.disconnected += 1; }
} }));
import PieceCodeCameraDialog from './PieceCodeCameraDialog';

beforeEach(() => { state.instances.length = 0; state.failure = null; });
afterEach(() => cleanup());

describe('leitura de peça pela câmera', () => {
  it('só liga a câmera com o diálogo aberto', () => {
    render(<PieceCodeCameraDialog open={false} onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    expect(state.instances).toHaveLength(0);
  });

  it('entrega o código lido sem espaços, fecha o diálogo e libera a câmera', async () => {
    const onDetected = vi.fn(), onOpenChange = vi.fn();
    render(<PieceCodeCameraDialog open onOpenChange={onOpenChange} onDetected={onDetected} />);
    expect(await screen.findByText(/Aponte para o código de barras/)).toBeInTheDocument();
    await act(async () => { await state.instances[0].handler({ rawValue: ' 000123\n' }); });
    expect(onDetected).toHaveBeenCalledExactlyOnceWith('000123');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(state.instances[0].disconnected).toBeGreaterThan(0);
  });

  it('ignora leituras vazias e uma segunda leitura da mesma sessão', async () => {
    const onDetected = vi.fn();
    render(<PieceCodeCameraDialog open onOpenChange={vi.fn()} onDetected={onDetected} />);
    await screen.findByText(/Aponte para o código de barras/);
    await act(async () => { await state.instances[0].handler({ rawValue: '   ' }); });
    expect(onDetected).not.toHaveBeenCalled();
    await act(async () => { await state.instances[0].handler({ rawValue: 'A1' }); await state.instances[0].handler({ rawValue: 'B2' }); });
    expect(onDetected).toHaveBeenCalledExactlyOnceWith('A1');
  });

  it('explica a permissão negada e oferece digitar o código', async () => {
    state.failure = Object.assign(new Error('negado'), { name: 'NotAllowedError' });
    render(<PieceCodeCameraDialog open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Permita o acesso à câmera');
    expect(screen.getByRole('button', { name: 'Digitar o código' })).toBeInTheDocument();
  });

  it('não reinicia a câmera quando a página pai renderiza de novo e usa o callback mais recente', async () => {
    const first = vi.fn(), second = vi.fn();
    const { rerender } = render(<PieceCodeCameraDialog open onOpenChange={vi.fn()} onDetected={first} />);
    await screen.findByText(/Aponte para o código de barras/);
    rerender(<PieceCodeCameraDialog open onOpenChange={vi.fn()} onDetected={second} />);
    await waitFor(() => expect(state.instances).toHaveLength(1));
    await act(async () => { await state.instances[0].handler({ rawValue: 'C3' }); });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith('C3');
  });
});
