import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ClipboardCheck, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getNonconformities } from '@/lib/qualityService';

const n = value => Number(value).toLocaleString('pt-BR');
const civil = value => String(value || '').slice(0, 10).split('-').reverse().join('/');
const STATUS = { pending: 'Pendente', in_progress: 'Em andamento', completed: 'Concluída', verified: 'Verificada', cancelled: 'Cancelada' };
export function QualityInspections({ rows = [], loading, error }) {
  return <section className="quality-reference-ledger"><header><ClipboardCheck /><div><h2>Inspeções por dia</h2><p>Quantidades usadas nas cartas de controle, a partir das leituras da produção.</p></div></header>
    {loading || error ? <p role="status">{loading ? 'Consultando as leituras…' : 'Não foi possível consultar as inspeções deste período.'}</p> :
      <div className="quality-table-scroll"><table><thead><tr>{['Data', 'Total inspecionado', 'Aprovado', 'Rejeitado', 'Proporção rejeitada'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{[...rows].reverse().map(row => <tr key={row.date}><th scope="row">{civil(row.date)}</th><td>{n(row.sampleSize)}</td><td>{n(row.sampleSize - row.rejected)}</td><td>{n(row.rejected)}</td><td>{row.p == null ? 'Sem amostra' : (row.p * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%'}</td></tr>)}</tbody></table>{!rows.length && <p className="quality-empty">Nenhuma leitura no período selecionado.</p>}</div>}
  </section>;
}

export function QualityActionRegister({ dateFrom, dateTo, cellName, scopeKey, enabled, onOpen }) {
  const [page, setPage] = useState(0);
  const limit = 25;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['quality-action-register', ...scopeKey, dateFrom, dateTo, cellName, page],
    queryFn: () => getNonconformities({ dateFrom, dateTo, cellName, limit, offset: page * limit }),
    enabled, staleTime: 10_000, retry: 1,
  });
  const rows = (data?.nonconformities || []).flatMap(nc => (nc.actions || []).map(action => ({ nc, action })));
  const count = data?.count || 0;
  return <section className="quality-reference-ledger"><header><ListChecks /><div><h2>Ações dos planos 5W2H</h2><p>Ações vinculadas às não conformidades abertas no recorte de datas e células.</p></div></header>
    {isLoading ? <p role="status">Consultando os planos de ação…</p> : isError ? <p role="alert">Não foi possível consultar as ações. <Button variant="outline" size="sm" onClick={() => refetch()}>Tentar novamente</Button></p> :
    <><div className="quality-table-scroll"><table><thead><tr>{['Código NC', 'O que será feito', 'Responsável', 'Prazo', 'Situação', 'Plano'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{rows.map(({ nc, action }) => <tr key={action.id}><th scope="row">{nc.nc_code}</th><td>{action.what || '—'}</td><td>{action.who_owner_name || '—'}</td><td>{action.when_deadline ? civil(action.when_deadline) : 'Sem prazo'}</td><td>{STATUS[action.status] || action.status || '—'}</td><td><Button size="sm" variant="outline" onClick={() => onOpen(nc)}>Abrir plano</Button></td></tr>)}</tbody></table></div>
    {!rows.length && <p className="quality-empty"><CalendarDays />Nenhuma ação registrada nas não conformidades desta página.</p>}
    <nav className="quality-pagination" aria-label="Páginas de não conformidades com seus planos"><p>{count ? (page * limit + 1) + '–' + Math.min(count, (page + 1) * limit) + ' de ' + n(count) + ' NCs consultadas' : 'Nenhuma NC no recorte'}</p><div><Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button><Button variant="outline" size="sm" disabled={(page + 1) * limit >= count} onClick={() => setPage(page + 1)}>Próxima</Button></div></nav></>}
  </section>;
}
