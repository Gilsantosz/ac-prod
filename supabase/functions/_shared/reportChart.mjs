import * as PImage from 'pureimage';
import { Buffer } from 'node:buffer';
import { Writable } from 'node:stream';
import { writeFile } from 'node:fs/promises';
import { ABEL_FONT_BASE64 } from './reportChartFont.mjs';

export const REPORT_CHART_VERSION = 'production-goals-chart-v1';
const ROWS_PER_PAGE = 8, MAX_PAGES = 4, WIDTH = 1000;
const number = value => value == null ? 'sem base' : Number(value).toLocaleString('pt-BR', {maximumFractionDigits:3});
const label = value => String(value ?? '').replace(/[\r\n\t]/g, ' ').slice(0, 120);
let fontReady;
async function loadFont() {
  if (!fontReady) fontReady = (async () => {
    const path = '/tmp/leoflow-report-abel-v1.ttf';
    await writeFile(path, Buffer.from(ABEL_FONT_BASE64, 'base64'));
    await PImage.registerFont(path, 'LeoReport').load();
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
export async function renderReportCharts(snapshot) {
  const rows = chartRows(snapshot);
  if (rows.length > ROWS_PER_PAGE * MAX_PAGES) throw new Error('REPORT_CHART_TOO_LARGE');
  if (!rows.length) return [];
  await loadFont();
  const charts = [];
  for (let offset = 0; offset < rows.length; offset += ROWS_PER_PAGE) {
    const page = rows.slice(offset, offset + ROWS_PER_PAGE), height = 260 + page.length * 112;
    const image = PImage.make(WIDTH, height), ctx = image.getContext('2d');
    const rect = (x,y,w,h,color) => {ctx.fillStyle=color;ctx.fillRect(x,y,w,h);};
    const text = (value,x,y,size=24,color='#243247',maxWidth=920) => {
      ctx.font = `${size}px LeoReport`; ctx.fillStyle=color;
      let shown=String(value);
      while (shown.length>1 && ctx.measureText(shown).width>maxWidth) shown=shown.slice(0,-2)+'…';
      ctx.fillText(shown,x,y);
    };
    rect(0,0,WIDTH,height,'#f3f6fa'); rect(0,0,WIDTH,148,'#142c48');
    text('LeoFlow | PRODUÇÃO E METAS',40,48,32,'#ffffff');
    text(`${label(snapshot.sector.name)} | ${snapshot.productiveDate.split('-').reverse().join('/')} | Revisão ${snapshot.revision}`,40,84,25,'#dbe9f9');
    text(snapshot.filters.shifts.join(' • '),40,119,22,'#dbe9f9');
    text('Atingimento por célula: linha azul = meta de 100%',40,184,24);
    const maxAttainment=Math.max(125,...page.map(row=>Number.isFinite(row.attainment)?row.attainment:0));
    // Values above 200% retain their label; the scale is capped and marked.
    const scale=Math.min(200,maxAttainment), barX=40, barW=920;
    for (let i=0;i<page.length;i++) {
      const row=page[i], y=210+i*112;
      rect(24,y-12,952,104,'#ffffff');
      text(`${row.cell} · ${row.unit}`,40,y+14,26);
      text(`Meta: ${number(row.target)} | Produzido: ${row.realized == null ? (row.note || 'sem base').toLowerCase() : number(row.realized)} ${row.unit}`,40,y+43,23);
      if (row.attainment != null && Number.isFinite(row.attainment)) {
        rect(barX,y+58,barW,18,'#e5eaf1');
        rect(barX,y+58,barW*Math.max(0,Math.min(scale,row.attainment))/scale,18,row.attainment>=100?'#21835b':'#d39723');
        rect(barX+barW*100/scale,y+54,3,27,'#246bce');
        text(`${number(row.attainment)}%${row.attainment>scale?' (barra limitada a 200%)':''}`,40,y+99,20,row.attainment>=100?'#176c47':'#855b13');
      } else text(row.note,40,y+78,22,'#64748b');
    }
    text(`Mesmos dados do Resumo Diário | Página ${charts.length+1}/${Math.ceil(rows.length/ROWS_PER_PAGE)} | Unidades preservadas`,40,height-18,19,'#526277');
    const chunks=[];
    const output=new Writable({write(chunk,_encoding,done){chunks.push(Buffer.from(chunk));done();}});
    await PImage.encodePNGToStream(image,output);
    const png=Buffer.concat(chunks);
    if (png.byteLength>500000) throw new Error('REPORT_CHART_TOO_LARGE');
    const hash=await crypto.subtle.digest('SHA-256',png);
    charts.push({version:REPORT_CHART_VERSION,width:WIDTH,height,pngBase64:png.toString('base64'),sha256:Buffer.from(hash).toString('hex'),
      caption:`📊 Produção × meta · ${label(snapshot.sector.name)} · ${snapshot.productiveDate.split('-').reverse().join('/')} · ${charts.length+1}/${Math.ceil(rows.length/ROWS_PER_PAGE)}\nLinha azul: meta de 100%. Sem apontamentos = sem medição de atingimento.`,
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
