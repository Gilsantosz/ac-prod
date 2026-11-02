import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useDebouncedLogSearch } from '@/hooks/useDebouncedLogSearch';
import { readIntegrityLogsPage, INTEGRITY_LOG_PAGE_SIZE } from '@/lib/auditLogPageService';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileText, RefreshCw, Search, Calendar, Loader2, Info } from 'lucide-react';
import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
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
  const [selectedLog, setSelectedLog] = useState(null);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7); // Últimos 7 dias por padrão
    return localCalendarDate(d);
  });
  const [dateTo, setDateTo] = useState(() => localCalendarDate());
  const invalidPeriod = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const settledLot=useDebouncedLogSearch(lotSearch),settledPiece=useDebouncedLogSearch(pieceSearch);
  const {data:result,isPending:loadingLogs,isFetching,error,refetch}=useQuery({
    queryKey:['integrityLogsSearch',scope,settledLot,settledPiece,statusFilter,dateFrom,dateTo,page],
    queryFn:({signal})=>readIntegrityLogsPage({lot:settledLot,piece:settledPiece,status:statusFilter,dateFrom,dateTo,page,signal}),
    enabled:Boolean(sector?.id && user?.id && !invalidPeriod),retry:false,staleTime:15000,refetchOnWindowFocus:false,
  });
  const logs=result?.rows || [];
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
    <div className={embedded ? 'reference-page reference-integrity-logs space-y-4' : 'reference-page reference-integrity-logs p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-4'}>
      <PageHeader 
        title="Logs de Integridade e Rastreabilidade" 
        description="Leituras de coleta, validações, bloqueios e liberações de peças, com filtros e paginação."
        icon={FileText} 
      />

      <p className="admin-note"><Info className="h-4 w-4 shrink-0" />Leituras e validações por peça. Para importações e conciliações por CSV, <Link aria-label="Consultar histórico dos lotes" className="font-semibold text-primary underline" to="/consulta-pedidos">consulte o histórico do lote</Link>.</p>
      {/* Painel de Filtros Avançados */}
      <Card className="reference-surface p-4 border-border/60 space-y-4 bg-card">
        <div className="integrity-filter-grid">
          <div className="space-y-1">
            <Label className="text-xs font-bold text-muted-foreground uppercase">Código do Lote</Label>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4.5 w-4.5 text-muted-foreground" />
              <Input 
                value={lotSearch}
                onChange={(e) => {setLotSearch(e.target.value);setPage(0);}}
                aria-label="Código do lote nos logs"
                placeholder="Ex: LOT-001" 
                className="pl-9 h-10 rounded-xl"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-muted-foreground uppercase">Código da Peça</Label>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4.5 w-4.5 text-muted-foreground" />
              <Input 
                value={pieceSearch}
                onChange={(e) => {setPieceSearch(e.target.value);setPage(0);}}
                aria-label="Código da peça nos logs"
                placeholder="Ex: PC-..." 
                className="pl-9 h-10 rounded-xl"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-muted-foreground uppercase">Validação</Label>
            <select
              aria-label="Validação das leituras"
              value={statusFilter}
              onChange={(e) => {setStatusFilter(e.target.value);setPage(0);}}
              className="w-full h-10 rounded-xl border border-input bg-background px-3 text-sm font-medium"
            >
              <option value="all">Todos os resultados</option>
              <option value="approved">Aprovados</option>
              <option value="blocked">Bloqueados / Erro</option>
              <option value="duplicated">Duplicados / Atenção</option>
              <option value="rejected">Reprovados</option>
              <option value="not_found">Não localizados</option>
            </select>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-muted-foreground uppercase">Data Inicial</Label>
            <div className="relative">
              <Calendar className="absolute left-3 top-2.5 h-4.5 w-4.5 text-muted-foreground" />
              <Input 
                type="date"
                aria-label="Data inicial das leituras"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => {setDateFrom(e.target.value);setPage(0);}}
                className="pl-9 h-10 rounded-xl"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-muted-foreground uppercase">Data Final</Label>
            <div className="relative">
              <Calendar className="absolute left-3 top-2.5 h-4.5 w-4.5 text-muted-foreground" />
              <Input 
                type="date"
                aria-label="Data final das leituras"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => {setDateTo(e.target.value);setPage(0);}}
                className="pl-9 h-10 rounded-xl"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2"><Button disabled={isFetching || invalidPeriod} onClick={() => refetch()} className="h-10 gap-2"><RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Atualizar</Button><ExportReportMenu disabled={isFetching || Boolean(error) || invalidPeriod} getReport={loadIntegrityReport} formats={['xlsx', 'csv']} className="h-10 rounded-xl text-xs" /></div>
        </div>
        <Button variant="ghost" size="sm" onClick={clearFilters}>Limpar filtros</Button>
      </Card>

      {invalidPeriod && <p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à data inicial.</p>}
      {error && <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm"><p>{error.message}</p><Button variant="outline" size="sm" onClick={()=>refetch()}>Tentar carregar leituras novamente</Button></div>}
      {isFetching && !loadingLogs && <p role="status" className="text-xs text-muted-foreground">Atualizando leituras…</p>}
      {/* Tabela de Logs */}
      <Card className="reference-surface p-0 border-border/60 space-y-4 bg-card overflow-hidden">
        {loadingLogs && !invalidPeriod ? (
          <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
        ) : error || invalidPeriod ? null : logs.length === 0 ? (
          <div className="space-y-3 py-12 text-center"><p className="text-sm text-muted-foreground">Nenhuma leitura de coleta encontrada com esses filtros.</p><Button variant="outline" onClick={clearFilters}>Ver últimos registros disponíveis</Button></div>
        ) : (
          <div className="admin-table-scroll border border-border/40 rounded-xl">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Data/Hora</TableHead>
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
                {logs.map((log) => {
                  const presentation = integrityLogPresentation(log);
                  return (
                    <TableRow key={log.id}>
                      <TableCell className="text-xs font-semibold">{new Date(log.processed_at || log.created_at).toLocaleString('pt-BR')}</TableCell>
                      <TableCell className="text-xs font-bold text-foreground">{log.lot_code || 'LOTE-N/A'}</TableCell>
                      <TableCell className="font-mono text-xs font-bold">{log.piece_code || log.raw_value}</TableCell>
                      <TableCell className="text-xs font-medium">{log.cell_name}</TableCell>
                      <TableCell className="text-xs">{log.operator_name || 'Operador'}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{log.shift}</TableCell>
                      <TableCell className="text-xs">{readerLabel(log.reader_type)}</TableCell>
                      <TableCell className="text-xs">
                        <span className="admin-status admin-validation" data-tone={presentation.tone}>{presentation.label}</span>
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
        <div className="admin-pagination border-t"><p className="text-xs text-muted-foreground">{logs.length?`Exibindo ${page*INTEGRITY_LOG_PAGE_SIZE+1}–${page*INTEGRITY_LOG_PAGE_SIZE+logs.length}`:'Nenhum registro nesta página'}</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page===0 || isFetching || invalidPeriod} onClick={()=>setPage(p=>p-1)}>Leituras anteriores</Button><span aria-current="page" aria-label={`Página ${page+1}`}>{page+1}</span><Button variant="outline" size="sm" disabled={!result?.hasMore || isFetching || Boolean(error) || invalidPeriod} onClick={()=>setPage(p=>p+1)}>Próximas leituras</Button></div></div>
      </Card>
      <Dialog open={Boolean(selectedLog)} onOpenChange={open => !open && setSelectedLog(null)}><DialogContent className="max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>Detalhes da leitura</DialogTitle><DialogDescription>Registro de integridade e rastreabilidade da peça.</DialogDescription></DialogHeader>{selectedLog && <div className="space-y-4"><span className="admin-status admin-validation" data-tone={integrityLogPresentation(selectedLog).tone}>{integrityLogPresentation(selectedLog).label}</span><dl className="grid grid-cols-2 gap-4 text-sm">{[['Peça',selectedLog.piece_code || selectedLog.raw_value],['Lote',selectedLog.lot_code],['Célula',selectedLog.cell_name],['Operador',selectedLog.operator_name],['Turno',selectedLog.shift],['Ação',readerLabel(selectedLog.reader_type)]].map(([label,value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words font-semibold">{value || 'Não informado'}</dd></div>)}</dl><p className="rounded-xl bg-muted/50 p-4 text-sm">{integrityLogPresentation(selectedLog).message}</p><p className="break-all text-[11px] text-muted-foreground">ID: {selectedLog.id}</p></div>}</DialogContent></Dialog>
    </div>
  );
}
