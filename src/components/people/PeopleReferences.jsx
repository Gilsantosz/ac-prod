import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Building2, CalendarDays, Settings, ShieldCheck, Plus, Pencil, Search, Home, ChevronRight, MoreVertical, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ReferencePager from '@/components/design/ReferencePager';
import { civilDate } from './peoplePresentation';
import '@/components/design/block3AdminReference.css';
const sections = [['employers', 'Empregadores e estabelecimentos', Building2], ['calendars', 'Calendários aplicáveis', CalendarDays], ['skills', 'Competências e habilitações', Settings], ['approvals', 'Homologação e aprovações', ShieldCheck]];
const flags = [['rules_homologated', 'Regras e instrumento coletivo'], ['calendar_homologated', 'Calendários individuais'], ['balances_homologated', 'Direitos e saldos'], ['official_approvals_enabled', 'Aprovação oficial de férias']];
const status = row => row.validation_status === 'validated' || row.validated === true ? 'Validado' : 'Pendente';
const searchText = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
function DirectoryTable({
  rows,
  columns,
  label,
  onEdit,
  compact = false,
  onSelect
}) {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState(null);
  const [selected, setSelected] = useState(null);
  const pageSize = compact ? 3 : 10;
  const sorted = [...rows].sort((a, b) => sort ? String(a[sort] || '').localeCompare(String(b[sort] || ''), 'pt-BR', {
    numeric: true
  }) : 0);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));
  const shown = sorted.slice((current - 1) * pageSize, current * pageSize);
  return <><div className="b3-reference-table-scroll" role="region" aria-label={label} tabIndex={0}><table className="b3-reference-table"><thead><tr>{columns.map(([key, title]) => <th key={key}><button type="button" onClick={() => {
                setSort(key);
                setPage(1);
              }}>{title}</button></th>)}{onEdit && <th><span className="sr-only">Ações</span></th>}</tr></thead><tbody>{shown.map(row => <tr key={row.id} data-selected={row.id === selected}><td><button className="b3-row-selector" type="button" aria-pressed={row.id === selected} onClick={() => {
                setSelected(row.id);
                onSelect?.(row.id);
              }}>{columns[0][2] ? columns[0][2](row) : row[columns[0][0]] || '—'}</button></td>{columns.slice(1).map(([key,, render]) => <td key={key}>{render ? render(row) : row[key] || '—'}</td>)}{onEdit && <td><DismissibleDetails className="b3-row-menu"><summary aria-label={`Ações de ${row.name || row.id}`}><MoreVertical className="size-4" /></summary><Button variant="ghost" onClick={() => onEdit(row)}><Pencil className="size-4" />Editar {row.name || 'registro'}</Button></DismissibleDetails></td>}</tr>)}</tbody></table>{!rows.length && <p className="b3-reference-empty">Nenhum registro corresponde aos filtros.</p>}</div><ReferencePager count={rows.length} page={current} pageSize={pageSize} onPageChange={setPage} label={label.toLocaleLowerCase('pt-BR')} /></>;
}
export default function PeopleReferences({
  workspace,
  onEdit,
  configuration,
  children
}) {
  const data = workspace.data || {};
  const location = useLocation();
  const destination = (path, overrides) => {
    const params = new URLSearchParams(location.search);
    for (const key of ['tab', 'view', 'editor', 'detail', 'section']) params.delete(key);
    for (const [key, value] of Object.entries(overrides)) params.set(key, value);
    return `${path}?${params}`;
  };
  const [tab, setTab] = useState('employers');
  const [search, setSearch] = useState('');
  const [unit, setUnit] = useState('all');
  const [selected, setSelected] = useState({});
  const hr = data.permissions?.manage_hr_records === true;
  const scheduling = hr || data.permissions?.manage_schedules === true;
  const term = searchText(search.trim());
  const matches = row => !term || searchText(Object.values(row).filter(value => typeof value === 'string').join(' ')).includes(term);
  const employers = (data.employers || []).filter(row => (unit === 'all' || row.id === unit) && matches(row));
  const employments = (data.employments || []).filter(row => unit === 'all' || row.employer_id === unit);
  const people = new Set(employments.map(row => row.employee_id));
  const calendars = new Set([...(data.employers || []).filter(row => row.id === unit).map(row => row.calendar_id), ...employments.map(row => row.calendar_id)]);
  const rows = {
    employers,
    calendars: (data.calendars || []).filter(row => (unit === 'all' || calendars.has(row.id)) && matches(row)),
    skills: (data.skills || []).filter(matches),
    approvals: flags.map(([id, name]) => ({
      id,
      name,
      confirmed: data.config?.[id] === true
    })).filter(matches)
  };
  const badge = row => <span className="b3-state" data-active={status(row) === 'Validado'}>{status(row)}</span>;
  const columns = {
    employers: [['name', 'Empregador'], ['corporate_registration', 'CNPJ / Documento'], ['establishment_name', 'Estabelecimento'], ['city', 'Cidade / UF', () => '—'], ['timezone', 'Fuso horário'], ['validated', 'Validação', badge]],
    calendars: [['name', 'Calendário'], ['days', 'Dias cadastrados', row => Array.isArray(row.days) ? row.days.length : '—'], ['validation_status', 'Validação', badge]],
    skills: [['name', 'Competência / Habilitação'], ['critical', 'Tipo', row => row.critical ? 'Crítica' : 'Operacional'], ['validity', 'Vigência', () => 'Por colaborador']],
    approvals: [['name', 'Parâmetro / Modelo'], ['confirmed', 'Situação', row => <span className="b3-state" data-active={row.confirmed}>{row.confirmed ? 'Conferido' : 'Pendente'}</span>]]
  };
  const editable = key => key === 'employers' || key === 'calendars' ? hr : key === 'skills' ? scheduling : Boolean(data.permissions?.manage_configuration);
  const entity = key => ({
    employers: 'employer',
    calendars: 'calendar',
    skills: 'skill'
  })[key];
  const descriptions = {
    employers: 'Cadastre os empregadores e seus estabelecimentos. Cada estabelecimento pode ter seu fuso horário.',
    calendars: 'Defina os calendários e jornadas utilizados pelas pessoas.',
    skills: 'Cadastre as competências e habilitações disponíveis.',
    approvals: 'Parâmetros e declarações responsáveis.'
  };
  const panel = (key, compact = false) => {
    const [, title, Icon] = sections.find(item => item[0] === key);
    const selectedRow = rows[key].find(row => row.id === selected[key]) || rows[key][0];
    const createLabel = {
      employers: 'Novo empregador',
      calendars: 'Novo calendário',
      skills: 'Competência',
      approvals: 'Configurar homologação e aprovações'
    }[key];
    return <section className={`b3-reference-panel ${compact ? 'b3-reference-panel-compact' : 'b3-reference-panel-main'}`} key={key} aria-label={title} role={compact ? undefined : 'tabpanel'} id={compact ? undefined : `people-reference-panel-${key}`} aria-labelledby={compact ? undefined : `people-reference-tab-${key}`}>
      <header><span className={`b3-reference-section-icon b3-reference-icon-${key}`}><Icon /></span><div><h2>{title}</h2><p>{descriptions[key]}</p></div>{editable(key) && (key !== 'approvals' || compact) && <Button aria-label={createLabel} variant="default" onClick={() => key === 'approvals' ? setTab(key) : onEdit({
          entity: entity(key)
        })}><Plus className="size-4" />{key === 'approvals' ? 'Configurar' : 'Novo'}</Button>}{!compact && editable(key) && key !== 'approvals' && <Button variant="outline" className="b3-reference-edit-selected" disabled={!selectedRow} onClick={() => onEdit({
          entity: entity(key),
          record: selectedRow
        })}><Pencil className="size-4" />Editar</Button>}</header>
      {key === 'approvals' && !compact ? configuration : <DirectoryTable key={`${key}:${search}:${unit}:${compact}`} rows={rows[key]} columns={columns[key]} label={title} compact={compact} onSelect={id => setSelected(value => ({
        ...value,
        [key]: id
      }))} onEdit={editable(key) && key !== 'approvals' ? row => onEdit({
        entity: entity(key),
        record: row
      }) : null} />}
      {!compact && key === 'employers' && <p className="b3-reference-information"><Info className="size-4" />O empregador e o estabelecimento são referências cadastrais e não substituem as validações de qualificação ou acesso operacional. Cidade/UF não cadastrada: —.</p>}
      {!compact && key === 'skills' && <><div className="b3-reference-subheading"><h3>Habilitações por colaborador</h3>{scheduling && <Button variant="outline" onClick={() => onEdit({
            entity: 'employee_skill'
          })}><Plus className="size-4" />Habilitação</Button>}</div><DirectoryTable label="Habilitações por colaborador" rows={(data.employee_skills || []).filter(row => (unit === 'all' || people.has(row.employee_id)) && matches({
          ...row,
          employee: data.employees?.find(person => person.id === row.employee_id)?.name,
          skill: data.skills?.find(skill => skill.id === row.skill_id)?.name
        }))} columns={[['employee', 'Colaborador', row => data.employees?.find(person => person.id === row.employee_id)?.name || 'Indisponível'], ['skill', 'Competência', row => data.skills?.find(skill => skill.id === row.skill_id)?.name || 'Indisponível'], ['valid_from', 'Desde', row => civilDate(row.valid_from)], ['valid_until', 'Até', row => row.valid_until ? civilDate(row.valid_until) : 'Sem fim cadastrado'], ['validation_status', 'Validação', badge]]} onEdit={scheduling ? record => onEdit({
          entity: 'employee_skill',
          record
        }) : null} /></>}
    </section>;
  };
  return <div className="b3-people-reference">
    <nav className="b3-reference-breadcrumb" aria-label="Localização"><Home className="size-4" /><ChevronRight className="size-3" /><span>Configurações</span><ChevronRight className="size-3" /><span>Pessoas</span></nav>
    <header className="b3-reference-directory-header"><div><h1>Referências de pessoas</h1><p>Cadastre e mantenha as referências utilizadas na gestão de pessoas.</p></div><div className="b3-header-search"><Search className="size-4" /><input aria-label="Buscar referências" placeholder="Buscar referências..." value={search} onChange={event => setSearch(event.target.value)} /></div><select aria-label="Filtrar referências por unidade" value={unit} onChange={event => setUnit(event.target.value)}><option value="all">Todas as unidades</option>{(data.employers || []).map(row => <option key={row.id} value={row.id}>{row.establishment_name || row.name}</option>)}</select></header>
    <div className="b3-reference-tabs" role="tablist" aria-label="Tipos de referências de pessoas">{sections.map(([id, title, Icon]) => <button type="button" role="tab" id={`people-reference-tab-${id}`} aria-controls={`people-reference-panel-${id}`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} key={id} onKeyDown={event => {
        const index = sections.findIndex(item => item[0] === id);
        const next = event.key === 'ArrowRight' ? (index + 1) % sections.length : event.key === 'ArrowLeft' ? (index + sections.length - 1) % sections.length : event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : null;
        if (next !== null) {
          event.preventDefault();
          setTab(sections[next][0]);
          event.currentTarget.parentElement.querySelectorAll('[role=tab]')[next].focus();
        }
      }} onClick={() => setTab(id)}><Icon className="size-5" />{title}</button>)}</div>
    {!hr && <p className="b3-source-note">A gestão de cadastros laborais e a homologação exigem autorização específica de RH.</p>}
    {panel(tab)}<div className="b3-reference-secondary-grid">{sections.filter(([id]) => id !== tab).map(([id]) => panel(id, true))}</div><details className="b3-more-people-tools"><summary>Mais configurações de pessoas</summary><p>Os vínculos de trabalho, as jornadas e a capacidade usam os mesmos registros autorizados do setor.</p><div>
      {hr && <><Link to={destination('/pessoas-capacidade', {
            view: 'analysis',
            editor: 'employee'
          })}>Novo colaborador</Link><Link to={destination('/pessoas-capacidade', {
            view: 'analysis',
            editor: 'employment'
          })}>Novo vínculo laboral</Link></>}
      {scheduling && <><Link to={destination('/capacidade-pessoas', {
            tab: 'coverage',
            editor: 'allocation'
          })}>Nova alocação</Link><Link to={destination('/capacidade-pessoas', {
            tab: 'coverage',
            editor: 'schedule'
          })}>Nova jornada individual</Link><Link to={destination('/capacidade-pessoas', {
            tab: 'models',
            editor: 'capacity_model'
          })}>Novo modelo de capacidade</Link><Link to={destination('/capacidade-pessoas', {
            tab: 'scenarios',
            editor: 'scenario'
          })}>Novo cenário</Link></>}
      <Link to={destination('/pessoas-capacidade', {
          view: 'team'
        })}>Equipe e supervisores</Link>{hr && <Link to={`${destination('/pessoas-capacidade', {
          view: 'analysis',
          section: 'lsm'
        })}#people-lsm-source`}>Fonte LSM e referências industriais</Link>}
    </div></details>{children}
  </div>;
}
