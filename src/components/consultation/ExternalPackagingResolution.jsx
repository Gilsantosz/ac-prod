import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { loadExternalPackagingResolution } from '@/lib/externalPackagingService';

// Composition is asserted by the responsible person, never guessed from a name.
export default function ExternalPackagingResolution({ importId, sectorId, rows, disabled, onResolve }) {
  const [selectedRow, setSelectedRow] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('components');
  const [rootPieceIds, setRootPieceIds] = useState([]);
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [bulkRows, setBulkRows] = useState([]);
  const [bulkReason, setBulkReason] = useState('');
  useEffect(() => { setSelectedRow(null); setDetail(null); setError(''); setBulkRows([]); setBulkReason(''); }, [importId, sectorId]);
  useEffect(() => {
    if (!selectedRow) return;
    const controller = new AbortController();
    setDetail(null); setError(''); setMode('components'); setRootPieceIds([]); setReason(''); setSearch('');
    loadExternalPackagingResolution(importId, selectedRow, sectorId, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDetail(result); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [importId, sectorId, selectedRow]);
  const candidates = useMemo(() => {
    const key = search.trim().toLocaleUpperCase('pt-BR');
    return (detail?.candidates || []).filter(item => !key || [item.traceability_code, item.item_code, item.machining_side_a, item.machining_side_b, item.machining_code, item.piece_name, item.material].some(value => String(value || '').toLocaleUpperCase('pt-BR').includes(key)));
  }, [detail, search]);
  if (!rows?.length) return null;
  return <section aria-label="Resolver pendências do CSV" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/50 p-3">
    <h3 className="font-semibold">Resolver associações nesta página ({rows.length})</h3>
    <p className="text-sm">Estas linhas não têm um Item correspondente no PCP. Confira o pedido e vincule os componentes reais do produto montado, ou confirme que o item está fora deste PCP. O sistema não presume uma composição por semelhança. A decisão e a justificativa ficam no histórico e são reutilizadas em novos arquivos do mesmo lote com os mesmos dados e quantidade.</p>
    <details className="space-y-2 text-sm"><summary className="cursor-pointer font-medium">Revisar vários itens fora do PCP em conjunto</summary>
      <p>Selecione somente itens que não correspondem a peças ou componentes pendentes neste PCP. Produtos montados que possuem componentes devem ser vinculados individualmente abaixo.</p>
      <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-border bg-background p-2">{rows.map(row => <label key={row.source_row} className="flex items-start gap-2 p-1">
        <input type="checkbox" disabled={disabled} checked={bulkRows.includes(row.source_row)} onChange={event => setBulkRows(previous => event.target.checked ? [...previous, row.source_row] : previous.filter(n => n !== row.source_row))} />
        <span>Linha {row.source_row} · Pedido {row.order_number} · {row.source_machining} · {row.source_description}</span>
      </label>)}</div>
      <label className="block space-y-1"><span>Justificativa dos itens selecionados</span><textarea aria-label="Justificativa dos itens selecionados" className="min-h-16 w-full rounded-xl border border-input bg-background p-2" maxLength={1000} disabled={disabled} value={bulkReason} onChange={event => setBulkReason(event.target.value)} /></label>
      <Button variant="outline" disabled={disabled || !bulkRows.length || bulkRows.length > 500 || bulkReason.trim().length < 10} onClick={() => onResolve({ sourceRows: bulkRows, reason: bulkReason })}>Confirmar {bulkRows.length} linha(s) fora do PCP e recalcular</Button>
    </details>
    <label className="block space-y-1 text-sm"><span>Pendência para revisar</span>
      <select aria-label="Pendência para revisar" className="h-10 w-full rounded-xl border border-input bg-background px-2" value={selectedRow || ''} disabled={disabled} onChange={event => setSelectedRow(Number(event.target.value) || null)}>
        <option value="">Selecione uma linha</option>
        {rows.map(row => <option key={row.source_row} value={row.source_row}>Linha {row.source_row} · Pedido {row.order_number} · {row.source_machining} · {row.source_description}</option>)}
      </select></label>
    {selectedRow && !detail && !error && <p role="status" className="text-sm">Carregando componentes do pedido…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {detail && <div className="space-y-3 text-sm">
      <p><strong>Pedido {detail.order_number}</strong> · {detail.source_machining} · {detail.source_description}</p>
      <label className="block space-y-1"><span>Tratamento da linha</span><select aria-label="Tratamento da linha" className="h-10 w-full rounded-xl border border-input bg-background px-2" disabled={disabled} value={mode} onChange={event => { setMode(event.target.value); setRootPieceIds([]); }}>
        <option value="components">Vincular aos componentes cadastrados neste pedido</option>
        <option value="outside_pcp">Confirmar item fora do PCP deste lote</option>
      </select></label>
      {mode === 'components' ? <div className="space-y-2">
        <p>Selecione todos os componentes que devem continuar faltantes para este produto. Nenhum componente selecionado receberá baixa pelo arquivo.</p>
        <Input aria-label="Buscar componentes do pedido" value={search} disabled={disabled} onChange={event => setSearch(event.target.value)} placeholder="Rastreabilidade, usinagem, descrição ou material" />
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border bg-background p-2">
          {candidates.map(item => <label key={item.root_piece_id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/50 p-2">
            <input type="checkbox" disabled={disabled} checked={rootPieceIds.includes(item.root_piece_id)} onChange={event => setRootPieceIds(previous => event.target.checked ? [...previous, item.root_piece_id] : previous.filter(id => id !== item.root_piece_id))} />
            <span><strong>{item.traceability_code}</strong> · Item {item.item_code || '—'} · Usinagem {pieceMachiningText(item) || 'Não informada'}<br />{item.piece_name}<br /><span className="text-xs text-muted-foreground">{item.material}</span></span>
          </label>)}
          {!candidates.length && <p>Nenhum componente encontrado neste pedido.</p>}
        </div>
        <p>{rootPieceIds.length} componente(s) selecionado(s).</p>
      </div> : <p className="rounded-lg border border-amber-300 p-2">Confirmo que este item não corresponde a peças nem a componentes pendentes no PCP cadastrado. Ele continuará documentado como faltante externo; esta decisão permite conciliar o complemento do PCP. Não é uma declaração de que o item foi produzido ou embalado.</p>}
      <label className="block space-y-1"><span>Justificativa da decisão (mínimo 10 caracteres)</span><textarea aria-label="Justificativa da decisão" className="min-h-20 w-full rounded-xl border border-input bg-background p-2" maxLength={1000} disabled={disabled} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <Button variant="outline" disabled={disabled || reason.trim().length < 10 || (mode === 'components' && !rootPieceIds.length)} onClick={() => onResolve({ sourceRow: selectedRow, mode, rootPieceIds, reason })}>Salvar decisão e recalcular prévia</Button>
    </div>}
  </section>;
}
