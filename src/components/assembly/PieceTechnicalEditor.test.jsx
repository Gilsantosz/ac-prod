import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PieceTechnicalEditor from './PieceTechnicalEditor';

const mocks = vi.hoisted(() => ({ workspace: vi.fn(), upload: vi.fn(), download: vi.fn(), existing: vi.fn() }));
vi.mock('@/lib/pieceTechnicalService', () => ({ technicalWorkspace: mocks.workspace, uploadTechnicalReferences: mocks.upload, downloadTechnicalReference: mocks.download, indexExistingTechnicalDrawings: mocks.existing }));
const piece = { id: 'piece-a', piece_name: 'Peça sintética', traceability_code: '99001120', length: 350, width: 350, height: 152, thickness: 15, pcp_import_batch_id: 'batch-a', material: 'MDF OFF WHITE SUAVE 2F' };
const sector = { id: 'sector-a', accountId: 'actor-a', generation: 3 };
const sourceDocument = () => ({ schema_version: 1, revision: 1, validation: { validated: false }, frame: { units: 'mm', confirmed: true, source: 'Medição sintética conferida' },
  operations: [{ id: 'hole-a', type: 'hole', face: 'A', x: 10, y: 20, diameter: 5, depth: 12.5, through: false, state: 'validated', source: 'Desenho QA r1', confirmed: { face: true, position: true, diameter: true, depth: true, through: true } }],
  material: { name: 'MDF OFF WHITE SUAVE 2F', state: 'approximate' }, grain: { state: 'unknown', mode: 'unknown' }, edges: [], annotations: [] });
beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.workspace.mockImplementation(async (action, payload) => action === 'catalog' ? { files: [], materials: [] }
    : action === 'save' ? { ...payload.document, revision: payload.revision + 1, validation: { validated: false } }
      : action === 'validate' ? { ...sourceDocument(), revision: payload.revision, validation: { validated: true } }
        : sourceDocument());
});
afterEach(cleanup);

