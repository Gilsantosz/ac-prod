// Deterministic line-art tracing and B1 recognition. No generated geometry/OCR service.
// Glyph samples are normalized from the supplied Promob drawing's B1 annotation.
const GLYPHS = {"B": ["1111111111100000", "1111111111111100", "1111111111111100", "1110000000011110", "1110000000011110", "1110000000011110", "1110000000011110", "1110000000011110", "1111111111111100", "1111111111111000", "1111111111111100", "1111111111111110", "1110000000001111", "1110000000001111", "1110000000001111", "1110000000001111", "1110000000011111", "1111111111111110", "1111111111111110", "1111111111110000"], "1": ["0000000000111111", "0000000001111111", "0000000111111111", "0000111111111111", "0011111111111111", "1111111111111111", "1111110001111111", "1111100001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111"]};
export const EDGE_SIDES = ['top', 'bottom', 'left', 'right'];
export const EDGE_NAMES = { top: 'Superior', bottom: 'Inferior', left: 'Esquerdo', right: 'Direito' };
const number = v => Number(String(v ?? '').trim().replace(',', '.'));
export function rowDimensions(row) {
  const r = row?.normalized_payload || row || {}, cells = row?.raw_cells || r.raw_cells || [];
  return [number(cells[5] || r.width), number(cells[6] || r.height)];
}
export function edgeMeters(sides, horizontal, vertical, quantity = 1) {
  if (![horizontal, vertical, quantity].every(n => Number.isFinite(n) && n > 0) || !Array.isArray(sides) || sides.some(s => !EDGE_SIDES.includes(s))) return null;
  return Math.round([...new Set(sides)].reduce((sum, s) => sum + (s === 'top' || s === 'bottom' ? horizontal : vertical), 0) * quantity * 100) / 100000;
}
export function diagramMeters(analysis, rows) {
  if (!['detected', 'reviewed'].includes(analysis?.status) || ![0, 1].includes(analysis.horizontal_axis)) return null;
  let total = 0;
  for (const row of rows) {
    const d = rowDimensions(row), m = edgeMeters(analysis.sides, d[analysis.horizontal_axis], d[1 - analysis.horizontal_axis], number(row.quantity || row.normalized_payload?.quantity || 1));
    if (m === null) return null;
    total += m;
  }
  return Math.round(total * 100000) / 100000;
}
export function decodeMonoBmp(buffer) {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer);
  if (bytes.length < 54 || v.getUint16(0, true) !== 0x4d42 || v.getUint32(14, true) < 40) return null;
  const w = v.getInt32(18, true), rawH = v.getInt32(22, true), h = Math.abs(rawH), bits = v.getUint16(28, true), offset = v.getUint32(10, true);
  if (w < 1 || h < 1 || w > 4096 || h > 4096 || w * h > 4e6) throw new Error('Desenho excede o limite de 4 milhões de pixels.');
  if (bits !== 1 || v.getUint32(30, true) !== 0) return null;
  const stride = Math.ceil(w / 32) * 4, palette = 14 + v.getUint32(14, true);
  if (palette + 8 > offset || offset + stride * h > bytes.length) throw new Error('BMP incompleto.');
  const ink = [0, 1].map(i => bytes[palette + i*4] + bytes[palette+i*4+1] + bytes[palette+i*4+2] < 384);
  const mask = new Uint8Array(w*h);
  for (let y=0;y<h;y++) for(let x=0;x<w;x++) mask[y*w+x] = ink[(bytes[offset+(rawH>0?h-1-y:y)*stride+(x>>3)] >> (7-(x&7))) & 1] ? 1 : 0;
  return { width: w, height: h, mask };
}
export async function decodeDiagram(file, suppliedBuffer) {
  const buffer = suppliedBuffer || await file.arrayBuffer(), bmp = decodeMonoBmp(buffer);
  if (bmp) return bmp;
  const bitmap = await createImageBitmap(file);
  try {
    const width = bitmap.width, height = bitmap.height;
    if (width*height>4e6 || width>4096 || height>4096) throw new Error('Desenho excede o limite de 4 milhões de pixels.');
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width,height)
      : typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (!canvas) throw Object.assign(new Error('Este navegador precisa conferir o desenho na tela principal.'), {code:'DIAGRAM_CANVAS_UNAVAILABLE'});
    canvas.width=width; canvas.height=height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.fillStyle='white';ctx.fillRect(0,0,width,height);ctx.drawImage(bitmap,0,0);
    const {data}=ctx.getImageData(0,0,width,height),mask=new Uint8Array(width*height);let gray=0;
    for(let i=0;i<mask.length;i++){ const lum=(data[i*4]+data[i*4+1]+data[i*4+2])/3;mask[i]=lum<128?1:0;if(lum>55&&lum<200)gray++; }
    if(gray/mask.length>.08) throw new Error('A imagem não é um desenho de linhas nítidas.');
    return {width,height,mask};
  } finally { bitmap.close(); }
}
function components({width:w,height:h,mask}) {
  const seen=new Uint8Array(mask.length),stack=new Int32Array(mask.length),out=[];
  for(let i=0;i<mask.length;i++){
    if(!mask[i]||seen[i])continue;
    let n=1,count=0,x0=w,y0=h,x1=0,y1=0;stack[0]=i;seen[i]=1;
    while(n){const p=stack[--n],x=p%w,y=Math.floor(p/w);count++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      for(const q of [x>0?p-1:-1,x<w-1?p+1:-1,y>0?p-w:-1,y<h-1?p+w:-1])if(q>=0&&mask[q]&&!seen[q]){seen[q]=1;stack[n++]=q;}
    }
    if(count>=6)out.push({x:x0,y:y0,w:x1-x0+1,h:y1-y0+1,count});
  }
  return out;
}
function glyphScore(image,c,glyph,rotated=false){
  let same=0;
  for(let y=0;y<20;y++)for(let x=0;x<16;x++){
    const px=rotated?c.x+Math.min(c.w-1,Math.floor((19-y+.5)*c.w/20)):c.x+Math.min(c.w-1,Math.floor((x+.5)*c.w/16));
    const py=rotated?c.y+Math.min(c.h-1,Math.floor((x+.5)*c.h/16)):c.y+Math.min(c.h-1,Math.floor((y+.5)*c.h/20));
    if(image.mask[py*image.width+px]===Number(GLYPHS[glyph][y][x]))same++;
  }
  return same/320;
}
function findFrame(image) {
  const {width:w,height:h,mask}=image;let longest=0;const runs=[];
  for(let y=0;y<h;y++){let start=-1;for(let x=0;x<=w;x++){if(x<w&&mask[y*w+x]){if(start<0)start=x;}else if(start>=0){if(x-start>w*.2){runs.push({x:start,y,w:x-start});longest=Math.max(longest,x-start);}start=-1;}}}
  const edges=runs.filter(r=>r.w>=longest*.93);
  if(longest<w*.25||!edges.length)return null;
  const top=edges[0],bottom=edges[edges.length-1],x=top.x,right=top.x+top.w;
  if(bottom.y-top.y<20 || Math.abs(bottom.x-x)>longest*.03 || Math.abs(bottom.w-top.w)>longest*.03)return null;
  // Both vertical sides must actually exist: do not infer rectangles from text or cropped artwork.
  const continuity=px=>{let n=0;for(let y=top.y;y<=bottom.y;y++)if(mask[y*w+px])n++;return n/(bottom.y-top.y+1);};
  if(continuity(x)<.9||continuity(right-1)<.9)return null;
  return {x,y:top.y,w:top.w,h:bottom.y-top.y+1};
}
export function analyzeDiagram(image,rows=[]) {
  const frame=findFrame(image),cs=components(image),pending={version:1,status:'pending',sides:[],horizontal_axis:null};
  if(!frame)return {...pending,reason:'Contorno retangular não identificado com segurança.'};
  const dims=rows.map(rowDimensions),d=dims[0];
  if(!d||d.some(n=>!Number.isFinite(n)||n<=0)||dims.some(p=>p.some((n,i)=>Math.abs(n-d[i])>.02)))return {...pending,frame,reason:'Medidas ausentes ou divergentes entre peças com o mesmo desenho.'};
  const ratio=frame.w/frame.h,errors=[Math.abs(Math.log(ratio/(d[0]/d[1]))),Math.abs(Math.log(ratio/(d[1]/d[0])))];
  const axis=errors[0]<=errors[1]?0:1;
  if(errors[axis]>.12 || (Math.abs(d[0]-d[1])>.02 && Math.abs(errors[0]-errors[1])<.08))return {...pending,frame,reason:'Confira a orientação das medidas no desenho.'};
  const hits=[],ambiguous=[];
  for(const c of cs){
    if(c.w<5||c.h<5||c.w>image.width*.12||c.h>image.height*.12)continue;
    for(const rotated of [false,true]){
      const aspect=rotated?c.h/c.w:c.w/c.h;
      if(aspect<.66||aspect>1.02||glyphScore(image,c,'B',rotated)<.88)continue;
      const partner=cs.find(p=>p!==c && (rotated
        ? p.y>=c.y+c.h && p.y-c.y-c.h<c.w*.45 && Math.abs(p.x-c.x)<c.w*.12 && Math.abs(p.w-c.w)<c.w*.16
        : p.x>=c.x+c.w && p.x-c.x-c.w<c.h*.45 && Math.abs(p.y-c.y)<c.h*.12 && Math.abs(p.h-c.h)<c.h*.16)
        && glyphScore(image,p,'1',rotated)>=.85);
      const cx=c.x+c.w/2,cy=c.y+c.h/2,near=Math.max(c.w,c.h)*1.55;
      let side=null;
      if(!rotated&&cx>frame.x&&cx<frame.x+frame.w){if(c.y+c.h<=frame.y&&frame.y-c.y-c.h<near)side='top';else if(c.y>=frame.y+frame.h&&c.y-frame.y-frame.h<near)side='bottom';}
      if(rotated&&cy>frame.y&&cy<frame.y+frame.h){if(c.x+c.w<=frame.x&&frame.x-c.x-c.w<near)side='left';else if(c.x>=frame.x+frame.w&&c.x-frame.x-frame.w<near)side='right';}
      if(side){if(partner)hits.push(side);else if(glyphScore(image,c,'B',rotated)>.95)ambiguous.push(side);}
    }
  }
  const sides=EDGE_SIDES.filter(s=>hits.includes(s));
  if(!sides.length||ambiguous.length)return {...pending,frame,horizontal_axis:axis,sides,reason:'B1 ausente ou marcação não reconhecida. Confira os lados.'};
  return {version:1,status:'detected',sides,horizontal_axis:axis,frame};
}
// Exact binary pixel coverage merged into rectangles; holes and machining stay intact.
export function traceDiagram(image) {
  const {width:w,height:h,mask}=image;
  // The recognized machining frame is not the artwork boundary. Footer legends
  // and material names can extend well below it; preserve every source ink pixel.
  let minX=w,maxX=0,minY=h,maxY=0;for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(mask[y*w+x]){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
  if(minX>maxX)throw new Error('Desenho vazio.');
  const rects=[];let previous=new Map();
  for(let y=minY;y<=maxY;y++){
    const current=new Map();let start=-1;
    for(let x=minX;x<=maxX+1;x++){
      if(x<=maxX&&mask[y*w+x]){if(start<0)start=x;}
      else if(start>=0){const key=`${start}:${x}`,prior=previous.get(key);if(prior){prior[3]++;current.set(key,prior);}else{const r=[start-minX,y-minY,x-start,1];rects.push(r);current.set(key,r);}start=-1;}
    }
    previous=current;if(rects.length>30000)throw new Error('Desenho complexo demais para impressão vetorial.');
  }
  return {width:maxX-minX+1,height:maxY-minY+1,rects,origin:[minX,minY],source_width:w,source_height:h};
}
export async function inspectDiagram(file,rows){const image=await decodeDiagram(file);return analyzeDiagram(image,rows);}
// Share the exact decoder, orientation analysis and lossless vector tracer with
// label/report drawing requests without moving pixel work back to the UI.
export async function inspectDrawing(file,rows){const image=await decodeDiagram(file);return {...analyzeDiagram(image,rows),vector:traceDiagram(image)};}

