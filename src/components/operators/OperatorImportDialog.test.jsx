import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as XLSX from 'xlsx';

vi.mock('@/lib/operatorAdminService', () => ({
  fetchOperatorEmployeeRecords: vi.fn(async () => ({ sector_id: 'setor', available: true, candidates: [], employers: [{ id: 'emp', name: 'Empresa Modelo' }] })),
}));
vi.mock('@/lib/capacityEngineService', () => ({
  fetchCapacitySetupState: vi.fn(async () => ({ shift_templates: [{ code: 'T1', starts: '06:00:00', ends: '14:45:00', active: true }] })),
}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'setor', generation: 1 }) }));

import OperatorImportDialog from './OperatorImportDialog';

function workbookFile(rows) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Equipe');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  return new File([bytes], 'equipe.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

describe('OperatorImportDialog', () => {
  it('lê a planilha, mostra a conferência e cadastra só as linhas prontas', async () => {
    const user = userEvent.setup();
    const createOne = vi.fn(async (payload) => {
      if (payload.name === 'Carla Modelo') throw new Error('Login já em uso.');
      return { id: 'novo' };
    });
    const onDone = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <OperatorImportDialog
          operators={[{ id: 'o1', name: 'Pessoa Antiga', login_name: 'pembalagem', corporate_id: '900001' }]}
          cells={[{ id: 'c1', name: 'Embalagem' }]}
          machines={[]}
          createOne={createOne}
          onDone={onDone}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    );
    await user.upload(screen.getByLabelText('Planilha de operadores'), workbookFile([
      ['Nome', 'Matrícula', 'Célula', 'Turno'],
      ['Ana Teste', 900002, 'Embalagem', '1º Turno'],
      ['Pessoa Antiga', 900001, 'Embalagem', '1º Turno'],
      ['Bruno Exemplo', '', 'Embalagem', 'T1'],
      ['Carla Modelo', 900003, 'Embalagem', 'T1'],
    ]));
    expect(await screen.findByText('equipe.xlsx')).toBeInTheDocument();
    const summary = screen.getByRole('group', { name: 'Resumo da conferência' });
    expect(within(summary).getByRole('button', { name: /Prontas\s*2/ })).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: /Já cadastradas\s*1/ })).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: /Corrigir\s*1/ })).toBeInTheDocument();
    expect(screen.getByText('Falta a matrícula.')).toBeInTheDocument();
    expect(await screen.findAllByText('06:00–14:45')).toHaveLength(2);

    await user.click(within(summary).getByRole('button', { name: /Corrigir/ }));
    expect(screen.getByText('Bruno Exemplo')).toBeInTheDocument();
    expect(screen.queryByText('Ana Teste')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cadastrar 2 operador(es)' }));
    expect(await screen.findByText('1 operador(es) cadastrado(s)')).toBeInTheDocument();
    expect(screen.getByText(/Linha 5 · Carla Modelo/)).toBeInTheDocument();
    expect(createOne).toHaveBeenCalledTimes(2);
    expect(createOne.mock.calls[0][0]).toMatchObject({ name: 'Ana Teste', registration: '900002', corporate_id: '900002', login_name: 'aembalagem', primary_cell_id: 'c1', employer_id: 'emp' });
    expect(createOne.mock.calls[0][0].employee_request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(onDone).toHaveBeenCalled();
  });

  it('avisa quando o arquivo não tem as colunas obrigatórias', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <OperatorImportDialog operators={[]} cells={[]} machines={[]} createOne={vi.fn()} onClose={() => {}} />
      </QueryClientProvider>,
    );
    await user.upload(screen.getByLabelText('Planilha de operadores'), workbookFile([['Pessoa', 'Código'], ['Ana', '1']]));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não encontrei as colunas "Nome" e "Matrícula"');
    expect(screen.getByRole('button', { name: 'Cadastrar operadores' })).toBeDisabled();
  });
});
