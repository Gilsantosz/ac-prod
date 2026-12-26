import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';
import { profileSegmentIssues, sampleProfileSegments } from './pieceProfilePath.mjs';
import { materialPattern } from './pieceCutPlanSource.mjs';
import { describePiece } from './pieceIdentity.mjs';
import { pieceShape, shapeMeshKey } from './pieceShape.mjs';

export const TECHNICAL_FACES = ['A', 'B', 'X-', 'X+', 'Y-', 'Y+'];
const finite = n => typeof n === 'number' && Number.isFinite(n);
const positive = n => finite(n) && n > 0 && n <= 100000;
const hasSource = source => typeof source === 'string' ? Boolean(source.trim()) : Boolean(source && typeof source === 'object' && (source.file_id || source.hash || source.name || source.manual));
const confirmed = (op, key) => op.confirmed?.[key] === true;
const numberPair = p => Array.isArray(p) && p.length === 2 && p.every(finite);

function segmentCrossesFace(a, b, width, height) {
  let start=0,end=1;
  const delta=[b[0]-a[0],b[1]-a[1]];
  for(const [p,q] of [[-delta[0],a[0]],[delta[0],width-a[0]],[-delta[1],a[1]],[delta[1],height-a[1]]]) {
    if(p===0){if(q<0)return false;continue;}
    const ratio=q/p;if(p<0)start=Math.max(start,ratio);else end=Math.min(end,ratio);
    if(start>end)return false;
  }
  return true;
}

/** Canonical coordinates use millimetres. A is +Z, B is -Z; B data is never silently mirrored. */
export function technicalFaceFrame(face, dimensions) {
  const [length, width, thickness] = dimensions;
  switch (face) {
    case 'A': return { width: length, height: width, thickness, normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], origin: [-length / 2, -width / 2, thickness / 2] };
    case 'B': return { width: length, height: width, thickness, normal: [0, 0, -1], u: [1, 0, 0], v: [0, 1, 0], origin: [-length / 2, -width / 2, -thickness / 2] };
    case 'X-': return { width, height: thickness, thickness: length, normal: [-1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], origin: [-length / 2, -width / 2, -thickness / 2] };
    case 'X+': return { width, height: thickness, thickness: length, normal: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], origin: [length / 2, -width / 2, -thickness / 2] };
    case 'Y-': return { width: length, height: thickness, thickness: width, normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], origin: [-length / 2, -width / 2, -thickness / 2] };
    case 'Y+': return { width: length, height: thickness, thickness: width, normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], origin: [-length / 2, width / 2, -thickness / 2] };
    default: return null;
  }
}

export function technicalFacePoint(face, dimensions, x, y, depth = 0) {
  const frame = technicalFaceFrame(face, dimensions);
  if (!frame) return null;
  return frame.origin.map((value, axis) => value + frame.u[axis] * x + frame.v[axis] * y - frame.normal[axis] * depth);
}

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function intersects(a, b, c, d) {
  // Strict crossings and collinear overlaps both invalidate a final contour.
  const p = cross(a, b, c), q = cross(a, b, d), r = cross(c, d, a), s = cross(c, d, b);
  if (p * q < 0 && r * s < 0) return true;
  const on = (x, y, z) => Math.abs(cross(x, y, z)) < 1e-9 && z[0] >= Math.min(x[0], y[0]) && z[0] <= Math.max(x[0], y[0]) && z[1] >= Math.min(x[1], y[1]) && z[1] <= Math.max(x[1], y[1]);
  return on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}

export function technicalPolygonIssues(path, limit = 128) {
  if (!Array.isArray(path) || path.length < 3 || path.length > limit || !path.every(numberPair)) return ['Contorno fechado precisa de 3 a 128 pontos em milímetros.'];
  const points = path.length > 3 && path[0].every((v, i) => v === path.at(-1)[i]) ? path.slice(0, -1) : path;
  if (new Set(points.map(p => p.join(':'))).size !== points.length) return ['O contorno contém pontos repetidos.'];
  const area = points.reduce((sum, p, i) => sum + p[0] * points[(i + 1) % points.length][1] - p[1] * points[(i + 1) % points.length][0], 0) / 2;
  if (Math.abs(area) < 1e-8) return ['Contorno sem área válida.'];
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
    if (intersects(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length])) return ['Contorno cruza a si mesmo.'];
  }
  return [];
}

