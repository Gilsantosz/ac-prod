import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useDebouncedLogSearch } from '@/hooks/useDebouncedLogSearch';
import { readIntegrityLogsPage, INTEGRITY_LOG_PAGE_SIZE } from '@/lib/auditLogPageService';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileText, RefreshCw, Search, Loader2, ChevronRight, ArrowUpDown, CheckCircle2, XCircle, AlertCircle, Circle } from 'lucide-react';
import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
import '@/styles/records-reference.css';
import RecordDateInput from '@/components/records/RecordDateInput';
import { RecordsPager, LOG_VIEW_SIZE, batchForLogPage, logPageSlice, formatRecordDate } from '@/components/records/RecordsPager';
import { integrityLogPresentation, readerLabel, localCalendarDate } from '@/lib/auditLogPresentation';
import { useAuth } from '@/lib/AuthContext';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { fetchIntegrityAuditReportRows } from '@/lib/reports/auditReportData';
import { createIntegrityAuditReportDefinition } from '@/lib/reports/auditReportDefinitions';

export default function IntegrityLogs({ embedded = false }) {
  const { user } = useAuth();
  const {context:sector}=useSectorWorkspace();
  const scope=`${sector?.id}:${sector?.generation}:${user?.id}:${user?.permission_version}`;
  const [page,setPage]=useState(0);
  const [lotSearch, setLotSearch] = useState('');
  const [pieceSearch, setPieceSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selection, setSelection] = useState(null);
  const selectedLog = selection?.scope === scope ? selection.record : null;
  const setSelectedLog = record => setSelection(record ? {scope,record} : null);
  const [ascending, setAscending] = useState(false);
  const batch = batchForLogPage(page, INTEGRITY_LOG_PAGE_SIZE);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7); // Últimos 7 dias por padrão
    return localCalendarDate(d);
  });
  const [dateTo, setDateTo] = useState(() => localCalendarDate());
  const invalidPeriod = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const settledLot=useDebouncedLogSearch(lotSearch),settledPiece=useDebouncedLogSearch(pieceSearch);
  const {data:result,isPending:loadingLogs,isFetching,error,refetch}=useQuery({
    queryKey:['integrityLogsSearch',scope,settledLot,settledPiece,statusFilter,dateFrom,dateTo,ascending,batch],
    queryFn:({signal})=>readIntegrityLogsPage({lot:settledLot,piece:settledPiece,status:statusFilter,dateFrom,dateTo,page:batch,ascending,signal}),
    enabled:Boolean(sector?.id && user?.id && !invalidPeriod),retry:false,staleTime:15000,refetchOnWindowFocus:false,
  });
  const {rows:logs,total,knownPages}=logPageSlice(result,page,INTEGRITY_LOG_PAGE_SIZE);
  const clearFilters=()=>{setLotSearch('');setPieceSearch('');setStatusFilter('all');setDateFrom('');setDateTo('');setPage(0);};

  const loadIntegrityReport = async () => {
    const result = await fetchIntegrityAuditReportRows({
      lot: lotSearch,
      piece: pieceSearch,
      status: statusFilter,
      dateFrom,
      dateTo,
    });
    return createIntegrityAuditReportDefinition({
      ...result,
      filters: { lot: lotSearch, piece: pieceSearch, status: statusFilter, dateFrom, dateTo },
      generatedBy: user?.name || user?.email || '',
    });
  };

  return (
    <div className={`records-screen reference-page reference-integrity-logs ${embedded ? 'records-embedded' : ''}`}>
      <div className="records-integrity-heading">
        <nav className="records-breadcrumb" aria-label="Caminho da página"><Link to="/configuracoes">Configurações</Link><ChevronRight/><span>Logs de Integridade e Rastreabilidade</span></nav>
        <PageHeader title="Logs de Integridade e Rastreabilidade" description="Consulte os registros de integridade da produção, com rastreabilidade por lote e peça."/>
      </div>
      <section className="records-filters records-integrity-filters" aria-label="Filtros de integridade">
        <label>Código do Lote<span className="records-search records-search-end"><input aria-label="Código do lote nos logs" value={lotSearch} placeholder="Ex.: LT-2026-001" onChange={e=>{setLotSearch(e.target.value);setPage(0);}}/><Search/></span></label>
        <label>Código da Peça<span className="records-search records-search-end"><input aria-label="Código da peça nos logs" value={pieceSearch} placeholder="Ex.: PC-0456" onChange={e=>{setPieceSearch(e.target.value);setPage(0);}}/><Search/></span></label>
        <label>Validação<select aria-label="Validação das leituras" value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPage(0);}}><option value="all">Todas</option>{[['approved','Aprovados'],['blocked','Bloqueados'],['duplicated','Duplicados'],['rejected','Reprovados'],['not_found','Não localizados']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label>Data inicial<RecordDateInput label="Data inicial das leituras" value={dateFrom} max={dateTo || undefined} onChange={value=>{setDateFrom(value);setPage(0);}}/></label>
        <label>Data final<RecordDateInput label="Data final das leituras" value={dateTo} min={dateFrom || undefined} onChange={value=>{setDateTo(value);setPage(0);}}/></label>
        <Button disabled={isFetching || invalidPeriod} onClick={()=>refetch()}><RefreshCw className={`size-4 ${isFetching ? 'animate-spin' : ''}`}/>Atualizar</Button>
        <ExportReportMenu disabled={isFetching || Boolean(error) || invalidPeriod} getReport={loadIntegrityReport} formats={['xlsx','csv']} className="records-export"/>
      </section>
      {invalidPeriod && <p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à data inicial.</p>}
      {error && <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm"><p>{error.message}</p><Button variant="outline" size="sm" onClick={()=>refetch()}>Tentar carregar leituras novamente</Button></div>}
      {isFetching && !loadingLogs && <p role="status" className="text-xs text-muted-foreground">Atualizando leituras…</p>}
      {/* Tabela de Logs */}
      <div className="records-table-card">
        {loadingLogs && !invalidPeriod ? (
          <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
        ) : error || invalidPeriod ? null : (
          <div className="admin-table-scroll">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead aria-sort={ascending ? 'ascending' : 'descending'}><button type="button" className="records-sort" aria-label={ascending ? 'Ordenar pelas leituras mais recentes' : 'Ordenar pelas leituras mais antigas'} onClick={()=>{setAscending(!ascending);setPage(0);}}>Data/Hora<ArrowUpDown/></button></TableHead>
                  <TableHead className="text-xs">Lote</TableHead>
                  <TableHead className="text-xs">Peça</TableHead>
                  <TableHead className="text-xs">Célula</TableHead>
                  <TableHead className="text-xs">Operador</TableHead>
                  <TableHead className="text-xs">Turno</TableHead>
                  <TableHead className="text-xs">Ação</TableHead>
                  <TableHead className="text-xs">Validação</TableHead>
                  <TableHead className="text-xs">Log de Detalhes</TableHead>
                  <TableHead className="w-12"><span className="sr-only">Ver registro</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.length === 0 && <TableRow><TableCell colSpan={10}><div className="records-empty" role="status"><FileText aria-hidden="true"/><p>Nenhuma leitura de coleta encontrada com esses filtros.</p><Button variant="outline" onClick={clearFilters}>Ver últimos registros disponíveis</Button></div></TableCell></TableRow>}
                {logs.map((log) => {
                  const presentation = integrityLogPresentation(log);
                  const ResultIcon = ({success:CheckCircle2,danger:XCircle,warning:AlertCircle})[presentation.tone] || Circle;
                  return (
                    <TableRow key={log.id}>
                      <TableCell className="text-xs font-semibold"><time dateTime={log.created_at || log.processed_at}>{formatRecordDate(log.created_at || log.processed_at)}</time></TableCell>
                      <TableCell className="text-xs font-bold text-foreground">{log.lot_code || '—'}</TableCell>
                      <TableCell className="font-mono text-xs font-bold">{log.piece_code || log.raw_value}</TableCell>
                      <TableCell className="text-xs font-medium">{log.cell_name}</TableCell>
                      <TableCell className="text-xs">{log.operator_name || '—'}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{log.shift}</TableCell>
                      <TableCell className="text-xs">{readerLabel(log.reader_type)}</TableCell>
                      <TableCell className="text-xs">
                        <span className="admin-status admin-validation" data-tone={presentation.tone}><ResultIcon/>{presentation.label}</span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-xs truncate" title={presentation.message}>
                        {presentation.message}
                      </TableCell>
                      <TableCell><button type="button" className="admin-log-details-button" aria-label={`Detalhes da leitura ${log.piece_code || log.raw_value || log.id}`} onClick={() => setSelectedLog(log)}><FileText className="h-4 w-4" /></button></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      <RecordsPager page={page} pageSize={LOG_VIEW_SIZE} length={logs.length} knownPages={knownPages} total={total} prev="Leituras anteriores" next="Próximas leituras" textArrows disabled={invalidPeriod || Boolean(error) || isFetching} onPage={page=>{setPage(page);setSelectedLog(null);}}/>
      <div className="records-secondary"><Link aria-label="Consultar histórico dos lotes" to="/consulta-pedidos">Histórico de importações por lote</Link>{(lotSearch || pieceSearch || dateFrom || dateTo || statusFilter!=='all') && <button type="button" onClick={clearFilters}>Limpar filtros</button>}</div>
      <Dialog open={Boolean(selectedLog)} onOpenChange={open => !open && setSelectedLog(null)}><DialogContent className="max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>Detalhes da leitura</DialogTitle><DialogDescription>Registro de integridade e rastreabilidade da peça.</DialogDescription></DialogHeader>{selectedLog && <div className="space-y-4"><span className="admin-status admin-validation" data-tone={integrityLogPresentation(selectedLog).tone}>{integrityLogPresentation(selectedLog).label}</span><dl className="grid grid-cols-2 gap-4 text-sm">{[['Peça',selectedLog.piece_code || selectedLog.raw_value],['Lote',selectedLog.lot_code],['Célula',selectedLog.cell_name],['Operador',selectedLog.operator_name],['Turno',selectedLog.shift],['Ação',readerLabel(selectedLog.reader_type)]].map(([label,value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words font-semibold">{value || 'Não informado'}</dd></div>)}</dl><p className="rounded-xl bg-muted/50 p-4 text-sm">{integrityLogPresentation(selectedLog).message}</p><p className="break-all text-[11px] text-muted-foreground">ID: {selectedLog.id}</p></div>}</DialogContent></Dialog>
    </div>
  );
}
