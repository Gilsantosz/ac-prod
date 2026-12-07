import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { loadExternalPackagingCustomerDivergences } from '@/lib/externalPackagingService';

// The piece is identified (barcode or order + Item, same description); only the
// customer name differs. Acceptance needs a supervisor or administrator password.
export default function ExternalPackagingCustomerDivergence({ importId, sectorId, count, disabled, onAuthorize }) {
  const [rows, setRows] = useState(null);
  const [selected, setSelected] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!importId || !count) return undefined;
    const controller = new AbortController();
    setRows(null); setSelected([]); setLoadError('');
    loadExternalPackagingCustomerDivergences(importId, sectorId, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(result?.rows) ? result.rows : [];
        setRows(list); setSelected(list.map(row => row.source_row));
      })
      .catch(failure => { if (!controller.signal.aborted) setLoadError(failure.message); });
    return () => controller.abort();
  }, [importId, sectorId, count]);
  if (!count) return null;
  const ready = selected.length > 0 && email.trim() && password && reason.trim().length >= 10;
  const submit = async event => {
    event.preventDefault();
    if (!ready || disabled) return;
    const typed = password;
    setPassword('');
    await onAuthorize({ sourceRows: selected, reason, email: email.trim(), password: typed });
  };
  const toggle = (sourceRow, checked) => setSelected(previous => checked ? [...previous, sourceRow] : previous.filter(value => value !== sourceRow));
  return <section aria-label="Divergência de cliente" className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3">
    <h3 className="font-semibold">Divergência de cliente ({count})</h3>
    <p className="text-sm">A peça foi identificada pelo código de barras ou pelo pedido + Item, mas o cliente do arquivo é diferente do cliente cadastrado no PCP. Confira as linhas abaixo. Para aceitar o arquivo, um <strong>supervisor ou administrador</strong> digita o próprio e-mail e senha. A autorização fica registrada com nome, data e justificativa e vale para novos arquivos deste lote com a mesma divergência.</p>
    {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
    {!rows && !loadError && <p role="status" className="text-sm">Carregando as divergências…</p>}
    {rows && <div className="overflow-x-auto rounded-xl border border-border bg-background"><table className="w-full text-left text-sm">
      <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-2">Aceitar</th><th className="p-2">Linha / Pedido</th><th className="p-2">Peça</th><th className="p-2">Cliente no arquivo</th><th className="p-2">Cliente no PCP</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.source_row} className="border-t border-border align-top">
        <td className="p-2"><input type="checkbox" aria-label={`Aceitar linha ${row.source_row}`} disabled={disabled} checked={selected.includes(row.source_row)} onChange={event => toggle(row.source_row, event.target.checked)} /></td>
        <td className="p-2">Linha {row.source_row}<br /><span className="text-xs text-muted-foreground">Pedido {row.order_number || '—'}</span></td>
        <td className="p-2"><span className="font-mono text-xs">{row.traceability_code || row.source_identifier || '—'}</span><br /><span className="text-xs">Item {row.source_machining || row.machining_code || '—'} · {row.pcp_description || row.source_description || '—'}</span></td>
        <td className="p-2 font-medium text-destructive">{row.source_customer || '—'}</td>
        <td className="p-2 font-medium">{row.pcp_customer || 'Sem cliente no PCP'}</td>
      </tr>)}</tbody>
    </table></div>}
    {rows && rows.length > 0 && <form className="space-y-2 text-sm" onSubmit={submit} autoComplete="off">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1"><span>E-mail do supervisor ou administrador</span><Input type="email" aria-label="E-mail do supervisor ou administrador" autoComplete="off" disabled={disabled} value={email} onChange={event => setEmail(event.target.value)} /></label>
        <label className="block space-y-1"><span>Senha do supervisor ou administrador</span><Input type="password" aria-label="Senha do supervisor ou administrador" autoComplete="new-password" disabled={disabled} value={password} onChange={event => setPassword(event.target.value)} /></label>
      </div>
      <label className="block space-y-1"><span>Justificativa (mínimo 10 caracteres)</span><textarea aria-label="Justificativa da divergência de cliente" className="min-h-16 w-full rounded-xl border border-input bg-background p-2" maxLength={1000} disabled={disabled} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <p className="text-xs text-muted-foreground">A senha é conferida pelo login do sistema e não fica salva. Sua sessão continua aberta; o acesso do supervisor é encerrado logo após a autorização.</p>
      <Button type="submit" disabled={disabled || !ready}><ShieldCheck className="mr-2 size-4" aria-hidden="true" />Autorizar {selected.length} linha(s) e recalcular prévia</Button>
    </form>}
  </section>;
}
