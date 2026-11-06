import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { loadTechnicalOriginal } from '@/lib/pieceTechnicalService';
import { pieceBoxDimensions } from '@/lib/pieceAssemblyModel.mjs';
import { compareRasterToTechnical } from '@/lib/pieceRasterEvidence.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const format = value => finite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—';
const safeImage = blob => blob && /^image\/(png|jpe?g|bmp|x-ms-bmp|x-bmp|webp|gif)$/i.test(blob.type);
const sourceRegion = value => value && [value.x, value.y, value.width, value.height].every(finite) && value.x >= 0 && value.y >= 0 && value.width > 0 && value.height > 0;
const hasSource = value => typeof value === 'string' ? !!value.trim() : !!(value?.file_id || value?.hash || value?.name || value?.manual);

/** Projection for visual review only. A camera change never changes the saved piece frame. */
export function projectTechnicalPointToDrawing(point, transform, region) {
  if (!Array.isArray(point) || point.length < 2 || !point.slice(0, 2).every(finite) || !transform || !sourceRegion(region)
    || ![0, 90, 180, 270].includes(transform.rotation_degrees) || !['top-left', 'bottom-left'].includes(transform.source_origin)) return null;
  const width = transform.source_width_mm, height = transform.source_height_mm;
  if (!positive(width) || !positive(height)) return null;
  const outputWidth = transform.rotation_degrees % 180 ? height : width;
  const outputHeight = transform.rotation_degrees % 180 ? width : height;
  let [x, y] = point;
  if (transform.mirror_x) x = outputWidth - x;
  if (transform.mirror_y) y = outputHeight - y;
  if (transform.rotation_degrees === 90) [x, y] = [y, height - x];
  else if (transform.rotation_degrees === 180) [x, y] = [width - x, height - y];
  else if (transform.rotation_degrees === 270) [x, y] = [width - y, x];
  return [region.x + x / width * region.width, region.y + (height - y) / height * region.height];
}

function PixelRegion({ annotation, selected, onSelect, image }) {
  const region = annotation.source?.pixel_region;
  if (!sourceRegion(region) || region.x + region.width > image.width || region.y + region.height > image.height) return null;
  return <rect x={region.x} y={region.y} width={region.width} height={region.height} fill="none" stroke={selected ? '#2563eb' : '#d97706'} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeDasharray="3 2"
    role="button" tabIndex={0} aria-label={`Selecionar região candidata ${annotation.id}`} onClick={onSelect} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(); } }}><title>Região da marca · parâmetros técnicos pendentes</title></rect>;
}

