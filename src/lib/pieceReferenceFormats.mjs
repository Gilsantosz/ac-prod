import { decodeDiagram } from './pcpDiagram.mjs';
import { analyzeMonoBmpEvidence, extractRasterEvidence } from './pieceRasterEvidence.mjs';

export const REFERENCE_PARSER_VERSION = 'piece-reference-1';
export const REFERENCE_MAX_BYTES = 20 * 1024 * 1024;
const confirmation = () => ({ face: false, position: false, diameter: false, width: false, depth: false, path: false, through: false, end_style: false });
const scalar = value => value !== null && value !== undefined && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(String(value).trim()) && Number.isFinite(Number(value)) ? Number(value) : null;
const positive = value => { const n = scalar(value); return n > 0 && n <= 100000 ? n : null; };
const faceValue = value => ['A', 'B', 'top', 'bottom', 'left', 'right'].includes(value) ? value : null;

function xmlTree(text) {
  if (/<!DOCTYPE|<!ENTITY|<\?(?!xml\b)|<!\[CDATA\[/i.test(text)) throw new Error('XML com entidade, instrução ou conteúdo dinâmico não suportado.');
  const root = { name: '#document', children: [], text: '' }, stack = [root];
  const tokens = text.match(/<!--[\s\S]*?-->|<\?xml[\s\S]*?\?>|<[^>]+>|[^<]+/g) || [];
  if (tokens.join('') !== text) throw new Error('XML incompleto.');
  let count = 0;
  for (const token of tokens) {
    if (token.startsWith('<!--') || token.startsWith('<?xml')) continue;
    if (token.startsWith('</')) {
      if (stack.length === 1 || token !== `</${stack.at(-1).name}>`) throw new Error('XML com fechamento inválido.');
      stack.pop();
    } else if (token.startsWith('<')) {
      const match = /^<([A-Za-z_][\w:.-]*)(\s+[^<>]*?)?\s*(\/?)>$/.exec(token);
      if (!match || ++count > 40000 || stack.length > 20) throw new Error('Estrutura XML fora do subconjunto suportado.');
      const node = { name: match[1], attributes: match[2] || '', children: [], text: '' };
      stack.at(-1).children.push(node);
      if (!match[3]) stack.push(node);
    } else {
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/.test(token)) throw new Error('Entidade XML não suportada.');
      stack.at(-1).text += token;
    }
  }
  if (stack.length !== 1 || root.children.length !== 1) throw new Error('XML incompleto ou com múltiplas raízes.');
  return root.children[0];
}
const child = (node, name) => node?.children.find(n => n.name === name);
const value = (node, name) => child(node, name)?.text.trim() ?? null;
const values = node => {
  const leaves = node.children.filter(n => !n.children.length), names = leaves.map(n => n.name);
  if (new Set(names).size !== names.length) throw new Error('Parâmetros repetidos na mesma operação XML.');
  return Object.fromEntries(leaves.map(n => [n.name, n.text.trim()]));
};
const base = (format, context) => ({ parser_version: REFERENCE_PARSER_VERSION, kind: 'machining', format, unit: 'mm', dimensions_mm: null,
  operations: [], annotations: [], edges: [], warnings: [], unsupported: [], status: 'review_required',
  native_frame: { origin: 'exporter_native', x: null, y: null, normal: null, face: null, confirmed: false },
  source: { name: context.name || '', relative_path: context.relativePath || context.name || '', sha256: context.sha256 || null,
    revision: context.revision ?? null, parser_version: REFERENCE_PARSER_VERSION } });
function operation(type, index, attributes, result, context) {
  return { id: `source-${result.source.sha256?.slice(0,16) || result.format}-operation-${index + 1}`, type, face: faceValue(attributes.face ?? context.face), x: scalar(attributes.x), y: scalar(attributes.y),
    diameter: positive(attributes.diameter), width: positive(attributes.width), depth: positive(attributes.depth),
    path: Array.isArray(attributes.path) ? attributes.path.map(p => [scalar(p[0]), scalar(p[1])]) : null,
    through: typeof attributes.through === 'boolean' ? attributes.through : null, angle: scalar(attributes.angle),
    end_style: attributes.end_style === 'square' || attributes.end_style === 'round' ? attributes.end_style : null,
    state: 'pending', confirmed: confirmation(), source: { ...result.source, format: result.format, index },
    source_parameters: attributes.source_parameters || {}, native_frame: { ...result.native_frame } };
}
function dimensionCheck(result, context) {
  const expected = context.dimensions_mm || context.dimensions;
  if (!result.dimensions_mm?.every(positive)) { result.status = 'unsupported'; result.warnings.push('Dimensões explícitas válidas ausentes na fonte.'); return result; }
  if (Array.isArray(expected) && expected.length === 3 && expected.some((n, i) => Math.abs(Number(n) - result.dimensions_mm[i]) > 1e-6)) {
    result.status = 'conflict'; result.warnings.push('As dimensões da fonte divergem dos três campos estruturados da peça.');
    result.dimension_conflict = { structured: expected, source: result.dimensions_mm };
  } else if (result.unsupported.length) result.status = 'unsupported';
  result.warnings.push('Confirme unidade, face e transformação do referencial antes de validar cavidades ou orientações.');
  return result;
}

export function parseKdtPanelXml(text, context = {}) {
  const tree = xmlTree(text), result = base('kdt-panel-xml', context);
  if (tree.name !== 'KDTPanelFormat') throw new Error('Dialeto XML não suportado para operações de peça.');
  const panel = child(tree, 'PANEL');
  if (tree.children.filter(n => n.name === 'PANEL').length !== 1) throw new Error('XML precisa identificar uma única ocorrência de painel.');
  result.dimensions_mm = ['PanelLength', 'PanelWidth', 'PanelThickness'].map(k => positive(value(panel, k)));
  result.native_frame = { ...result.native_frame, convention: 'KDTPanelFormat', unit_basis: 'Valores explícitos comparados ao CSV em mm; conferir configuração do exportador.' };
  for (const node of tree.children) {
    if (node.name === 'PANEL') continue;
    if (node.name !== 'CAD') { result.unsupported.push(`Elemento ${node.name}`); continue; }
    const p = values(node), index = result.operations.length;
    if (Object.keys(p).some(k => !['TypeNo','TypeName','Depth','X1','Y1','Diameter','HoleNo','IntervalX','IntervalY','BeginX','BeginY','EndX','EndY','Width','UseSaw','Correction','Enable'].includes(k))) { result.unsupported.push('Parâmetro CAD desconhecido'); continue; }
    if (p.TypeNo === '1' && p.TypeName === 'Vertical Hole' && scalar(p.HoleNo) === 1 && scalar(p.IntervalX) === 0 && scalar(p.IntervalY) === 0) {
      if (scalar(p.X1) === null || scalar(p.Y1) === null) { result.unsupported.push('Posição CAD não literal'); continue; }
      result.operations.push(operation('hole', index, { x:p.X1, y:p.Y1, diameter:p.Diameter, depth:p.Depth, source_parameters:p }, result, context));
    } else if (p.TypeNo === '3' && p.TypeName === 'Line' && scalar(p.Correction) === 0 && scalar(p.Enable) === 1) {
      if (['BeginX','BeginY','EndX','EndY'].some(k => scalar(p[k]) === null)) { result.unsupported.push('Trajeto CAD não literal'); continue; }
      result.operations.push(operation('slot', index, { width:p.Width,depth:p.Depth,path:[[p.BeginX,p.BeginY],[p.EndX,p.EndY]], source_parameters:p }, result, context));
    } else result.unsupported.push(`CAD TypeNo=${p.TypeNo ?? '?'} TypeName=${p.TypeName ?? '?'}; ciclo/compensação não interpretado`);
  }
  const outline = child(panel, 'PanelOutline');
  if (outline) {
    const vertices = outline.children.map(node => ({ x:scalar(value(node,'X1')),y:scalar(value(node,'Y1')),bulge:scalar(value(node,'Bulge')),banding:value(node,'Banding'),description:value(node,'Description') }));
    result.outline = vertices;
    if (vertices.some(v => v.bulge !== 0 || v.x === null || v.y === null)) result.unsupported.push('Contorno com bulge ou coordenada não literal');
    result.edges = vertices.map((v,index) => ({ id:`source-edge-${index+1}`,from:[v.x,v.y],to:[vertices[(index+1)%vertices.length].x,vertices[(index+1)%vertices.length].y],
      source_code:v.banding,description:v.description,material:null,thickness:null,state:'pending',source:{...result.source,index} }));
  }
  return dimensionCheck(result, context);
}

export function parseCixReference(text, context = {}) {
  const result = base('biesse-cix-cid3-literals', context);
  if (!/^\s*BEGIN ID CID3\b/.test(text) || !/\bREL=5\.0\b/.test(text)) throw new Error('Versão CIX não suportada.');
  const main = /BEGIN MAINDATA\s*([\s\S]*?)END MAINDATA/.exec(text)?.[1];
  if (!main) throw new Error('Dimensões MAINDATA ausentes.');
  const data = Object.fromEntries([...main.matchAll(/^\s*(\w+)\s*=([^\r\n]+)$/gm)].map(m => [m[1],m[2].trim()]));
  result.dimensions_mm = ['LPX','LPY','LPZ'].map(k => positive(data[k]));
  result.native_frame = { ...result.native_frame, convention:'CID3 REL5.0 SIDE/CRN',unit_basis:'Valores literais comparados ao CSV em mm; conferir unidade do pós-processador.' };
  const blocks = [...text.matchAll(/BEGIN MACRO\s*([\s\S]*?)END MACRO/g)];
  const remainder = text.replace(/BEGIN ID CID3[\s\S]*?END ID/,'').replace(/BEGIN MAINDATA[\s\S]*?END MAINDATA/,'').replace(/BEGIN MACRO[\s\S]*?END MACRO/g,'').trim();
  if (remainder) result.unsupported.push('Seção CIX fora do subconjunto literal suportado');
  if (blocks.length > 1000) throw new Error('Fonte excede mil operações.');
  for (const block of blocks) {
    const name = /^\s*NAME=(\w+)\s*$/m.exec(block[1])?.[1];
    if (block[1].replace(/^\s*NAME=\w+\s*$/m,'').replace(/^\s*PARAM,NAME=\w+,VALUE=[^\r\n]+$/gm,'').trim()) { result.unsupported.push(`${name}: comando dinâmico ou sintaxe adicional`); continue; }
    const parameters = [...block[1].matchAll(/^\s*PARAM,NAME=(\w+),VALUE=([^\r\n]+)$/gm)].map(m => [m[1],m[2].trim()]);
    if (new Set(parameters.map(p => p[0])).size !== parameters.length) { result.unsupported.push(`${name}: parâmetro repetido`); continue; }
    const p = Object.fromEntries(parameters);
    if (scalar(p.NRP) !== 0 || ['RTY','AZ','AR','AP','CKA','XRC','YRC','ARP','LRP'].some(k => p[k] !== undefined && scalar(p[k]) !== 0) || scalar(p.OPT) !== 1 || scalar(p.Z) !== 0) { result.unsupported.push(`${name}: repetição, deslocamento Z ou opção dinâmica não suportada`); continue; }
    if (name === 'BV' && ['X','Y','Z','DP','DIA','SIDE'].every(k => scalar(p[k]) !== null)) {
      const op = operation('hole',result.operations.length,{x:p.X,y:p.Y,diameter:p.DIA,depth:p.DP,through:p.THR==='0'?false:p.THR==='1'?true:null,source_parameters:p},result,context);
      op.native_frame = {...op.native_frame,side:p.SIDE,corner:p.CRN,z:scalar(p.Z)};
      result.operations.push(op);
    } else if (['CUT_X','CUT_Y'].includes(name) && ['X','Y','Z','DP','L','TH','SIDE'].every(k => scalar(p[k]) !== null) && scalar(p.CRC) === 0) {
      const x=scalar(p.X),y=scalar(p.Y),length=scalar(p.L);
      const op = operation('slot',result.operations.length,{width:p.TH,depth:p.DP,path:[[x,y],[x+(name==='CUT_X'?length:0),y+(name==='CUT_Y'?length:0)]],source_parameters:p},result,context);
      op.native_frame = {...op.native_frame,side:p.SIDE,corner:p.CRN,z:scalar(p.Z)};
      result.operations.push(op);
    } else result.unsupported.push(`Macro ${name || '?'} ou parâmetro não literal/compensação não suportado`);
  }
  return dimensionCheck(result,context);
}

export function parseLeoFlowReference(text,context={}) {
  const input=JSON.parse(text),result=base('leoflow-piece-reference-v1',context);
  if (input.format!=='leoflow-piece-reference' || input.version!==1 || input.units!=='mm' || !Array.isArray(input.operations) || input.operations.length>1000) throw new Error('JSON técnico requer format leoflow-piece-reference, version 1 e units mm.');
  result.dimensions_mm=input.dimensions_mm;
  if (!Array.isArray(result.dimensions_mm) || result.dimensions_mm.length!==3) throw new Error('Informe três dimensões estruturadas.');
  result.native_frame={...result.native_frame,declared:input.coordinate_frame || null};
  input.operations.forEach((op,index)=>{
    if (!['hole','slot'].includes(op.type)) { result.unsupported.push(`Operação JSON ${op.type || '?'} não suportada`); return; }
    const parsed=operation(op.type,index,{...op,source_parameters:op},result,context);
    if (parsed.type==='hole' && (parsed.x===null || parsed.y===null) || parsed.type==='slot' && (!parsed.path || parsed.path.length<2 || parsed.path.length>100 || parsed.path.some(p=>p.some(n=>n===null)))) result.unsupported.push(`Coordenadas da operação ${index+1} inválidas`);
    result.operations.push(parsed);
  });
  if (input.grain) result.grain={...input.grain,state:'pending',confirmed:false};
  if (input.material) result.material={...input.material,state:'pending',confirmed:false};
  return dimensionCheck(result,context);
}

/** Files are decoded as bounded data only. Machine programs/macros are never run. */
export async function analyzeReference(bytes,context={}) {
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  if (!data.byteLength || data.byteLength>REFERENCE_MAX_BYTES) throw new Error('Referência vazia ou maior que 20 MB.');
  if (!context.sha256) {
    const hash=await crypto.subtle.digest('SHA-256',data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength));
    context={...context,sha256:[...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,'0')).join('')};
  }
  const name=String(context.name || '').toLowerCase(),extension=name.split('.').at(-1);
  if (extension==='bmp' && data[0]===0x42 && data[1]===0x4d) return analyzeMonoBmpEvidence(data,context.dimensions_mm || context.dimensions,{source:base('bmp',context).source});
  if (['png','jpg','jpeg','webp'].includes(extension)) {
    if (typeof globalThis.createImageBitmap!=='function') return {...base(extension,context),kind:'drawing',status:'unsupported',warnings:['Imagem preservada. Decodificação deste formato requer o processador de imagem do navegador.']};
    const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),blob=new Blob([buffer]);
    return extractRasterEvidence(await decodeDiagram(blob,buffer),context.dimensions_mm || context.dimensions,{source:base(extension,context).source});
  }
  if (!['xml','cix','json'].includes(extension)) return {...base(extension || 'unknown',context),status:'unsupported',warnings:['Arquivo preservado; formato/dialeto depende de parser adicional. Programas nunca são executados.']};
  let text;
  try { text=new TextDecoder('utf-8',{fatal:true}).decode(data).replace(/^\uFEFF/,''); }
  catch { text=new TextDecoder('windows-1252').decode(data).replace(/^\uFEFF/,''); }
  try {
    if (extension==='xml') return parseKdtPanelXml(text,context);
    if (extension==='cix') return parseCixReference(text,context);
    return parseLeoFlowReference(text,context);
  } catch(error) {
    return {...base(extension,context),status:'unsupported',warnings:[error.message]};
  }
}
