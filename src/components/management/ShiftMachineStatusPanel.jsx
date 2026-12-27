import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Factory } from 'lucide-react';
import { ReferencePanel } from '@/components/design/ReferencePage';
import { MesStatusDonut } from '@/components/traceability/MesDashboardCharts';
import { MACHINE_IDLE_MINUTES, MACHINE_STATUS, buildMachineStatus, fetchShiftMachineStatusSources, formatMinutes } from '@/lib/shiftMachineStatus';

/** Situação atual das máquinas do setor: operando, pausa apontada, pausa sem
 * apontamento (mais de 15 min sem leitura) e sem atividade, com lote e pedido. */
export default function ShiftMachineStatusPanel({ date, cellNames, queryKey }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const sources = useQuery({ queryKey: [...queryKey, 'machine-status'], queryFn: ({ signal }) => fetchShiftMachineStatusSources({ date, signal }),
    refetchInterval: 60_000, staleTime: 30_000, retry: false, refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 60_000, recoveryStaleTimeMs: 60_000 } });
  const status = useMemo(() => buildMachineStatus({ ...(sources.data || {}), now, cellNames }), [sources.data, now, cellNames]);
  const donut = Object.entries(MACHINE_STATUS).map(([key, item]) => ({ key, name: item.label, count: status.counts[key] || 0 })).filter((row) => row.count > 0);
  const withActivity = status.rows.filter((row) => row.status !== 'idle').length;
  return <ReferencePanel title="Máquinas agora" icon={Factory} aria-label="Situação das máquinas"
    description={`Operando: leitura nos últimos ${MACHINE_IDLE_MINUTES} min. Pausa sem apontamento: sem leitura há mais de ${MACHINE_IDLE_MINUTES} min e sem parada aberta. Lote e pedido da última leitura na máquina.`}>
    {sources.isLoading ? <p className="text-sm text-muted-foreground">Carregando máquinas…</p>
      : sources.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível consultar as máquinas agora.</p>
      : !status.rows.length ? <p className="text-sm text-muted-foreground">Nenhuma máquina ativa cadastrada nas células deste setor. Cadastre em Células e Máquinas.</p>
      : <div className="lf-machine-status">
        <MesStatusDonut rows={donut} colorOf={(row) => MACHINE_STATUS[row.key].color} centerValue={status.rows.length} centerLabel="máquinas" />
        {!withActivity && <p className="mt-2 text-xs text-muted-foreground">Nenhuma leitura de coleta com máquina hoje. Para acompanhar em tempo real, a coleta precisa informar a máquina em cada leitura.</p>}
        <div className="mes-table-scroll mt-3" tabIndex={0} role="region" aria-label="Tabela de máquinas; deslize para ver todas as colunas">
          <table className="w-full text-left text-sm"><thead><tr className="text-xs text-muted-foreground">{['Máquina', 'Situação', 'Há quanto tempo', 'Lote · pedido'].map((label) => <th key={label} className="border-b border-border p-2 font-medium">{label}</th>)}</tr></thead>
            <tbody>{status.rows.map((row) => <tr key={row.id} data-status={row.status}>
              <td className="border-b border-border/40 p-2"><strong>{row.name}</strong><p className="text-xs text-muted-foreground">{row.cell}{row.station ? ` · posto ${row.station}` : ''}</p></td>
              <td className="p-2"><span className="inline-flex items-center gap-1.5"><span className="mes-dot" style={{ background: MACHINE_STATUS[row.status].color }} />{MACHINE_STATUS[row.status].label}</span>{row.reason && <p className="text-xs text-muted-foreground">{row.reason}</p>}</td>
              <td className="p-2 tabular-nums">{row.status === 'idle' ? '—' : formatMinutes(row.minutes)}</td>
              <td className="p-2">{row.lot || row.order ? <>{row.lot ? `Lote ${row.lot}` : ''}{row.lot && row.order ? ' · ' : ''}{row.order ? `Pedido ${row.order}` : ''}</> : '—'}</td>
            </tr>)}</tbody></table>
        </div>
      </div>}
  </ReferencePanel>;
}
