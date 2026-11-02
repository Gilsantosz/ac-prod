import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('@/lib/ai/aiReportService', () => ({ REPORT_TYPES: [{ value: 'production_summary', label: 'Produção' }, { value: 'quality', label: 'Qualidade' }] }));
import AiReportRequestForm from './AiReportRequestForm';
afterEach(cleanup);

it('keeps real scope when filters are collapsed and generates the same confirmed summary', async () => {
  const generate = vi.fn(), user = userEvent.setup();
  render(<AiReportRequestForm metadata={{ cells: [{ id: 'cut', name: 'Corte' }], operators: [] }} onGenerate={generate} />);
  fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-10-01' } });
  fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '2026-10-31' } });
  const lots = screen.getByRole('textbox', { name: 'Lotes', exact: true });
  await user.type(lots, '1001,1002,1001');
  await user.click(screen.getByRole('checkbox', { name: 'Corte' }));
  await user.click(screen.getByRole('button', { name: 'Recolher filtros' }));
  expect(lots).not.toBeVisible();
  const summary = within(screen.getByRole('region', { name: 'Resumo do período selecionado' }));
  expect(summary.getByText('01/10/2026 a 31/10/2026')).toBeVisible();
  expect(summary.getByText('Corte')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Analisar e gerar' }));
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ filters: expect.objectContaining({ startDate: '2026-10-01', endDate: '2026-10-31', cells: ['Corte'], lots: ['1001', '1002'] }) }));
});

it('rejects an inverted period even when the form is submitted directly', () => {
  const generate = vi.fn(); render(<AiReportRequestForm onGenerate={generate} />);
  fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-11-01' } });
  fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '2026-10-01' } });
  expect(screen.getByRole('button', { name: 'Analisar e gerar' })).toBeDisabled();
  fireEvent.submit(screen.getByRole('form', { name: 'Solicitar relatório operacional' }));
  expect(generate).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('período válido');
});
