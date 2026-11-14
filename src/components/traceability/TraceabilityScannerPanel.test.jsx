import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TraceabilityScannerPanel from './TraceabilityScannerPanel';

vi.mock('./ScannerModeSelector', () => ({
  default: () => <div data-testid="scanner-mode-selector" />,
}));

vi.mock('./MobileCameraScanner', () => ({
  default: () => <div data-testid="mobile-camera-scanner" />,
}));

function renderScanner(overrides = {}) {
  const onRead = overrides.onRead || vi.fn().mockResolvedValue({ success: true, status: 'approved' });
  render(
    <TraceabilityScannerPanel
      mode="scanner"
      onModeChange={vi.fn()}
      onRead={onRead}
      loading={false}
      feedback={null}
      cellName="Borda"
      shift="1º Turno"
      operator="Operador Teste"
      machine={{ id: 'machine-1', name: 'Coladeira 01' }}
      readerContext={null}
      onOpenDowntime={vi.fn()}
      onToggleKiosk={vi.fn()}
      activeDowntime={null}
      volumeEntry={null}
      {...overrides}
    />,
  );
  return { onRead, input: screen.getByLabelText('Identificação produtiva') };
}

describe('TraceabilityScannerPanel — captura rápida de 8 dígitos', () => {
  it('mostra a referência visual do leitor normal e abre o detalhe da peça confirmada', async () => {
    const user = userEvent.setup();
    const onOpenFeedbackDetails = vi.fn();
    const item = { id: 'piece-1', traceability_code: '58024176', piece_name: 'Lateral direita' };
    const { input } = renderScanner({
      compact: true,
      onOpenFeedbackDetails,
      feedback: { success: true, status: 'approved', item, reading: { created_at: '2026-11-14T22:42:18Z' } },
    });
    expect(input).toHaveAttribute('placeholder', 'Aproxime a etiqueta do leitor');
    expect(screen.getByText('Use o scanner físico para registrar a próxima peça.')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Última leitura às 19:42:18');
    await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça' }));
    expect(onOpenFeedbackDetails).toHaveBeenCalledWith(item);
  });

  it('foca a coleta ao confirmar contexto depois da ativação da própria aba', async () => {
    const panel = (ready) => <>
      <button role="tab" aria-controls="collection-panel" aria-selected="true" autoFocus>Coleta</button>
      <div role="tabpanel" id="collection-panel">
        <TraceabilityScannerPanel mode="scanner" contextReady={ready} cellName="Corte"
          shift="1º Turno" operator="Operador" onRead={vi.fn()} />
      </div>
    </>;
    const view = render(panel(false));
    expect(screen.getByLabelText('Identificação produtiva')).toBeDisabled();
    view.rerender(panel(true));
    await waitFor(() => expect(screen.getByLabelText('Identificação produtiva')).toHaveFocus());
  });

  it('não rouba o foco de outra ação ao liberar o contexto', async () => {
    const panel = (ready) => <>
      <button autoFocus>Outra ação</button>
      <TraceabilityScannerPanel mode="scanner" contextReady={ready} cellName="Corte"
        shift="1º Turno" operator="Operador" onRead={vi.fn()} />
    </>;
    const view = render(panel(false));
    view.rerender(panel(true));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(screen.getByRole('button', { name: 'Outra ação' })).toHaveFocus();
  });

  it('retoma o leitor normal quando o Modo Foco devolve o foco ao botão que o abriu', async () => {
    const panel = (open) => <div className="lf-collection-workstation">
      <button className="lf-open-focus" autoFocus>Modo Foco</button>
      <TraceabilityScannerPanel compact mode="scanner" contextReady modalOpen={open}
        cellName="Corte" shift="1º Turno" operator="Operador" onRead={vi.fn()} />
      {open && <div role="dialog">Modo Foco ativo</div>}
    </div>;
    const view = render(panel(true));
    expect(screen.getByLabelText('Identificação produtiva')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Modo Foco' })).toHaveFocus();
    view.rerender(panel(false));
    await waitFor(() => expect(screen.getByLabelText('Identificação produtiva')).toHaveFocus());
  });

  it('não dispara com 7 dígitos e dispara imediatamente no oitavo', async () => {
    const user = userEvent.setup();
    const { onRead, input } = renderScanner();

    await user.type(input, '0995000');
    expect(onRead).not.toHaveBeenCalled();
    expect(input).toHaveValue('0995000');

    await user.type(input, '1');

    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(onRead).toHaveBeenCalledWith(expect.objectContaining({
      rawValue: '09950001',
      fastPath: true,
      exactDigitCapture: true,
      expectedCodeLength: 8,
      readerType: 'keyboard_barcode',
    }));
    expect(input).toHaveValue('');
  });

  it('aceita uma segunda peça enquanto a primeira ainda aguarda o servidor', async () => {
    const user = userEvent.setup();
    let resolveFirst;
    const firstRequest = new Promise((resolve) => { resolveFirst = resolve; });
    const onRead = vi.fn()
      .mockImplementationOnce(() => firstRequest)
      .mockResolvedValueOnce({ success: true, status: 'approved' });
    const { input } = renderScanner({ onRead });

    await user.type(input, '09950001');
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(input).toHaveValue('');

    await user.type(input, '09950002');
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(2));
    expect(input).toHaveValue('');
    expect(onRead.mock.calls.map(([payload]) => payload.rawValue)).toEqual(['09950001', '09950002']);

    resolveFirst({ success: true, status: 'approved' });
  });

  it('não duplica a leitura quando o coletor envia Enter após o oitavo dígito', async () => {
    const user = userEvent.setup();
    const { onRead, input } = renderScanner();

    await user.type(input, '09950001{enter}');

    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(input).toHaveValue('');
  });

  it('bloqueia numeração maior que 8 dígitos em vez de truncar silenciosamente', () => {
    const { onRead, input } = renderScanner();

    fireEvent.change(input, { target: { value: '099500011' } });

    expect(onRead).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
    expect(screen.getByRole('alert')).toHaveTextContent(/excedeu o limite de 8 dígitos/);
  });

  it('ignora o enquadramento do scanner e registra os oito dígitos', async () => {
    const { onRead, input } = renderScanner();

    fireEvent.change(input, { target: { value: '\u0002ABC-09906655\u001d\u0003' } });

    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(onRead).toHaveBeenCalledWith(expect.objectContaining({ rawValue: '09906655' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('mantém o scanner bloqueado até o Supabase confirmar o contexto operacional', async () => {
    const user = userEvent.setup();
    const { onRead, input } = renderScanner({
      contextReady: false,
      contextMessage: 'Validando a célula do operador no servidor...',
    });

    expect(input).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/validando a célula do operador/i);
    await user.type(input, '09950001');
    expect(onRead).not.toHaveBeenCalled();
  });
});
