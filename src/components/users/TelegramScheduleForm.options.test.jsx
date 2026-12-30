import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import TelegramScheduleForm from './TelegramScheduleForm';
import { describeTelegramSchedule, newTelegramDraft, telegramNextRunText, telegramOnceExpired, telegramPreviewDraft } from '@/lib/telegramSchedules';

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
  it('o resumo por célula e o complemento do lote selecionado mudam só a própria opção', () => {
    const seen = { current: null };
    render(<Harness seen={seen} />);
    const summary = screen.getByRole('checkbox', { name: /Resumir por célula, sem listar cada item/ });
    const lot = screen.getByRole('checkbox', { name: /Metas e andamento do lote selecionado/ });
    expect(summary).not.toBeChecked();
    // Uma opção só: as chaves antigas de metas e de lotes seguem valendo, e quem tinha uma ligada continua com o complemento.
    expect(lot).toBeChecked();
    expect(screen.getByText(/Nos outros, a mensagem vai no padrão: produção e ausências/)).toBeInTheDocument();

    fireEvent.click(summary);
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'cells' });
    fireEvent.click(lot);
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'cells', include_goals: false, include_lots: false });
    expect(lot).not.toBeChecked();
    fireEvent.click(lot);
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'cells', include_goals: true, include_lots: false });
    fireEvent.click(screen.getByRole('checkbox', { name: /Resumir por célula, sem listar cada item/ }));
    expect(seen.current.filter_snapshot).toEqual({ ...initial.filter_snapshot, layout: 'machines', include_goals: true, include_lots: false });
  });

  it('uma agenda antiga, sem as opções novas, abre no formato por máquina e com o complemento do lote', () => {
    const seen = { current: null };
    const legacy = { ...initial, id: 'antiga', filter_snapshot: { include_chart: true } };
    function Old() { const [draft, setDraft] = useState(legacy); seen.current = draft; return <TelegramScheduleForm draft={draft} setDraft={setDraft} data={{ groups: [], destinations: [] }} activeCells={[]} members={[]} membersKnown={false} busy={false} action="" onSave={() => {}} onCancel={() => {}} error="" />; }
    render(<Old />);
    expect(screen.getByRole('checkbox', { name: /Resumir por célula, sem listar cada item/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Mostrar o nome de quem faltou/ })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: /Metas e andamento do lote selecionado/ }));
    expect(seen.current.filter_snapshot).toEqual({ include_chart: true, include_goals: false, include_lots: false });
    expect(screen.queryByRole('checkbox', { name: /Esperar o lançamento/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Período do Telegram'), { target: { value: 'current_day' } });
    expect(screen.getByRole('checkbox', { name: /Esperar o lançamento/ })).not.toBeChecked();
  });
});

