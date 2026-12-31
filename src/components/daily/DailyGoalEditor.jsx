import { plainCellName } from '@/lib/cellNames';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { useRef, useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Copy,
  FileDown,
  Save,
  Upload,
  CheckCircle2,
  Loader2,
  Lock,
  Info,
} from 'lucide-react';
import { goalSheetTemplate, goalsFromSheet, plain, readGoalSpreadsheet } from '@/lib/goalSpreadsheetImport';
import { brNumber, withoutThousands } from '@/lib/brNumber';
import { downloadBlob } from '@/lib/reportBranding';
import GoalSheetCheck from '@/components/daily/GoalSheetCheck';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { hasUserPermission } from '@/config/appRoutes';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { getEffectiveProductionGoals } from '@/lib/cellsGoalsService';
import { brDate, canMarkWorkday, isWorkdayFor, markWorkdayFor, weekdayName } from '@/lib/workdayCalendarService';
import {
  PRODUCTION_UNITS,
  getGoalUnitForCell,
  getProductionMetricRule,
  getUnitLabel,
  normalizeProductionUnit,
} from '@/lib/productionUnitRules';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const UNITS = [
  PRODUCTION_UNITS.SHEETS,
  PRODUCTION_UNITS.METERS,
  PRODUCTION_UNITS.PIECES,
  PRODUCTION_UNITS.COVERS,
  PRODUCTION_UNITS.VOLUMES,
];
const clean = (value) => String(value ?? '').trim();
const number = (value) => Math.max(0, brNumber(value) ?? 0);