/** These checks are visual geometry safeguards, not an invented manufacturing tolerance. */
export function technicalOperationIssues(op, dimensions) {
  const issues = [];
  if (!op || typeof op !== 'object' || !dimensions) return ['Operação sem medidas disponíveis.'];
  if (!hasSource(op.source)) issues.push('Origem da operação não informada.');
  if (!TECHNICAL_FACES.includes(op.face) || !confirmed(op, 'face')) issues.push('Face da operação pendente de conferência.');
  const frame = technicalFaceFrame(op.face, dimensions);
  if (!frame) return [...issues, 'Referencial da operação indisponível.'];
  if (op.type === 'profile') {
    if (!['A', 'B'].includes(op.face) || op.purpose !== 'final_outline' || !confirmed(op, 'profile')) issues.push('Confirme que o contorno representa a peça final.');
    issues.push(...technicalPolygonIssues(op.path));
    if (op.segments) {
      if (!confirmed(op, 'curves')) issues.push('Linhas, arcos e raios pendentes de conferência.');
      issues.push(...profileSegmentIssues(op.segments));
      const sampled = sampleProfileSegments(op.segments);
      if (sampled) {
        issues.push(...technicalPolygonIssues(sampled, 2048));
        if (sampled.some(p => p[0] < -1e-6 || p[1] < -1e-6 || p[0] > frame.width + 1e-6 || p[1] > frame.height + 1e-6)) issues.push('Arco fora das medidas estruturadas da peça.');
      }
    }
    if (op.roundover) {
      if (!confirmed(op, 'roundover') || !positive(op.roundover.radius) || op.roundover.radius * 2 >= dimensions[2] || op.roundover.section !== 'quarter_circle' || op.roundover.faces !== 'both') issues.push('Arredondamento na espessura requer seção circular, raio e ambas as faces conferidos.');
    }
    if (!confirmed(op, 'path')) issues.push('Trajeto do contorno pendente.');
    if (Array.isArray(op.path) && op.path.some(p => numberPair(p) && (p[0] < 0 || p[1] < 0 || p[0] > frame.width || p[1] > frame.height))) issues.push('Contorno fora das medidas estruturadas da peça.');
    return issues;
  }
  if (!positive(op.depth) || !confirmed(op, 'depth')) issues.push('Profundidade pendente de conferência.');
  if (typeof op.through !== 'boolean' || !confirmed(op, 'through')) issues.push('Confirme operação cega ou passante.');
  if (positive(op.depth) && ((op.through === false && op.depth >= frame.thickness) || (op.through === true && op.depth < frame.thickness))) issues.push('Profundidade incompatível com a face e a condição cega/passante.');
  if (op.type === 'hole') {
    if (!finite(op.x) || !finite(op.y) || !confirmed(op, 'position')) issues.push('Centro da furação pendente de conferência.');
    if (!positive(op.diameter) || !confirmed(op, 'diameter')) issues.push('Diâmetro pendente de conferência.');
    if (finite(op.x) && finite(op.y) && positive(op.diameter) && (op.x - op.diameter / 2 < 0 || op.y - op.diameter / 2 < 0 || op.x + op.diameter / 2 > frame.width || op.y + op.diameter / 2 > frame.height)) issues.push('Furação ultrapassa o limite da face.');
  } else if (op.type === 'slot' || op.type === 'pocket') {
    if (op.subtype === 'crease' && (!confirmed(op, 'section') || !['rectangular', 'v'].includes(op.section))) issues.push('Seção do vinco pendente de conferência.');
    if (op.section === 'v' && (!confirmed(op, 'section') || op.type !== 'slot' || op.path?.length !== 2 || op.end_style !== 'square' || op.through !== false)) issues.push('Sulco em V requer trajeto reto, extremidades retas, seção e profundidade cega conferidos.');
    if (Array.isArray(op.path) && op.path.length >= 3) {
      issues.push(...technicalPolygonIssues(op.path));
      if (!confirmed(op, 'path')) issues.push('Perfil final da cavidade pendente de conferência.');
      if (op.path.some(p => numberPair(p) && (p[0] < 0 || p[1] < 0 || p[0] > frame.width || p[1] > frame.height))) issues.push('Cavidade fora das medidas da face.');
    } else if (op.type === 'slot' && Array.isArray(op.path) && op.path.length === 2 && op.path.every(numberPair)) {
      if (!confirmed(op, 'path') || Math.hypot(op.path[1][0] - op.path[0][0], op.path[1][1] - op.path[0][1]) <= 0) issues.push('Trajeto do rasgo pendente.');
      if (!positive(op.width) || !confirmed(op, 'width')) issues.push('Largura do rasgo pendente.');
      if (!['square', 'round'].includes(op.end_style) || !confirmed(op, 'end_style')) issues.push('Formato das extremidades do rasgo pendente.');
      if (op.path.some(p => p[0] < 0 || p[1] < 0 || p[0] > frame.width || p[1] > frame.height)) {
        const span=Math.max(frame.width,frame.height);
        const bounded=op.path.every(p=>p[0]>=-span&&p[1]>=-span&&p[0]<=frame.width+span&&p[1]<=frame.height+span);
        if (!confirmed(op,'overrun')||!bounded||!segmentCrossesFace(op.path[0],op.path[1],frame.width,frame.height)) issues.push('Sobrecurso do rasgo fora da face precisa de confirmação explícita.');
      }
    } else {
      if (!finite(op.x) || !finite(op.y) || !confirmed(op, 'position')) issues.push('Posição da cavidade pendente.');
      if (!positive(op.length) || !positive(op.width) || !confirmed(op, 'length') || !confirmed(op, 'width')) issues.push('Comprimento/largura da cavidade pendentes.');
      if (!finite(op.angle) || Math.abs(op.angle)>360 || !confirmed(op, 'angle')) issues.push('Orientação da cavidade pendente.');
      if (finite(op.x) && finite(op.y) && positive(op.length) && positive(op.width) && finite(op.angle)) {
        const a = op.angle * Math.PI / 180;
        const bounds = [Math.abs(Math.cos(a) * op.length) / 2 + Math.abs(Math.sin(a) * op.width) / 2, Math.abs(Math.sin(a) * op.length) / 2 + Math.abs(Math.cos(a) * op.width) / 2];
        if (op.x - bounds[0] < 0 || op.y - bounds[1] < 0 || op.x + bounds[0] > frame.width || op.y + bounds[1] > frame.height) issues.push('Cavidade ultrapassa o limite da face.');
      }
    }
  } else issues.push('Perfil de operação ainda não suportado; mantido como referência.');
  return [...new Set(issues)];
}

