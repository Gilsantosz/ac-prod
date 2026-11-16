import { useEffect, useState } from 'react';
import { Copy, Send, RefreshCw, FileText, UserPlus, Users, Clock3, CheckCircle2, Info } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCells } from '@/hooks/useCells';
import { useReportContacts, useReportGroupMembers } from '@/hooks/useReportContacts';
import { useWhatsAppReports } from '@/hooks/useWhatsAppReports';
import { reportRecipients, normalizeReportPhone } from '@/lib/reportAudience';
import { telegramReportAction } from '@/lib/telegramReports';
import { whatsappReportAction, whatsappStateLabels, whatsappDeliveryLabels, whatsappReportTypes } from '@/lib/whatsappReports';
import ReportChannelIcon from './ReportChannelIcon';
import WhatsAppContactDialog from './WhatsAppContactDialog';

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
  const [reportType, setReportType] = useState('daily_production');
  const [contactDialog, setContactDialog] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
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
  const type = whatsappReportTypes.find(item => item.value === reportType);
  const history = gateway.data?.reports || [];
  const shownHistory = allHistory ? history : history.slice(0, 3);
  const reportDate = date ? new Date(date + 'T12:00:00').toLocaleDateString('pt-BR') : 'Escolha a data';
  const number = value => value == null ? '—' : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
  const percent = value => value == null ? '—' : number(value) + '%';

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
    date, reportType, shifts: shift === 'all' ? shifts : [shift],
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

  return <>
    <div className={workspace ? 'reference-report-workspace reference-report-whatsapp' : 'reference-report-whatsapp space-y-4'}>
      <section className="reference-report-config reference-surface report-whatsapp-config" aria-label="Configuração do envio WhatsApp">
        {channelSelector}
        <div className="report-config-body">
          <h3>Configuração do envio (WhatsApp)</h3>
          <label className="report-field">Destinatário
            <span className="report-field-control"><Users aria-hidden="true"/><select aria-label="Contato do WhatsApp" value={recipientId} disabled={busy} onChange={event => change(setRecipientId, event.target.value)}><option value="">Selecione o contato ou grupo</option><optgroup label="Contatos">{people.filter(person => person.report_phone).map(person => <option key={recipientKey(person)} value={recipientKey(person)}>{person.name}</option>)}</optgroup>{groups.length > 0 && <optgroup label="Grupos internos">{groups.map(group => <option key={group.id} value={'group:' + group.id} disabled={!members.data || Boolean(members.error)}>{group.name}</option>)}</optgroup>}</select></span>
          </label>
          <div className="report-contact-actions">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setContactDialog(true)}><UserPlus aria-hidden="true"/>Cadastrar telefone</Button>
            {onManageContacts && <Button variant="ghost" size="sm" onClick={onManageContacts}>Gerenciar contatos</Button>}
            {onManageGroups && <Button variant="ghost" size="sm" onClick={onManageGroups}>Gerenciar grupos</Button>}
          </div>
          <label className="report-field">Tipo de relatório
            <span className="report-field-control"><FileText aria-hidden="true"/><select aria-label="Tipo de relatório do WhatsApp" value={reportType} disabled={busy} onChange={event => change(setReportType, event.target.value)}>{whatsappReportTypes.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></span>
          </label>
          <p className="report-field-help">{type.description}</p>
          <div className="report-date-fields">
            <label className="report-field">Data produtiva<Input type="date" aria-label="Data produtiva do WhatsApp" value={date} disabled={busy} onChange={event => change(setDate, event.target.value)} /></label>
            <label className="report-field">Turno<select aria-label="Turno do WhatsApp" value={shift} disabled={busy} onChange={event => change(setShift, event.target.value)}><option value="all">Dia consolidado</option>{shifts.map(value => <option key={value}>{value}</option>)}</select></label>
          </div>
          <div className="report-scope-note"><Info aria-hidden="true"/><p>{groupId ? 'Cada integrante recebe uma mensagem individual, com as células permitidas para ele.' : 'O relatório inclui somente as células autorizadas para este destinatário.'}</p></div>
          {(error || state.error) && <p role="alert" className="report-inline-error">{error || state.error.message}</p>}
          <Button className="report-primary-action" disabled={busy || !selected.length || !date} onClick={generate}><FileText aria-hidden="true"/>{busy ? 'Processando…' : 'Conferir relatório'}</Button>
        </div>
      </section>

      <section className="reference-report-preview reference-surface report-whatsapp-preview" aria-label="Prévia do relatório WhatsApp">
        <div className="report-panel-heading"><h3>Prévia do relatório</h3>{preview && <span className="report-count">{previews.length} {previews.length === 1 ? 'contato' : 'contatos'}</span>}</div>
        {previews.length > 1 && <label className="report-field">Conferir destinatário<select aria-label="Prévia por destinatário" value={previewIndex} onChange={event => setPreviewIndex(Number(event.target.value))}>{previews.map((item, index) => <option key={item.id || index} value={index}>{item.name}</option>)}</select></label>}
        <div className="report-document">
          <div className="report-document-heading"><strong className="report-document-brand">LeoFlow</strong><div><h4>{preview?.previewSummary?.title || type.label}</h4><p>{shift === 'all' ? 'Produção · Diário' : 'Produção · ' + shift}</p><p>{reportDate}</p></div></div>
          {preview ? <>
            <p className="report-document-recipient">Destinatário: <strong>{preview.name}</strong></p>
            {preview.previewSummary ? <>
              <div className="report-preview-table-wrap"><table className="report-preview-table"><caption className="sr-only">Produção e metas autorizadas para {preview.name}</caption><thead><tr><th scope="col">Célula</th><th scope="col">Produzido</th><th scope="col">Meta</th><th scope="col">Atingimento</th></tr></thead><tbody>{preview.previewSummary.rows.map(row => <tr key={row.cell + ':' + row.metricUnit}><th scope="row">{row.cell}<small>{row.unitLabel}</small></th><td>{number(row.produced)}</td><td>{number(row.target)}</td><td>{percent(row.attainment)}</td></tr>)}</tbody></table></div>
              {preview.previewSummary.totalsByUnit.map(total => <div className="report-preview-totals" key={total.metricUnit}><div><span>Total · {total.unitLabel}</span><strong>{number(total.produced)}</strong></div><div><span>Meta</span><strong>{number(total.target)}</strong></div><div><span>Atingimento</span><strong>{percent(total.attainment)}</strong></div></div>)}
              <details className="report-message-detail"><summary>Conferir mensagem completa</summary><pre className="report-message-text">{preview.text}</pre></details>
            </> : <pre className="report-message-text">{preview.text}</pre>}
            {!preview.hasProduction && <p className="report-empty-note">Nenhuma quantidade positiva de produção foi registrada neste recorte.</p>}
          </> : <div className="report-document-placeholder"><span><FileText aria-hidden="true"/></span><h4>Confira antes de enviar</h4><p>Escolha o destinatário, o tipo de relatório e a data. Depois, clique em <strong>Conferir relatório</strong>.</p><small>A prévia mostra os dados reais permitidos para cada contato.</small></div>}
        </div>
        {preview && <div className="report-preview-actions">
          {previews.some(item => item.id && item.hasProduction) && <Button className="report-primary-action" disabled={busy || sent || !ready} onClick={send}><Send aria-hidden="true"/>{sent ? 'Envio solicitado' : previews.length > 1 ? 'Enviar para ' + previews.filter(item => item.hasProduction).length + ' contatos' : 'Enviar pelo LeoFlow'}</Button>}
          <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(preview.text); toast.success('Relatório copiado.'); } catch { toast.error('Não foi possível copiar. Selecione o texto do relatório.'); } }}><Copy aria-hidden="true"/>Copiar relatório</Button>
          {previews.length === 1 && preview.hasProduction && !preview.id && <a className="report-manual-share" href={'https://wa.me/' + preview.phone.replace(/\D/g, '') + '?text=' + encodeURIComponent(preview.text)} target="_blank" rel="noreferrer">Abrir WhatsApp para conferir</a>}
          {preview.id && !sent && <p className="report-field-help">A prévia vale por 15 minutos. Confirme o conteúdo para enviar aos contatos selecionados.</p>}
          {sent && <p className="report-submitted"><CheckCircle2 aria-hidden="true"/>Envio solicitado. Acompanhe o resultado ao lado.</p>}
        </div>}
      </section>

      <aside className="reference-report-active report-whatsapp-sidebar" aria-label="Conexão e envios do WhatsApp">
        <section className="reference-surface report-whatsapp-history">
          <div className="report-panel-heading"><h3>Seus envios</h3><span className="report-count" aria-label={history.length + ' envios no histórico'}>{history.length}</span>{history.length > 3 && <Button variant="outline" size="sm" onClick={() => setAllHistory(value => !value)}>{allHistory ? 'Ver menos' : 'Ver todos'}</Button>}</div>
          {!history.length ? <div className="report-history-empty"><Clock3 aria-hidden="true"/><strong>Nenhum envio neste setor</strong><p>Depois de confirmar o relatório, acompanhe aqui o envio para cada contato.</p></div> : <ul className="report-delivery-list">{shownHistory.map(item => <li key={item.id}><span className="report-channel-tile" data-channel="whatsapp"><ReportChannelIcon channel="whatsapp"/></span><div className="report-delivery-info"><h4>{whatsappReportTypes.find(type => type.value === item.reportType)?.label || 'Relatório de produção'}</h4><p>{item.name}</p><small>Celular · final {item.phoneSuffix}</small><time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}</time><span className="report-delivery-state" data-state={item.state}>{whatsappDeliveryLabels[item.state] || item.state}</span></div></li>)}</ul>}
        </section>
        <section className="reference-surface report-connection-panel" data-connected={ready && !gateway.error}>
          <div className="report-connection-heading"><span className="report-connection-icon"><ReportChannelIcon channel="whatsapp"/></span><div><h3>Conexão do WhatsApp</h3><p role="status">{gateway.error ? 'Conexão temporariamente indisponível' : whatsappStateLabels[gateway.data?.state] || 'Consultando a conexão…'}{ready && gateway.data?.phoneSuffix ? ' · final ' + gateway.data.phoneSuffix : ''}</p></div><Button variant="ghost" size="icon" aria-label="Atualizar conexão" title="Atualizar conexão" disabled={busy || gateway.isFetching} onClick={() => gateway.refetch()}><RefreshCw aria-hidden="true"/></Button></div>
          <p className="report-connection-description">{ready ? 'Pronto para enviar pelo LeoFlow. Confira a prévia e confirme o envio.' : 'Conecte o número autorizado para enviar os relatórios pelo LeoFlow.'}</p>
          {gateway.data?.canConfigure && <div className="report-connection-actions">
            {!ready && <Button variant="outline" size="sm" disabled={busy || ['connecting', 'waiting_for_qr'].includes(gateway.data.state)} onClick={() => connection('connect')}>Conectar WhatsApp</Button>}
            <Button variant="outline" size="sm" disabled={busy || gateway.data.state === 'stopped'} onClick={() => connection('pause')}>Pausar conexão</Button>
          </div>}
          {qrImage && gateway.data?.canConfigure && <div className="report-pairing"><img src={qrImage} width="280" height="280" alt="QR Code para conectar o WhatsApp ao LeoFlow"/><p>No WhatsApp do número autorizado, abra Aparelhos conectados → Conectar um aparelho e escaneie este código.</p></div>}
        </section>
        <p className="report-delivery-help">“Enviado pelo serviço” indica que a conexão aceitou a mensagem. Confira no WhatsApp um envio a confirmar; ele não será repetido automaticamente.</p>
      </aside>
    </div>
    <WhatsAppContactDialog open={contactDialog} onOpenChange={setContactDialog} onSaved={contact => change(setRecipientId, 'contact:' + contact.id)}/>
  </>;
}
