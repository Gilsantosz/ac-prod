import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useDebouncedLogSearch } from '@/hooks/useDebouncedLogSearch';
import { readIntegrityLogsPage, INTEGRITY_LOG_PAGE_SIZE } from '@/lib/auditLogPageService';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileText, RefreshCw, Search, Calendar, SlidersHorizontal, Loader2 } from 'lucide-react';
import '@/styles/settings-quality.css';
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
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7); // Últimos 7 dias por padrão
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));

  const settledLot=useDebouncedLogSearch(lotSearch),settledPiece=useDebouncedLogSearch(pieceSearch);
  const {data:result,isPending:loadingLogs,isFetching,error,refetch}=useQuery({
    queryKey:['integrityLogsSearch',scope,settledLot,settledPiece,statusFilter,dateFrom,dateTo,page],
    queryFn:({signal})=>readIntegrityLogsPage({lot:settledLot,piece:settledPiece,status:statusFilter,dateFrom,dateTo,page,signal}),
    enabled:Boolean(sector?.id && user?.id),retry:false,staleTime:15000,refetchOnWindowFocus:false,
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

      <p className="rounded-xl border p-3 text-sm text-muted-foreground">Esta tela registra leituras de coleta. As importações e conciliações por CSV têm histórico no próprio lote. <Link className="font-semibold text-primary underline" to="/consulta-pedidos">Consultar histórico dos lotes</Link></p>
      {/* Painel de Filtros Avançados */}
      <Card className="reference-surface p-4 border-border/60 space-y-4 bg-card">
        <div className="flex items-center gap-2 text-sm font-bold text-foreground pb-2 border-b border-border/40">
          <SlidersHorizontal className="w-4 h-4 text-primary" />
          Filtros de Auditoria
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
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
                onChange={(e) => {setDateTo(e.target.value);setPage(0);}}
                className="pl-9 h-10 rounded-xl"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-border/40"><Button variant="ghost" size="sm" onClick={clearFilters}>Limpar filtros</Button>
          <ExportReportMenu disabled={isFetching || Boolean(error)} getReport={loadIntegrityReport} formats={['xlsx', 'csv']} className="h-9 rounded-xl text-xs font-medium border-border/60" />
          <Button disabled={isFetching} onClick={() => refetch()} variant="outline" size="sm" className="h-9 rounded-xl gap-1.5 font-medium border-border/60">
            <RefreshCw className="w-4 h-4" /> Recarregar Logs
          </Button>
        </div>
      </Card>

      {error && <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm"><p>{error.message}</p><Button variant="outline" size="sm" onClick={()=>refetch()}>Tentar carregar leituras novamente</Button></div>}
      {isFetching && !loadingLogs && <p role="status" className="text-xs text-muted-foreground">Atualizando leituras…</p>}
      {/* Tabela de Logs */}
      <Card className="reference-surface p-0 border-border/60 space-y-4 bg-card overflow-hidden">
        {loadingLogs ? (
          <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
        ) : error ? null : logs.length === 0 ? (
          <div className="space-y-3 py-12 text-center"><p className="text-sm text-muted-foreground">Nenhuma leitura de coleta encontrada com esses filtros.</p><Button variant="outline" onClick={clearFilters}>Ver últimos registros disponíveis</Button></div>
        ) : (
          <div className="border border-border/40 rounded-xl overflow-hidden">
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
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => {
                  const isError = log.result_status === 'blocked' || log.status === 'ignored';
                  const isWarning = log.result_status === 'duplicated';
                  return (
                    <TableRow key={log.id}>
                      <TableCell className="text-xs font-semibold">{new Date(log.processed_at || log.created_at).toLocaleString('pt-BR')}</TableCell>
                      <TableCell className="text-xs font-bold text-foreground">{log.lot_code || 'LOTE-N/A'}</TableCell>
                      <TableCell className="font-mono text-xs font-bold">{log.piece_code || log.raw_value}</TableCell>
                      <TableCell className="text-xs font-medium">{log.cell_name}</TableCell>
                      <TableCell className="text-xs">{log.operator_name || 'Operador'}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{log.shift}</TableCell>
                      <TableCell className="text-xs capitalize">{log.reader_type}</TableCell>
                      <TableCell className="text-xs">
                        <Badge 
                          variant={isError ? "destructive" : isWarning ? "outline" : "secondary"} 
                          className={`text-[10px] py-0 ${isWarning ? 'border-amber-500/20 text-amber-600 bg-amber-500/5' : ''}`}
                        >
                          {log.result_status || log.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-sm truncate" title={log.error_message || 'OK'}>
                        {log.error_message || 'Sucesso'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"><p className="text-xs text-muted-foreground">{logs.length?`Exibindo ${page*INTEGRITY_LOG_PAGE_SIZE+1}–${page*INTEGRITY_LOG_PAGE_SIZE+logs.length}`:'Nenhum registro nesta página'}</p><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page===0 || isFetching} onClick={()=>setPage(p=>p-1)}>Leituras anteriores</Button><Button variant="outline" size="sm" disabled={!result?.hasMore || isFetching || Boolean(error)} onClick={()=>setPage(p=>p+1)}>Próximas leituras</Button></div></div>
      </Card>
    </div>
  );
}
