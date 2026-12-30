import { plainCellName } from '@/lib/cellNames';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { drawBrandedPdfFooter, drawBrandedPdfHeader } from '@/lib/reportBranding';
import { formatDuration } from '@/lib/durationFormat';

// Exigências da Tabela de Ocorrências
const COLS = [
  { key: 'shift', label: 'Turno' },
  { key: 'cell', label: 'Célula' },
  { key: 'reason', label: 'Motivo' },
  { key: 'downtime', label: 'Tempo Parado' },
  { key: 'operator', label: 'Operador' },
];

export async function exportOccurrencesPdf(occurrences, dateStr, filterCell, filterShift, chartEl, filename = 'gargalos.pdf') {
  const assertExportWorkspace = beginWorkspaceExport();
  // Filtra as ocorrências conforme os filtros ativos
  const filtered = occurrences.filter((o) => {
    if (o.date !== dateStr) return false;
    if (filterCell !== 'all' && o.cell !== filterCell) return false;
    if (filterShift !== 'all' && o.shift !== filterShift) return false;
    return true;
  });

  const doc = new jsPDF();
  const margin = 14;

  const [yyyy, mm, dd] = dateStr.split('-');
  const niceDate = `${dd}/${mm}/${yyyy}`;
  const cellLabel = filterCell === 'all' ? 'Todas as células' : plainCellName(filterCell);
  const shiftLabel = filterShift === 'all' ? 'Todos os turnos' : filterShift;
  const totalDowntime = filtered.reduce((s, o) => s + (Number(o.downtime) || 0), 0);
  const formattedTotalDowntime = formatDuration(totalDowntime);

  let y = await drawBrandedPdfHeader(doc, {
    title: 'Relatorio Diario de Ocorrencias e Gargalos',
    subtitle: `Data: ${niceDate} | Celula: ${cellLabel} | Turno: ${shiftLabel}`,
    summary: [
      { label: 'Total de paradas', value: filtered.length },
      { label: 'Tempo total parado', value: formattedTotalDowntime },
    ],
  });

  // 2. KPIs de Parada
  doc.setTextColor(20);
  doc.setFontSize(11);
  doc.text(
    `Total de paradas: ${filtered.length}   ·   Tempo total parado: ${formattedTotalDowntime}`,
    margin, y
  );
  y += 10;

  // 3. Captura do Gráfico de Pareto (html2canvas)
  if (chartEl && filtered.length > 0) {
    try {
      const canvas = await html2canvas(chartEl, { scale: 2, backgroundColor: '#ffffff', logging: false });
      const img = canvas.toDataURL('image/png');
      const pageW = 182;
      const imgH = (canvas.height * pageW) / canvas.width;
      
      doc.addImage(img, 'PNG', margin, y, pageW, imgH);
      y += imgH + 10;
      
      if (y > 250) {
        doc.addPage();
        y = 20;
      }
    } catch (err) {
      console.error('Falha ao renderizar imagem do gráfico de Pareto:', err);
    }
  }

  // 4. Tabela de Ocorrências
  doc.setFontSize(13);
  doc.text('Detalhamento das Ocorrências', margin, y);
  y += 7;

  doc.setFillColor(30, 30, 30);
  doc.setTextColor(255);
  doc.setFontSize(8);
  
  // Posições X das colunas
  const xs = [14, 40, 70, 135, 165];
  
  doc.rect(margin, y - 5, 182, 7, 'F');
  COLS.forEach((c, i) => doc.text(c.label, xs[i], y));
  y += 7;

  doc.setTextColor(40);
  doc.setFontSize(9);

  if (filtered.length === 0) {
    doc.setTextColor(110);
    doc.text('Nenhuma parada registrada para os filtros selecionados neste dia.', margin + 2, y);
  } else {
    filtered.forEach((o) => {
      if (y > 280) {
        doc.addPage();
        y = 20;
        
        // Repete o cabeçalho da tabela na nova página
        doc.setFillColor(30, 30, 30);
        doc.setTextColor(255);
        doc.setFontSize(8);
        doc.rect(margin, y - 5, 182, 7, 'F');
        COLS.forEach((c, i) => doc.text(c.label, xs[i], y));
        y += 7;
        doc.setTextColor(40);
        doc.setFontSize(9);
      }

      doc.text(String(o.shift || '-'), xs[0], y);
      doc.text(String(plainCellName(o.cell) || '-'), xs[1], y);
      doc.text(String(o.reason || '-').slice(0, 35), xs[2], y);
      doc.text(formatDuration(o.downtime), xs[3], y);
      doc.text(String(o.operator || '-').slice(0, 20), xs[4], y);
      y += 6;
    });
  }

  drawBrandedPdfFooter(doc);
  assertExportWorkspace();
  doc.save(filename);
}
