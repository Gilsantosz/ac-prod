import { resolveReportPeriod } from '../_shared/reportTime.mjs';
import { attachReportCaptureTimes, reportEntryQueryDates, selectClosedShiftEntries } from '../_shared/productionReports/reportData.mjs';
import { recordedProductionQuantity } from '../_shared/productionReports/manualDeliveryMessage.mjs';
function getSaoPauloDateString(offsetDays = 0) {
  const d = new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(d);
}

function normalizeGoalKey(goal: any) {
  const normalize = (value: unknown) => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return [
    normalize(goal.cell_name || goal.cell),
    String(goal.shift || '').trim(),
    String(goal.metric_unit || goal.unit || 'pieces').trim().toLowerCase(),
  ].join('||');
}

function dateRange(fromDate: string, toDate: string) {
  const dates: string[] = [];
  const cursor = new Date(`${fromDate}T12:00:00Z`);
  const end = new Date(`${toDate}T12:00:00Z`);
  while (cursor <= end && dates.length < 3700) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function materializeEffectiveGoals(priorGoals: any[], rangeGoals: any[], fromDate: string, toDate: string) {
  const latest = new Map<string, any>();
  [...priorGoals].reverse().forEach((goal) => latest.set(normalizeGoalKey(goal), goal));
  const exactByDate = new Map<string, any[]>();
  rangeGoals.forEach((goal) => {
    const list = exactByDate.get(goal.date) || [];
    list.push(goal);
    exactByDate.set(goal.date, list);
  });

  return dateRange(fromDate, toDate).flatMap((date) => {
    (exactByDate.get(date) || []).forEach((goal) => latest.set(normalizeGoalKey(goal), goal));
    return [...latest.values()].map((goal) => ({
      ...goal,
      date,
      inherited_from_date: goal.date === date ? null : goal.date,
    }));
  });
}

export async function fetchReportDataForType(supabase: any, type: string, schedule: any) {
  const today = getSaoPauloDateString(0);
  const yesterday = getSaoPauloDateString(-1);
  const filters = schedule.filter_snapshot && typeof schedule.filter_snapshot === 'object'
    ? schedule.filter_snapshot
    : {};
  const validDate = (value: unknown) => (
    /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null
  );
  const explicitDate = /^\d{4}-\d{2}-\d{2}$/.test(String(schedule.report_date || ''))
    ? String(schedule.report_date)
    : null;
  const explicitStart = validDate(schedule.report_start_date) || validDate(filters.startDate) || explicitDate;
  const explicitEnd = validDate(schedule.report_end_date) || validDate(filters.endDate) || explicitStart;
  const targetDate = explicitDate
    || (schedule.period_mode === 'previous_day' ? yesterday : today);

  const toList = (value: unknown) => (
    Array.isArray(value) ? value.map(String).map((item) => item.trim()).filter(Boolean) : []
  );
  const normalizedCells = toList(filters.cells).length
    ? toList(filters.cells)
    : toList(schedule.cell_filter);
  const normalizedShifts = toList(filters.shifts).length
    ? toList(filters.shifts)
    : toList(schedule.shift_filter);
  const requestedLots = [...new Set([
    ...toList(filters.lots),
    String(filters.lotCode || '').trim(),
    String(filters.clientLotCode || '').trim(),
  ].filter(Boolean))];
  const includesText = (value: unknown, term: unknown) => (
    !String(term || '').trim()
    || String(value || '').toLocaleLowerCase('pt-BR').includes(String(term).trim().toLocaleLowerCase('pt-BR'))
  );
  const matchesEntry = (entry: any) => {
    if (requestedLots.length && !requestedLots.some((lot) => includesText(entry.lot_code, lot))) return false;
    if (filters.generalLotCode && !includesText(
      `${entry.general_lot_code || ''} ${entry.load_number || ''}`,
      filters.generalLotCode,
    )) return false;
    if (!includesText(entry.operator, filters.operator)) return false;
    if (!includesText(entry.order_number, filters.order)) return false;
    if (!includesText(entry.load_number, filters.loadNumber)) return false;
    if (!includesText(`${entry.product_code || ''} ${entry.product_name || ''}`, filters.product)) return false;
    if (!includesText(
      `${entry.customer_name || ''} ${entry.customer_trade_name || ''} ${entry.customer_legal_name || ''}`,
      filters.client,
    )) return false;
    if (!includesText(entry.customer_legal_name, filters.customerLegalName)) return false;
    if (!includesText(`${entry.route_code || ''} ${entry.route_name || ''}`, filters.route)) return false;
    if (filters.finalizationDate && entry.finalization_date !== filters.finalizationDate) return false;
    if (!includesText(entry.pallet_number, filters.palletNumber)) return false;
    if (!includesText(entry.process_step || entry.step_code, filters.stage)) return false;
    if (filters.status && entry.status !== filters.status) return false;
    if (filters.approvalStatus && entry.approval_status !== filters.approvalStatus) return false;
    if (filters.onlyWithScrap && Number(entry.scrap || 0) <= 0) return false;
    if (filters.onlyWithDowntime && Number(entry.downtime || 0) <= 0) return false;
    return true;
  };
  const hasEntityScope = requestedLots.length > 0 || [
    'generalLotCode',
    'operator',
    'order',
    'loadNumber',
    'product',
    'client',
    'customerLegalName',
    'route',
    'finalizationDate',
    'palletNumber',
    'stage',
    'status',
    'approvalStatus',
  ].some((field) => String(filters[field] || '').trim())
    || filters.onlyWithScrap === true
    || filters.onlyWithDowntime === true
    || filters.onlyWithOccurrence === true;

  const applyProductionFilters = (query: any, cellColumn: string) => {
    if (normalizedCells.length > 0) {
      query = query.in(cellColumn, normalizedCells);
    }
    if (normalizedShifts.length > 0) {
      query = query.in('shift', normalizedShifts);
    }
    return query;
  };

  const applyDateRange = (query: any, fromDate: string | null, toDate: string | null) => {
    if (fromDate) query = query.gte('date', fromDate);
    if (toDate) query = query.lte('date', toDate);
    return query;
  };

  const fetchProductionBundle = async (fromDate: string | null, toDate: string | null) => {
    const period = schedule.period_mode === 'closed_shift'
      ? resolveReportPeriod(schedule, new Date(), {
        ...(fromDate ? { date: fromDate } : {}), cells: normalizedCells, shifts: normalizedShifts,
      }) : null;
    if (period && fromDate && toDate && fromDate !== toDate) throw new Error('REPORT_PERIOD_INVALID');
    const dates = period ? reportEntryQueryDates(fromDate || period.from, toDate || period.to, period)
      : { from: fromDate, to: toDate };
    let entriesQuery = supabase
      .from('production_entries')
      .select('*');
    entriesQuery = applyDateRange(entriesQuery, dates.from, dates.to);
    entriesQuery = applyProductionFilters(entriesQuery, 'cell');

    let goalsQuery = supabase
      .from('production_daily_goals')
      .select('*');
    goalsQuery = applyDateRange(goalsQuery, fromDate, toDate);
    goalsQuery = applyProductionFilters(goalsQuery, 'cell_name');

    let occurrencesQuery = null;
    if (filters.onlyWithOccurrence === true) {
      occurrencesQuery = supabase.from('occurrences').select('date,shift,cell,lot_code');
      occurrencesQuery = applyDateRange(occurrencesQuery, fromDate, toDate);
      occurrencesQuery = applyProductionFilters(occurrencesQuery, 'cell');
    }

    const [entriesResult, goalsResult, occurrencesResult, priorGoalsResult] = await Promise.all([
      entriesQuery,
      goalsQuery,
      occurrencesQuery || Promise.resolve({ data: [], error: null }),
      fromDate && !hasEntityScope
        ? supabase
          .from('production_daily_goals')
          .select('*')
          .lt('date', fromDate)
          .order('date', { ascending: false })
          .limit(1000)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (entriesResult.error) throw entriesResult.error;
    if (goalsResult.error) throw goalsResult.error;
    if (occurrencesResult.error) throw occurrencesResult.error;
    if (priorGoalsResult.error) throw priorGoalsResult.error;
    const occurrenceKeys = new Set((occurrencesResult.data || [])
      .filter((item: any) => (
        !requestedLots.length || requestedLots.some((lot) => includesText(item.lot_code, lot))
      ))
      .map((item: any) => `${item.date}|${item.shift}|${item.cell}`));
    const matchingEntries = (entriesResult.data || []).filter((entry: any) => (
      matchesEntry(entry)
      && (
        filters.onlyWithOccurrence !== true
        || occurrenceKeys.has(`${entry.date}|${entry.shift}|${entry.cell}`)
      )
    ));
    const capturedEntries = await attachReportCaptureTimes(supabase, matchingEntries, period);
    const entries = selectClosedShiftEntries(capturedEntries, period);
    const effectiveGoals = !hasEntityScope && fromDate && toDate
      ? materializeEffectiveGoals(
        priorGoalsResult.data || [],
        goalsResult.data || [],
        fromDate,
        toDate,
      )
      : (goalsResult.data || []);

    return {
      entries,
      // Metas de toda a célula não são comparáveis a um recorte por lote,
      // cliente, produto ou operador; nesse caso, não exibimos uma meta enganosa.
      goals: hasEntityScope ? [] : effectiveGoals,
      fromDate,
      toDate,
    };
  };

  if (type === 'daily_production' || type === 'shift_closure') {
    if (filters.allHistory === true && !explicitStart && !explicitEnd) {
      const bundle=await fetchProductionBundle(null,null);return {...bundle,entries:bundle.entries.filter((entry:any)=>recordedProductionQuantity(entry)>0)};
    }
    const bundle=await fetchProductionBundle(explicitStart || targetDate,explicitEnd || explicitStart || targetDate);
    return {...bundle,entries:bundle.entries.filter((entry:any)=>recordedProductionQuantity(entry)>0)};
  }

  if (type === 'oee') {
    if (filters.allHistory === true && !explicitStart && !explicitEnd) {
      return fetchProductionBundle(null, null);
    }
    // Fechamentos manuais preservam o intervalo solicitado. Relatórios OEE
    // recorrentes sem intervalo explícito continuam cobrindo os últimos 7 dias.
    const fromDate = explicitStart || (explicitDate ? targetDate : getSaoPauloDateString(-6));
    const toDate = explicitEnd || targetDate;
    return fetchProductionBundle(fromDate, toDate);
  }


  const complete=async(factory:()=>any)=>{
    const rows:any[]=[];
    for(let offset=0;offset<100000;offset+=1000){const {data,error}=await factory().range(offset,offset+999);if(error || !Array.isArray(data))throw new Error('REPORT_QUERY_INCOMPLETE');rows.push(...data);if(data.length<1000)return rows;}
    throw new Error('REPORT_QUERY_INCOMPLETE');
  };
  const lotQuery=()=>{
    let query=supabase.from('production_lots').select('*');
    if(normalizedCells.length)query=query.in('current_cell',normalizedCells);
    return query;
  };
  // The delivery deadline belongs to the order. Read both relations through
  // the sector transport, avoiding ambiguous lot->order foreign keys and
  // preserving the legacy order_id fallback used by traceability.
  const fetchLots=async(packaging=false)=>{
    const lots=await complete(()=>{
      const q=lotQuery().order('id');
      return packaging?q.eq('status','packaging'):q;
    });
    const ids=[...new Set(lots.map(l=>l.production_order_id || l.order_id).filter(Boolean))];
    const orders=new Map<string,any>();
    for(let i=0;i<ids.length;i+=200){
      const batch=ids.slice(i,i+200);
      const rows=await complete(()=>supabase.from('production_orders')
        .select('id,order_code,delivery_date,finalization_date').in('id',batch).order('id'));
      rows.forEach(o=>orders.set(o.id,o));
    }
    return lots.map(l=>{
      const order=orders.get(l.production_order_id || l.order_id) || null;
      return {...l,production_orders:order,delivery_date:order?.delivery_date || order?.finalization_date || null};
    });
  };
  const unfinished=(lot:any)=>!['finished','completed','shipped','cancelled'].includes(lot.status)
    && lot.current_stage!=='completed';
  const delayed=(lot:any)=>unfinished(lot) && lot.delivery_date && lot.delivery_date.slice(0,10)<today;
  if(type==='traceability_pending')return (await fetchLots()).filter(unfinished);
  if(type==='lots_delayed')return (await fetchLots()).filter(delayed);
  if(type==='packaging_pending')return fetchLots(true);
  if(type==='shipping_pending')return complete(()=>{
    let query=supabase.from('packages').select('*, shipments(*), production_lots!inner(current_cell)').neq('status','shipped').order('id');
    if(normalizedCells.length)query=query.in('production_lots.current_cell',normalizedCells);
    return query;
  });
  if(type==='executive_summary'){
    const [delayedLots,activeOccurrences]=await Promise.all([
      fetchLots().then(lots=>lots.filter(delayed)),
      complete(()=>{let q=supabase.from('occurrences').select('*').eq('status','open').order('id');if(normalizedCells.length)q=q.in('cell',normalizedCells);return q;})
    ]);
    return {delayedCount:delayedLots.length,activeOccurrences};
  }
  return [];
}
