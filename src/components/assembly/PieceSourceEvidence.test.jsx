import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PieceSourceEvidence, { projectTechnicalPointToDrawing } from './PieceSourceEvidence';

const mocks = vi.hoisted(() => ({ original: vi.fn() }));
vi.mock('@/lib/pieceTechnicalService', () => ({ loadTechnicalOriginal: mocks.original }));
const piece = { id: 'piece-qa', length: 350, width: 350, height: 152, thickness: 15, pcp_import_batch_id: 'batch-qa', traceability_code: '99001120' };
const sector = { id: 'sector-qa', accountId: 'actor-qa', generation: 1 };
const region = { x: 50, y: 60, width: 350, height: 152 };
const transform = { source_origin: 'top-left', rotation_degrees: 0, source_width_mm: 350, source_height_mm: 152, mirror_x: false, mirror_y: false };
const annotation = { id: 'raster-mark-1', type: 'circular_mark', x: 10, y: 20, diameter: null, depth: null, face: null,
  source: { pixel_region: { x: 58, y: 78, width: 4, height: 4 } } };
const data = () => ({ blob: new Blob(['synthetic pixels'], { type: 'image/bmp' }), asset: { name: 'synthetic.bmp', sha256: 'a'.repeat(64) },
  analysis: { annotations: [annotation], calibration: { status: 'candidate', confirmed: false, source_region: region, uncertainty: { localization_pixels: 1.5, localization_mm: 1.5, manufacturing_tolerance_mm: null } } } });
let client, create, revoke, originalCreate, originalRevoke;
beforeEach(() => {
  mocks.original.mockReset().mockResolvedValue(data());
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  originalCreate = URL.createObjectURL; originalRevoke = URL.revokeObjectURL;
  create = vi.fn(() => 'blob:synthetic-source'); revoke = vi.fn();
  URL.createObjectURL = create; URL.revokeObjectURL = revoke;
});
afterEach(() => { cleanup(); client.clear(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; });
const mount = props => render(<QueryClientProvider client={client}><PieceSourceEvidence piece={piece} sector={sector} {...props} /></QueryClientProvider>);
async function openOriginal(user) {
  await user.click(screen.getByText('Desenho original e conferência das fontes', { exact: true }));
  const image = await screen.findByRole('img', { name: 'Desenho original protegido da ocorrência consultada' });
  Object.defineProperty(image, 'naturalWidth', { value: 600 }); Object.defineProperty(image, 'naturalHeight', { value: 400 });
  fireEvent.load(image); return image;
}

describe('source drawing evidence', () => {
  it('loads the exact protected drawing only when expanded and keeps visual uncertainty distinct from manufacturing tolerance', async () => {
    const user = userEvent.setup(), selected = vi.fn();
    const view = mount({ onOperationSelect: selected });
    expect(mocks.original).not.toHaveBeenCalled();
    await openOriginal(user);
    expect(mocks.original).toHaveBeenCalledWith(piece, sector, expect.any(AbortSignal));
    expect(screen.getByText('Calibração visual candidata · conferência necessária')).toBeVisible();
    expect(screen.getByText(/Tolerância de fabricação não informada/)).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Sobrepor posições no referencial cadastrado' })).toBeDisabled();
    const mark = screen.getByRole('button', { name: 'Selecionar região candidata raster-mark-1' });
    expect(mark).toHaveAttribute('x', '58'); expect(mark).toHaveAttribute('width', '4');
    await user.click(mark);
    expect(selected).toHaveBeenCalledWith(annotation);
    expect(screen.getByText(/Diâmetro e profundidade pendentes/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Abrir original' })).toHaveAttribute('rel', 'noopener noreferrer');
    view.unmount(); expect(revoke).toHaveBeenCalledWith('blob:synthetic-source');
  });

  it('keeps the original available when calibration is refused and does not enable a fabricated overlay', async () => {
    const user = userEvent.setup();
    const original = data(); original.analysis.annotations = []; original.analysis.calibration = { status: 'unavailable', reason: 'Escala não uniforme; calibração recusada.', source_region: region };
    mocks.original.mockResolvedValue(original);
    mount(); await openOriginal(user);
    expect(screen.getByText('Escala não uniforme; calibração recusada.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Baixar desenho original' })).toHaveAttribute('href', 'blob:synthetic-source');
    expect(screen.queryByRole('button', { name: /Selecionar região candidata/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Face para comparação visual')).toBeDisabled();
  });

  it('projects a documented face through the recorded transform without flipping face B automatically', async () => {
    const user = userEvent.setup(), selected = vi.fn();
    const op = { id: 'hole-a', face: 'A', x: 10, y: 132, type: 'hole' };
    mount({ document: { frame: { units: 'mm', confirmed: true, source: 'Fonte QA r1', drawing_transform: transform }, operations: [op] }, onOperationSelect: selected });
    await openOriginal(user);
    expect(screen.getByRole('checkbox', { name: 'Sobrepor posições no referencial cadastrado' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Face para comparação visual'), 'A');
    await user.click(screen.getByRole('checkbox', { name: 'Sobrepor posições no referencial cadastrado' }));
    const projection = screen.getByRole('button', { name: 'Selecionar projeção da operação hole-a' });
    expect(projection.querySelector('path')).toHaveAttribute('d', 'M56 80h8M60 76v8');
    await user.keyboard('{Tab}'); fireEvent.keyDown(projection, { key: 'Enter' }); expect(selected).toHaveBeenCalledWith(op);
    await user.selectOptions(screen.getByLabelText('Face para comparação visual'), 'B');
    expect(screen.queryByRole('button', { name: 'Selecionar projeção da operação hole-a' })).not.toBeInTheDocument();
  });

  it('shows an isolated drawing error with retry while keeping the 3D context intact', async () => {
    const user = userEvent.setup();
    mocks.original.mockRejectedValueOnce(new Error('Storage indisponível.')).mockResolvedValue(data());
    mount(); await user.click(screen.getByText('Desenho original e conferência das fontes', { exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A visualização 3D continua disponível');
    await user.click(screen.getByRole('button', { name: 'Tentar carregar original novamente' }));
    await screen.findByRole('img', { name: 'Desenho original protegido da ocorrência consultada' });
    await waitFor(() => expect(mocks.original).toHaveBeenCalledTimes(2));
  });
});

describe('orthographic source projection', () => {
  it.each([
    [0, false, false, [10, 132]], [90, false, false, [20, 10]],
    [180, false, false, [340, 20]], [270, false, false, [132, 340]],
    [0, true, false, [340, 132]], [0, false, true, [10, 20]],
  ])('inverts documented rotation %i and mirrors %s/%s at the source pixels', (rotation, mirrorX, mirrorY, point) => {
    expect(projectTechnicalPointToDrawing(point, { ...transform, rotation_degrees: rotation, mirror_x: mirrorX, mirror_y: mirrorY }, region)).toEqual([60, 80]);
  });
  it('refuses to project an unspecified frame or a point with unknown coordinates', () => {
    expect(projectTechnicalPointToDrawing([null, 20], transform, region)).toBeNull();
    expect(projectTechnicalPointToDrawing([10, 20], { ...transform, source_origin: null }, region)).toBeNull();
  });
});
