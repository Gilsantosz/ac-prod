import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AnswerActions from './AnswerActions';
import { plainAnswerText } from '@/lib/ai/answerText';

const message = { content: '## Resumo\n**Lote 16081**\n\n| Cor | Quantidade |\n|---|---|\n| Branco | 30 |', charts: [{ type: 'progress', title: 'Andamento', items: [{ label: '16081', value: 80 }] }] };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('texto compartilhado não tem marcação e mantém tabela e gráfico', () => {
  expect(plainAnswerText(message)).toBe('Resumo\nLote 16081\n\n• Cor: Branco | Quantidade: 30\n\nAndamento\n• 16081: 80%');
});
it('copia a resposta e confirma', async () => {
  const writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<AnswerActions message={message} />);
  await act(async () => { fireEvent.click(screen.getByLabelText('Copiar resposta')); });
  expect(writeText).toHaveBeenCalledWith(plainAnswerText(message));
  expect(screen.getByRole('status')).toHaveTextContent('Copiado');
});
it('usa o compartilhamento do aparelho quando existe', async () => {
  const share = vi.fn().mockResolvedValue();
  vi.stubGlobal('navigator', { share });
  render(<AnswerActions message={message} />);
  await act(async () => { fireEvent.click(screen.getByLabelText('Compartilhar resposta')); });
  expect(share).toHaveBeenCalledWith({ title: 'Copilot Leo Flow', text: plainAnswerText(message) });
});
it('sem compartilhamento nativo, oferece WhatsApp e e-mail', () => {
  vi.stubGlobal('navigator', {});
  render(<AnswerActions message={message} />);
  fireEvent.click(screen.getByLabelText('Compartilhar resposta'));
  expect(screen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toMatch(/^https:\/\/api\.whatsapp\.com\/send\?text=Resumo/);
  expect(screen.getByRole('link', { name: 'E-mail' }).getAttribute('href')).toMatch(/^mailto:\?subject=/);
});
