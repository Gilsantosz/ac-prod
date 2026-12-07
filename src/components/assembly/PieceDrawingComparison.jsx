import { useMemo, useState } from 'react';
import { pieceToPixel } from '@/lib/pieceDrawingContour.mjs';
import { normalizeTechnicalDocument } from '@/lib/pieceTechnicalModel.mjs';
const number = n => Number.isFinite(n) ? n.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—';
const labels = { face: 'face', diameter: 'diâmetro', width: 'largura', depth: 'profundidade', through: 'cego/passante', end_style: 'extremidades', interpretation: 'interpretação', section: 'seção' };

export default function PieceDrawingComparison({ piece, document, mesh, onOperationSelect }) {
  const [overlay, setOverlay] = useState(true), [opacity, setOpacity] = useState(.25), [face, setFace] = useState('A');
  const drawing = piece.drawing_reconstruction, vector = piece.drawing_vector, calibration = drawing?.calibration;
  const source = drawing?.source || drawing?.profile?.source || {};
  const technical = normalizeTechnicalDocument(piece, document);
  const ink = useMemo(() => (vector?.rects || []).map(([x,y,w,h]) => `M${x} ${y}h${w}v${h}h-${w}Z`).join(''), [vector]);
  const references = piece.drawing_reference_evidence || [];
  const projection = mesh?.drawing_projection?.[face] || '';
  if (!vector) return null;
  const calibrated = calibration?.status === 'candidate';
  const annotations = drawing?.annotations || [];
  const applied = mesh?.appliedOperationIds || [];
  // O id da usinagem da biblioteca carrega a marca de origem: furo/topo, traço (canal) ou perfil (recorte).
  const libraryApplied = applied.filter(id => id.startsWith('biblioteca-'));
  const libraryText = [[/^biblioteca-(?!desenho-(traco|perfil)-)/, 'furo(s)'], [/^biblioteca-desenho-traco-/, 'canal(is)'], [/^biblioteca-desenho-perfil-/, 'recorte(s)']]
    .map(([pattern, label]) => [libraryApplied.filter(id => pattern.test(id)).length, label]).filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(' e ');
  const onKey = (event, annotation) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOperationSelect?.(annotation); } };
  return <section aria-label="Conferência 3D sobre o desenho original" className="min-w-0 space-y-3 rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">3D sobre o desenho original</h4>
      <label className="flex items-center gap-2 text-xs">Vista ortográfica<select aria-label="Face na sobreposição" className="min-h-11 rounded border border-input bg-background px-2" value={face} onChange={event => setFace(event.target.value)}><option value="A">Face A</option><option value="B">Face B</option></select></label>
    </div>
    <div className="flex flex-wrap items-center gap-3 text-xs"><label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={overlay} onChange={event => setOverlay(event.target.checked)} />Sobrepor malha e marcas</label><label className="flex items-center gap-2">Opacidade do 3D<input aria-label="Opacidade da malha sobre o original" type="range" min="0" max="0.7" step="0.05" value={opacity} onChange={event => setOpacity(Number(event.target.value))} /></label></div>
    <svg role="img" aria-label={`Original com projeção ortográfica da face ${face}`} viewBox={`0 0 ${vector.width} ${vector.height}`} className="block max-h-[540px] w-full rounded bg-white" preserveAspectRatio="xMidYMid meet">
      <title>Desenho original; azul representa a projeção da malha, laranja as marcas pendentes.</title>
      <rect width={vector.width} height={vector.height} fill="white" /><path d={ink} fill="#111827" />
      {overlay && projection && <path d={projection} fill="#0284c7" opacity={opacity} fillRule="nonzero" />}
      {overlay && calibrated && drawing.profile && <polygon points={drawing.profile.path.map(p => pieceToPixel(p, calibration).join(',')).join(' ')} fill="none" stroke="#0284c7" strokeWidth="1.3" vectorEffect="non-scaling-stroke" />}
      {overlay && calibrated && annotations.map(mark => {
        const [x, y] = pieceToPixel(mark.drawing_xy || [mark.x, mark.y], calibration), region = mark.source?.pixel_region;
        return <g key={mark.id} role="button" tabIndex={0} aria-label={`Conferir ${mark.id}`} onClick={() => onOperationSelect?.(mark)} onKeyDown={event => onKey(event, mark)} fill="none" stroke="#d97706" strokeWidth="1.5">
          {region && <rect x={region.x} y={region.y} width={region.width} height={region.height} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
          {mark.path ? <polyline points={mark.path.map(p => pieceToPixel(p, calibration).join(',')).join(' ')} vectorEffect="non-scaling-stroke" /> : <path d={`M${x-4} ${y}h8M${x} ${y-4}v8`} vectorEffect="non-scaling-stroke" />}
          <title>{mark.id} · faltam {(mark.pending_parameters || []).map(p => labels[p] || p).join(', ')}</title>
        </g>;
      })}
    </svg>
    <p className="text-xs text-muted-foreground">Preto: pixels do original. Azul: superfície da malha e perímetro. Laranja: centros e trajetos pendentes. A escolha de vista não confirma a face do desenho; A/B usam as mesmas coordenadas XY, sem espelhamento automático.</p>
    <p className="break-all text-xs">{source.name || 'Desenho PCP'} · revisão {source.revision || source.hash?.slice(0, 12) || 'não informada'}{source.row_number && ` · linha PCP ${source.row_number}`}</p>
    <p className="text-xs">Fonte {vector.source_width || vector.width} × {vector.source_height || vector.height} px. {calibrated && <>Escala {calibration.mm_per_pixel.map(number).join(' × ')} mm/px · localização visual ±{number(calibration.uncertainty.localization_mm)} mm.</>}</p>
    {piece.drawing_dimensions_pending && <p role="status" className="text-xs">Conferindo cotas do desenho neste aparelho…</p>}
    {piece.drawing_dimensions?.map(reading => <p key={reading.axis} role={reading.conflict ? 'alert' : 'status'} className="text-xs">Cota {reading.axis === 0 ? 'F / X' : 'G / Y'}: {reading.value_mm == null ? 'leitura pendente; confira o original' : `${number(reading.value_mm)} mm no desenho; ${number(reading.pcp_mm)} mm no PCP`}{reading.conflict ? ' · DIVERGÊNCIA, confira a cota e a revisão.' : ''} {reading.value_mm != null && 'Leitura automática sujeita à conferência.'}</p>)}
    {calibration?.clipped_stroke && <p className="text-xs text-amber-700 dark:text-amber-300">O traço alcança o limite da imagem. O perímetro fechado e a proporção permitem a prévia, com precisão limitada pela espessura do traço.</p>}
    {calibration?.reason && <p role="status" className="text-xs">{calibration.reason}</p>}
    {calibration?.dimension_conflicts?.map((conflict, index) => <p role="alert" key={index} className="text-xs">Conflito {conflict.axis || 'de proporção'}: PCP {Array.isArray(conflict.pcp_mm) ? conflict.pcp_mm.join(' × ') : number(conflict.pcp_mm)} mm; cadastro {number(conflict.registered_mm)} mm{conflict.drawing_aspect && `; proporção da imagem ${number(conflict.drawing_aspect)}`}.</p>)}
    <p className="text-xs">Malha: {applied.length ? [...applied.filter(id => !id.startsWith('biblioteca-')).map(id => id === 'drawing-outline' ? 'contorno do desenho' : id), libraryText && `${libraryText} da biblioteca da marcenaria`].filter(Boolean).join(', ') : 'medidas cadastradas'}. {technical.pendingOperations.length} operação(ões) técnica(s) pendente(s).</p>
    {references.map(reference => <details key={reference.id} className="rounded border border-border p-2 text-xs"><summary className="cursor-pointer break-all">{reference.name} · face {reference.face} · r{reference.revision} · {reference.operations.length} parâmetros de operações</summary>
      <p className="mt-2">Origem e orientação do programa pendentes. Valores lidos do arquivo são preservados na conferência técnica.</p>
      {reference.conflicts.map(conflict => <p role="alert" key={conflict.axis}>Conflito {conflict.axis}: PCP {number(conflict.pcp_mm)} mm; referência {number(conflict.reference_mm)} mm.</p>)}
      <ul className="mt-2 space-y-1">{reference.operations.map(op => <li key={op.id}>{op.type === 'hole' ? 'Furo' : op.type === 'slot' ? 'Rasgo' : op.type} · centro nativo {number(op.x)} / {number(op.y)} mm · Ø/largura {number(op.diameter ?? op.width)} mm · profundidade {number(op.depth)} mm · {op.through === true ? 'passante' : op.through === false ? 'cego' : 'cego/passante pendente'}</li>)}</ul>
      {reference.comparison.comparisons?.map(result => <p key={result.name}>Transformação candidata {({identity:'sem espelhamento',mirror_x:'espelhar X',mirror_y:'espelhar Y',rotation_180:'girar 180°'})[result.name]} · desvio máximo {number(result.max_residual_mm)} mm · RMS {number(result.rms_residual_mm)} mm.</p>)}
    </details>)}
    {piece.drawing_programs?.some(Boolean) && <p className="break-all text-xs">Programas do PCP · P / A: {piece.drawing_programs[0] || '—'} · Q / B: {piece.drawing_programs[1] || '—'}. Os códigos identificam arquivos; os parâmetros vêm do conteúdo associado.</p>}
  </section>;
}