export default function DailyGoalEditor({
  date,
  activeCells = [],
  onSaved,
}) {
  const { user } = useAuth();
  const { isLoggedIn: isOperatorLoggedIn } = useOperatorSession();
  const fileRef = useRef(null);
  const loadSequence = useRef(0);
  const [shift, setShift] = useState(SHIFTS[0]);
  const [cellName, setCellName] = useState(activeCells[0]?.name || '');
  const suggestedUnit = getGoalUnitForCell(cellName);
  const [unit, setUnit] = useState(suggestedUnit);
  const [capacity, setCapacity] = useState('');
  const [target, setTarget] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingGoal, setLoadingGoal] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [existingGoalId, setExistingGoalId] = useState(null);
  const [inheritedGoalDate, setInheritedGoalDate] = useState(null);
  const [sheet, setSheet] = useState(null);
  const canEditGoals = !isOperatorLoggedIn && (!Object.hasOwn(user?.permissions || {}, 'view_cells') || user.permissions.view_cells === true)
    && hasUserPermission(user, 'manage_cells', 'manage_goals');
  const selectedUnit = unit || suggestedUnit;

  // Meta salva em sábado, domingo ou dia marcado como não útil: os painéis não comparam produção
  // com meta nesse dia. Avisa na hora e, para quem pode, oferece marcar o dia como útil.
  const warnWhenNotWorkday = async ({ date: goalDate, cell, shift: goalShift }) => {
    try {
      if (await isWorkdayFor({ date: goalDate, cell, shift: goalShift })) return;
    } catch {
      return; // sem leitura do calendário, não há o que avisar
    }
    const day = `${brDate(goalDate)} (${weekdayName(goalDate)})`;
    toast.warning(`${day} é dia não útil no calendário`, {
      duration: 15000,
      description: canMarkWorkday(user)
        ? 'A meta foi salva e vale a partir do próximo dia útil. Para os painéis compararem a produção deste dia com a meta, marque-o como dia útil.'
        : 'A meta foi salva e vale a partir do próximo dia útil. Para comparar a produção deste dia com a meta, peça a um Gestor ou Administrador para marcá-lo como dia útil.',
      action: canMarkWorkday(user) ? {
        label: 'Marcar como dia útil',
        onClick: async () => {
          try {
            await markWorkdayFor({ date: goalDate, cell, shift: goalShift });
            toast.success(`${day} marcado como dia útil para ${plainCellName(cell)}, ${goalShift}.`);
            await onSaved?.();
          } catch (error) {
            toast.error(`Não foi possível marcar o dia como útil: ${error.message}`);
          }
        },
      } : undefined,
    });
  };

  useEffect(() => {
    if (!cellName && activeCells[0]?.name) setCellName(activeCells[0].name);
  }, [cellName, activeCells]);

  // Clear the previous selection before resolving another date/cell/shift.
  // A slow response for the old selection must never overwrite the new form.
  const loadExistingGoal = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const finalCell = clean(cellName);
    setExistingGoalId(null);
    setInheritedGoalDate(null);
    setCapacity('');
    setTarget('');
    setUnit(suggestedUnit);
    setLoadError(null);
    if (!finalCell || !date || !shift) {
      setLoadingGoal(false);
      return;
    }
    setLoadingGoal(true);
    try {
      const rows = await getEffectiveProductionGoals(date);
      if (sequence !== loadSequence.current) return;
      const canonicalTarget = getCanonicalCellKey(finalCell);
      const data = rows.find(
        (r) =>
          getCanonicalCellKey(r.cell_name || r.area_name) === canonicalTarget &&
          plain(r.shift) === plain(shift),
      );
      if (data) {
        const isExactDate = data.date === date;
        setExistingGoalId(isExactDate ? data.id : null);
        setInheritedGoalDate(isExactDate ? null : data.date);
        setUnit(normalizeProductionUnit(data.metric_unit, suggestedUnit));
        setCapacity(data.capacity != null ? String(data.capacity) : '');
        setTarget(data.target != null ? String(data.target) : '');
      }
    } catch (error) {
      if (sequence === loadSequence.current) setLoadError(error);
    } finally {
      if (sequence === loadSequence.current) setLoadingGoal(false);
    }
  }, [date, shift, cellName, suggestedUnit]);
  useEffect(() => {
    void loadExistingGoal();
    return () => {
      loadSequence.current += 1;
    };
  }, [loadExistingGoal]);

  const saveGoal = async () => {
    if (!canEditGoals) {
      toast.warning(
        'Acesso Restrito: Apenas perfis de Gestor e Supervisor têm permissão para cadastrar ou alterar metas de produção.',
      );
      return;
    }
    if (loadingGoal || loadError) return;
    const finalCell = clean(cellName);
    if (!finalCell) {
      toast.error('Selecione uma célula para salvar a meta.');
      return;
    }
    // Campo vazio gravava meta zero sem avisar e a célula passava a constar como "com meta".
    if (clean(target) === '' || !(number(target) > 0)) {
      toast.error('Informe a meta da célula, maior que zero. Para tirar uma meta, use Excluir na lista de metas vigentes.');
      return;
    }
    setSaving(true);
    try {
      const metricUnit = normalizeProductionUnit(selectedUnit);
      const metricRule = getProductionMetricRule({
        cell: finalCell,
        metric_unit: metricUnit,
      });
      // Dates/units remain explicit revisions. The server owns update timestamps.
      const { data: savedGoal, error } = await supabase
        .from('production_daily_goals')
        .upsert(
          {
            date,
            shift,
            cell_name: finalCell,
            area_name: finalCell,
            metric_unit: metricUnit,
            metric_unit_label: getUnitLabel(metricUnit),
            metric_name: metricRule.metricName,
            capacity: number(capacity),
            target: number(target),
          },
          { onConflict: 'date,shift,cell_name,metric_unit' },
        )
        .select('*')
        .single();
      if (error) throw error;
      if (!savedGoal?.id || savedGoal.date !== date)
        throw new Error(
          'O banco não confirmou a persistência da meta na data selecionada.',
        );
      setExistingGoalId(savedGoal.id);
      setInheritedGoalDate(null);
      toast.success(
        existingGoalId
          ? 'Meta atualizada com sucesso.'
          : 'Meta diária salva com sucesso.',
        {
          description: `Valor e unidade vigentes a partir de ${date.split('-').reverse().join('/')}, até a próxima revisão desta célula e turno.`,
        },
      );
      await onSaved?.();
      await loadExistingGoal();
      void warnWhenNotWorkday({ date, cell: finalCell, shift });
    } catch (error) {
      toast.error(
        /row-level security policy|permission denied/i.test(error.message || '')
          ? 'Acesso Restrito: Seu perfil de usuário não possui permissão no banco de dados para alterar metas.'
          : `Não foi possível salvar a meta: ${friendlyErrorMessage(error)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  const duplicatePreviousDay = async () => {
    if (!canEditGoals || loadingGoal || loadError) return;
    setSaving(true);
    try {
      const previous = new Date(`${date}T12:00:00Z`);
      previous.setUTCDate(previous.getUTCDate() - 1);
      const previousDate = previous.toISOString().slice(0, 10);
      // Copy what was effective yesterday, including inherited goals, not
      // obsolete unit rows or only records physically inserted yesterday.
      const effective = await getEffectiveProductionGoals(previousDate);
      const rows = effective.map((row) => ({
        date,
        shift: row.shift,
        cell_name: row.cell_name,
        area_name: row.area_name,
        metric_unit: row.metric_unit,
        metric_unit_label: row.metric_unit_label,
        metric_name: row.metric_name,
        capacity: row.capacity,
        target: row.target,
      }));
      if (!rows.length) {
        toast.info('O dia anterior não tem metas para duplicar.');
        return;
      }
      const { error } = await supabase
        .from('production_daily_goals')
        .upsert(rows, { onConflict: 'date,shift,cell_name,metric_unit' });
      if (error) throw error;
      toast.success('Metas vigentes do dia anterior duplicadas.');
      await onSaved?.();
      await loadExistingGoal();
    } catch (error) {
      toast.error(`Não foi possível duplicar as metas: ${friendlyErrorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const saveSheetGoals = async (goals) => {
    const { error } = await supabase
      .from('production_daily_goals')
      .upsert(goals, { onConflict: 'date,shift,cell_name,metric_unit' });
    if (error) throw error;
    setSheet(null);
    toast.success(goals.length === 1 ? '1 meta importada.' : `${goals.length} metas importadas.`);
    await onSaved?.();
    await loadExistingGoal();
  };
  const importValidGoals = async () => {
    setSaving(true);
    try { await saveSheetGoals(sheet.goals); }
    catch (error) { toast.error(`Não foi possível importar as metas: ${friendlyErrorMessage(error)}`); }
    finally { setSaving(false); }
  };
  const downloadTemplate = () => downloadBlob(new Blob([goalSheetTemplate({ cells: activeCells, date })], { type: 'text/csv;charset=utf-8' }), `modelo-de-metas-${date}.csv`);

  const importGoals = async (event) => {
    if (!canEditGoals || loadingGoal || loadError) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setSaving(true);
    setSheet(null);
    try {
      const { rows, date1904 } = await readGoalSpreadsheet(file);
      const checked = goalsFromSheet(rows, { cells: activeCells, date, shift, date1904 });
      if (!checked.goals.length && !checked.problems.length) {
        toast.error('Não encontrei linhas de metas na planilha.', { description: 'Baixe o modelo: ele já vem com as células e os turnos deste setor.' });
        return;
      }
      // Com qualquer linha errada, nada é gravado antes de a pessoa ver o que está errado.
      if (checked.problems.length) return setSheet({ ...checked, file: file.name });
      await saveSheetGoals(checked.goals);
    } catch (error) {
      toast.error(`Não foi possível importar as metas: ${friendlyErrorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };
  const isEditing = !!existingGoalId;
  const fieldsDisabled =
    !canEditGoals || loadingGoal || saving || Boolean(loadError);

  const status = loadingGoal ? { tone: 'quiet', Icon: Loader2, text: 'Carregando meta…' }
    : !canEditGoals ? { tone: 'warning', Icon: Lock, text: 'Somente leitura. A alteração é restrita a supervisores e gestores.' }
    : isEditing ? { tone: 'done', Icon: CheckCircle2, text: 'Meta cadastrada neste dia. Você está editando.' }
    : inheritedGoalDate ? { tone: 'info', Icon: Info, text: `Meta herdada de ${brDate(inheritedGoalDate)}. Salve para personalizar o dia.` }
    : null;

  return (
    <section className="cl-panel daily-goal" aria-label="Metas por célula e unidade">
      <header className="cl-panel-head">
        <h2>Metas por célula e unidade</h2>
        <p>Vale a partir de {brDate(date)}, até uma nova revisão.</p>
      </header>
      <div className="cl-form daily-goal-fields">
        {status && (
          <p className="cl-note" data-tone={status.tone}>
            <status.Icon className={`size-4 ${loadingGoal ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{status.text}</span>
          </p>
        )}
        {loadError && (
          <div role="alert" className="cl-note" data-tone="danger">
            <span>
              Não foi possível confirmar a meta vigente. Nenhum valor foi
              substituído.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={loadExistingGoal}
            >
              Tentar novamente
            </Button>
          </div>
        )}
        <div className="cl-field">
          <Label>Célula</Label>
          <Select
            value={cellName}
            onValueChange={setCellName}
            disabled={!canEditGoals || saving}
          >
            <SelectTrigger aria-label="Célula da meta">
              <SelectValue placeholder="Selecione">
                {cellName ? (
                  <span className="cl-group">
                    <CellIcon cell={cellName} className="size-6 rounded-md" />
                    <span className="truncate">{cellName}</span>
                  </span>
                ) : undefined}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {activeCells.map((cell) => (
                <SelectItem key={cell.id || cell.name} value={cell.name}>
                  {cell.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="cl-field">
          <Label>Turno</Label>
          <Select
            value={shift}
            onValueChange={setShift}
            disabled={!canEditGoals || saving}
          >
            <SelectTrigger aria-label="Turno da meta">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SHIFTS.map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="cl-field">
          <Label>Unidade</Label>
          <Select
            value={selectedUnit}
            onValueChange={setUnit}
            disabled={fieldsDisabled}
          >
            <SelectTrigger aria-label="Unidade da meta">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNITS.map((item) => (
                <SelectItem key={item} value={item}>
                  {getUnitLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="cl-field">
          <Label>Meta</Label>
          <Input
            type="number"
            min="0"
            aria-label="Valor da meta"
            data-goal-target="true"
            disabled={fieldsDisabled}
            value={target}
            onChange={(event) => setTarget(withoutThousands(event.target.value))}
            placeholder="0"
          />
        </div>
        <div className="cl-field">
          <Label>Capacidade</Label>
          <Input
            type="number"
            min="0"
            aria-label="Capacidade da meta"
            disabled={fieldsDisabled}
            value={capacity}
            onChange={(event) => setCapacity(withoutThousands(event.target.value))}
            placeholder="0"
          />
        </div>
        <p className="cl-help">
          A revisão define valor e unidade somente para a célula, turno e
          vigência selecionados. Trocar a unidade não converte apontamentos
          antigos nem altera outros turnos.
        </p>
        <Button
          type="button"
          className="cl-submit"
          onClick={saveGoal}
          disabled={fieldsDisabled}
          title={
            !canEditGoals
              ? 'Apenas perfis de Gestor e Supervisor podem alterar metas'
              : undefined
          }
        >
          <Save className="size-4" />
          {isEditing ? 'Atualizar meta' : 'Salvar meta'}
        </Button>
        <div className="cl-form-more" role="group" aria-label="Várias metas de uma vez">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={duplicatePreviousDay}
            disabled={fieldsDisabled}
          >
            <Copy className="size-4" />Duplicar dia anterior
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileRef.current?.click()}
            disabled={fieldsDisabled}
          >
            <Upload className="size-4" />Importar planilha
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={downloadTemplate}
            disabled={!activeCells.length}
          >
            <FileDown className="size-4" />Baixar modelo
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={importGoals}
            disabled={fieldsDisabled}
          />
        </div>
        {sheet ? <GoalSheetCheck sheet={sheet} saving={saving} onImport={importValidGoals} onChooseAnother={() => fileRef.current?.click()} onClose={() => setSheet(null)} /> : null}
      </div>
    </section>
  );
}
