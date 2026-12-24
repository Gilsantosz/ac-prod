import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';

// Motivos devolvidos pelo banco (private.production_machine_delete_guard_v1).
const REASONS = {
  production: 'Produção ou coletas registradas nela',
  occurrences: 'Ocorrências ou paradas registradas nela',
  operators: 'Operadores vinculados, atuais ou antigos',
  teams: 'Equipes que já coletaram nela',
  people: 'Escala ou capacidade em Pessoas e capacidade',
};

/** inUse: null antes da recusa; depois, a lista de motivos (vazia se o banco não detalhou). */
export default function MachineDeleteDialog({ machine, inUse = null, busy = false, onClose, onDelete, onDeactivate }) {
  if (!machine) return null;
  const blocked = inUse !== null;
  const reasons = (inUse || []).map((reason) => REASONS[reason]).filter(Boolean);
  const active = machine.active !== false;
  // O diálogo só fecha depois da resposta: a recusa aparece aqui mesmo.
  const run = (action) => (event) => { event.preventDefault(); action(machine); };
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{blocked ? `A máquina "${machine.name}" não pode ser excluída` : `Excluir a máquina "${machine.name}"?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {blocked
              ? 'Ela já tem registros no LeoFlow, e excluir apagaria o vínculo deles com a máquina.'
              : `Ela sai da célula ${machine.cell_name}, e as metas e capacidades cadastradas para ela são apagadas junto. Não dá para desfazer.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {blocked && (
          <div className="space-y-3 text-sm">
            {reasons.length > 0 && <ul className="list-disc space-y-1 pl-5">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
            <p>{active ? 'Desative a máquina para parar de usá-la e manter o histórico.' : 'Ela já está inativa, e o histórico continua guardado.'}</p>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{blocked ? 'Fechar' : 'Cancelar'}</AlertDialogCancel>
          {!blocked && <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} disabled={busy} onClick={run(onDelete)}>{busy ? 'Excluindo…' : 'Excluir máquina'}</AlertDialogAction>}
          {blocked && active && <AlertDialogAction disabled={busy} onClick={run(onDeactivate)}>{busy ? 'Desativando…' : 'Desativar máquina'}</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
