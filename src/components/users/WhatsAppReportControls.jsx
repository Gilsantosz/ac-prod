import { useState } from 'react';
import { MessageCircle, Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useCells } from '@/hooks/useCells';
import { useReportContacts } from '@/hooks/useReportContacts';
import { reportRecipients, normalizeReportPhone } from '@/lib/reportAudience';
import { telegramReportAction } from '@/lib/telegramReports';
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const shifts=['1º Turno','2º Turno','3º Turno'];
export default function WhatsAppReportControls({onManageContacts,workspace=false,channelSelector}) {
 const state=useReportContacts(),{activeCells}=useCells();
 const [date,setDate]=useState(today),[recipientId,setRecipientId]=useState(''),[shift,setShift]=useState('all'),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const people=reportRecipients(state.data),recipient=people.find(p=>p.id===recipientId);
 const cells=recipient?.managed_cells?.length?activeCells.filter(c=>recipient.managed_cells.includes(c.name)).map(c=>c.name):recipient?.cell?[recipient.cell]:activeCells.map(c=>c.name);
 const change=(set,value)=>{set(value);setPreview(null);setError('');};
 const phone=normalizeReportPhone(recipient?.report_phone || '');
 async function generate(){setBusy(true);setError('');try{const result=await telegramReportAction({action:'preview_message',date,cells,shifts:shift==='all'?shifts:[shift],...(recipient.kind==='contact'?{contactId:recipient.id}:{profileId:recipient.id})});setPreview(result);}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <div className={workspace ? "reference-report-workspace reference-report-whatsapp" : "space-y-4"}>
  <Card className="reference-report-config space-y-3 p-4">{channelSelector}<h3 className="flex items-center gap-2 font-semibold"><MessageCircle className="size-5"/>WhatsApp</h3><p className="text-sm font-semibold">Automação aguardando conexão empresarial</p><p className="text-sm text-muted-foreground">O aplicativo do celular permite conferir e compartilhar o relatório. Para disparos automáticos, conecte um número à plataforma oficial do WhatsApp e configure as credenciais e o modelo aprovado de mensagem.</p><a className="inline-flex items-center gap-2 text-sm font-semibold text-primary underline" href="https://business.whatsapp.com/products/business-platform" target="_blank" rel="noreferrer">Preparar conexão oficial do WhatsApp<ExternalLink className="size-4"/></a><p className="text-xs text-muted-foreground">O envio automático deste canal ainda não está ativo. E-mail e Telegram mantêm seus próprios agendamentos.</p></Card>
  <Card className="reference-report-preview space-y-4 p-4"><h4 className="font-semibold">Conferir relatório para compartilhar</h4><p className="text-sm text-muted-foreground">Somente produção positiva registrada, supervisores informados e totais de ausências. Confira o destinatário e confirme o envio no aplicativo.</p>
   <div className="grid gap-3 sm:grid-cols-3"><label className="space-y-1 text-sm">Data produtiva<Input type="date" aria-label="Data produtiva do WhatsApp" value={date} disabled={busy} onChange={e=>change(setDate,e.target.value)}/></label><label className="space-y-1 text-sm">Turno<select aria-label="Turno do WhatsApp" className="h-10 w-full rounded-md border bg-background px-3" value={shift} disabled={busy} onChange={e=>change(setShift,e.target.value)}><option value="all">Dia consolidado</option>{shifts.map(s=><option key={s}>{s}</option>)}</select></label><label className="space-y-1 text-sm">Contato<select aria-label="Contato do WhatsApp" className="h-10 w-full rounded-md border bg-background px-3" value={recipientId} disabled={busy} onChange={e=>change(setRecipientId,e.target.value)}><option value="">Selecione o contato</option>{people.filter(p=>p.report_phone).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
   <div className="flex flex-wrap gap-2"><Button disabled={busy || !recipient || !date || !cells.length || !phone} onClick={generate}>{busy?'Preparando relatório…':'Conferir relatório'}</Button>{onManageContacts && <Button variant="outline" onClick={onManageContacts}>Gerenciar contatos</Button>}</div>
   {(error || state.error) && <p role="alert" className="text-sm text-destructive">{error || state.error.message}</p>}
   {preview && <><pre className="whitespace-pre-wrap rounded-lg border p-3 text-xs [overflow-wrap:anywhere]">{preview.text}</pre>{!preview.hasProduction?<p className="text-sm">Nenhuma quantidade positiva de produção foi registrada neste recorte.</p>:<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(preview.text);toast.success('Relatório copiado.');}catch{toast.error('Não foi possível copiar. Selecione o texto do relatório.');}}}><Copy className="mr-2 size-4"/>Copiar relatório</Button><a className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" href={`https://wa.me/${phone.replace(/\D/g,'')}?text=${encodeURIComponent(preview.text)}`} target="_blank" rel="noreferrer">Abrir WhatsApp para conferir</a></div>}</>}
  </Card>
 {workspace && <Card className="reference-report-active space-y-3 p-4"><h3 className="text-sm font-bold">WhatsApp automático</h3><p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">Aguardando conexão empresarial</p><p className="text-xs text-muted-foreground">Nenhum agendamento automático deste canal está ativo. A prévia permite conferir e compartilhar pelo aplicativo. E-mail e Telegram mantêm seus próprios envios.</p></Card>}
 </div>;
}
