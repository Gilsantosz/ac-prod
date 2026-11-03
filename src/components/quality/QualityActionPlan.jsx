import { useState } from 'react';
import { CalendarDays, CheckCircle2, ClipboardList, ExternalLink, History, Paperclip, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';

const STATUS = {
  pending: ['Pendente', 'muted'], in_progress: ['Em andamento', 'blue'],
  completed: ['Concluída', 'green'], verified: ['Verificada', 'green'], cancelled: ['Cancelada', 'red'],
};
const TYPE = { corrective: 'Corretiva', preventive: 'Preventiva', containment: 'Contenção' };
const date = value => value ? new Date(value).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : 'Sem prazo';
const evidenceUrl = value => {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : null; } catch { return null; }
};

export default function QualityActionPlan({ nc, editable, onEdit, onAdd }) {
  const [tab, setTab] = useState('plan');
  const actions = nc.actions || [];
  const evidence = actions.filter(action => action.evidence_url || action.result_notes);
  const milestones = [
    { label: 'Não conformidade registrada', at: nc.detected_at || nc.created_at },
    ...actions.map(action => ({ label: `Ação ${TYPE[action.action_type]?.toLocaleLowerCase('pt-BR') || ''} criada: ${action.what}`, at: action.created_at })),
    ...(nc.closed_at ? [{ label: 'Não conformidade encerrada', at: nc.closed_at }] : []),
  ].filter(item => item.at).sort((a,b) => a.at.localeCompare(b.at));
  return <section className="quality-action-plan" aria-label={`Plano de ação de ${nc.nc_code}`}>
    <div className="quality-action-tabs" role="group" aria-label="Detalhes da não conformidade">
      <button type="button" aria-pressed={tab === 'plan'} onClick={() => setTab('plan')}><ClipboardList />Plano de Ação (5W2H)</button>
      <button type="button" aria-pressed={tab === 'evidence'} onClick={() => setTab('evidence')}><Paperclip />Evidências ({evidence.length})</button>
      <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}><History />Histórico ({milestones.length})</button>
      {editable && onAdd && <Button type="button" variant="outline" size="sm" className="quality-action-add" aria-label="Nova Ação 5W2H" onClick={onAdd}><Plus />Adicionar ação</Button>}
    </div>
    {tab === 'plan' && (!actions.length ? <p className="quality-empty">Nenhum plano de ação registrado. {editable && 'Use Nova Ação 5W2H para atribuir uma ação, responsável e prazo.'}</p> :
      <div className="quality-table-scroll" role="region" tabIndex={0} aria-label="Campos e acompanhamento do plano 5W2H"><table className="quality-actions-table"><thead><tr>{['O que (What)', 'Por que (Why)', 'Como (How)', 'Quem (Who)', 'Quando (When)', 'Onde (Where)', 'Quanto (How much)', 'Status', ''].map((label, index) => <th key={index}>{label}</th>)}</tr></thead><tbody>
        {actions.map(action => {
          const status = STATUS[action.status] || [action.status || 'Pendente', 'muted'];
          return <tr key={action.id}><td><strong>{action.what}</strong><small>{TYPE[action.action_type] || action.action_type}</small></td><td>{action.why || '—'}</td><td>{action.how || '—'}</td><td>{action.who_owner_name || '—'}</td><td><span className="quality-action-date"><CalendarDays />{date(action.when_deadline)}</span></td><td>{action.where_location || '—'}</td><td>{action.how_much == null ? '—' : Number(action.how_much).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td><td><span className="quality-pill" data-tone={status[1]}><CheckCircle2 />{status[0]}</span>{action.efficacy_verified && <small>Eficácia verificada</small>}</td><td>{editable && <Button type="button" variant="ghost" size="icon" aria-label={`Atualizar ação: ${action.what}`} onClick={() => onEdit(action)}><Pencil /></Button>}</td></tr>;
        })}
      </tbody></table></div>)}
    {tab === 'plan' && actions.length > 0 && <p className="quality-plan-scroll-hint">Deslize a tabela para consultar os sete campos do plano.</p>}
    {tab === 'evidence' && <div className="quality-action-evidence">{!evidence.length ? <p>Nenhuma evidência vinculada às ações desta NC.</p> : evidence.map(action => {
      const url = evidenceUrl(action.evidence_url);
      return <article key={action.id}><h4>{action.what}</h4>{action.result_notes && <p>{action.result_notes}</p>}{url && <a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink />Abrir evidência</a>}{action.efficacy_verified && <span className="quality-pill" data-tone="green"><CheckCircle2 />Eficácia verificada</span>}</article>;
    })}</div>}
    {tab === 'history' && <div className="quality-nc-history"><p>Marcos de abertura, criação das ações e encerramento disponíveis no cadastro.</p><ol>{milestones.map((milestone,index) => <li key={index}><time dateTime={milestone.at}>{new Date(milestone.at).toLocaleString('pt-BR')}</time><span>{milestone.label}</span></li>)}</ol></div>}
  </section>;
}

