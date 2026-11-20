// Fixed PCP layout: N = product/item code, P/Q = programs A/B, O/Y = physical traceability,
// AA = production route. These identifiers have different purposes.
const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
export function routedUnlabelledKind(name) {
  const value = normalize(name);
  if (/\bTRAVESSAS?\b/.test(value) && /\bMARANELL?OS?\b/.test(value)) return 'crosspiece';
  if (/\b(GALLARDO|MARANELLO|MARANELO|TAMBURATO|SORRENTO|PIVOTANTE)\b/.test(value)) return null;
  const product = /\b(PAILEO|PAINEL)(?:\b|_)/.test(value);
  if (!product) return null;
  return /\bREGUAS?\b/.test(value) ? 'strip' : 'panel';
}
export function buildPcpInternalUid(cols, rowNumber, routed = false) {
  return [routed ? 'PCP-SEM-ETIQUETA' : 'MARCENARIA', cols[25] || 'SEM-LOTE-GERAL',
    cols[28] || 'SEM-LOTE-CLIENTE', cols[13] || `LINHA-${rowNumber}`,
    ...(routed ? [cols[12] || `LINHA-${rowNumber}`] : [])]
    .map(normalize).join('-').replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export function pcpRowIdentity(cols, rowNumber) {
  const physicalBarcode = String(cols[14] || '').trim();
  const pieceCode = String(cols[13] || '').trim();
  const machiningSideA = String(cols[15] || '').trim();
  const machiningSideB = String(cols[16] || '').trim();
  const machiningCode = machiningSideA || machiningSideB;
  const kind = routedUnlabelledKind(cols[11]);
  const routedWithoutLabel = !physicalBarcode && Boolean(kind);
  const errors = [];
  if (!physicalBarcode && cols[24]) errors.push('Código de conferência Y preenchido, mas código físico O ausente. Confira o arquivo.');
  if (routedWithoutLabel && !pieceCode) errors.push('Peça sem etiqueta exige código da peça na coluna N.');
  if (routedWithoutLabel && !/(^|[\s,;/+-])(CORTAR|CORTE|BORDEAR|BORDO|BORDA|EDGE|FURAR|FURAÇÃO|DRILL|USINAGEM|USINAR|CNC|CANAL|RASGO|MARANELLO|SORRENTO|MARCENARIA|JOINERY|USI ESPECIAL|PORTA JOIAS)([\s,;/+-]|$)/i.test(String(cols[26] || '').trim())) errors.push('Peça sem etiqueta exige roteiro de produção explícito na coluna AA.');
  const manualJoinery = !physicalBarcode && !routedWithoutLabel && Boolean(pieceCode);
  return { physicalBarcode, pieceCode, machiningCode, machiningSideA, machiningSideB, routedWithoutLabel, manualJoinery, errors,
    traceabilityCode: physicalBarcode || buildPcpInternalUid(cols, rowNumber, routedWithoutLabel),
    legacyTraceabilityCode: routedWithoutLabel ? buildPcpInternalUid(cols, rowNumber, false) : null };
}

/** CSV/TSV reader preserving quoted separators, line breaks and leading zeroes. */
export function parsePcpDelimitedText(text) {
  const source=String(text || '').replace(/^\uFEFF/, '');
  const first=source.split(/\r?\n/,1)[0];
  const delimiter=first.includes('\t') && !first.includes(';') ? '\t' : ';';
  const rows=[]; let row=[], cell='', quoted=false;
  for(let i=0;i<source.length;i++) {
    const char=source[i];
    if(char==='"') {
      if(quoted && source[i+1]==='"'){cell+='"';i++;}
      else if(quoted || !cell.trim()) quoted=!quoted;
      else cell+=char;
    } else if(!quoted && char===delimiter){row.push(cell);cell='';}
    else if(!quoted && (char==='\n'||char==='\r')){
      if(char==='\r' && source[i+1]==='\n') i++;
      row.push(cell);if(row.some(value=>value.trim()))rows.push(row);row=[];cell='';
    } else cell+=char;
  }
  if(quoted)throw new Error('Arquivo com aspas não fechadas. Confira a linha antes de importar.');
  row.push(cell);if(row.some(value=>value.trim()))rows.push(row);
  return rows;
}