export function technicalGrain(grain) {
  if (grain?.state !== 'validated' || !hasSource(grain.source)) return { state: 'unknown', mode: 'unknown', angle: null };
  const modes = { longitudinal: 0, transverse: 90 };
  if (grain.mode === 'none') return { ...grain, angle: null };
  const angle = grain.mode === 'angle' ? grain.angle_degrees : modes[grain.mode];
  return finite(angle)&&Math.abs(angle)<=360 ? { ...grain, angle } : { state: 'unknown', mode: 'unknown', angle: null };
}

const validColor = color => typeof color === 'string' && /^#[\da-f]{6}$/i.test(color);
const validTextureUrl = url => typeof url==='string' && (/^(https:\/\/|blob:)/.test(url)
  || (url.length<=180000&&/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(url)));
/**
 * A conferred grain always wins. Otherwise the occurrence's own CSV row (column S,
 * cut-plan grain lock) supplies a source grain for display. It is labelled as
 * coming from the file and never presented as a conferred manufacturing record.
 */
export function effectiveGrain(piece, document) {
  const conferred = technicalGrain(document?.grain);
  if (conferred.state === 'validated') return conferred;
  const fromPlan = piece?.cut_plan?.grain;
  // Setas "<< >>" / "^ v" do desenho do PCP: completam o CSV quando ele não trava o veio.
  const drawn = piece?.drawing_reconstruction?.calibration?.status === 'candidate' && piece.drawing_reconstruction.grain?.state === 'source'
    && ['longitudinal', 'transverse'].includes(piece.drawing_reconstruction.grain.mode) ? piece.drawing_reconstruction.grain : null;
  if (fromPlan?.state === 'source' && fromPlan.mode === 'longitudinal' && drawn?.mode === 'transverse')
    return { state: 'conflict', mode: 'unknown', angle: null, axis: null, source: fromPlan.source, reason: 'a trava de veio do CSV (coluna S) segue o comprimento, mas as setas do desenho apontam a largura.' };
  if (fromPlan?.state === 'source') return { ...fromPlan };
  if (drawn) return { ...drawn };
  if (fromPlan && ['free', 'conflict'].includes(fromPlan.state)) return { ...fromPlan };
  return conferred;
}

