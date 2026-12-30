import { plainCellName } from './productionReports/cellNames.js';
import * as PImage from 'pureimage';
import { Buffer } from 'node:buffer';
import { Writable, Readable } from 'node:stream';
import { writeFile } from 'node:fs/promises';
import { REPORT_FONT_REGULAR_BASE64, REPORT_FONT_SEMIBOLD_BASE64 } from './reportChartFont.mjs';
import { REPORT_LOGO_PNG_BASE64, REPORT_LOGO_SHA256 } from './reportChartBrand.mjs';

// Keep the delivery identity stable for cosmetic changes: a new design must not
// automatically resend a closing that was already accepted by Telegram.
export const REPORT_CHART_VERSION = 'production-goals-chart-v1';
export const REPORT_CHART_DESIGN = 'daily-summary-dashboard-v4';
const ROWS_PER_PAGE = 8, MAX_PAGES = 4, WIDTH = 1000;
const number = value => value == null ? 'sem base' : Number(value).toLocaleString('pt-BR', {maximumFractionDigits:3});
const label = value => String(plainCellName(value) ?? '').replace(/[\r\n\t]/g, ' ').slice(0, 120);
let fontReady;
let logoReady;
async function loadLogo() {
  if(!logoReady)logoReady=PImage.decodePNGFromStream(Readable.from(Buffer.from(REPORT_LOGO_PNG_BASE64,'base64'))).catch(error=>{logoReady=null;throw error;});
  return logoReady;
}
async function loadFont() {
  if (!fontReady) fontReady = (async () => {
    for (const [name, data] of [['LeoReport', REPORT_FONT_REGULAR_BASE64], ['LeoReportStrong', REPORT_FONT_SEMIBOLD_BASE64]]) {
      const path = `/tmp/leoflow-report-barlow-v2-${name}.ttf`;
      await writeFile(path, Buffer.from(data, 'base64'));
      await PImage.registerFont(path, name).load();
    }
  })().catch(error => {fontReady = null; throw error;});
  return fontReady;
}
// The chart consumes the frozen canonical summary; it never recomputes goals.
export function chartRows(snapshot) {
  if (snapshot.coverage?.complete !== true) throw new Error('REPORT_QUERY_INCOMPLETE');
  return snapshot.summary.byCell.map(row => ({
    cell:label(row.cell), unit:label(row.unitLabel), target:row.target,
    realized:row.entries && !row.measurementPending ? row.realized : null,
    attainment:row.entries && !row.measurementPending && row.efficiencyTarget != null ? row.efficiencyTarget : null,
    note:!row.entries ? 'Sem apontamentos' : row.measurementPending ? 'Medição física pendente' : row.efficiencyTarget == null ? 'Sem meta comparável completa' : null,
  }));
}
export function dashboardMetrics(rows) {
  const measured = rows.filter(row => Number.isFinite(row.attainment));
  return {
    cells: new Set(rows.map(row => row.cell)).size,
    measuredCells: new Set(rows.filter(row => row.realized != null).map(row => row.cell)).size,
    metGoals: measured.filter(row => row.attainment >= 100).length,
    comparableGoals: measured.length,
    highlight: measured.reduce((best, row) => !best || row.attainment > best.attainment ? row : best, null),
  };
}
const shiftColors = {
  '1º Turno': { background:'#fffbeb', ink:'#78350f' },
  '2º Turno': { background:'#e0f2fe', ink:'#0c4a6e' },
  '3º Turno': { background:'#ede9fe', ink:'#4c1d95' },
};
function cellVisual(cell) {
  const name=String(cell).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(name.includes('bordo') || name.includes('borda'))return {icon:'ruler',background:'#fef3c7',ink:'#b45309'};
  if(name.includes('capas'))return {icon:'layers',background:'#ffedd5',ink:'#c2410c'};
  if(name.includes('corte') || name.includes('serra'))return {icon:'scissors',background:'#ffe4e6',ink:'#be123c'};
  if(name.includes('embal'))return {icon:'package',background:'#fef3c7',ink:'#b45309'};
  if(name.includes('exped'))return {icon:'truck',background:'#dbeafe',ink:'#1d4ed8'};
  if(name.includes('furac'))return {icon:'drill',background:'#cffafe',ink:'#0e7490'};
  if(name.includes('marcen'))return {icon:'tree',background:'#d1fae5',ink:'#047857'};
  if(name.includes('separ'))return {icon:'shuffle',background:'#ffedd5',ink:'#c2410c'};
  if(name.includes('usin') || name.includes('cnc'))return {icon:'gear',background:'#e2e8f0',ink:'#475569'};
  return {icon:'factory',background:'#dbeafe',ink:'#1d4ed8'};
}
export async function renderReportCharts(snapshot) {
  const rows = chartRows(snapshot);
  if (rows.length > ROWS_PER_PAGE * MAX_PAGES) throw new Error('REPORT_CHART_TOO_LARGE');
  if (!rows.length) return [];
  await loadFont();
  const logo=await loadLogo();
  const charts = [], date = snapshot.productiveDate.split('-').reverse().join('/');
  const colors = {ink:'#0f172a',muted:'#475569',blue:'#2563eb',green:'#047857',amber:'#b45309',border:'#e2e8f0',paper:'#f1f5f9'};
  const tableY=280, bodyY=460, rowHeight=90;
  for (let offset = 0; offset < rows.length; offset += ROWS_PER_PAGE) {
    const page = rows.slice(offset, offset + ROWS_PER_PAGE), height = bodyY + page.length * rowHeight + 88;
    const image = PImage.make(WIDTH, height), ctx = image.getContext('2d');
    const rect = (x,y,w,h,color) => {ctx.fillStyle=color;ctx.fillRect(x,y,w,h);};
    const text = (value,x,y,size=24,color=colors.ink,maxWidth=920,strong=false,align='left') => {
      ctx.font = `${size}px ${strong?'LeoReportStrong':'LeoReport'}`; ctx.fillStyle=color;
      let shown=String(value);
      while (shown.length>1 && ctx.measureText(shown).width>maxWidth) shown=shown.slice(0,-2)+'…';
      const w=ctx.measureText(shown).width;
      ctx.fillText(shown,x-(align==='right'?w:align==='center'?w/2:0),y);
    };
    const rounded = (x,y,w,h,color,r=16) => {
      ctx.beginPath();ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);
      ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);ctx.lineTo(x+r,y+h);
      ctx.quadraticCurveTo(x,y+h,x,y+h-r);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
      ctx.fillStyle=color;ctx.fill();
    };
    const line=(points,color=colors.border,width=1)=>{ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();};
    const circle=(x,y,r,color)=>{ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();};
    // Vector icons use the same industrial symbols as the DailySummary cards.
    const icon=(name,x,y,size,color)=>{
      const stroke=points=>line(points.map(([a,b])=>[x+a*size/24,y+b*size/24]),color,Math.max(1.5,size/12));
      const round=(a,b,r)=>stroke(Array.from({length:33},(_,i)=>[a+r*Math.cos(i*Math.PI/16),b+r*Math.sin(i*Math.PI/16)]));
      if(name==='clock'){round(12,12,9);stroke([[12,5],[12,12],[17,12]]);}
      else if(name==='calendar'){stroke([[3,5],[21,5],[21,21],[3,21],[3,5]]);stroke([[3,10],[21,10]]);stroke([[8,2],[8,7]]);stroke([[16,2],[16,7]]);stroke([[8,16],[12,16],[12,13]]);}
      else if(name==='target'){round(12,12,9);round(12,12,6);round(12,12,3);}
      else if(name==='trend'){stroke([[3,18],[9,12],[13,16],[21,5]]);stroke([[15,5],[21,5],[21,11]]);}
      else if(name==='bars'){stroke([[3,3],[3,21],[22,21]]);stroke([[8,18],[8,13]]);stroke([[13,18],[13,7]]);stroke([[18,18],[18,11]]);}
      else if(name==='scissors'){round(5,5,3);round(5,19,3);stroke([[7,7],[21,21]]);stroke([[7,17],[21,3]]);}
      else if(name==='tree'){stroke([[12,2],[5,11],[9,11],[3,18],[10,18],[10,22],[14,22],[14,18],[21,18],[15,11],[19,11],[12,2]]);}
      else if(name==='package'){stroke([[3,7],[12,2],[21,7],[21,17],[12,22],[3,17],[3,7],[12,12],[21,7]]);stroke([[12,12],[12,22]]);stroke([[7,4],[16,9]]);}
      else if(name==='ruler'){stroke([[3,7],[7,3],[21,17],[17,21],[3,7]]);for(let i=0;i<4;i++)stroke([[8+i*3,6+i*3],[6+i*3,8+i*3]]);}
      else if(name==='gear'){stroke(Array.from({length:33},(_,i)=>{const a=i*Math.PI/16,r=i%4===0?11:8;return [12+r*Math.cos(a),12+r*Math.sin(a)];}));round(12,12,3);}
      else if(name==='layers'){for(let i=0;i<3;i++)stroke([[3,6+i*5],[12,2+i*5],[21,6+i*5],[12,10+i*5],[3,6+i*5]]);}
      else if(name==='truck'){stroke([[2,5],[14,5],[14,18],[2,18],[2,5]]);stroke([[14,10],[19,10],[22,14],[22,18],[14,18]]);round(6,19,2);round(18,19,2);}
      else if(name==='drill'){stroke([[3,4],[18,4],[18,10],[3,10],[3,4]]);stroke([[8,10],[8,21],[13,21],[13,10]]);stroke([[18,7],[23,7]]);}
      else if(name==='shuffle'){stroke([[3,5],[7,5],[17,19],[21,19]]);stroke([[3,19],[7,19],[17,5],[21,5]]);stroke([[18,2],[21,5],[18,8]]);stroke([[18,16],[21,19],[18,22]]);}
      else {stroke([[3,21],[3,10],[8,14],[8,10],[14,14],[14,3],[20,3],[20,21],[3,21]]);stroke([[7,17],[7,19]]);stroke([[11,17],[11,19]]);stroke([[16,17],[16,19]]);}
    };
    rect(0,0,WIDTH,height,colors.paper);
    rounded(16,12,968,height-24,'#e2e8f0',22);rounded(16,8,968,height-24,'#ffffff',22);
    rounded(32,24,64,64,'#ffffff',12);ctx.drawImage(logo,36,28,56,56);
    text('Resumo Diário',112,53,34,colors.ink,575,true);
    text('Leo Flow · Leo Madeiras',112,83,22,colors.muted,575);
    rounded(762,35,206,35,'#eff6ff',10);text(`RELATÓRIO · ${charts.length+1}/${Math.ceil(rows.length/ROWS_PER_PAGE)}`,865,59,18,colors.blue,190,true,'center');
    line([[32,110],[968,110]]);
    rounded(32,130,42,42,'#f1f5f9',10);icon('factory',41,139,24,colors.muted);
    text('Setor:',92,159,25,colors.ink,90,true);text(label(snapshot.sector.name),172,159,25,colors.ink,264);
    line([[448,130],[448,174]]);
    rounded(476,130,42,42,'#f1f5f9',10);icon('calendar',485,139,24,colors.muted);
    const dateLabel=snapshot.period?.mode==='last_productive_day'?'Último dia produtivo:':'Data produtiva:';
    text(dateLabel,536,159,24,colors.ink,263,true);text(date,968,159,24,colors.ink,157,false,'right');
    const selectedShifts=snapshot.filters.shifts, chipWidth=(936-Math.max(0,selectedShifts.length-1)*10)/Math.max(1,selectedShifts.length);
    selectedShifts.forEach((shift,i)=>{
      const tone=shiftColors[shift] || {background:'#f1f5f9',ink:colors.ink}, x=32+i*(chipWidth+10);
      rounded(x,198,chipWidth,54,tone.background,10);icon('clock',x+chipWidth/2-79,212,26,tone.ink);
      text(label(shift),x+chipWidth/2+15,233,25,tone.ink,Math.max(60,chipWidth-54),true,'center');
    });
    rounded(32,tableY,936,bodyY-tableY+page.length*rowHeight,'#f8fafc',16);
    rect(33,tableY+17,934,bodyY-tableY-17+page.length*rowHeight,'#ffffff');
    rounded(50,tableY+17,48,48,'#dbeafe',12);icon('factory',60,tableY+27,28,colors.blue);
    text('Resumo por célula',118,tableY+52,32,colors.ink,700,true);
    rect(33,350,356,110,'#f8fafc');
    rounded(390,350,578,44,'#1e3a8a',10);rect(390,371,578,23,'#1e3a8a');
    icon('bars',578,360,25,'#ffffff');text('Total por célula',616,381,24,'#ffffff',315,true);
    text('Célula / unidade',52,428,22,colors.muted,310,true);
    rect(390,394,578,66,'#eff6ff');
    const headings=[{x:480,icon:'target',label:'Meta vigente',color:'#ef4444',width:164},{x:680,icon:'factory',label:'Produzido',color:colors.muted,width:202},{x:879,icon:'trend',label:'Atingimento',color:'#ef4444',width:164}];
    for(const h of headings){icon(h.icon,h.x-12,402,24,h.color);text(h.label,h.x,451,22,colors.muted,h.width,true,'center');}
    for (let i=0;i<page.length;i++) {
      const row=page[i], y=bodyY+i*rowHeight, visual=cellVisual(row.cell);
      rect(33,y,934,rowHeight,i%2?'#f8fafc':'#ffffff');
      circle(74,y+45,26,visual.background);icon(visual.icon,59,y+30,30,visual.ink);
      text(row.cell,112,y+36,27,colors.ink,258,true);
      ctx.font='20px LeoReport';const unitWidth=Math.min(254,ctx.measureText(row.unit).width+24);
      rounded(112,y+48,unitWidth,28,'#e2e8f0',12);text(row.unit,124,y+69,20,colors.muted,230);
      text(row.target==null?'—':number(row.target),480,y+53,30,colors.blue,158,true,'center');
      if(row.realized!=null)text(number(row.realized),680,y+53,30,colors.ink,190,true,'center');
      else {
        const pending=row.note==='Medição física pendente', tone=pending?colors.amber:colors.muted;
        text(pending?'medição física':'sem',680,y+38,22,tone,202,true,'center');
        text(pending?'pendente':'apontamentos',680,y+64,22,tone,202,false,'center');
      }
      if(row.attainment!=null && Number.isFinite(row.attainment)) {
        const color=row.attainment>=100?colors.green:colors.amber;
        text(`${Number(row.attainment).toLocaleString('pt-BR',{maximumFractionDigits:3})}%`,879,y+37,28,color,158,true,'center');
        const barX=817,barWidth=124,scale=125;
        rounded(barX,y+55,barWidth,8,'#e2e8f0',4);
        if(row.attainment>0)rounded(barX,y+55,Math.max(8,barWidth*Math.min(scale,row.attainment)/scale),8,color,4);
        rect(barX+barWidth*100/scale,y+52,2,14,colors.blue);
      } else text('—',879,y+53,28,colors.muted,158,false,'center');
      line([[33,y],[967,y]],'#e2e8f0');
    }
    const bottom=bodyY+page.length*rowHeight;
    for(const x of [390,570,790])line([[x,394],[x,bottom]],x===390?'#bfdbfe':'#edf2f7');
    text('Fonte: Resumo Diário · Metas vigentes e unidades preservadas.',32,height-55,19,colors.muted,936);
    text('Traço azul: meta de 100% · Sem apontamentos: atingimento indisponível.',32,height-31,18,colors.muted,936);
    text(`Revisão ${snapshot.revision}`,968,height-55,18,colors.muted,140,false,'right');
    const chunks=[];
    const output=new Writable({write(chunk,_encoding,done){chunks.push(Buffer.from(chunk));done();}});
    await PImage.encodePNGToStream(image,output);
    const png=Buffer.concat(chunks);
    if (png.byteLength>500000) throw new Error('REPORT_CHART_TOO_LARGE');
    const hash=await crypto.subtle.digest('SHA-256',png);
    const panelUrl=`https://leoflow.net/resumo-diario?date=${encodeURIComponent(snapshot.productiveDate)}&sector=${encodeURIComponent(snapshot.sector.id)}&report=${encodeURIComponent(snapshot.reportId)}`;
    charts.push({version:REPORT_CHART_VERSION,design:REPORT_CHART_DESIGN,logoSha256:REPORT_LOGO_SHA256,width:WIDTH,height,pngBase64:png.toString('base64'),sha256:Buffer.from(hash).toString('hex'),
      caption:`📊 Resumo Diário · ${label(snapshot.sector.name)} · ${date} · ${charts.length+1}/${Math.ceil(rows.length/ROWS_PER_PAGE)}\n🎯 Meta vigente · 🏭 Produzido · 📈 Atingimento\nSem apontamentos: atingimento indisponível. Traço azul: meta de 100%. Percentuais preservados, inclusive acima de 100%.${page.some(row=>row.attainment>125)?' ↑ Barra limitada a 125%; percentual real exibido.':''}\n🔎 Abrir painel interativo (login): ${panelUrl}`,
      alt:`Resumo por célula e unidade, ${label(snapshot.sector.name)}, ${snapshot.productiveDate}, página ${charts.length+1}`});
  }
  return charts;
}
export async function frozenChartBytes(chart) {
  if (!chart?.pngBase64 || chart.pngBase64.length>700000) throw new Error('REPORT_CHART_INVALID');
  const bytes=Buffer.from(chart.pngBase64,'base64');
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
  if (hash!==chart.sha256 || bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') throw new Error('REPORT_CHART_INVALID');
  return bytes;
}
