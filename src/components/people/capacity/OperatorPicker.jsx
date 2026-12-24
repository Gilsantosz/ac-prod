import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { normalizeSearch, rankOperatorsForMachine, shiftLabel } from "@/lib/capacityEngineFilters";

const isTouch = () => window.matchMedia?.("(pointer: coarse)")?.matches === true;

/**
 * Seleção de vários operadores para uma máquina da escala.
 * As marcações só entram na escala em "Adicionar"; fechar sem adicionar guarda o que foi marcado.
 */
export default function OperatorPicker({ operators, draft, machine, shift, machineOf, onAdd }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState([]);
  const label = `${machine.name} (${machine.cell_name})`;
  // Quem já está nesta máquina não é opção (nem conta, se entrou por outro caminho).
  const chosen = selected.filter((id) => machineOf.get(id)?.machine_id !== machine.machine_id);

  const toggle = (id) => setSelected(chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]);
  const add = () => { onAdd(chosen); setSelected([]); setOpen(false); };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Adicionar operadores em ${label}`} data-pending={chosen.length > 0} className="capacity-picker-trigger">
          <span>{chosen.length ? `${countLabel(chosen.length)}, falta adicionar` : "Adicionar operadores…"}</span>
          <ChevronDown aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="capacity-picker" aria-label={`Operadores para ${label}`}
        // No celular, focar a busca abriria o teclado por cima da lista.
        onOpenAutoFocus={(event) => { if (isTouch()) event.preventDefault(); }}>
        <OperatorOptions operators={operators} draft={draft} machine={machine} shift={shift} machineOf={machineOf} chosen={chosen} toggle={toggle} />
        <div className="capacity-picker-footer">
          <span role="status">{chosen.length ? countLabel(chosen.length) : "Marque um ou mais"}</span>
          {chosen.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setSelected([])}>Limpar</Button>}
          <Button type="button" size="sm" disabled={!chosen.length} onClick={add}>{chosen.length > 1 ? `Adicionar ${chosen.length}` : "Adicionar"}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const countLabel = (count) => `${count} ${count === 1 ? "selecionado" : "selecionados"}`;

// Só é montada com a lista aberta: a ordenação por nível não roda para as máquinas fechadas.
function OperatorOptions({ operators, draft, machine, shift, machineOf, chosen, toggle }) {
  const [search, setSearch] = useState("");
  const ranked = useMemo(
    () => rankOperatorsForMachine(operators, { draft, machine, shift }).filter(({ operator }) => machineOf.get(operator.id)?.machine_id !== machine.machine_id),
    [operators, draft, machine, shift, machineOf],
  );
  const term = normalizeSearch(search);
  const found = ranked.filter(({ operator }) => !term || normalizeSearch(`${operator.name} ${operator.registration ?? ""}`).includes(term));
  const groups = [
    [`Do ${shiftLabel(shift)}, por nível nesta máquina`, found.filter((item) => item.sameShift)],
    ["Outros turnos", found.filter((item) => !item.sameShift)],
  ].filter(([, items]) => items.length);
  return (
    <>
      <div className="capacity-picker-search">
        <Search aria-hidden="true" />
        <input type="search" aria-label="Buscar operador" placeholder="Buscar por nome ou matrícula..." value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      <div className="capacity-picker-list">
        {!groups.length && <p className="capacity-picker-empty">Nenhum operador encontrado.</p>}
        {groups.map(([title, items]) => (
          <fieldset key={title}>
            <legend>{title}</legend>
            {items.map(({ operator, level }) => {
              const current = machineOf.get(operator.id);
              return (
                <label key={operator.id}>
                  <input type="checkbox" checked={chosen.includes(operator.id)} onChange={() => toggle(operator.id)} />
                  <span>{operator.name}{level > 0 && <small>nível {level}</small>}</span>
                  {current && <small>sai de {current.name}</small>}
                </label>
              );
            })}
          </fieldset>
        ))}
      </div>
    </>
  );
}
