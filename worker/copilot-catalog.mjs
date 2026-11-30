// Catálogo principal (tabelas mais usadas, descritas no prompt). As demais são
// achadas pela descoberta automática (copilot-discovery.mjs). Só leitura (GET), com o JWT do usuário e o setor pedido:
// valem as mesmas políticas RLS das telas. Só as colunas listadas aqui podem ser
// lidas ou filtradas — campos sensíveis (credenciais, bloqueios de login) ficam fora.
export const CATALOG = {
  production_entries: {
    about: 'Apontamentos e baixas de produção por célula/turno (quantidade realizada, unidade, origem, aprovação).',
    columns: ['id', 'date', 'hour', 'shift', 'cell', 'realized_quantity', 'produced', 'target', 'scrap', 'downtime', 'metric_unit', 'source', 'entry_mode', 'is_manual', 'is_rework', 'approval_status', 'operator_name_snapshot', 'machine_name', 'lot_code', 'order_number', 'customer_name', 'product_name', 'pcp_import_batch_id', 'created_at'],
  },
  production_collection_events: {
    about: 'Bipagens da coleta (leitura de peça na estação): célula, operador, peça, lote, pedido, resultado e horários. Tabela pesada: SEMPRE filtre created_at (gte, janela de poucos dias) ou lote/pedido; para "última coleta" prefira ultimas_movimentacoes.',
    columns: ['id', 'created_at', 'occurred_at', 'processed_at', 'date', 'hour', 'shift', 'cell_name', 'station_name', 'machine_name', 'operator_name_snapshot', 'piece_code', 'lot_code', 'general_lot_code', 'order_number', 'customer_name', 'status', 'result_status', 'final_reason_code', 'reader_type', 'is_manual'],
  },
  production_daily_goals: {
    about: 'Metas diárias por data, turno, célula e unidade.',
    columns: ['date', 'shift', 'cell_name', 'area_name', 'metric_unit', 'capacity', 'target'],
  },
  promob_import_batches: {
    about: 'Lotes gerais importados do PCP (código do lote geral, progresso, peças totais/concluídas/pendentes, faltantes documentadas, encerramento).',
    columns: ['id', 'general_lot_code', 'file_name', 'customer_name', 'status', 'total_parts', 'completed_parts', 'pending_parts', 'progress_percent', 'total_operations', 'completed_operations', 'documented_missing_parts', 'customers_count', 'client_lots_count', 'imported_at', 'created_at', 'production_completed_at', 'production_closed_at', 'production_archived'],
  },
  production_lots: {
    about: 'Lotes por pedido/cliente dentro do lote geral (etapa atual, status, progresso, quantidades, bloqueio).',
    columns: ['id', 'lot_code', 'general_lot_code', 'order_number', 'customer_name', 'product_name', 'current_stage', 'current_step', 'current_cell', 'status', 'current_status', 'priority', 'progress_percent', 'planned_quantity', 'produced_quantity', 'pending_quantity', 'missing_count', 'rework_count', 'scrap_count', 'blocked_reason', 'planned_start', 'planned_end', 'actual_start', 'actual_end', 'pcp_import_batch_id', 'created_at', 'closed_at'],
  },
  production_orders: {
    about: 'Pedidos (número, cliente, carga, entrega, cidade, status).',
    columns: ['id', 'order_number', 'order_code', 'system_order_number', 'customer_order_number', 'load_number', 'customer_name', 'customer_trade_name', 'city', 'state', 'delivery_region', 'delivery_date', 'finalization_date', 'priority', 'status', 'created_at'],
  },
  production_pieces: {
    about: 'Peças físicas (código de rastreabilidade de 8 dígitos, medidas em mm, material, etapa atual, status, rota, reposição, bloqueio). order_number, general_lot_code e pcp_import_batch_id costumam estar vazios: o vínculo com pedido é lot_id → production_lots.id.',
    columns: ['id', 'lot_id', 'traceability_code', 'piece_code', 'piece_name', 'description', 'material', 'color', 'length', 'width', 'thickness', 'quantity', 'environment_name', 'module_name', 'current_stage', 'status', 'production_status', 'route_steps', 'completed_steps', 'is_replacement', 'replacement_status', 'is_blocked', 'block_reason', 'is_rework', 'packaging_status', 'lot_code', 'general_lot_code', 'order_number', 'customer_name', 'pcp_import_batch_id', 'is_active', 'updated_at'],
  },
  replacement_orders: {
    about: 'Reposições de peças (código, motivo, status, célula de origem, defeito, datas de aprovação/liberação/conclusão).',
    columns: ['id', 'replacement_code', 'status', 'priority', 'reason', 'defect_name', 'origin_cell_name', 'rejection_stage', 'lot_code', 'general_lot_code', 'order_number', 'customer_name', 'environment_name', 'operator_name', 'created_at', 'approved_at', 'released_at', 'completed_at', 'cancelled_at'],
  },
  alert_logs: {
    about: 'Alertas MES (mensagem, severidade, célula, resolvido ou não, ocorrências, datas).',
    columns: ['id', 'message', 'severity', 'cell', 'source', 'resolved', 'resolved_at', 'resolution_source', 'occurrence_count', 'first_triggered_at', 'last_detected_at', 'triggered_at', 'date'],
  },
  occurrences: {
    about: 'Ocorrências e paradas (motivo, categoria, duração em minutos, célula, máquina, lote/pedido, status).',
    columns: ['id', 'date', 'shift', 'cell', 'reason', 'reason_category', 'occurrence_type', 'downtime', 'duration_minutes', 'started_at', 'ended_at', 'severity', 'status', 'operator', 'lot_code', 'order_number', 'customer_name', 'piece_code', 'downtime_reason_code', 'created_at'],
  },
  quality_nonconformities: {
    about: 'Não conformidades de qualidade (defeito, quantidade, severidade, disposição, status, célula, 6M, prazos).',
    columns: ['id', 'nc_code', 'defect_code', 'defect_name', 'quantity', 'severity', 'disposition', 'status', 'six_m_category', 'cell_name', 'stage_name', 'operator_name', 'lot_code', 'order_number', 'customer_name', 'detected_at', 'opened_at', 'deadline', 'closed_at', 'created_at'],
  },
  pcp_order_load_assignments: { about: 'Vínculo entre carga e pedido de cada lote importado (para cruzar lote, pedido e carga use cruzar_lote_pedido_carga).', columns: ['batch_id', 'order_number', 'load_code', 'updated_at'] },
  customer_covers: {
    about: 'Capas de cliente do lote geral (código da capa, status, fechamento e expedição).',
    columns: ['id', 'general_lot_code', 'customer_name_exact', 'cover_code', 'status', 'closed_at', 'shipped_at', 'created_at'],
  },
  shipments: {
    about: 'Expedições (código, transportadora, veículo, status, data de saída).',
    columns: ['id', 'shipment_code', 'carrier', 'vehicle', 'status', 'shipped_at', 'created_at'],
  },
  packages: {
    about: 'Volumes de embalagem (código, número do volume, status, itens, fechamento).',
    columns: ['id', 'package_code', 'volume_number', 'status', 'total_items', 'closed_at', 'created_at'],
  },
  cells: { about: 'Células produtivas.', columns: ['id', 'name', 'description', 'active', 'goal_mode'] },
  operators: {
    about: 'Operadores (nome, função, célula principal, turno, ativo). Sem dados de acesso.',
    columns: ['id', 'name', 'role', 'active', 'primary_cell', 'shift', 'last_login_at', 'shift_start_time', 'shift_end_time'],
  },
};