export function technicalAppearance(piece, document) {
  const registered = document?.material || {};
  const name = String(registered.name || piece?.material || piece?.color || '');
  const pattern = piece?.cut_plan?.pattern || materialPattern(piece?.material || name);
  const offWhite = /off[\s_-]*white\s+suave/i.test(name);
  const wood = pattern ? pattern.surface === 'wood' : /itapu[aã]|madeirad|carvalho|nogueira|essencial\s+wood/i.test(name);
  const grain = effectiveGrain(piece, document);
  const trustworthy = registered.state === 'validated' && hasSource(registered.source);
  const roughness = finite(registered.roughness) && registered.roughness >= 0 && registered.roughness <= 1 ? registered.roughness : 0.83;
  const texture = trustworthy && registered.texture_authorized === true && positive(registered.texture_width_mm) && positive(registered.texture_height_mm)
    && validTextureUrl(registered.texture_url) && hasSource(registered.texture_source) && finite(registered.grain_axis_degrees) && Math.abs(registered.grain_axis_degrees)<=360
    ? { url: registered.texture_url, width: registered.texture_width_mm, height: registered.texture_height_mm, axis: registered.grain_axis_degrees, source: registered.texture_source } : null;
  const directed = grain.state === 'validated' || grain.state === 'source';
  const banded = piece?.cut_plan?.edgeBanded === true || (Array.isArray(piece?.route_steps) && piece.route_steps.some(step => /BORDE/i.test(String(step))));
  const paletteColor = pattern?.colors?.base;
  // A registered sample is preferred. Without it, a deterministic surface is generated
  // from the pattern stated in the CSV, at physical scale, and labelled as approximate.
  const generated = !texture && name ? {
    surface: wood && grain.mode !== 'none' ? 'wood' : 'plain',
    colors: validColor(registered.base_color) ? { base: registered.base_color } : pattern?.colors || { base: offWhite ? '#e9e5dc' : wood ? '#b08a62' : '#c3c8cd' },
    key: pattern?.identity || name,
    directionKnown: directed,
  } : null;
  const patternName = pattern?.name ? ` ${pattern.name}` : '';
  const catalog = pattern?.colorSource;
  return { name, state: trustworthy ? 'validated' : name ? 'approximate' : 'missing', pattern,
    baseColor: validColor(registered.base_color) ? registered.base_color : paletteColor || (offWhite ? '#e9e5dc' : wood ? '#b08a62' : '#c3c8cd'),
    // Banded edges (route BORDEAR) show the pattern colour; the CSV does not state which sides.
    coreColor: validColor(registered.core_color) ? registered.core_color : banded && (paletteColor || validColor(registered.base_color)) ? (validColor(registered.base_color) ? registered.base_color : paletteColor) : '#b9a07b', roughness,
    edgeBanded: banded,
    edgeLabel: validColor(registered.core_color) ? 'Bordos conferidos.' : banded ? 'Bordos na cor do padrão (roteiro com BORDEAR; lados não informados no CSV).' : 'Topos sem fita informada: cor de miolo aproximada.',
    texture, textureEnabled: Boolean(texture && directed),
    generated,
    grain, faces: trustworthy && registered.faces && typeof registered.faces === 'object' ? registered.faces : {},
    woodApproximation: false,
    label: texture ? directed ? 'Amostra cadastrada; aparência digital aproximada.' : 'Amostra cadastrada; direção de aplicação pendente.'
      : catalog ? `Cor${patternName} do ${catalog.name} (p. ${catalog.page}); superfície gerada em escala real a partir do CSV. Cores de tela podem variar.`
      : name ? `Cor e textura${patternName} aproximadas (padrão fora do catálogo); cadastre a amostra oficial para fidelidade de cor.` : 'Material não informado.',
  };
}

