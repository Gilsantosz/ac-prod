import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, Search, UserPlus, UserRound, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { absencePeople, matchPeople, personDetails, personKey } from "@/lib/peopleAbsencePerson";

const SHIFTS = ["1º Turno", "2º Turno", "3º Turno"];
const MAX_OPTIONS = 60;

/**
 * Escolha da pessoa em "Registrar ausência": a equipe já aparece na lista, a busca encontra os outros
 * cadastrados do setor (administrador) e quem não tem cadastro é lançado pelo nome digitado.
 * Escolha da equipe → employment_id; os demais → form.person, que o servidor resolve ao salvar.
 */
export default function PeopleAbsencePersonField({ form, field, busy, data, locked = false }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [sector, setSector] = useState({ status: "idle", rows: [] });
  const listId = useId();
  const input = useRef(null);
  const team = useMemo(() => absencePeople(data, form.employment_id), [data, form.employment_id]);
  const seesSector = data.permissions?.manage_supervisors === true;
  const text = query.trim();
  const picked = form.person || team.find((row) => row.employment_id && row.employment_id === form.employment_id);

  // O setor inteiro só é consultado quando alguém começa a procurar.
  useEffect(() => {
    if (!seesSector || !text || sector.status !== "idle") return;
    setSector({ status: "loading", rows: [] });
    import("@/lib/peopleAbsenceAnyoneService").then(({ fetchSectorPeople }) => fetchSectorPeople()).then((rows) => setSector({ status: "ready", rows }), () => setSector({ status: "error", rows: [] }));
  }, [seesSector, text, sector.status]);

  const inTeam = useMemo(() => new Set(team.map((row) => row.employee_id)), [team]);
  const found = matchPeople(team, text);
  const others = text ? matchPeople(sector.rows.filter((row) => !inTeam.has(row.employee_id)), text) : [];
  const options = [...found.map((row) => ({ row, group: "team" })), ...others.map((row) => ({ row, group: "sector" }))].slice(0, MAX_OPTIONS);
  const exact = [...team, ...sector.rows].some((row) => personKey(row.name) === personKey(text));
  // Com alguém parecido na lista, o lançamento pelo nome só é oferecido com nome e sobrenome, e em segundo plano.
  const canUseName = personKey(text).replace(/[^a-z]/g, "").length >= 3 && !exact && sector.status !== "loading" && (!options.length || text.includes(" "));

  const choose = (row) => {
    if (row.employment_id) { field("person", null); field("employment_id", row.employment_id); }
    else { field("employment_id", ""); field("person", { employee_id: row.employee_id, name: row.name, corporate_id: row.corporate_id, cell_name: row.cell_name, shift: row.shift, outside: !inTeam.has(row.employee_id) }); }
    setQuery(""); setActive(-1);
  };
  const pickTyped = () => { field("employment_id", ""); field("person", { unlisted: true, name: text, corporate_id: "", cell_id: "", shift: "" }); setQuery(""); setActive(-1); };
  const clear = () => { field("employment_id", ""); field("person", null); window.setTimeout(() => input.current?.focus(), 0); };
  const edit = (key, value) => field("person", { ...form.person, [key]: value });
  const keys = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (options.length) setActive((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (event.key === "Enter") {
      // Enter escolhe a pessoa; não envia o formulário.
      event.preventDefault();
      if (options[active]) choose(options[active].row);
      else if (text && options.length === 1) choose(options[0].row);
    }
  };

  if (form.person?.unlisted) return (
    <section className="people-absence-form-section" aria-label="Pessoa fora da lista">
      <div className="people-absence-form-person is-unlisted">
        <i aria-hidden="true"><UserPlus /></i>
        <span><strong>Pessoa fora da lista</strong><small>O nome fica guardado e aparece na lista nas próximas vezes.</small></span>
        <button type="button" disabled={busy} onClick={clear}>Voltar à lista</button>
      </div>
      <div className="people-absence-form-grid">
        <div className="space-y-1.5"><Label htmlFor="person-unlisted-name">Nome completo *</Label><Input id="person-unlisted-name" required minLength={3} maxLength={160} autoComplete="off" value={form.person.name} onChange={(event) => edit("name", event.target.value)} disabled={busy} /></div>
        <div className="space-y-1.5"><Label htmlFor="person-unlisted-number">Matrícula</Label><Input id="person-unlisted-number" inputMode="numeric" pattern="[0-9]*" maxLength={40} autoComplete="off" value={form.person.corporate_id} onChange={(event) => edit("corporate_id", event.target.value.replace(/\D/g, ""))} disabled={busy} /></div>
        <div className="space-y-1.5"><Label htmlFor="person-unlisted-cell">Célula</Label><select id="person-unlisted-cell" className="people-field" value={form.person.cell_id} onChange={(event) => edit("cell_id", event.target.value)} disabled={busy}><option value="">Não informar</option>{(data.cells || []).map((cell) => <option key={cell.id} value={cell.id}>{cell.name}</option>)}</select></div>
        <div className="space-y-1.5"><Label htmlFor="person-unlisted-shift">Turno</Label><select id="person-unlisted-shift" className="people-field" value={form.person.shift} onChange={(event) => edit("shift", event.target.value)} disabled={busy}><option value="">Não informar</option>{SHIFTS.map((shift) => <option key={shift}>{shift}</option>)}</select></div>
      </div>
      <p className="people-absence-form-hint">Com a matrícula, a folha de ponto reconhece a pessoa quando for carregada. Sem ela, a comparação é pelo nome.</p>
    </section>
  );

  if (picked) return (
    <section className="people-absence-form-section">
      <span className="people-absence-form-label">Colaborador</span>
      <div className="people-absence-form-person" aria-live="polite">
        <i aria-hidden="true"><UserRound /></i>
        <span>
          <strong>{picked.name}</strong>
          <small>{personDetails(picked) || "Sem célula e turno no cadastro"}</small>
          {picked.outside && <small>Fora da sua equipe: depois de lançar, passa a aparecer para você em Pessoas.</small>}
        </span>
        {!locked && <button type="button" disabled={busy} onClick={clear}>Trocar</button>}
      </div>
    </section>
  );

  return (
    <section className="people-absence-form-section">
      <Label htmlFor="person-search">Colaborador *</Label>
      <div className="people-absence-picker">
        <div className="people-absence-form-search">
          <Search aria-hidden="true" />
          <Input ref={input} id="person-search" role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
            autoComplete="off" placeholder="Digite o nome ou a matrícula" value={query} onChange={(event) => { setQuery(event.target.value); setActive(-1); }} onKeyDown={keys} disabled={busy} />
          {query && <button type="button" aria-label="Limpar busca" onClick={() => { setQuery(""); input.current?.focus(); }}><X aria-hidden="true" /></button>}
        </div>
        <ul id={listId} role="listbox" aria-label="Colaboradores">
          {options.map(({ row, group }, index) => (
            <li key={row.employee_id} role="presentation">
              {group === "sector" && options[index - 1]?.group !== "sector" && <p>Outros cadastrados no setor</p>}
              <button type="button" id={`${listId}-${index}`} role="option" aria-selected={index === active} tabIndex={-1} disabled={busy} onClick={() => choose(row)}>
                <strong>{row.name}</strong><small>{personDetails(row) || "Sem célula e turno no cadastro"}{row.unlisted ? " · lançado pelo nome" : ""}</small>
              </button>
            </li>
          ))}
          {!options.length && <li role="presentation" className="people-absence-picker-empty">{text ? "Ninguém cadastrado com esse nome ou matrícula." : "Nenhum colaborador na sua equipe. Digite um nome para lançar."}</li>}
        </ul>
        {sector.status === "loading" && <p className="people-absence-picker-note" role="status"><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Procurando no setor…</p>}
        {sector.status === "error" && <p className="people-absence-picker-note" role="status">Não foi possível procurar no setor inteiro. A lista mostra só a sua equipe.</p>}
        {canUseName
          ? <button type="button" className={`people-absence-picker-new${options.length ? " is-secondary" : ""}`} disabled={busy} onClick={pickTyped}><UserPlus aria-hidden="true" /><span>Lançar “{text}” <small>{options.length ? "não é ninguém da lista acima" : "pessoa fora da lista"}</small></span></button>
          : !text && <p className="people-absence-picker-note">Não está na lista? Digite o nome completo para lançar assim mesmo.</p>}
      </div>
    </section>
  );
}
