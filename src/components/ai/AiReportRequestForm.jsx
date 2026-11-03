import { useEffect, useId, useState } from 'react';
import { ChevronDown, FileBarChart, Loader2, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { REPORT_TYPES } from '@/lib/ai/aiReportService';

const localDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const sevenDaysAgo = () => { const date = new Date(); date.setDate(date.getDate() - 6); return localDate(date); };
const advancedFields = [['stage', 'Etapa'], ['lotsText', 'Lotes'], ['order', 'Pedido'], ['loadNumber', 'Carga'], ['product', 'Produto'], ['client', 'Cliente'], ['customerLegalName', 'Razão social'], ['route', 'Roteiro'], ['finalizationDate', 'Finalização'], ['palletNumber', 'Pallet']];
const presenceFilters = [['onlyWithScrap', 'Refugo'], ['onlyWithDowntime', 'Parada'], ['onlyWithOccurrence', 'Ocorrência']];
const reportOptions = [['includeCharts', 'Gráficos'], ['includeRecommendations', 'Recomendações'], ['includeOccurrences', 'Ocorrências'], ['includeLots', 'Lotes']];
const fieldClass = 'space-y-1.5 min-w-0';
const dateLabel = value => value ? value.split('-').reverse().join('/') : '—';

export default function AiReportRequestForm({ metadata = {}, loading, onGenerate, initialFilters, fromPreview = false }) {
  const prefix = useId();
  const [reportType, setReportType] = useState('production_summary');
  const [format, setFormat] = useState('pdf');
  const [title, setTitle] = useState('');
  const [advanced, setAdvanced] = useState(true);
  const [filters, setFilters] = useState(() => ({ startDate: sevenDaysAgo(), endDate: localDate(new Date()), cells: [], shifts: [], operator: '',
    stage: '', lotsText: '', order: '', loadNumber: '', product: '', client: '', customerLegalName: '', route: '', finalizationDate: '', palletNumber: '', status: '', approvalStatus: '', onlyWithScrap: false, onlyWithDowntime: false, onlyWithOccurrence: false, ...initialFilters }));
  const [options, setOptions] = useState({ includeCharts: true, includeRecommendations: true, includeOccurrences: true, includeLots: true });
  const reportLabel = REPORT_TYPES.find(item => item.value === reportType)?.label || 'Relatório Industrial';
  const invalidPreview = fromPreview && (!filters.cells.length || Date.parse(filters.endDate) - Date.parse(filters.startDate) > 89 * 86400000);
  const invalidPeriod = !filters.startDate || !filters.endDate || filters.startDate > filters.endDate || invalidPreview;
  const update = (key, value) => setFilters(current => ({ ...current, [key]: value }));
  const toggleArray = (key, value) => setFilters(current => ({ ...current, [key]: current[key].includes(value) ? current[key].filter(item => item !== value) : [...current[key], value] }));
  useEffect(() => { setTitle(current => !current || REPORT_TYPES.some(item => item.label === current) ? reportLabel : current); }, [reportLabel]);
  const submit = event => {
    event.preventDefault(); if (invalidPeriod || loading) return;
    onGenerate({ reportType, format, title, filters: { ...filters, lots: [...new Set(filters.lotsText.split(',').map(item => item.trim()).filter(Boolean))] }, options });
  };

  return <form onSubmit={submit} className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_280px]" aria-label="Solicitar relatório operacional">
    <div className="min-w-0 space-y-4">
      {fromPreview && <p className="ai-operational-warning" role="note">Nova geração a partir da prévia: o relatório consultará novamente o período e as células indicadas. Serão incluídos apenas os lotes vinculados à atividade desse recorte.{invalidPreview && ' Selecione ao menos uma célula e um período de até 90 dias.'}</p>}
      <section className="rounded-xl border bg-card p-4 space-y-4">
        <header><h2 className="flex items-center gap-2 text-base font-bold"><FileBarChart className="h-5 w-5 text-blue-500" />Escopo do relatório</h2><p className="mt-1 text-xs text-muted-foreground">Defina as informações principais. O relatório usa os registros reais encontrados no período.</p></header>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className={fieldClass}><Label>Tipo de relatório</Label><Select value={reportType} onValueChange={setReportType}><SelectTrigger aria-label="Tipo de relatório"><SelectValue /></SelectTrigger><SelectContent>{REPORT_TYPES.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></div>
          <div className={fieldClass}><Label>Formato</Label><Select value={format} onValueChange={setFormat}><SelectTrigger aria-label="Formato do relatório"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="pdf">PDF</SelectItem><SelectItem value="xlsx">Excel</SelectItem><SelectItem value="csv">CSV</SelectItem><SelectItem value="html">HTML</SelectItem></SelectContent></Select></div>
          <div className={fieldClass}><Label htmlFor={`${prefix}-title`}>Título do relatório</Label><Input id={`${prefix}-title`} value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required /></div>
          <div className={fieldClass}><Label htmlFor={`${prefix}-start`}>Data inicial</Label><Input id={`${prefix}-start`} type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={event => update('startDate', event.target.value)} required /></div>
          <div className={fieldClass}><Label htmlFor={`${prefix}-end`}>Data final</Label><Input id={`${prefix}-end`} type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={event => update('endDate', event.target.value)} required /></div>
          <div className={fieldClass}><Label>Operador</Label><Select value={filters.operator || 'all'} onValueChange={value => update('operator', value === 'all' ? '' : value)}><SelectTrigger aria-label="Operador do relatório"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos os operadores</SelectItem>{(metadata.operators || []).map(item => <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>)}</SelectContent></Select></div>
        </div>
        {invalidPeriod && <p role="alert" className="text-sm text-destructive">Informe um período válido, com a data final igual ou posterior à inicial.</p>}
      </section>
      <section className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="flex items-center gap-2 text-sm font-bold"><SlidersHorizontal className="h-4 w-4 text-blue-500" />Filtros complementares</h2><p className="mt-1 text-xs text-muted-foreground">Refine o escopo sem perder os filtros ao recolher.</p></div><Button type="button" variant="ghost" size="sm" aria-expanded={advanced} aria-controls={`${prefix}-advanced`} onClick={() => setAdvanced(value => !value)}>{advanced ? 'Recolher filtros' : 'Expandir filtros'}<ChevronDown className={`ml-2 h-4 w-4 transition-transform ${advanced ? 'rotate-180' : ''}`} /></Button></div>
        <div id={`${prefix}-advanced`} hidden={!advanced} className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{advancedFields.map(([key, label]) => <div className={fieldClass} key={key}><Label htmlFor={`${prefix}-${key}`}>{label}</Label><Input id={`${prefix}-${key}`} type={key === 'finalizationDate' ? 'date' : 'text'} value={filters[key]} maxLength={key === 'lotsText' ? 1000 : 200} placeholder={key === 'lotsText' ? 'Lote 1001, Lote 1002…' : undefined} onChange={event => update(key, event.target.value)} /></div>)}
            <div className={fieldClass}><Label>Status do lote</Label><Select value={filters.status || 'all'} onValueChange={value => update('status', value === 'all' ? '' : value)}><SelectTrigger aria-label="Status do lote"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos</SelectItem>{[['planned', 'Planejado'], ['in_progress', 'Em produção'], ['blocked', 'Bloqueado'], ['packed', 'Embalado'], ['shipped', 'Expedido']].map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
            <div className={fieldClass}><Label>Situação do apontamento</Label><Select value={filters.approvalStatus || 'all'} onValueChange={value => update('approvalStatus', value === 'all' ? '' : value)}><SelectTrigger aria-label="Situação do apontamento"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todas</SelectItem>{[['valid', 'Válido'], ['pending_review', 'Em revisão'], ['corrected', 'Corrigido'], ['cancelled', 'Cancelado'], ['reversed', 'Estornado']].map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2"><fieldset><legend className="mb-2 text-sm font-semibold">Células</legend><div className="flex flex-wrap gap-2">{(metadata.cells || []).length ? metadata.cells.map(cell => <label key={cell.id} className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs"><Checkbox checked={filters.cells.includes(cell.name)} onCheckedChange={() => toggleArray('cells', cell.name)} />{cell.name}</label>) : <p className="text-xs text-muted-foreground">Nenhuma célula cadastrada.</p>}</div></fieldset><fieldset><legend className="mb-2 text-sm font-semibold">Turnos</legend><div className="flex flex-wrap gap-2">{['1', '2', '3'].map(shift => <label key={shift} className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs"><Checkbox checked={filters.shifts.includes(shift)} onCheckedChange={() => toggleArray('shifts', shift)} />Turno {shift}</label>)}</div></fieldset></div>
        </div>
      </section>
    </div>
    <aside className="min-w-0 space-y-4 xl:sticky xl:top-4">
      <section className="rounded-xl border bg-card p-4 space-y-4" aria-label="Resumo do período selecionado"><h2 className="text-sm font-bold">Resumo do período selecionado</h2><dl className="space-y-3 text-xs">{[['Período', `${dateLabel(filters.startDate)} a ${dateLabel(filters.endDate)}`], ['Tipo de relatório', reportLabel], ['Formato', format.toUpperCase()], ['Operador', filters.operator || 'Todos os operadores'], ['Células', filters.cells.length ? filters.cells.join(', ') : 'Todas as células'], ['Turnos', filters.shifts.length ? filters.shifts.join(', ') : 'Todos os turnos']].map(([key, value]) => <div key={key} className="flex justify-between gap-3 border-b pb-2"><dt className="text-muted-foreground">{key}</dt><dd className="break-words text-right font-medium">{value}</dd></div>)}</dl><Button type="submit" disabled={loading || invalidPeriod} className="w-full gap-2">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileBarChart className="h-4 w-4" />}Analisar e gerar</Button></section>
      <section className="rounded-xl border bg-card p-4 space-y-4"><fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Somente registros com</legend>{presenceFilters.map(([key, label]) => <label key={key} className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={filters[key]} onCheckedChange={checked => update(key, !!checked)} />{label}</label>)}</fieldset><fieldset className="space-y-2 border-t pt-4"><legend className="mb-2 text-sm font-semibold">Incluir no relatório</legend>{reportOptions.map(([key, label]) => <label key={key} className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={options[key]} onCheckedChange={checked => setOptions(current => ({ ...current, [key]: !!checked }))} />{label}</label>)}</fieldset></section>
    </aside>
  </form>;
}
