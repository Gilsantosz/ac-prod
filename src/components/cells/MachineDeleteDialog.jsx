import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';

// Motivos devolvidos pelo banco (private.production_machine_delete_guard_v1 e private.cell_delete_guard_v1).
const REASONS = {
  machine: {
    production: 'Produção ou coletas registradas nela',
    occurrences: 'Ocorrências ou paradas registradas nela',
    operators: 'Operadores vinculados, atuais ou antigos',
    teams: 'Equipes que já coletaram nela',
    people: 'Escala ou capacidade em Pessoas e capacidade',
  },
  cell: {
    machines: 'Máquinas ou postos cadastrados nela: mova ou exclua antes',
    production: 'Produção ou coletas registradas nela',
    occurrences: 'Ocorrências ou não conformidades registradas nela',
    operators: 'Operadores vinculados, atuais ou antigos',
    teams: 'Equipes que já coletaram nela',
    people: 'Ausências, escala ou capacidade em Pessoas e capacidade',
    routes: 'Etapa do roteiro de produção',
    sectors: 'Outro setor também usa esta célula',
  },
};
const TEXTS = {
  machine: { noun: 'máquina', blocked: 'Ela já tem registros no LeoFlow, e excluir apagaria o vínculo deles com a máquina.',
    ask: (record) => `Ela sai da célula ${record.cell_name}, e as metas e capacidades cadastradas para ela são apagadas junto. Não dá para desfazer.` },
  cell: { noun: 'célula', blocked: 'Ela está em uso no LeoFlow, e excluir quebraria esses registros.',
    ask: () => 'Ela sai do setor, e as metas cadastradas para ela são apagadas junto. Não dá para desfazer.' },
};

/** inUse: null antes da recusa; depois, a lista de motivos (vazia se o banco não detalhou). */
export default function MachineDeleteDialog({ kind = 'machine', machine: record, inUse = null, busy = false, onClose, onDelete, onDeactivate }) {
  if (!record) return null;
  const { noun, ...text } = TEXTS[kind];
  const blocked = inUse !== null;
  const reasons = (inUse || []).map((reason) => REASONS[kind][reason]).filter(Boolean);
  const active = record.active !== false;
  // O diálogo só fecha depois da resposta: a recusa aparece aqui mesmo.
  const run = (action) => (event) => { event.preventDefault(); action(record); };
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent className="leoflow-design-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{blocked ? `A ${noun} "${record.name}" não pode ser excluída` : `Excluir a ${noun} "${record.name}"?`}</AlertDialogTitle>
          <AlertDialogDescription>{blocked ? text.blocked : text.ask(record)}</AlertDialogDescription>
        </AlertDialogHeader>
        {blocked && (
          <div className="space-y-3 text-sm">
            {reasons.length > 0 && <ul className="list-disc space-y-1 pl-5">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
            <p>{active ? `Desative a ${noun} para parar de usá-la e manter o histórico.` : 'Ela já está inativa, e o histórico continua guardado.'}</p>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{blocked ? 'Fechar' : 'Cancelar'}</AlertDialogCancel>
          {!blocked && <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} disabled={busy} onClick={run(onDelete)}>{busy ? 'Excluindo…' : `Excluir ${noun}`}</AlertDialogAction>}
          {blocked && active && <AlertDialogAction disabled={busy} onClick={run(onDeactivate)}>{busy ? 'Desativando…' : `Desativar ${noun}`}</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
