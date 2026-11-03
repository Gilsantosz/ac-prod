import { UserRound, Factory, Monitor, CalendarDays, WifiOff, DatabaseBackup, ChevronDown } from 'lucide-react';

export default function ProductionContextCard({ user = {}, cellName = '', shift = '', date = '', hour = '', online = true, pendingCount = 0, onChangeOperator }) {
  const dateLabel = date ? new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR') : '—';
  return <section className="mes-production-context" aria-label="Contexto do apontamento">
    <div><span className="mes-context-icon"><UserRound/></span><span><small>Operador</small><strong>{user.name || user.email || 'Não identificado'}</strong></span>{onChangeOperator && <button type="button" className="mes-context-switch" onClick={onChangeOperator} title="Trocar operador" aria-label="Trocar operador"><ChevronDown/></button>}</div>
    {[[Factory,'Célula',cellName||'Selecione no formulário'],[Monitor,'Turno',shift||'Não selecionado'],[CalendarDays,'Data e hora',dateLabel+' · '+(hour||'—')]].map(([Icon,label,value])=><div key={label}><span className="mes-context-icon"><Icon/></span><span><small>{label}</small><strong>{value}</strong></span></div>)}
    {(!online || pendingCount>0) && <p className="mes-context-sync" role="status">{online?<DatabaseBackup/>:<WifiOff/>}{pendingCount>0?`${pendingCount} registro(s) aguardando sincronização`:'Sem conexão'}</p>}
  </section>;
}