// Documento técnico gravado: até 128 operações (mesmo limite do banco e do editor). O documento
// da biblioteca da marcenaria só desenha a peça na tela e pode passar disso (pegboard com
// centenas de furos), sem nunca ser gravado assim.
export const TECHNICAL_OPERATION_LIMIT = 128;
export const RENDER_OPERATION_LIMIT = 1024;

export function normalizeTechnicalDocument(piece, input = {}) {
  const doc = input || {}, dimensions = pieceBoxDimensions(piece);
  const frame = doc.frame || {};
  const validated = doc.validation?.validated === false ? false : doc.validation?.validated === true || doc.state === 'validated';
  const frameConfirmed = frame.confirmed === true && hasSource(frame.source) && frame.dimension_conflict !== true && (!frame.units || frame.units === 'mm');
  const operations = [], pendingOperations = [], warnings = [];
  if(frame.dimension_conflict===true)warnings.push('Medidas da fonte e do CSV divergem; confira o referencial antes de validar.');
  if(frame.units&&frame.units!=='mm')warnings.push('Unidade da fonte precisa ser convertida e conferida em milímetros.');
  const limit = doc.library ? RENDER_OPERATION_LIMIT : TECHNICAL_OPERATION_LIMIT;
  const sourceOperations = Array.isArray(doc.operations) ? doc.operations.slice(0, limit) : [];
  if (Array.isArray(doc.operations) && doc.operations.length > limit) warnings.push(`Limite de ${limit} operações por peça; composição precisa de revisão.`);
  const seen = new Set();
  for (const raw of sourceOperations) {
    const op = raw && typeof raw === 'object' ? raw : {};
    const issues = technicalOperationIssues(op, dimensions);
    if (!op.id || seen.has(op.id)) issues.push('Identidade da operação ausente ou repetida.');
    seen.add(op.id);
    if (!validated || op.state !== 'validated') issues.push('Operação pendente de validação.');
    if (!frameConfirmed) issues.push('Transformação do desenho para a peça pendente de conferência.');
    if (issues.length) pendingOperations.push({ ...op, issues: [...new Set(issues)] }); else operations.push({ ...op });
  }
  const annotations = [...(Array.isArray(doc.annotations) ? doc.annotations : []), ...pendingOperations].slice(0, Math.max(256, limit))
    .filter(a => TECHNICAL_FACES.includes(a.face) && ((finite(a.x) && finite(a.y)) || (Array.isArray(a.path) && a.path.every(numberPair))));
  const appearance = technicalAppearance(piece, doc);
  const edges = (Array.isArray(doc.edges) ? doc.edges : []).filter(e => ['X-', 'X+', 'Y-', 'Y+'].includes(e.side) && e.state === 'validated' && hasSource(e.source) && positive(e.thickness_mm));
  return { ...doc, dimensions, frame, operations, pendingOperations, annotations, appearance, grain: appearance.grain, edges, warnings,
    geometryState: operations.length ? 'validated' : 'dimensions', frameConfirmed, validated };
}

export function technicalTextureMapping(appearance, sample) {
  const texture=sample||appearance?.texture;
  if(!texture||!positive(texture.width)||!positive(texture.height)||!finite(texture.axis)||!['validated','source'].includes(appearance?.grain?.state))return null;
  return {repeat:[1/texture.width,1/texture.height],rotation_radians:(texture.axis-(appearance.grain.angle||0))*Math.PI/180};
}

