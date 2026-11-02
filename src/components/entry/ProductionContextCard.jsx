import { User, Layers, Clock, Calendar, WifiOff, DatabaseBackup } from 'lucide-react';

export default function ProductionContextCard({ user = {}, cellName = '', shift = '', date = '', online = true, pendingCount = 0 }) {
  const dateLabel = date ? new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR') : '—';
  return <section className="mes-production-context" aria-label="Contexto do apontamento">
    <div><span className="mes-context-icon"><User /></span><span><small>Operador</small><strong>{user.name || user.email || 'Não identificado'}</strong></span></div>
    <div><span className="mes-context-icon"><Layers /></span><span><small>Célula</small><strong>{cellName || 'Selecione no formulário'}</strong></span></div>
    <div><span className="mes-context-icon"><Clock /></span><span><small>Turno</small><strong>{shift || 'Não selecionado'}</strong></span></div>
    <div><span className="mes-context-icon"><Calendar /></span><span><small>Data do apontamento</small><strong>{dateLabel}</strong></span></div>
    {(!online || pendingCount > 0) && <p className="mes-context-sync" role="status">{online ? <DatabaseBackup /> : <WifiOff />}{pendingCount > 0 ? `${pendingCount} registro(s) aguardando sincronização` : 'Sem conexão'}</p>}
  </section>;
}
