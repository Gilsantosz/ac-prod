import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import TelegramScheduleForm from './TelegramScheduleForm';

vi.mock('./ReportAudiencePicker', () => ({ default: () => null }));
vi.mock('./ReportGroupEditor', () => ({ default: () => null }));
vi.mock('./ReportRecipients', () => ({ default: () => null }));

const initial = { name: 'Resumo da equipe', frequency: 'daily', time_local: '09:00', period_mode: 'last_productive_day', shift_filter: ['1º Turno', '2º Turno'], cell_filter: [],
  recipient_profile_ids: ['pessoa'], recipient_group_ids: [], recipient_contact_ids: [], send_when_empty: false,
  filter_snapshot: { include_chart: true, include_absence_names: true, layout: 'machines', include_goals: false, shift_window: { start: '06:00', end: '14:00' } } };

function Harness({ seen }) {
  const [draft, setDraft] = useState(initial);
  seen.current = draft;
  return <TelegramScheduleForm draft={draft} setDraft={setDraft} data={{ groups: [], destinations: [] }} activeCells={['Corte', 'Embalagem']} members={[]} membersKnown={false} busy={false} action="" onSave={() => {}} onCancel={() => {}} error="" />;
}

describe('opções da mensagem no envio automático do Telegram', () => {
  it('o resumo por célula e as metas no texto começam desligados e mudam só a própria opção', () => {
    const seen = { current: null };
    render(<Harness seen={seen} />);
    const summary = screen.getByRole('checkbox', { name: /Enviar o resumo por célula e setor/ });
    const goals = screen.getByRole('checkbox', { name: /Incluir as metas no texto/ });
    expect(summary).not.toBeChecked();
    expect(goals).not.toBeChecked();
    expect(screen.getByText(/Um total por célula e o total do setor, sem a lista de máquinas/)).toBeInTheDocument();

    fireEvent.click(summary);
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'cells' });
    fireEvent.click(goals);
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'cells', include_goals: true });
    fireEvent.click(screen.getByRole('checkbox', { name: /Enviar o resumo por célula e setor/ }));
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'machines', include_goals: true });
  });

  it('uma agenda antiga, sem as opções novas, abre no formato por máquina e sem metas', () => {
    const seen = { current: null };
    const legacy = { ...initial, filter_snapshot: { include_chart: true } };
    function Old() { const [draft, setDraft] = useState(legacy); seen.current = draft; return <TelegramScheduleForm draft={draft} setDraft={setDraft} data={{ groups: [], destinations: [] }} activeCells={[]} members={[]} membersKnown={false} busy={false} action="" onSave={() => {}} onCancel={() => {}} error="" />; }
    render(<Old />);
    expect(screen.getByRole('checkbox', { name: /Enviar o resumo por célula e setor/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Incluir as metas no texto/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Mostrar o nome de quem faltou/ })).toBeChecked();
  });
});
