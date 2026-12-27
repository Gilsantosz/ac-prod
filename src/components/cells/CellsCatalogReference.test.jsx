import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CellsCatalogReference from './CellsCatalogReference';

const hours = { hoursShift1: 7.75, hoursShift2: 7.75, hoursShift3: 0 };
const cell = (id, name, goal_mode) => ({ id, name, active: true, goal_mode, ...hours });
const machine = (id, name, cell_name, extra = {}) => ({ id, name, cell_name, metric_unit: 'peças', active: true, ...extra });
const goal = (machine_id, shift, target) => ({ id: `${machine_id}-${shift}`, machine_id, shift, target, metric_unit: 'pieces', date: '2020-01-01' });
const own = (cell_name, shift, target) => ({ id: `${cell_name}-${shift}`, cell_name, shift, target, metric_unit: 'pieces', date: '2020-01-01' });
const show = (props) => render(<CellsCatalogReference canEdit cells={[]} machines={[]} goals={[]} machineSearch="" onDetail={vi.fn()} onEditCell={vi.fn()} onDeleteCell={vi.fn()} onToggleCell={vi.fn()} onNewMachine={vi.fn()} onEditMachine={vi.fn()} onDeleteMachine={vi.fn()} onToggleMachine={vi.fn()} {...props} />);

describe('lista de células: metas', () => {
  const cells = [cell('c1', 'Marcenaria', 'machines'), cell('c2', 'Embalagem', 'cell')];
  const goals = [own('Marcenaria', '1º Turno', 320), own('Marcenaria', '2º Turno', 320), own('Embalagem', '1º Turno', 1500)];

  it('célula por máquinas mostra a soma dos postos em uso, e não a meta própria antiga', () => {
    show({ cells, goals, machines: [machine('m1', 'Bancada 1', 'Marcenaria'), machine('m2', 'Bancada 2', 'Marcenaria'), machine('m3', 'Parada', 'Marcenaria', { active: false }), machine('m4', 'Projepack', 'Embalagem')],
      machineGoals: [goal('m1', '1º Turno', 77.5), goal('m2', '1º Turno', 40), goal('m1', '2º Turno', 77.5), goal('m3', '1º Turno', 500), goal('m4', '1º Turno', 900)] });
    expect(screen.getByText('1º 117,5 · 2º 77,5 peças')).toHaveAttribute('title', 'Soma das metas das máquinas em uso, por turno');
    expect(screen.queryByText(/320/)).not.toBeInTheDocument();
    // Célula com meta própria não muda.
    expect(screen.getByText('1º 1.500 peças')).toHaveAttribute('title', 'Meta própria vigente da célula em cada turno');
  });

  it('sem meta de máquina, continua a meta própria', () => {
    show({ cells, goals, machines: [machine('m1', 'Bancada 1', 'Marcenaria')], machineGoals: [] });
    expect(screen.getByText('1º 320 · 2º 320 peças')).toBeInTheDocument();
  });

  it('o menu mostra só a ação; o nome completo fica para o leitor de tela', () => {
    const name = 'POSTO_COM_NOME_MUITO_COMPRIDO_SEM_ESPACOS';
    show({ cells, goals, machines: [machine('m1', name, 'Marcenaria')], machineGoals: [] });
    const menu = screen.getByLabelText(`Ações da máquina ${name}`).closest('details');
    expect(within(menu).getByText('Excluir máquina')).toHaveAccessibleName(`Excluir máquina ${name} em Marcenaria`);
  });

  it('mostra quem trabalha no posto e abre o cadastro para incluir gente', () => {
    const onEditMachine = vi.fn(), post = machine('m1', 'Bancada 1', 'Marcenaria'), empty = machine('m2', 'Bancada 2', 'Marcenaria');
    const operators = [{ id: 'a', name: 'Ana Prado', shift: '1º Turno', active: true, primary_machine_id: 'm1' }, { id: 'b', name: 'Bento Sá', shift: '1º Turno', active: true, primary_machine_id: 'm9', machine_assignments: [{ machine_id: 'm1', active: true }] }];
    show({ cells, goals, machines: [post, empty], operators, canEditTeam: true, onEditMachine });
    expect(screen.getByRole('button', { name: /^Equipe de Bancada 1: Ana Prado, Bento Sá \(autorizado\)/ })).toHaveTextContent('1 no posto, 1 autorizada');
    screen.getByRole('button', { name: 'Incluir equipe em Bancada 2' }).click();
    expect(onEditMachine).toHaveBeenCalledWith(empty);
  });
});
