import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PieceReferenceLibrary from './PieceReferenceLibrary';

const mocks = vi.hoisted(() => ({ workspace: vi.fn(), upload: vi.fn(), download: vi.fn(), existing: vi.fn() }));
vi.mock('@/lib/pieceTechnicalService', () => ({ technicalWorkspace: mocks.workspace, uploadTechnicalReferences: mocks.upload, downloadTechnicalReference: mocks.download, indexExistingTechnicalDrawings: mocks.existing }));
const piece = { id: 'piece-a', pcp_import_batch_id: 'batch-a' }, sector = { id: 'sector-a', accountId: 'actor-a', generation: 2 };
beforeEach(() => { for (const mock of Object.values(mocks)) mock.mockReset(); mocks.workspace.mockResolvedValue({ files: [], counts: { total: 0 }, materials: [] }); });
afterEach(cleanup);

describe('persistent technical reference library', () => {
  it('preserves the browser-selected relative path and reports accepted work', async () => {
    const user = userEvent.setup();
    mocks.upload.mockImplementation(async ({ onProgress }) => { onProgress({ accepted: 1, total: 1, phase: 'Enfileirado' }); return { accepted: 1 }; });
    render(<PieceReferenceLibrary piece={piece} sector={sector} />);
    const file = new File(['synthetic'], 'part.xml', { type: 'application/xml' });
    Object.defineProperty(file, 'webkitRelativePath', { value: 'usinagens/machine-a/part.xml' });
    await user.upload(screen.getByLabelText('Pasta de referências técnicas'), [file]);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    const request = mocks.upload.mock.calls[0][0];
    expect(request.files[0]).toBe(file);
    expect(request.files[0].webkitRelativePath).toBe('usinagens/machine-a/part.xml');
    expect(request).toMatchObject({ piece, sector });
    expect(await screen.findByText(/1 arquivo\(s\) aceito\(s\)/)).toHaveTextContent('continua ao sair desta tela');
    expect(screen.getByRole('button', { name: 'Selecionar pasta' })).toHaveClass('bg-blue-600');
    expect(screen.getByRole('button', { name: 'Selecionar arquivos' })).toHaveClass('bg-blue-600');
  });

  it('keeps colliding folder names distinct and requires an explicit occurrence link', async () => {
    const user = userEvent.setup();
    let linked = false;
    const files = [
      { id: 'file-a', relative_path: 'pedido-a/part.xml', original_name: 'part.xml', revision: 1, sha256: 'a'.repeat(64), state: 'ambiguous', linked_count: 0, warnings: ['Há mais de uma ocorrência candidata.'] },
      { id: 'file-b', relative_path: 'pedido-b/part.xml', original_name: 'part.xml', revision: 2, sha256: 'b'.repeat(64), state: 'completed', linked_count: 0 },
    ];
    mocks.workspace.mockImplementation(async (action, payload) => {
      if (action === 'catalog') return { files: files.map(file => file.id === 'file-a' && linked ? { ...file, state: 'linked', linked_count: 1 } : file), counts: { total: 2, ambiguous: linked ? 0 : 1 } };
      if (action === 'link') { linked = true; return { file_id: payload.file_id }; }
      return { schema_version: 1, operations: [] };
    });
    render(<PieceReferenceLibrary piece={piece} sector={sector} />);
    const first = await screen.findByRole('article', { name: 'Referência pedido-a/part.xml' });
    expect(screen.getByRole('article', { name: 'Referência pedido-b/part.xml' })).toBeInTheDocument();
    expect(within(first).getByText('Associação ambígua')).toBeVisible();
    expect(within(first).getByRole('button', { name: 'Usar propostas do arquivo' })).toBeDisabled();
    expect(mocks.workspace.mock.calls.some(([action]) => action === 'link' || action === 'propose')).toBe(false);
    await user.click(within(first).getByRole('button', { name: 'Vincular à peça' }));
    await waitFor(() => expect(mocks.workspace).toHaveBeenCalledWith('link', { file_id: 'file-a', piece_id: piece.id }, sector));
    await waitFor(() => expect(within(first).getByRole('button', { name: 'Usar propostas do arquivo' })).toBeEnabled());
    await user.click(within(first).getByRole('button', { name: 'Usar propostas do arquivo' }));
    expect(mocks.workspace).toHaveBeenCalledWith('propose', { file_id: 'file-a', piece_id: piece.id }, sector);
  });

  it('shows an unsupported parser without offering geometry proposals and keeps recovery visible', async () => {
    mocks.workspace.mockResolvedValue({ files: [{ id: 'file-unsupported', relative_path: 'usinagens/native.fdt', revision: 1, state: 'unsupported', warnings: ['Dialeto requer parser adicional.'] }], counts: { total: 1, unsupported: 1 } });
    render(<PieceReferenceLibrary piece={piece} sector={sector} />);
    const file = await screen.findByRole('article', { name: 'Referência usinagens/native.fdt' });
    expect(within(file).getByText('Parser indisponível')).toBeVisible();
    expect(within(file).getByRole('button', { name: 'Usar propostas do arquivo' })).toBeDisabled();
    expect(within(file).getByRole('button', { name: 'Baixar original' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Atualizar biblioteca' })).toBeEnabled();
  });

  it('resumes a persisted failed job and distinguishes pending preparation from accepted processing', async () => {
    const user = userEvent.setup();
    mocks.workspace.mockImplementation(async action => action === 'catalog' ? {
      files: [{ id: 'file-failed', relative_path: 'usinagens/part.xml', state: 'failed' }, { id: 'file-original', relative_path: 'desenhos/part.bmp', state: 'needs_analysis' }],
      counts: { failed: 1, needs_analysis: 1 },
    } : { accepted: true });
    render(<PieceReferenceLibrary piece={piece} sector={sector} />);
    const failed = await screen.findByRole('article', { name: 'Referência usinagens/part.xml' });
    await user.click(within(failed).getByRole('button', { name: 'Retomar processamento' }));
    expect(mocks.workspace).toHaveBeenCalledWith('resume', { file_id: 'file-failed' }, sector);
    const pending = screen.getByRole('article', { name: 'Referência desenhos/part.bmp' });
    expect(within(pending).getByText('Preparação pendente')).toBeVisible();
    expect(within(pending).getByRole('button', { name: 'Usar propostas do arquivo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Preparar desenhos pendentes' })).toBeEnabled();
  });

  it('reports partial upload failures instead of claiming every selected file was accepted', async () => {
    const user = userEvent.setup();
    mocks.upload.mockResolvedValue({ accepted: 0, unchanged: 1, failures: [{ name: 'native.exe', reason: 'Formato executável não suportado.' }] });
    render(<PieceReferenceLibrary piece={piece} sector={sector} />);
    await user.upload(screen.getByLabelText('Arquivos de referência técnica'), [new File(['synthetic'], 'native.exe')]);
    expect(await screen.findByText('1 arquivo(s) não concluído(s)')).toBeVisible();
    expect(screen.getByText('native.exe · Formato executável não suportado.')).toBeVisible();
    expect(screen.getByText(/0 arquivo\(s\) aceito\(s\); 1 já disponível/)).toBeVisible();
  });
});
