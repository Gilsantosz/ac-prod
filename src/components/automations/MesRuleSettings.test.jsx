import { screen, within } from '@testing-library/react';
import { useQuery } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import MesRuleSettings from './MesRuleSettings';
const state = vi.hoisted(() => ({
  scope: {
    id: 'sector-a',
    name: 'LSM',
    accountId: 'admin',
    generation: 1,
    cells: [{ name: 'Corte' }, { name: 'Bordo' }, { name: 'Marcenaria' }],
  },
  rules: [],
  writes: [],
  conflict: false,
}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => state.scope,
  workspaceError: () => new Error('Setor mudou'),
}));
vi.mock('@/lib/operationalAlertService', () => ({
  runOperationalAlertDiagnostics: vi.fn(async () => ({
    success: true,
    alertsTriggeredCount: 2,
  })),
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    rpc: vi.fn(async () => ({
      data: {
        complete: true,
        count: state.rules.length,
        rules: structuredClone(state.rules),
        rules_version: 'v1',
      },
    })),
    from: () => {
      let payload,
        id,
        revision,
        isNew = false;
      const chain = {
        update: (p) => ((payload = p), chain),
        insert: (p) => ((payload = p), (isNew = true), chain),
        eq: (key, value) => (
          key === 'id' ? (id = value) : (revision = value),
          chain
        ),
        select: async () => {
          state.writes.push({ payload, id, revision, isNew });
          if (state.conflict) return { data: [] };
          if (isNew)
            state.rules.push({
              ...payload,
              id: 'custom',
              native_key: null,
              revision: 1,
            });
          else
            state.rules = state.rules.map((r) =>
              r.id === id ? { ...r, ...payload, revision: r.revision + 1 } : r
            );
          return { data: [{ id: id || 'custom' }] };
        },
      };
      return chain;
    },
  },
}));
describe('MES rule management', () => {
  beforeEach(() => {
    state.rules = [
      {
        id: 'native',
        sector_id: 'sector-a',
        native_key: 'retention_cut',
        name: 'Peças paradas · Corte',
        kind: 'retention',
        stage: 'cut',
        cell: '',
        threshold_minutes: 240,
        threshold_count: 1,
        window_minutes: 60,
        grace_days: 0,
        severity: 'warning',
        active: true,
        use_priority: false,
        revision: 1,
      },
    ];
    state.writes = [];
    state.conflict = false;
  });
  it('edits a native deadline, persists its revision and makes pause/reactivation explicit', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MesRuleSettings />);
    await user.click(
      await screen.findByRole('button', {
        name: 'Editar Peças paradas · Corte',
      })
    );
    expect(screen.getByLabelText('Condição')).toBeDisabled();
    await user.clear(screen.getByLabelText('Tempo limite (minutos)'));
    await user.type(screen.getByLabelText('Tempo limite (minutos)'), '180');
    await user.click(screen.getByRole('button', { name: 'Salvar regra' }));
    expect(await screen.findByText(/mais de 180 min/)).toBeInTheDocument();
    expect(state.writes[0]).toMatchObject({
      id: 'native',
      revision: 1,
      payload: { threshold_minutes: 180 },
    });
    await user.click(
      screen.getByRole('button', { name: 'Pausar Peças paradas · Corte' })
    );
    expect(
      await screen.findByRole('button', {
        name: 'Ativar Peças paradas · Corte',
      })
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Ativar Peças paradas · Corte' })
    );
    await screen.findByRole('button', { name: 'Pausar Peças paradas · Corte' });
    expect(state.rules[0].active).toBe(true);
  });
  it('creates a custom scoped rule without allowing native identity forgery', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MesRuleSettings />);
    await user.click(await screen.findByRole('button', { name: 'Nova regra' }));
    await user.type(screen.getByLabelText('Nome da regra'), 'Corte urgente');
    await user.selectOptions(screen.getByLabelText('Célula'), 'Corte');
    await user.click(screen.getByRole('button', { name: 'Salvar regra' }));
    await screen.findByText('Corte urgente');
    await user.type(
      screen.getByLabelText('Buscar regra de alerta'),
      'Peças paradas'
    );
    expect(screen.getByText('Corte urgente')).toBeInTheDocument();
    expect(state.writes[0]).toMatchObject({
      isNew: true,
      payload: { sector_id: 'sector-a', cell: 'Corte' },
    });
    expect(state.writes[0].payload.native_key).toBeUndefined();
  });
  it('offers cells compatible with the condition and clears the previous selection when the stage changes', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MesRuleSettings />);
    await user.click(await screen.findByRole('button', { name: 'Nova regra' }));
    expect(
      within(screen.getByLabelText('Célula')).queryByRole('option', {
        name: 'Bordo',
        exact: true,
      })
    ).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Célula'), 'Corte');
    await user.selectOptions(screen.getByLabelText('Etapa'), 'edge');
    expect(screen.getByLabelText('Célula')).toHaveValue('');
    expect(
      within(screen.getByLabelText('Célula')).getByRole('option', {
        name: 'Bordo',
        exact: true,
      })
    ).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Condição'), 'late_lot');
    expect(screen.queryByLabelText('Célula')).not.toBeInTheDocument();
    await user.type(
      screen.getByLabelText('Nome da regra'),
      'Entrega com tolerância'
    );
    await user.click(screen.getByRole('button', { name: 'Salvar regra' }));
    await screen.findByText('Entrega com tolerância');
    expect(state.writes[0].payload.cell).toBe('');
  });

  it('updates the last diagnosis after a manual check without fetching the whole diagnosis again', async () => {
    const user = userEvent.setup();
    const automatic = vi.fn(async () => ({
      success: true,
      alertsTriggeredCount: 0,
    }));
    function Watcher() {
      const query = useQuery({
        queryKey: ['mes-alert-diagnostic', 'admin', 1, 'sector-a', 1],
        queryFn: automatic,
      });
      return <p>Último diagnóstico: {query.data?.alertsTriggeredCount}</p>;
    }
    renderWithProviders(
      <>
        <Watcher />
        <MesRuleSettings />
      </>
    );
    await screen.findByText('Último diagnóstico: 0');
    await user.click(
      await screen.findByRole('button', { name: 'Verificar alertas agora' })
    );
    await screen.findByText('Último diagnóstico: 2');
    expect(automatic).toHaveBeenCalledTimes(1);
  });

  it('keeps unsaved values visible after a concurrent update and does not claim success', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MesRuleSettings />);
    await user.click(
      await screen.findByRole('button', {
        name: 'Editar Peças paradas · Corte',
      })
    );
    state.conflict = true;
    await user.clear(screen.getByLabelText('Tempo limite (minutos)'));
    await user.type(screen.getByLabelText('Tempo limite (minutos)'), '300');
    await user.click(screen.getByRole('button', { name: 'Salvar regra' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('outra sessão');
    expect(screen.getByLabelText('Tempo limite (minutos)')).toHaveValue(300);
    expect(state.rules[0].threshold_minutes).toBe(240);
  });
});