describe('tipos de relatório, dias e envio único do Telegram', () => {
  function Fresh({ seen, onSave }) {
    const [draft, setDraft] = useState(() => ({ ...newTelegramDraft(), name: 'Fechamento do 2º turno', recipient_profile_ids: ['pessoa'] }));
    seen.current = draft;
    return <TelegramScheduleForm draft={draft} setDraft={setDraft} data={{ groups: [], destinations: [] }} activeCells={[{ id: 'corte', name: 'Corte' }]} members={[]} membersKnown={false} busy={false} action="" onSave={onSave} onCancel={() => {}} error="" />;
  }
  const start = () => { const seen = { current: null }, onSave = vi.fn(); render(<Fresh seen={seen} onSave={onSave} />); return { seen, onSave, save: () => fireEvent.click(screen.getByRole('button', { name: 'Salvar envio pausado' })) }; };

  it('começa no fechamento, de segunda a sábado, esperando o lançamento e sem nomes', () => {
    const { seen, onSave, save } = start();
    expect(screen.getByRole('radio', { name: /Fechamento de produção/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Mostrar o nome de quem faltou/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Esperar o lançamento da produção/ })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Domingo' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('checkbox', { name: /Metas e andamento do lote selecionado/ })).toBeChecked();
    expect(seen.current.filter_snapshot.include_lots).toBe(false);
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(seen.current).toMatchObject({ frequency: 'weekly', days_of_week: [1, 2, 3, 4, 5, 6], period_mode: 'current_day', shift_filter: ['2º Turno'] });
  });

  it('o nome sugerido acompanha as escolhas até alguém escrever outro', () => {
    const { seen } = start();
    fireEvent.click(screen.getByRole('checkbox', { name: '1º Turno' }));
    expect(seen.current).toMatchObject({ name: 'Fechamento do 1º e 2º turno', shift_filter: ['1º Turno', '2º Turno'] });
    fireEvent.click(screen.getByRole('radio', { name: /Andamento dos lotes/ }));
    expect(seen.current).toMatchObject({ name: 'Andamento dos lotes', report_type: 'lot_progress' });
    fireEvent.change(screen.getByLabelText('Nome do agendamento Telegram'), { target: { value: 'Lotes da manhã' } });
    fireEvent.click(screen.getByRole('radio', { name: /Refugo, paradas e metas/ }));
    expect(seen.current).toMatchObject({ name: 'Lotes da manhã', report_type: 'production_alerts' });
  });

  it('o andamento dos lotes troca as opções de produção pelo nível de detalhe', () => {
    const { seen, onSave, save } = start();
    fireEvent.click(screen.getByRole('radio', { name: /Andamento dos lotes/ }));
    for (const gone of ['Período do Telegram']) expect(screen.queryByLabelText(gone)).toBeNull();
    for (const gone of [/Incluir painel em imagem/, /Esperar o lançamento/, '2º Turno']) expect(screen.queryByRole('checkbox', { name: gone })).toBeNull();
    expect(screen.getByText(/acesso a todas as células do setor/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Resumo: o que falta/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Completo: todas as cargas/ }));
    expect(seen.current.filter_snapshot.lots_detail).toBe('full');
    fireEvent.click(screen.getByRole('radio', { name: /Lote selecionado, por etapa produtiva/ }));
    expect(seen.current.filter_snapshot.lots_detail).toBe('stages');
    expect(telegramPreviewDraft(seen.current).filter_snapshot).toEqual({ lots_detail: 'stages' });
    expect(screen.getByRole('radio', { name: /Resumo: o que falta/ })).not.toBeChecked();
    save(); expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('não salva sem dia da semana, sem data ou com data que já passou', () => {
    const { seen, onSave, save } = start();
    for (const day of ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']) fireEvent.click(screen.getByRole('button', { name: day }));
    save(); expect(screen.getByRole('alert')).toHaveTextContent('Escolha ao menos um dia da semana.');
    fireEvent.change(screen.getByLabelText('Frequência do Telegram'), { target: { value: 'once' } });
    fireEvent.change(screen.getByLabelText('Data do envio'), { target: { value: '2020-01-02' } });
    save(); expect(screen.getByRole('alert')).toHaveTextContent('já passaram');
    fireEvent.change(screen.getByLabelText('Data do envio'), { target: { value: '2099-01-02' } });
    save(); expect(onSave).toHaveBeenCalledTimes(1);
    expect(seen.current.filter_snapshot.run_date).toBe('2099-01-02');
  });
});

describe('textos do envio Telegram', () => {
  const schedule = { ...newTelegramDraft(), name: 'x' };
  it('descreve dias, turnos e período sem jargão', () => {
    expect(describeTelegramSchedule(schedule)).toBe('Fechamento de produção · 2º turno do mesmo dia, de segunda a sábado às 23:15.');
    expect(describeTelegramSchedule({ ...schedule, report_type: 'daily_production', frequency: 'daily', time_local: '17:45:00', shift_filter: ['2º Turno', '1º Turno'], period_mode: 'last_productive_day' })).toBe('Fechamento de produção · 1º e 2º turno do último dia com produção, todos os dias às 17:45.');
    expect(describeTelegramSchedule({ ...schedule, report_type: 'lot_progress', days_of_week: [0, 3] })).toBe('Andamento dos lotes, quarta e domingo às 23:15.');
    expect(describeTelegramSchedule({ ...schedule, frequency: 'once', filter_snapshot: { run_date: '2026-12-24' } })).toContain('uma vez, em 24/12/2026, às 23:15');
  });
  it('informa o próximo horário e o envio único já passado', () => {
    const saturday = new Date('2026-12-26T23:30:00-03:00');
    expect(telegramNextRunText(schedule, saturday)).toMatch(/segunda-feira, 28\/12.*23:15/);
    expect(telegramOnceExpired({ ...schedule, frequency: 'once', filter_snapshot: { run_date: '2026-12-26' } }, saturday)).toBe(true);
    expect(telegramOnceExpired(schedule, saturday)).toBe(false);
  });
  it('a prévia ao vivo só depende do que muda a mensagem', () => {
    const base = JSON.stringify(telegramPreviewDraft(schedule));
    expect(JSON.stringify(telegramPreviewDraft({ ...schedule, name: 'Outro', time_local: '08:00', days_of_week: [1], recipient_profile_ids: ['b'], filter_snapshot: { ...schedule.filter_snapshot, wait_for_production: false } }))).toBe(base);
    expect(JSON.stringify(telegramPreviewDraft({ ...schedule, shift_filter: ['1º Turno'] }))).not.toBe(base);
  });
});