export const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'ilike', 'in', 'is'];
export const MAX_ROWS = 200;

export function catalogPrompt() {
  return Object.entries(CATALOG).map(([table, { about, columns }]) => `- ${table}: ${about} Colunas: ${columns.join(', ')}.`).join('\n');
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Monta a consulta PostgREST validando tabela, colunas, operadores e limites. Lança Error em pedido inválido. */
export function buildCatalogQuery(args, discovered) {
  const table = String(args?.tabela || '');
  // Fora do catálogo principal, vale a entrada vinda da descoberta automática.
  const entry = Object.hasOwn(CATALOG, table) ? CATALOG[table] : discovered;
  if (!entry) throw new Error(`Tabela não liberada: ${table || '(vazia)'}.`);
  const allowed = new Set(entry.columns);
  const requested = (Array.isArray(args.colunas) ? args.colunas : String(args.colunas || '').split(','))
    .map((c) => String(c).trim()).filter(Boolean);
  const columns = requested.length ? requested : entry.columns;
  for (const column of columns) if (!allowed.has(column)) throw new Error(`Coluna não liberada em ${table}: ${column}.`);
  const query = new URLSearchParams({ select: columns.join(',') });
  for (const filter of (Array.isArray(args.filtros) ? args.filtros : []).slice(0, 8)) {
    const column = String(filter?.coluna || ''); const op = String(filter?.operador || 'eq');
    if (!IDENT.test(column) || !allowed.has(column)) throw new Error(`Filtro em coluna não liberada: ${column}.`);
    if (!OPERATORS.includes(op)) throw new Error(`Operador não suportado: ${op}.`);
    let value = filter?.valor;
    if (op === 'in') value = `(${(Array.isArray(value) ? value : String(value).split(',')).map((v) => `"${String(v).trim().replace(/"/g, '')}"`).join(',')})`;
    else if (op === 'is') { value = String(value).toLowerCase(); if (!['null', 'true', 'false'].includes(value)) throw new Error('Operador "is" aceita null, true ou false.'); }
    else if (op === 'ilike') value = `*${String(value ?? '').replace(/[*%]/g, '')}*`;
    else value = String(value ?? '');
    query.append(column, `${op}.${value}`);
  }
  const order = String(args.ordenar || '').trim();
  if (order) {
    const [column, dir = 'asc'] = order.split('.');
    if (!allowed.has(column) || !['asc', 'desc'].includes(dir)) throw new Error(`Ordenação inválida: ${order}.`);
    query.set('order', `${column}.${dir}.nullslast`);
  }
  const limit = Math.min(MAX_ROWS, Math.max(1, Math.round(Number(args.limite) || 50)));
  query.set('limit', String(limit));
  return { table, query, limit };
}
