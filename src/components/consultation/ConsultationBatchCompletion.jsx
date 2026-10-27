import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/AuthContext';
import AdminBatchCompletionControl from '@/components/pcp/AdminBatchCompletionControl';

export default function ConsultationBatchCompletion(props) {
  if (!props.context?.accountId || !props.batch?.id) return null;
  return <AuthorizedBatchCompletion {...props} />;
}

function AuthorizedBatchCompletion({ context, batch, onSelect, onClear, onCompleted }) {
  const { user } = useAuth();
  if (user?.id !== context.accountId || user.role !== 'admin' || user.active === false) return null;
  const code = batch.general_lot_code || batch.file_name;
  if (onSelect) return <Button type="button" variant="outline" size="sm" className="min-h-10 rounded-xl"
    aria-label={`Selecionar lote ${code} para baixa sem arquivo`} onClick={() => onSelect(batch)}>Selecionar para baixa</Button>;
  return <SelectedBatchCompletion user={user} context={context} batch={batch} onClear={onClear} onCompleted={onCompleted} />;
}

function SelectedBatchCompletion({ user, context, batch, onClear, onCompleted }) {
  const panel = useRef(null);
  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    const content = node.closest('[data-app-scroll]');
    if (content) content.scrollTo({ top: Math.max(0, content.scrollTop + node.getBoundingClientRect().top - content.getBoundingClientRect().top - 16), behavior: 'auto' });
    else node.scrollIntoView?.({ block: 'nearest' });
    node.focus({ preventScroll: true });
  }, [batch.id, context.id, context.generation]);
  const code = batch.general_lot_code || batch.file_name;
  return <section ref={panel} tabIndex={-1} aria-label="Baixa do lote selecionado" className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
    <div><h2 className="font-semibold">Lote selecionado para baixa · {code}</h2>
      <p className="mt-1 text-sm text-muted-foreground">Para lotes já concluídos no Promob, mesmo sem o arquivo de faltantes. A baixa encerra o lote geral inteiro, incluindo todos os pedidos vinculados.</p>
      {batch.file_name && <p className="mt-1 break-words text-xs text-muted-foreground">Origem do cadastro: {batch.file_name}</p>}
    </div>
    <div className="flex flex-wrap gap-2"><AdminBatchCompletionControl user={user} context={context} batch={batch} onCompleted={onCompleted} actionLabel="Dar baixa sem arquivo" />
      <Button type="button" variant="ghost" size="sm" onClick={onClear}>Limpar seleção do lote</Button></div>
  </section>;
}