export function technicalModelSignature(piece, document) {
  const normalized = normalizeTechnicalDocument(piece, document);
  return JSON.stringify({ dimensions: normalized.dimensions, frame: normalized.frame, operations: normalized.operations,
    material: document?.material,base_material:piece?.material,base_color:piece?.color,grain: document?.grain,cut_plan_grain:piece?.cut_plan?.grain,drawing_grain:piece?.drawing_reconstruction?.grain?.mode, edges: normalized.edges,
    annotations:normalized.annotations,shape:shapeMeshKey(pieceShape(describePiece(piece,normalized.dimensions,normalized.operations),normalized.dimensions)),reconstruction:piece?.drawing_reconstruction?.profile,drawing:document?.drawing||document?.drawing_revision,revision: document?.revision, source_revision: document?.source_revision });
}

/** An explicit source mapping always produces a new draft and preserves native values. */
export function transformTechnicalSource(document, dimensions, options) {
  const rotation=options?.rotation_degrees,mirrorX=options?.mirror_x===true,mirrorY=options?.mirror_y===true;
  if(![0,90,180,270].includes(rotation)||!['top-left','bottom-left'].includes(options?.source_origin))throw new Error('Escolha origem e rotação de 0, 90, 180 ou 270 graus.');
  const original=JSON.parse(JSON.stringify(document||{}));
  const native=original.native_document||JSON.parse(JSON.stringify(original));
  const sourceDimensions=native.source_dimensions||native.frame?.source_dimensions||original.source_dimensions||dimensions;
  const width=Number(sourceDimensions?.[0]),height=Number(sourceDimensions?.[1]);
  if(!positive(width)||!positive(height))throw new Error('Medidas da fonte indisponíveis para transformar o desenho.');
  const outputWidth=rotation%180?height:width,outputHeight=rotation%180?width:height;
  const transform=point=>{
    let [x,y]=point;if(options.source_origin==='top-left')y=height-y;
    if(rotation===90)[x,y]=[height-y,x];else if(rotation===180)[x,y]=[width-x,height-y];else if(rotation===270)[x,y]=[y,width-x];
    return [mirrorX?outputWidth-x:x,mirrorY?outputHeight-y:y];
  };
  const map=op=>{
    const result={...op,native:op.native||JSON.parse(JSON.stringify(op)),source_parameters:op.source_parameters||{x:op.x,y:op.y,path:op.path,angle:op.angle,face:op.face},state:'pending',confirmed:{...op.confirmed,position:false,path:false}};
    if(!['A','B'].includes(op.face))return result;
    if(finite(op.x)&&finite(op.y))[result.x,result.y]=transform([op.x,op.y]);
    if(Array.isArray(op.path)&&op.path.every(numberPair))result.path=op.path.map(transform);
    if(Array.isArray(op.segments)) {
      const reverses = (options.source_origin === 'top-left') !== (mirrorX !== mirrorY);
      result.segments = op.segments.map(segment => ({ ...segment, from:transform(segment.from), to:transform(segment.to),
        ...(segment.type === 'arc' ? { center:transform(segment.center), clockwise:reverses ? !segment.clockwise : segment.clockwise } : {}) }));
      result.confirmed.curves = false;
    }
    if(finite(op.angle)){
      let a=op.angle*(options.source_origin==='top-left'?-1:1)+rotation;
      if(mirrorX)a=180-a;if(mirrorY)a=-a;result.angle=((a%360)+360)%360;result.confirmed.angle=false;
    }
    return result;
  };
  return {...original,native_document:native,state:'pending',validation:{...original.validation,validated:false},
    frame:{...original.frame,confirmed:false,drawing_transform:{...options,source_width_mm:width,source_height_mm:height,output_width_mm:outputWidth,output_height_mm:outputHeight},
      dimension_conflict:Math.abs(outputWidth-dimensions[0])>1e-8||Math.abs(outputHeight-dimensions[1])>1e-8},
    operations:[...(native.operations||[]).map(op=>map({...op,...(original.operations||[]).find(current=>current.id===op.id),x:op.x,y:op.y,path:op.path,segments:op.segments,angle:op.angle})),
      ...(original.operations||[]).filter(op=>!(native.operations||[]).some(source=>source.id===op.id)).map(op=>({...op,state:'pending',confirmed:{...op.confirmed,position:false,path:false}}))],
    annotations:(native.annotations||[]).map(map)};
}
