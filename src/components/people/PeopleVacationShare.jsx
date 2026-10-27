import { useState } from 'react';
import { Download, Share2, Copy, CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { vacationScheduleSvg, vacationScheduleText, vacationScheduleIcs, scheduleDate, scheduleRegistration } from '@/lib/vacationSchedule';

function download(blob, name) {
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function png(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image(); image.src = url;
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('Não foi possível gerar a imagem do calendário.')); });
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível salvar a imagem.')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
export default function PeopleVacationShare({ schedule, onClose }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const svg = vacationScheduleSvg(schedule);
  const perform = async action => { setBusy(true); setMessage(''); try { await action(); } catch (error) { if (error.name !== 'AbortError') setMessage(error.message || 'Não foi possível compartilhar. Baixe a imagem e tente novamente.'); } finally { setBusy(false); } };
  const share = async () => {
    const file = new File([await png(svg)], 'ferias-calendario.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] }) && navigator.share) await navigator.share({ title: schedule.label || 'Agendamento de férias', text: vacationScheduleText(schedule), files: [file] });
    else { download(file, file.name); setMessage('Imagem baixada. Anexe-a na conversa ou no aplicativo de sua preferência.'); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className="people-dialog"><DialogHeader><DialogTitle>Compartilhar datas e calendário</DialogTitle><DialogDescription>Confira o período antes de escolher onde compartilhar. A imagem contém nome, matrícula, datas e calendário.</DialogDescription></DialogHeader>
    <div className="text-sm"><strong>{schedule.name}</strong><p>Matrícula: {scheduleRegistration(schedule.corporate_id)}</p><p>{scheduleDate(schedule.start)} a {scheduleDate(schedule.end)} · último dia incluído</p></div>
    <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={`Calendário de férias de ${schedule.name}, matrícula ${scheduleRegistration(schedule.corporate_id)}, de ${schedule.start} a ${schedule.end}`} className="mx-auto w-full max-w-lg rounded-xl border" />
    <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => perform(share)}><Share2 className="size-4" />Compartilhar imagem</Button><Button variant="outline" disabled={busy} onClick={() => perform(async () => download(await png(svg), 'ferias-calendario.png'))}><Download className="size-4" />Baixar imagem</Button><Button variant="outline" disabled={busy} onClick={() => perform(async () => download(new Blob([vacationScheduleIcs(schedule)], { type: 'text/calendar;charset=utf-8' }), 'ferias.ics'))}><CalendarDays className="size-4" />Baixar calendário (.ics)</Button><Button variant="outline" disabled={busy} onClick={() => perform(async () => { await navigator.clipboard.writeText(vacationScheduleText(schedule)); setMessage('Datas copiadas.'); })}><Copy className="size-4" />Copiar datas</Button></div>
    {message && <p role="status" className="text-sm">{message}</p>}
    <Button variant="ghost" disabled={busy} onClick={onClose}>Fechar calendário</Button>
  </DialogContent></Dialog>;
}