export default function PieceSourceEvidence({ piece, sector, document: technical, onOperationSelect }) {
  const [expanded, setExpanded] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [compare, setCompare] = useState(false);
  const [face, setFace] = useState('');
  const [url, setUrl] = useState('');
  const [image, setImage] = useState(null);
  const [imageError, setImageError] = useState(false);
  const [selected, setSelected] = useState(null);
  const query = useQuery({
    queryKey: ['piece-technical-original', sector?.accountId, sector?.id, sector?.generation, piece?.id, piece?.updated_at, technical?.source_revision, technical?.revision],
    queryFn: ({ signal }) => loadTechnicalOriginal(piece, sector, signal),
    enabled: !!(expanded && piece?.id && piece.pcp_import_batch_id && piece.traceability_code && sector?.id), retry: false, staleTime: 60000, gcTime: 60000,
  });
  useEffect(() => {
    setImage(null); setImageError(false); setSelected(null); setCompare(false); setFace('');
    if (!query.data?.blob) { setUrl(''); return undefined; }
    const href = URL.createObjectURL(query.data.blob); setUrl(href);
    return () => URL.revokeObjectURL(href);
  }, [query.data]);
  const analysis = query.data?.analysis || {}, calibration = analysis.calibration || {};
  const annotations = Array.isArray(analysis.annotations) ? analysis.annotations.filter(annotation => annotation && typeof annotation === 'object').slice(0, 256) : [];
  const dimensions = pieceBoxDimensions(piece);
  const region = calibration.source_region;
  const mapping = technical?.frame?.drawing_transform;
  const frameKnown = technical?.frame?.confirmed === true && technical?.frame?.units === 'mm' && hasSource(technical?.frame?.source) && !technical?.frame?.dimension_conflict
    && calibration.status === 'candidate' && sourceRegion(region) && mapping;
  const comparison = compareRasterToTechnical(analysis, { dimensions_mm: dimensions, operations: technical?.operations || [] });
  const operations = Array.isArray(technical?.operations) ? technical.operations.filter(op => op && op.face === face) : [];
  const select = annotation => { setSelected(annotation.id); onOperationSelect?.(annotation); };
  const uncertainty = calibration.uncertainty;
  return <details className="min-w-0 rounded-xl border border-border p-3" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold">Desenho original e conferência das fontes</summary>
    {expanded && <div className="mt-3 min-w-0 space-y-3">
      {query.isFetching && <p role="status" className="text-sm">Carregando o desenho original autorizado…</p>}
      {query.error && <div role="alert" className="space-y-2 rounded-lg border border-amber-500/30 p-3 text-sm"><p>{query.error.message} A visualização 3D continua disponível.</p><Button size="sm" variant="outline" onClick={() => void query.refetch()}>Tentar carregar original novamente</Button></div>}
      {!query.isFetching && !query.error && !query.data && <p role="status" className="text-sm">Desenho original não associado de forma inequívoca a esta ocorrência. Confira a referência e a revisão no PCP.</p>}
      {query.data && url && <>
        <p className="break-all text-xs text-muted-foreground">Fonte original · {query.data.asset?.name || 'Desenho carregado'} · SHA-256 {query.data.asset?.sha256 || 'Não informado'}</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overlay} onChange={event => setOverlay(event.target.checked)} />Sobrepor regiões candidatas</label>
          <Button size="sm" variant="outline" asChild><a href={url} download={query.data.asset?.name || 'desenho-original'}>Baixar desenho original</a></Button>
          {safeImage(query.data.blob) && <Button size="sm" variant="outline" asChild><a href={url} target="_blank" rel="noopener noreferrer">Abrir original</a></Button>}
        </div>
        {safeImage(query.data.blob) && !imageError ? <figure className="min-w-0 rounded-lg border border-border bg-white p-2">
          <div className="relative min-w-0"><img src={url} alt="Desenho original protegido da ocorrência consultada" className="block h-auto w-full object-contain" onError={() => setImageError(true)} onLoad={event => {
            const element = event.currentTarget;
            if (element.naturalWidth > 0 && element.naturalHeight > 0) setImage({ width: element.naturalWidth, height: element.naturalHeight });
          }} />
            {image && <svg role="group" aria-label="Sobreposição visual de referências no original" viewBox={`0 0 ${image.width} ${image.height}`} className="absolute inset-0 h-full w-full overflow-hidden" preserveAspectRatio="xMidYMid meet">
              {overlay && sourceRegion(region) && <rect x={region.x} y={region.y} width={region.width} height={region.height} fill="none" stroke="#64748b" strokeWidth="1" strokeDasharray="5 3" vectorEffect="non-scaling-stroke"><title>Contorno candidato usado na calibração visual</title></rect>}
              {overlay && annotations.map(annotation => <PixelRegion key={annotation.id} annotation={annotation} image={image} selected={selected === annotation.id} onSelect={() => select(annotation)} />)}
              {compare && frameKnown && operations.map(op => {
                const mapped = Array.isArray(op.path) && op.path.length ? op.path.map(point => projectTechnicalPointToDrawing(point, mapping, region)) : [];
                const points = mapped.every(Boolean) ? mapped : [];
                const center = projectTechnicalPointToDrawing([op.x, op.y], mapping, region);
                if (!center && !points.length) return null;
                return <g key={op.id} role="button" tabIndex={0} aria-label={`Selecionar projeção da operação ${op.id}`} onClick={() => select(op)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(op); } }} stroke="#0284c7" fill="none" strokeWidth="1.5" vectorEffect="non-scaling-stroke">
                  {points.length > 1 && <polyline points={points.map(point => point.join(',')).join(' ')} strokeDasharray="4 2" />}
                  {center && <path d={`M${center[0] - 4} ${center[1]}h8M${center[0]} ${center[1] - 4}v8`} />}
                  <title>Projeção para conferência visual · {op.id}</title>
                </g>;
              })}
            </svg>}
          </div>
          <figcaption className="mt-2 text-xs text-slate-600">Laranja tracejado · região candidata do raster. Azul · projeção de referência para comparação. Os marcadores não representam diâmetro ou profundidade.</figcaption>
        </figure> : <p className="text-sm">A prévia deste formato não está disponível neste aparelho. O original autorizado pode ser baixado.</p>}
        <div className="rounded-lg bg-secondary/40 p-3 text-xs">
          <p className="font-semibold">{calibration.status === 'candidate' ? 'Calibração visual candidata · conferência necessária' : 'Calibração visual indisponível'}</p>
          {calibration.reason && <p>{calibration.reason}</p>}
          {sourceRegion(region) && <p>Região do contorno · X {format(region.x)}, Y {format(region.y)}, {format(region.width)} × {format(region.height)} pixels</p>}
          {uncertainty && <p>Incerteza de localização visual estimada · {format(uncertainty.localization_pixels)} pixels / {format(uncertainty.localization_mm)} mm. Tolerância de fabricação {uncertainty.manufacturing_tolerance_mm == null ? 'não informada' : `${format(uncertainty.manufacturing_tolerance_mm)} mm`}.</p>}
          <p>Resolução, espessura do traço e escala da imagem limitam esta leitura. A calibração visual não confirma uma tolerância técnica.</p>
        </div>
        <div className="space-y-2"><h4 className="text-sm font-semibold">Marcações candidatas · {annotations.length}</h4>{annotations.map(annotation => <button key={annotation.id} type="button" onClick={() => select(annotation)} aria-pressed={selected === annotation.id} className="block w-full rounded-lg border border-border p-2 text-left text-xs hover:bg-secondary/40"><strong>{annotation.type === 'circular_mark' ? 'Marca circular' : annotation.type === 'linear_mark' ? 'Marca linear' : annotation.label || 'Marcação'} · {annotation.id}</strong><span className="block">Coordenadas nativas do desenho · X {format(annotation.x)} / Y {format(annotation.y)} mm</span><span className="block text-muted-foreground">Diâmetro e profundidade pendentes de fonte técnica; face e referencial sujeitos à conferência.</span></button>)}</div>
        {!annotations.length && <p className="text-sm">Nenhuma marca de usinagem foi proposta por este parser. O desenho original permanece disponível para conferência.</p>}
        <div className="space-y-2 rounded-lg border border-border p-3">
          <label className="block text-sm">Face para comparação visual<select className="mt-1 block h-9 w-full rounded-md border border-input bg-background px-2" value={face} disabled={!frameKnown} onChange={event => { setFace(event.target.value); setCompare(false); }}><option value="">Escolha a face conferida</option><option value="A">Face A</option><option value="B">Face B</option></select></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={compare} disabled={!frameKnown || !face} onChange={event => setCompare(event.target.checked)} />Sobrepor posições no referencial cadastrado</label>
          {!frameKnown && <p className="text-xs text-muted-foreground">Para comparar operações na imagem, confira o referencial em mm e registre a transformação da fonte. Calibração recusada mantém a comparação desativada.</p>}
          {frameKnown && <p className="text-xs text-muted-foreground">A projeção usa a transformação cadastrada. A comparação visual não confirma automaticamente face, orientação ou operações.</p>}
        </div>
        {comparison.status === 'review_required' && <details className="rounded-lg border border-border p-3 text-xs"><summary className="cursor-pointer font-semibold">Resíduos de alinhamento candidatos</summary><p className="mt-2">{comparison.reason}</p><ul className="mt-2 list-disc space-y-1 pl-4">{comparison.comparisons.map(result => <li key={result.name}>{({ identity: 'Sem espelhamento', mirror_x: 'Espelhamento X', mirror_y: 'Espelhamento Y', rotation_180: 'Rotação de 180°' })[result.name] || result.name} · resíduo máximo {format(result.max_residual_mm)} mm · incerteza visual {format(result.visualization_uncertainty_mm)} mm</li>)}</ul><p className="mt-2">Esses resultados não escolhem uma transformação nem estabelecem tolerância de fabricação.</p></details>}
      </>}
    </div>}
  </details>;
}