describe('technical reference editing', () => {
  it('prefills literal P/Q parameters while preserving provenance and requiring confirmation', async () => {
    const user = userEvent.setup();
    const source={file_id:'reference-a',hash:'a'.repeat(64),revision:3,name:'GAV-test.cix'};
    render(<PieceTechnicalEditor piece={{...piece,drawing_reference_evidence:[{name:'GAV-test.cix',operations:[{id:'reference-a:hole-1',type:'hole',face:'A',x:7.5,y:20,diameter:5,depth:12.5,through:false,source}]}]}}
      sector={sector} document={{schema_version:1,revision:1,operations:[]}} />);
    await user.click(screen.getByText('Marcações do desenho · parâmetros técnicos pendentes'));
    await user.click(screen.getByRole('button',{name:'Cadastrar parâmetros da marcação'}));
    expect(screen.getByLabelText('Diâmetro (mm)')).toHaveValue(5);
    expect(screen.getByLabelText('Profundidade (mm)')).toHaveValue(12.5);
    expect(screen.getByRole('button',{name:'Concluir conferência da operação'})).toBeDisabled();
    await user.click(screen.getByRole('button',{name:'Salvar rascunho técnico'}));
    const saved=mocks.workspace.mock.calls.find(([action])=>action==='save')[1].document.operations[0];
    expect(saved).toMatchObject({diameter:5,depth:12.5,state:'pending',confirmed:{},source:{...source,annotation_id:'reference-a:hole-1'}});
  });
  it('keeps undocumented dimensions empty and blocks validation of unsaved changes', async () => {
    const user = userEvent.setup();
    render(<PieceTechnicalEditor piece={piece} sector={sector} document={{ schema_version: 1, revision: 1, operations: [] }} />);
    await user.click(screen.getByRole('button', { name: 'Adicionar operação' }));
    expect(screen.getByLabelText('Diâmetro (mm)')).toHaveValue(null);
    expect(screen.getByLabelText('Profundidade (mm)')).toHaveValue(null);
    expect(screen.getByLabelText('Posição X (mm)')).toHaveValue(null);
    expect(screen.getByRole('button', { name: 'Validar revisão salva' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Concluir conferência da operação' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho técnico' }));
    const save = mocks.workspace.mock.calls.find(([action]) => action === 'save');
    expect(save[1].document.operations[0]).toMatchObject({ diameter: null, depth: null, x: null, y: null, confirmed: {}, state: 'pending' });
    expect(save[1].document.validation.validated).toBe(false);
    expect(save[1].piece_id).toBe(piece.id);
  });

  it('invalidates confirmation when a measured parameter changes and validates only the saved revision', async () => {
    const user = userEvent.setup(), onSaved = vi.fn();
    render(<PieceTechnicalEditor piece={piece} sector={sector} document={sourceDocument()} onSaved={onSaved} />);
    const diameter = screen.getByLabelText('Diâmetro (mm)');
    await user.clear(diameter); await user.type(diameter, '6');
    expect(screen.getByLabelText('Confirmar diâmetro da operação 1')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Validar revisão salva' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho técnico' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Validar revisão salva' })).toBeEnabled());
    const saved = mocks.workspace.mock.calls.find(([action]) => action === 'save')[1];
    expect(saved.document.operations[0]).toMatchObject({ diameter: 6, state: 'pending', confirmed: { diameter: false } });
    await user.click(screen.getByRole('button', { name: 'Validar revisão salva' }));
    await waitFor(() => expect(mocks.workspace).toHaveBeenCalledWith('validate', { piece_id: piece.id, revision: 2 }, sector));
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it('applies the explicit native-frame transform to positions and clears affected confirmations', async () => {
    const user = userEvent.setup();
    render(<PieceTechnicalEditor piece={piece} sector={sector} document={sourceDocument()} />);
    await user.click(screen.getByRole('button', { name: 'Referencial', exact: true }));
    await user.selectOptions(screen.getByLabelText('Origem da fonte'), 'top-left');
    await user.click(screen.getByLabelText('Espelhar coordenada X'));
    await user.click(screen.getByRole('button', { name: 'Aplicar transformação à fonte' }));
    await user.click(screen.getByRole('button', { name: 'Operações', exact: true }));
    expect(screen.getByLabelText('Posição X (mm)')).toHaveValue(340);
    expect(screen.getByLabelText('Posição Y (mm)')).toHaveValue(132);
    expect(screen.getByLabelText('Confirmar posição da operação 1')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho técnico' }));
    const saved = mocks.workspace.mock.calls.find(([action]) => action === 'save')[1].document;
    expect(saved.operations[0].source_parameters).toMatchObject({ x: 10, y: 20, face: 'A' });
    expect(saved.frame).toMatchObject({ confirmed: false, drawing_transform: { mirror_x: true, source_origin: 'top-left' } });
  });

  it('keeps a selected material identity and leaves the occurrence grain unconfirmed', async () => {
    const user = userEvent.setup();
    const material = { id: 'material-a', name: 'MDF ITAPUA EW ULTRA 2F', code: 'QA-MAT', revision: 4, state: 'validated', source: 'Catálogo QA', base_color: '#a07850', aliases: ['QA-ULTRA-2F'] };
    mocks.workspace.mockImplementation(async (action, payload) => action === 'catalog' ? { files: [], materials: [material, { ...material, id: 'material-b', name: 'MDF ITAPUA EW 1F' }] } : { ...payload.document, revision: 2 });
    render(<PieceTechnicalEditor piece={piece} sector={sector} document={{ schema_version: 1, revision: 1, operations: [] }} />);
    await user.click(screen.getByRole('button', { name: 'Material e veio', exact: true }));
    await screen.findByRole('option', { name: 'MDF ITAPUA EW ULTRA 2F · r4' });
    await user.selectOptions(screen.getByLabelText('Material cadastrado'), 'material-a');
    expect(screen.getByLabelText('Descrição completa do material')).toHaveValue('MDF ITAPUA EW ULTRA 2F');
    expect(screen.getByLabelText('Direção')).toHaveValue('unknown');
    expect(screen.getByLabelText('Sentido conferido para esta peça.')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho técnico' }));
    const saved = mocks.workspace.mock.calls.find(([action]) => action === 'save')[1].document;
    expect(saved.material).toMatchObject({ id: 'material-a', name: 'MDF ITAPUA EW ULTRA 2F', aliases: ['QA-ULTRA-2F'] });
    expect(saved.grain).toMatchObject({ state: 'unknown', mode: 'unknown' });
  });

  it('surfaces the server revision conflict without replacing unsaved technical values', async () => {
    const user = userEvent.setup();
    mocks.workspace.mockImplementation(async action => { if (action === 'catalog') return { files: [], materials: [] }; throw new Error('A revisão mudou. Recarregue antes de salvar.'); });
    render(<PieceTechnicalEditor piece={piece} sector={sector} document={sourceDocument()} />);
    const diameter = screen.getByLabelText('Diâmetro (mm)');
    await user.clear(diameter); await user.type(diameter, '7');
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho técnico' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A revisão mudou');
    expect(diameter).toHaveValue(7);
    expect(screen.getByRole('button', { name: 'Validar revisão salva' })).toBeDisabled();
  });
});
