import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

const MAX_NAMES = 8;

/** Pede confirmação quando a carga lida tira pessoas, marcações ou um período mais novo da carga atual do setor. */
export default function TimecardReplaceDialog({ loss, periodLabel, personLabel, onConfirm, onCancel }) {
  if (!loss) return null;
  const { missing, losesDays, older, current, next } = loss;
  const extra = missing.length - MAX_NAMES;
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <AlertDialogContent className="leoflow-design-dialog people-dialog timecard-replace">
        <AlertDialogHeader>
          <AlertDialogTitle>Substituir a carga atual do setor?</AlertDialogTitle>
          <AlertDialogDescription>
            A carga atual tem {current.people} colaborador(es) ({periodLabel(current.period)}). A nova tem {next.people} ({periodLabel(next.period)}).
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul>
          {missing.length > 0 && (
            <li>
              <strong>{missing.length} colaborador(es) da carga atual não estão na nova:</strong>{" "}
              {missing.slice(0, MAX_NAMES).map(personLabel).join(", ")}{extra > 0 ? ` e mais ${extra}` : ""}.
            </li>
          )}
          {losesDays && <li><strong>A nova é só de banco de horas</strong> e não traz as marcações por dia.</li>}
          {older && <li><strong>A nova é de um período mais antigo</strong> que o da carga atual.</li>}
          <li>
            {current.hasDays
              ? "A carga atual vai para o histórico, e as marcações dos dias sem ocorrência são apagadas. Isso não pode ser desfeito."
              : "A carga atual vai para o histórico e continua disponível para consulta."}
          </li>
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>Manter a carga atual</AlertDialogCancel>
          {/* Sem o preventDefault, o clique também fecharia a janela por onOpenChange, que é o cancelamento. */}
          <AlertDialogAction onClick={(event) => { event.preventDefault(); onConfirm(); }}>Substituir</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
