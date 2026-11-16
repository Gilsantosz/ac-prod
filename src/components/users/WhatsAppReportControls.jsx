import { useEffect, useState } from 'react';
import { MessageCircle, Copy, Send, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useCells } from '@/hooks/useCells';
import { useReportContacts, useReportGroupMembers } from '@/hooks/useReportContacts';
import { useWhatsAppReports } from '@/hooks/useWhatsAppReports';
import { reportRecipients, normalizeReportPhone } from '@/lib/reportAudience';
import { telegramReportAction } from '@/lib/telegramReports';
import { whatsappReportAction, whatsappStateLabels, whatsappDeliveryLabels } from '@/lib/whatsappReports';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const shifts = ['1º Turno', '2º Turno', '3º Turno'];
const recipientKey = person => `${person.kind === 'contact' ? 'contact' : 'profile'}:${person.id}`;

export default function WhatsAppReportControls({ onManageContacts, onManageGroups, initialGroup, workspace = false, channelSelector }) {
  const state = useReportContacts();
  const { activeCells } = useCells();
  const groups = state.data?.groups || [];
  const members = useReportGroupMembers(groups);
  const gateway = useWhatsAppReports({ enabled: Boolean(state.data) });
  const [date, setDate] = useState(today);
  const [recipientId, setRecipientId] = useState(initialGroup?.id ? `group:${initialGroup.id}` : '');
  const [shift, setShift] = useState('all');
  const [previews, setPreviews] = useState([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [qrImage, setQrImage] = useState('');
  const people = reportRecipients(state.data);
  const groupId = recipientId.startsWith('group:') ? recipientId.slice(6) : null;
  const groupMembers = (members.data || []).filter(member => member.group_id === groupId);
  const selected = groupId ? [...new Set(groupMembers.map(member => member.contact_id ? `contact:${member.contact_id}` : member.profile_id ? `profile:${member.profile_id}` : 'unsupported'))].map(key => people.find(person => recipientKey(person) === key)) : [people.find(person => recipientKey(person) === recipientId)].filter(Boolean);
  const ready = gateway.data?.state === 'connected';
  const preview = previews[previewIndex];

  useEffect(() => {
    let active = true;
    setQrImage('');
    if (gateway.data?.canConfigure && gateway.data?.qr) {
      import('qrcode').then(module => (module.default || module).toDataURL(gateway.data.qr, { width: 280, margin: 3 })).then(value => { if (active) setQrImage(value); }).catch(() => { if (active) setError('Não foi possível mostrar o QR Code. Atualize a conexão.'); });
    }
    return () => { active = false; };
  }, [gateway.data?.qr, gateway.data?.canConfigure]);

  const change = (setter, value) => { setter(value); setPreviews([]); setPreviewIndex(0); setSent(false); setError(''); };
  const selection = person => ({
    date, shifts: shift === 'all' ? shifts : [shift],
    cells: person.managed_cells?.length ? activeCells.filter(cell => person.managed_cells.includes(cell.name)).map(cell => cell.name) : person.cell ? [person.cell] : activeCells.map(cell => cell.name),
    ...(person.kind === 'contact' ? { contactId: person.id } : { profileId: person.id }),
  });

  async function generate() {
    setBusy(true); setError(''); setPreviews([]); setSent(false); setPreviewIndex(0);
    try {
      if (!selected.length || selected.some(person => !person?.report_phone)) throw new Error('Todos os membros precisam estar cadastrados como contatos com telefone neste setor.');
      if (selected.length > 50) throw new Error('Divida a distribuição em grupos de até 50 contatos.');
      if (groupId && (!ready || selected.some(person => person.report_delivery_enabled !== true))) throw new Error('Conecte o WhatsApp e habilite o recebimento de todos os contatos do grupo.');
      const result = [];
      for (const person of selected) {
        const filters = selection(person);
        if (!filters.cells.length) throw new Error('O contato não tem células disponíveis para este relatório.');
        const prepared = ready && person.report_delivery_enabled === true
          ? await whatsappReportAction('prepare', { ...filters, requestId: crypto.randomUUID() })
          : await telegramReportAction({ action: 'preview_message', ...filters });
        result.push({ ...prepared, name: person.name, phone: normalizeReportPhone(person.report_phone) });
      }
      setPreviews(result);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function send() {
    setBusy(true); setError('');
    try {
      let uncertain = false;
      for (const item of previews.filter(item => item.hasProduction && item.id)) {
        const result = await whatsappReportAction('send', { id: item.id, confirmed: true });
        uncertain ||= result.state === 'unknown';
      }
      setSent(true);
      if (uncertain) setError('Há um envio com resultado incerto. Confira o recebimento no WhatsApp; essa mensagem não será repetida automaticamente.');
      else toast.success('Relatórios aceitos para envio individual. Acompanhe o histórico.');
      await gateway.refetch();
    } catch (cause) { setError(cause.message); await gateway.refetch(); }
    finally { setBusy(false); }
  }

  async function connection(action) {
    setBusy(true); setError('');
    try { await whatsappReportAction(action); await gateway.refetch(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  return <div className={workspace ? 'reference-report-workspace reference-report-whatsapp' : 'space-y-4'}>
    <Card className="reference-report-config space-y-3 p-4">
      {channelSelector}
      <h3 className="flex items-center gap-2 font-semibold"><MessageCircle className="size-5" />WhatsApp próprio do LeoFlow</h3>
      <p className="text-sm font-semibold" role="status">{gateway.error ? 'Conexão temporariamente indisponível' : whatsappStateLabels[gateway.data?.state] || 'Consultando a conexão…'}{ready && gateway.data?.phoneSuffix ? ` · final ${gateway.data.phoneSuffix}` : ''}</p>
      <p className="text-sm text-muted-foreground">Confira o relatório e envie pelo LeoFlow, sem rodapé de propaganda. Os grupos internos entregam uma mensagem individual para cada contato.</p>
      {gateway.data?.canConfigure && <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || ['connected', 'connecting', 'waiting_for_qr'].includes(gateway.data.state)} onClick={() => connection('connect')}>Conectar WhatsApp</Button>
        <Button variant="outline" disabled={busy || gateway.data.state === 'stopped'} onClick={() => connection('pause')}>Pausar conexão</Button>
      </div>}
      <Button variant="ghost" disabled={busy || gateway.isFetching} onClick={() => gateway.refetch()}><RefreshCw className="mr-2 size-4" />Atualizar conexão</Button>
      {qrImage && gateway.data?.canConfigure && <div className="space-y-2"><img src={qrImage} width="280" height="280" alt="QR Code para conectar o WhatsApp ao LeoFlow" /><p className="text-sm">No WhatsApp do número autorizado, abra Aparelhos conectados → Conectar um aparelho e escaneie este código.</p></div>}
    </Card>
    <Card className="reference-report-preview space-y-4 p-4">
      <h4 className="font-semibold">Conferir relatório para enviar</h4>
      <p className="text-sm text-muted-foreground">Produção positiva, supervisores informados e totais de ausências, conforme as permissões do setor e do destinatário.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm">Data produtiva<Input type="date" aria-label="Data produtiva do WhatsApp" value={date} disabled={busy} onChange={event => change(setDate, event.target.value)} /></label>
        <label className="space-y-1 text-sm">Turno<select aria-label="Turno do WhatsApp" className="h-10 w-full rounded-md border bg-background px-3" value={shift} disabled={busy} onChange={event => change(setShift, event.target.value)}><option value="all">Dia consolidado</option>{shifts.map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="space-y-1 text-sm">Contato ou grupo<select aria-label="Contato do WhatsApp" className="h-10 w-full rounded-md border bg-background px-3" value={recipientId} disabled={busy} onChange={event => change(setRecipientId, event.target.value)}><option value="">Selecione o destinatário</option><optgroup label="Contatos">{people.filter(person => person.report_phone).map(person => <option key={recipientKey(person)} value={recipientKey(person)}>{person.name}</option>)}</optgroup>{groups.length > 0 && <optgroup label="Grupos internos">{groups.map(group => <option key={group.id} value={`group:${group.id}`} disabled={!members.data || Boolean(members.error)}>{group.name}</option>)}</optgroup>}</select></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !selected.length || !date} onClick={generate}>{busy ? 'Processando…' : 'Conferir relatório'}</Button>
        {onManageContacts && <Button variant="outline" onClick={onManageContacts}>Gerenciar contatos</Button>}
        {onManageGroups && <Button variant="outline" onClick={onManageGroups}>Gerenciar grupos</Button>}
      </div>
      {(error || state.error) && <p role="alert" className="text-sm text-destructive">{error || state.error.message}</p>}
      {previews.length > 1 && <label className="block space-y-1 text-sm">Conferir destinatário<select aria-label="Prévia por destinatário" className="h-10 w-full rounded-md border bg-background px-3" value={previewIndex} onChange={event => setPreviewIndex(Number(event.target.value))}>{previews.map((item, index) => <option key={item.id || index} value={index}>{item.name}</option>)}</select></label>}
      {preview && <>
        <pre className="whitespace-pre-wrap rounded-lg border p-3 text-xs [overflow-wrap:anywhere]">{preview.text}</pre>
        {!preview.hasProduction && <p className="text-sm">Nenhuma quantidade positiva de produção foi registrada neste recorte.</p>}
        <div className="flex flex-wrap gap-2">
          {previews.some(item => item.id && item.hasProduction) && <Button disabled={busy || sent || !ready} onClick={send}><Send className="mr-2 size-4" />{sent ? 'Envio solicitado' : previews.length > 1 ? `Enviar para ${previews.filter(item => item.hasProduction).length} contatos` : 'Enviar pelo LeoFlow'}</Button>}
          <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(preview.text); toast.success('Relatório copiado.'); } catch { toast.error('Não foi possível copiar. Selecione o texto do relatório.'); } }}><Copy className="mr-2 size-4" />Copiar relatório</Button>
          {previews.length === 1 && preview.hasProduction && !preview.id && <a className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" href={`https://wa.me/${preview.phone.replace(/\D/g, '')}?text=${encodeURIComponent(preview.text)}`} target="_blank" rel="noreferrer">Abrir WhatsApp para conferir</a>}
        </div>
        {preview.id && !sent && <p className="text-xs text-muted-foreground">A prévia vale por 15 minutos. O botão de envio confirma o conteúdo exibido para os contatos selecionados.</p>}
      </>}
    </Card>
    <Card className="reference-report-active space-y-3 p-4">
      <h3 className="text-sm font-bold">Seus envios pelo WhatsApp</h3>
      <p className="text-xs text-muted-foreground">“Enviado pelo serviço” confirma a aceitação pela conexão. Confira no WhatsApp quando um envio aparecer como incerto; ele não será repetido automaticamente.</p>
      {!gateway.data?.reports?.length ? <p className="text-sm text-muted-foreground">Nenhum relatório enviado por esta conta neste setor.</p> : <ul className="space-y-2">{gateway.data.reports.map(item => <li key={item.id} className="rounded-lg border p-3 text-sm"><span className="font-medium">{item.name}</span> · final {item.phoneSuffix}<br /><span>{whatsappDeliveryLabels[item.state] || item.state}</span><span className="ml-2 text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString('pt-BR')}</span></li>)}</ul>}
    </Card>
  </div>;
}
