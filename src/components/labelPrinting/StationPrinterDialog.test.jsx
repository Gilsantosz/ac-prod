import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({ testBitmap: vi.fn(), testPage: vi.fn(), toast: { success: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/exportPieceLabels', () => ({ createPrinterTestBitmap: mocks.testBitmap, createPrinterTestPage: mocks.testPage }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
import StationPrinterDialog from './StationPrinterDialog';
import StationPrinterButton from './StationPrinterButton';
import { BrowserPrintUnavailableError } from '@/lib/labelPrinting/browserPrintClient';
import { forgetStationPrinter, loadStationPrinter, saveStationPrinter } from '@/lib/labelPrinting/stationPrinter';

const usb = { name: 'ZD230', uid: 'usb-1', connection: 'usb' };
const net = { name: 'ZD220 Expedição', uid: 'net-1', connection: 'network' };
const ready = ['030,0,0,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000', '1234,0'].map(p => `\u0002${p}\u0003`).join('');
const client = (overrides = {}) => ({
  listPrinters: vi.fn(async () => [usb, net]), defaultPrinter: vi.fn(async () => net),
  hostStatus: vi.fn(async () => ready), write: vi.fn(async () => {}), ...overrides,
});

beforeEach(() => {
  mocks.testBitmap.mockReset().mockResolvedValue({ width: 840, height: 720, bits: new Uint8Array(840 * 720) });
  mocks.testPage.mockReset().mockResolvedValue('svg-teste');
});
afterEach(() => { cleanup(); forgetStationPrinter(); });

describe('Impressora desta estação', () => {
  it('lista as Zebras, começa pela padrão do Browser Print e salva a escolha neste computador', async () => {
    const close = vi.fn();
    render(<StationPrinterDialog open onOpenChange={close} client={client()} />);
    expect(await screen.findByRole('radio', { name: /ZD220 Expedição/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /ZD230.*USB/ })).not.toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /ZD230/ }));
    await userEvent.click(screen.getByRole('radio', { name: /90 × 105 mm/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Salvar como padrão' }));
    expect(loadStationPrinter()).toMatchObject({ device: usb, feedOrientation: 'tall' });
    expect(close).toHaveBeenCalledWith(false);
  });

  it('imprime o teste sem gravar histórico e explica como medir', async () => {
    const zebra = client();
    render(<StationPrinterDialog open onOpenChange={() => {}} client={zebra} />);
    await screen.findByRole('radio', { name: /ZD220/ });
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir teste' }));
    await waitFor(() => expect(zebra.write).toHaveBeenCalledTimes(1));
    expect(mocks.testBitmap).toHaveBeenCalledWith({ feedOrientation: 'wide', printerName: 'ZD220 Expedição' });
    expect(zebra.write.mock.lastCall[1]).toMatch(/^\^XA\^PW832\^LL720/);
    expect(await screen.findByText(/Teste enviado para ZD220 Expedição. Meça com régua \(105 × 90 mm\)/)).toBeInTheDocument();
    expect(loadStationPrinter()).toBeNull();
  });

  it('sem o Browser Print, explica a instalação e não deixa salvar', async () => {
    render(<StationPrinterDialog open onOpenChange={() => {}} client={client({ listPrinters: async () => { throw new BrowserPrintUnavailableError(); } })} />);
    expect(await screen.findByText(/Zebra Browser Print/, { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('não respondeu neste computador');
    expect(screen.getByRole('button', { name: 'Salvar como padrão' })).toBeDisabled();
  });

  it('o botão do cabeçalho mostra a impressora e permite voltar ao PDF', async () => {
    saveStationPrinter({ device: usb, feedOrientation: 'wide' });
    render(<StationPrinterButton />);
    expect(screen.getByRole('button', { name: 'Impressora: ZD230 · 105 × 90 mm' })).toBeInTheDocument();
    act(() => forgetStationPrinter());
    expect(screen.getByRole('button', { name: 'Impressora: usar PDF · configurar' })).toBeInTheDocument();
  });
});

describe('Impressão automática do Chrome (sem instalar)', () => {
  const site = { origin: 'https://leoflow.net' };

  it('mostra o atalho do posto, imprime o teste pelo Chrome e salva sem usar o Browser Print', async () => {
    const zebra = client();
    const printPages = vi.fn(async () => {});
    const close = vi.fn();
    render(<StationPrinterDialog open onOpenChange={close} client={zebra} printPages={printPages} location={site} />);
    await screen.findByRole('radio', { name: /ZD220/ });
    await userEvent.click(screen.getByRole('radio', { name: /Impressão automática do Chrome/ }));
    const target = screen.getByRole('textbox', { name: 'Texto do atalho do Chrome' });
    expect(target.value).toMatch(/^"C:\\Program Files\\Google\\Chrome\\Application\\chrome\.exe" --kiosk-printing --user-data-dir="C:\\Users\\Public\\LeoFlowPosto" /);
    expect(target.value).toMatch(/ "https:\/\/leoflow\.net\/(ac-prod\/)?reposicao\/posto"$/);
    expect(screen.queryByRole('radio', { name: /ZD230/ })).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /Nome da impressora no histórico/ }), 'ZD230 Reposição');
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir teste' }));
    await waitFor(() => expect(printPages).toHaveBeenCalledTimes(1));
    expect(mocks.testPage).toHaveBeenCalledWith({ feedOrientation: 'wide', printerName: 'ZD230 Reposição' });
    expect(printPages).toHaveBeenCalledWith(['svg-teste'], expect.objectContaining({ method: 'chrome', name: 'ZD230 Reposição', feedOrientation: 'wide' }));
    expect(await screen.findByText(/Se a janela de impressão abriu, este Chrome não está no modo automático/)).toBeInTheDocument();
    expect(zebra.write).not.toHaveBeenCalled();
    expect(loadStationPrinter()).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Salvar como padrão' }));
    expect(loadStationPrinter()).toMatchObject({ method: 'chrome', name: 'ZD230 Reposição', feedOrientation: 'wide' });
    expect(close).toHaveBeenCalledWith(false);
  });

  it('com o Chrome salvo, abre nessa opção sem procurar a Zebra nem pedir acesso ao dispositivo', async () => {
    saveStationPrinter({ method: 'chrome', name: 'ZD230 Reposição', feedOrientation: 'tall' });
    const zebra = client();
    render(<StationPrinterDialog open onOpenChange={() => {}} client={zebra} printPages={vi.fn()} location={site} />);
    expect(screen.getByRole('radio', { name: /Impressão automática do Chrome/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /90 × 105 mm/ })).toBeChecked();
    expect(screen.getByRole('textbox', { name: /Nome da impressora no histórico/ })).toHaveValue('ZD230 Reposição');
    expect(zebra.listPrinters).not.toHaveBeenCalled();
  });

  it('copia o texto do atalho', async () => {
    const writeText = vi.fn(async () => {});
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      saveStationPrinter({ method: 'chrome', name: '' });
      render(<StationPrinterDialog open onOpenChange={() => {}} client={client()} printPages={vi.fn()} location={site} />);
      await userEvent.click(screen.getByRole('button', { name: 'Copiar texto do atalho' }));
      expect(writeText).toHaveBeenCalledWith(screen.getByRole('textbox', { name: 'Texto do atalho do Chrome' }).value);
      expect(screen.getByRole('button', { name: 'Texto copiado' })).toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(window.navigator, 'clipboard', original); else delete window.navigator.clipboard;
    }
  });

  it('o botão do cabeçalho mostra o nome escolhido para o Chrome', () => {
    saveStationPrinter({ method: 'chrome', name: '', feedOrientation: 'tall' });
    render(<StationPrinterButton />);
    expect(screen.getByRole('button', { name: 'Impressora: Zebra padrão do Windows · 90 × 105 mm' })).toBeInTheDocument();
  });
});
