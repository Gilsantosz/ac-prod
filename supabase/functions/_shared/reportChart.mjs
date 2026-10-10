import * as PImage from 'pureimage';
import { Buffer } from 'node:buffer';
import { Writable, Readable } from 'node:stream';
import { writeFile } from 'node:fs/promises';
import { REPORT_FONT_REGULAR_BASE64, REPORT_FONT_SEMIBOLD_BASE64 } from './reportChartFont.mjs';
import { REPORT_LOGO_PNG_BASE64, REPORT_LOGO_SHA256 } from './reportChartBrand.mjs';

// Keep the delivery identity stable for cosmetic changes: a new design must not
// automatically resend a closing that was already accepted by Telegram.
export const REPORT_CHART_VERSION = 'production-goals-chart-v1';
export const REPORT_CHART_DESIGN = 'production-dashboard-v3';
const ROWS_PER_PAGE = 8, MAX_PAGES = 4, WIDTH = 1000;
const number = value => value == null ? 'sem base' : Number(value).toLocaleString('pt-BR', {maximumFractionDigits:3});
const label = value => String(value ?? '').replace(/[\r\n\t]/g, ' ').slice(0, 120);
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
    attainment:row.entries && row.efficiencyTarget != null ? row.efficiencyTarget : null,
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
export async function renderReportCharts(snapshot) {
  const rows = chartRows(snapshot);
  if (rows.length > ROWS_PER_PAGE * MAX_PAGES) throw new Error('REPORT_CHART_TOO_LARGE');
  if (!rows.length) return [];
  await loadFont();
  const logo=await loadLogo();
  const charts = [];
  const metrics = dashboardMetrics(rows), date = snapshot.productiveDate.split('-').reverse().join('/');
  const colors = {ink:'#17243b',muted:'#61738d',blue:'#367bf5',green:'#129c73',amber:'#e9a326',border:'#e2e8f2',paper:'#f1f5fa'};
  for (let offset = 0; offset < rows.length; offset += ROWS_PER_PAGE) {
    const page = rows.slice(offset, offset + ROWS_PER_PAGE), height = 594 + page.length * 126;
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
    const card = (x,y,w,h,color='#ffffff') => {rounded(x,y+3,w,h,'#e3eaf4');rounded(x,y,w,h,color,18);};
    const percent = value => `${Number(value).toLocaleString('pt-BR',{maximumFractionDigits:1})}%`;
    const signed = value => `${value>0?'+':''}${number(value)}`;
    const arc = (x,y,angle,color) => {
      ctx.lineWidth=15;ctx.strokeStyle=color;ctx.beginPath();
      const steps=Math.max(1,Math.ceil(angle*30));
      for(let i=0;i<=steps;i++){const a=-Math.PI/2+angle*i/steps,px=x+70*Math.cos(a),py=y+70*Math.sin(a);if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);}
      ctx.stroke();
    };
    const ring = (x,y,value,color) => {
      arc(x,y,Math.PI*2,'#e8eef6');
      if (Number.isFinite(value) && value>0) arc(x,y,Math.PI*2*Math.min(value,100)/100,color);
      text(value==null?'—':percent(value),x,y+10,39,value==null?colors.muted:colors.ink,134,true,'center');
      text('DA META',x,y+39,18,colors.muted,130,false,'center');
    };
    rect(0,0,WIDTH,height,colors.paper);rect(0,0,WIDTH,152,'#00522d');rect(0,149,WIDTH,3,'#ffed00');
    rounded(32,20,64,64,'#ffffff',12);ctx.drawImage(logo,36,24,56,56);
    text('Leo Flow',112,53,33,'#ffed00',400,true);text('Leo Madeiras',112,77,20,'#d5e8df',400);
    text('PAINEL DE PRODUÇÃO',32,108,32,'#ffffff',630,true);
    text(`${label(snapshot.sector.name)}  •  ${snapshot.filters.shifts.join(' + ')}`,32,138,22,'#b9cbe5',920);
    rounded(759,28,209,45,'#156446',12);text(date,864,59,25,'#ffffff',185,true,'center');
    text(`Data produtiva · Rev. ${snapshot.revision}`,968,104,20,'#b9cbe5',300,false,'right');
    const stats = [
      {x:32,title:'CÉLULAS NO PAINEL',value:String(metrics.cells),note:`${rows.length} comparativos por unidade`,color:colors.blue},
      {x:348,title:'COM MEDIÇÃO',value:String(metrics.measuredCells),note:'células com produção registrada',color:colors.green},
      {x:664,title:'METAS ATINGIDAS',value:`${metrics.metGoals} / ${metrics.comparableGoals}`,note:'comparativos com atingimento',color:colors.amber},
    ];
    for(const stat of stats){card(stat.x,176,304,111);text(stat.title,stat.x+20,207,20,colors.muted,266,true);text(stat.value,stat.x+20,251,43,stat.color,266,true);text(stat.note,stat.x+20,276,18,colors.muted,266);}
    card(32,309,936,183);
    const hero = metrics.highlight, heroColor=hero?.attainment>=100?colors.green:colors.amber;
    ring(137,400,hero?.attainment ?? null,heroColor);
    text(hero?'MELHOR ATINGIMENTO MEDIDO':'AGUARDANDO MEDIÇÕES',245,345,18,colors.muted,670,true);
    text(hero?`${hero.cell} · ${hero.unit}`:'Sem produção registrada',245,382,30,colors.ink,670,true);
    const values = [
      {x:245,title:'PRODUZIDO',value:hero?number(hero.realized):'—',color:colors.ink},
      {x:485,title:'META',value:hero?number(hero.target):'—',color:colors.ink},
      {x:725,title:'SALDO DA META',value:hero&&hero.target!=null?signed(hero.realized-hero.target):'—',color:heroColor},
    ];
    for(const v of values){text(v.title,v.x,416,18,colors.muted,208,true);text(v.value,v.x,451,34,v.color,208,true);text(hero?.unit || 'sem base comparável',v.x,475,18,colors.muted,208);}
    text('Produção × meta por célula',32,535,29,colors.ink,500,true);
    rect(630,521,12,12,colors.green);text('Meta atingida',650,534,19,colors.muted,135);
    rect(800,521,12,12,colors.amber);text('Abaixo da meta',820,534,19,colors.muted,148);
    const maxAttainment=Math.max(125,...page.map(row=>Number.isFinite(row.attainment)?row.attainment:0));
    // Values above 200% retain their label; the scale is capped and marked.
    const scale=Math.min(200,maxAttainment), barX=52, barW=896;
    for (let i=0;i<page.length;i++) {
      const row=page[i], y=554+i*126, color=row.attainment>=100?colors.green:colors.amber;
      card(32,y,936,114);text(`${row.cell} · ${row.unit}`,52,y+34,26,colors.ink,570,true);
      const detail = row.realized==null?`Meta ${number(row.target)} ${row.unit}  ·  ${row.note}`:`Produzido ${number(row.realized)}  /  Meta ${number(row.target)} ${row.unit}`;
      text(detail,52,y+64,23,colors.muted,896);
      if (row.attainment != null && Number.isFinite(row.attainment)) {
        text(`${percent(row.attainment)}${row.attainment>scale?' ↑':''}`,948,y+35,32,color,290,true,'right');
        rounded(barX,y+83,barW,12,'#e8eef6',6);
        if(row.attainment>0)rounded(barX,y+83,Math.max(12,barW*Math.max(0,Math.min(scale,row.attainment))/scale),12,color,6);
        rect(barX+barW*100/scale,y+78,3,22,colors.blue);
      } else {
        rounded(721,y+12,227,34,'#f0f4f9',9);text('SEM ATINGIMENTO',834,y+36,18,colors.muted,207,true,'center');
        // No percentage or production bar for an absent physical measurement.
        rect(52,y+86,896,2,'#edf1f7');
      }
    }
    text('Traço azul: meta de 100%  •  Ausência de apontamento não representa produção zero.',32,height-34,19,colors.muted,936);
    text(`Fonte: Resumo Diário  •  ${label(snapshot.sector.name)}  •  ${date}`,32,height-10,18,colors.muted,750);
    text(`${charts.length+1} / ${Math.ceil(rows.length/ROWS_PER_PAGE)}`,968,height-10,18,colors.muted,150,true,'right');
    const chunks=[];
    const output=new Writable({write(chunk,_encoding,done){chunks.push(Buffer.from(chunk));done();}});
    await PImage.encodePNGToStream(image,output);
    const png=Buffer.concat(chunks);
    if (png.byteLength>500000) throw new Error('REPORT_CHART_TOO_LARGE');
    const hash=await crypto.subtle.digest('SHA-256',png);
    const panelUrl=`https://leoflow.net/resumo-diario?date=${encodeURIComponent(snapshot.productiveDate)}&sector=${encodeURIComponent(snapshot.sector.id)}&report=${encodeURIComponent(snapshot.reportId)}`;
    charts.push({version:REPORT_CHART_VERSION,design:REPORT_CHART_DESIGN,logoSha256:REPORT_LOGO_SHA256,width:WIDTH,height,pngBase64:png.toString('base64'),sha256:Buffer.from(hash).toString('hex'),
      caption:`📊 Painel de produção · ${label(snapshot.sector.name)} · ${date} · ${charts.length+1}/${Math.ceil(rows.length/ROWS_PER_PAGE)}\nProduzido × meta por célula. Traço azul: 100%. Sem apontamentos = sem medição de atingimento.${page.some(row=>row.attainment>200)?' ↑ Barra limitada a 200%; percentual real exibido.':''}\n🔎 Abrir painel interativo (login): ${panelUrl}`,
      alt:`Produção e meta por célula, ${label(snapshot.sector.name)}, ${snapshot.productiveDate}, página ${charts.length+1}`});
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
