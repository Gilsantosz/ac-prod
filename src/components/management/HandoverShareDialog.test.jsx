import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HandoverShareDialog from './HandoverShareDialog';
import { handoverImageFile } from '@/lib/shiftHandoverImage';

vi.mock('@/lib/shiftHandoverImage', () => ({ handoverImageFile: vi.fn() }));
const file = new File(['x'], 'passagem-de-turno-lsm-02-01-2027.png', { type: 'image/png' });
const summary = { sectorName: 'LSM', day: '02/01/2027', generatedAt: '14:52', shift: { label: '2º Turno', startLabel: '14:15', endLabel: '23:00' } };
const CAPTION = '*PASSAGEM DE TURNO* · LSM · 02/01/2027\n*2º Turno* 14:15–23:00 · Gerado às 14:52';
const open = (onClose = vi.fn()) => { render(<HandoverShareDialog summary={summary} onClose={onClose} />); return onClose; };
const touch = value => vi.stubGlobal('matchMedia', () => ({ matches: value, addEventListener() {}, removeEventListener() {} }));
let clicked;

beforeEach(() => {
  handoverImageFile.mockResolvedValue(file); touch(false); clicked = [];
  URL.createObjectURL = vi.fn(() => 'blob:imagem'); URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { clicked.push(this.download); });
  vi.stubGlobal('open', vi.fn(() => ({ opener: window })));
  vi.stubGlobal('ClipboardItem', class { constructor(items) { this.items = items; } });
});
afterEach(() => { for (const key of ['share', 'canShare', 'userActivation', 'clipboard']) delete navigator[key]; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('no computador copia a imagem e abre o WhatsApp com a legenda pronta', async () => {
  const write = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
  open();
  expect(await screen.findByRole('img', { name: /Imagem da passagem de turno de LSM/ })).toHaveAttribute('src', 'blob:imagem');
  fireEvent.click(screen.getByRole('button', { name: 'Copiar e abrir o WhatsApp' }));
  expect(await screen.findByText(/Imagem copiada\. Escolha a conversa/)).toBeInTheDocument();
  expect(write.mock.calls[0][0][0].items).toEqual({ 'image/png': file });
  expect(new URL(window.open.mock.calls[0][0]).searchParams.get('text')).toBe(CAPTION);
  expect(clicked).toEqual([]);
});

it('sem acesso à área de transferência, baixa a imagem e diz para anexar', async () => {
  open();
  await screen.findByRole('img');
  fireEvent.click(screen.getByRole('button', { name: 'Copiar e abrir o WhatsApp' }));
  expect(await screen.findByText(/Imagem baixada\./)).toBeInTheDocument();
  expect(clicked).toEqual([file.name]);
});

it('no celular envia a imagem com a legenda e fecha', async () => {
  touch(true); const share = vi.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { share, canShare: () => true });
  const onClose = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Compartilhar imagem' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file], title: 'Passagem de turno', text: CAPTION });
});

it('se o aparelho recusar o envio, mostra o motivo e mantém o botão de baixar', async () => {
  touch(true); Object.assign(navigator, { canShare: () => true, share: vi.fn().mockRejectedValue(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })) });
  const onClose = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Compartilhar imagem' }));
  expect(await screen.findByText(/O aparelho não abriu o envio.*Permission denied/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Baixar imagem' })).toBeEnabled();
  expect(onClose).not.toHaveBeenCalled();
});

it('se a imagem não puder ser montada, aponta o texto como saída', async () => {
  handoverImageFile.mockRejectedValue(new Error('sem canvas')); open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Use Copiar para enviar o texto.');
  expect(screen.getByRole('button', { name: 'Copiar e abrir o WhatsApp' })).toBeDisabled();
});
