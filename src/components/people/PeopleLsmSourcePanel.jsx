import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePeopleLsmSource, fetchPeopleLsmSource } from '@/hooks/usePeopleLsmSource';
import { PeoplePanel, PeopleTable, Notice } from './PeopleShared';
import { fmtNumber, civilDate } from './peoplePresentation';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import VisualIcon from '@/components/ui/VisualIcon';
import { CellLabel, ShiftLabel } from '@/components/daily/DailyTableElements';

export default function PeopleLsmSourcePanel({ enabled, filters, buildOriginUrl }) {
  const query = usePeopleLsmSource(enabled); const source = query.data;
  const [tab, setTab] = useState('capacity'); const [archive, setArchive] = useState(null);
  const [sheet, setSheet] = useState('Cadastro'); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  if (!enabled) return null;
  if (query.error) return <Notice warning title="Referências LSM indisponíveis" text="A consulta da origem falhou. Os registros nativos continuam separados."><Button onClick={() => query.refetch()} variant="outline">Tentar novamente</Button></Notice>;
  if (!source?.available) return null;
  const data = source.data;
  const sourceCell = name => getCanonicalCellKey(String(name || '').trim());
  const matches = row => (!filters.cells.length || filters.cells.some(id => sourceCell(getWorkspaceContext()?.cells?.find(c => c.id === id || c.name === id)?.name || id) === sourceCell(row.celula))) &&
    (!filters.shifts.length || filters.shifts.some(s => String(s).match(/[123]/)?.[0] === String(row.turno || row.turnopreferencial).match(/[123]/)?.[0]));
  const rows = (data[tab] || []).filter(r => !r.celula || matches(r)).map((r, i) => ({ ...r, id: i }));
  const loadArchive = async (download) => {
    setBusy(true); setError('');
    try {
      const fresh = await fetchPeopleLsmSource({ archive: true });
      if (!fresh.available || !Array.isArray(fresh.archive)) throw new Error('A origem não está disponível para este perfil.');
      if (download) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(fresh, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a'); a.href = url; a.download = `leoflow-lsm-base-completa-v${fresh.metadata.workbook_revision}.json`; a.click(); URL.revokeObjectURL(url);
      } else setArchive(fresh.archive);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const columns = {
    capacity: [['celula','Célula'],['turno','Turno'],['equipeminima','Equipe mínima'],['equipeideal','Equipe ideal'],['horasliquidasmes','Horas/mês'],['oee','OEE referência'],['produtividadepadraounidh','Produtividade'],['capacidademensalunid','Capacidade/mês'],['limitesimultaneoferias','Limite férias']],
    demand: [['ano','Ano'],['mes','Mês'],['celula','Célula'],['turno','Turno'],['previsaodemanda','Previsão'],['demandaconfirmada','Confirmada na origem'],['produzido','Produzido na premissa'],['fonte','Fonte']],
    qualifications: [['matricula','Matrícula'],['colaborador','Colaborador'],['celula','Célula'],['turno','Turno'],['habilitado','Habilitado na origem'],['nivel15','Nível'],['observacao','Observação']],
    scenarios: [['cenario','Cenário'],['ano','Ano'],['mes','Mês'],['celula','Célula'],['turno','Turno'],['decisao','Resultado na origem']],
    balances: [['corporate_id','Matrícula'],['current_balance','Saldo informado'],['projected_balance','Saldo projetado'],['overdue_days','Dias vencidos na origem'],['next_deadline','Prazo cadastrado']],
    motor: [['ano','Ano'],['mes','Mês'],['celula','Célula'],['turno','Turno'],['ativoshabilitados','Habilitados na premissa'],['operadoresdisponiveisposferias','Disponíveis pós-férias'],['capacidadeposferias','Capacidade estimada'],['gapcapacidade','Gap estimado'],['recomendacaofinal','Recomendação da origem']],
    routes: [['produto','Produto'],['operacao','Operação'],['celula','Célula'],['turnopreferencial','Turno'],['tempopadraominunid','Minutos/unidade'],['observacao','Premissa']],
    costs: [['celula','Célula'],['turno','Turno'],['customediorh','Custo de referência/h'],['adicionalhe','Adicional HE'],['fonte','Fonte']],
    parameters: [['parametro','Parâmetro'],['valor','Valor da origem'],['unidade','Unidade'],['observacao','Observação']],
  };
  const selectedSheet = archive?.find(s => s.name === sheet);
  return <PeoplePanel title="Base LSM completa e referências industriais" visualKind="source" description={`${source.metadata.sheet_count} abas preservadas · arquivo versão ${source.metadata.workbook_revision} · conferência registrada em ${new Date(source.confirmed_at).toLocaleDateString('pt-BR')}`}
    actions={<><Button variant="outline" disabled={busy} onClick={() => loadArchive(false)}><VisualIcon kind="source" className="size-6 rounded-[6px]" iconClassName="size-4" />Consultar {source.metadata.sheet_count} abas</Button><Button variant="outline" disabled={busy} onClick={() => loadArchive(true)}><Download className="size-4 mr-1" />Exportar base completa</Button></>}>
    <div className="p-4 space-y-3">
      <Notice title="Origem preservada; estimativas identificadas" text="Os fatos de férias foram reconciliados com os registros nativos. Equipes mínimas, horas mensais, produtividade, competências e demandas industriais são premissas do arquivo; não comprovam jornada diária, competência indispensável ou produção realizada no MES." />
      <div className="people-tabs" role="tablist" aria-label="Referências importadas">{[['capacity','Capacidade'],['demand','Demanda'],['motor','Previsão da origem'],['qualifications','Habilitações'],['scenarios','Cenários'],['routes','Roteiros'],['costs','Custos de referência'],['parameters','Parâmetros'],['balances','Saldos da origem']].map(([id,name]) => <button type="button" role="tab" aria-selected={tab===id} key={id} onClick={() => setTab(id)}><VisualIcon kind={id} name={name} className="size-6 rounded-[6px]" iconClassName="size-4" /><span>{name} ({data[id]?.length || 0})</span></button>)}</div>
      {tab === 'demand' && <p className="text-sm text-muted-foreground">A origem traz premissas mensais de 2027, inclusive a coluna “Produzido”. Elas permanecem identificadas como referências, sem substituir a realização do LeoFlow. {buildOriginUrl && <Link className="text-blue-600 underline" to={buildOriginUrl('/pessoas-capacidade', { from: '2027-01-01', to: '2027-12-31', window: '', detail: '' })}>Abrir o painel de 2027</Link>}</p>}
      {tab === 'balances' && <p className="text-sm text-muted-foreground">Valores declarados no arquivo de origem, preservados integralmente. O saldo legal nativo exige a conferência dos períodos e movimentos; possíveis duplicidades históricas da origem não são consumidas duas vezes.</p>}
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    </div>
    <PeopleTable rows={rows} columns={(columns[tab] || []).map(([key,label]) => ({ key: key.replace(' ',''), label,
      render: r => key === 'celula' && r[key] ? <CellLabel cell={r[key]} /> : (key === 'turno' || key === 'turnopreferencial') && r[key] ? <ShiftLabel shift={String(r[key]).match(/[123]/)?.[0] ? `${String(r[key]).match(/[123]/)[0]}º Turno` : String(r[key])} clock /> : key==='next_deadline' ? civilDate(r[key]) : typeof r[key.replace(' ','')]==='number' ? fmtNumber(r[key.replace(' ','')]) : String(r[key.replace(' ','')] ?? '').startsWith('=') ? 'Fórmula sem valor numérico em cache' : String(r[key.replace(' ','')] ?? 'Não informado') }))} empty="Nenhuma referência desta célula ou turno na origem." />
    {archive && <div className="p-4 border-t space-y-3"><label className="block text-sm font-medium" htmlFor="lsm-original-sheet">Aba original — conteúdo preservado, sem executar fórmulas ou scripts</label>
      <select id="lsm-original-sheet" className="people-field" value={sheet} onChange={e => setSheet(e.target.value)}>{archive.map(s => <option key={s.name}>{s.name}</option>)}</select>
      <p className="text-xs text-muted-foreground">Valores em cache do Excel; datas numéricas mantêm o formato original. Esta consulta integral é restrita ao RH.</p>
      <PeopleTable rows={(selectedSheet?.matrix || []).map((row,i) => ({ id:i, values:row }))} columns={Array.from({length:Math.min(12, Math.max(1,...(selectedSheet?.matrix || []).map(r=>r.length)))}, (_,i) => ({key:String(i),label:`Coluna ${i+1}`,render:r=>String(r.values[i] ?? '')}))} />
    </div>}
  </PeoplePanel>;
}
