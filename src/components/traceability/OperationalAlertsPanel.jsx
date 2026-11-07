import { lazy, Suspense, useState, useMemo, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import {
  BellRing, RefreshCw, AlertTriangle, AlertCircle, CheckCircle,
  MapPin, Cpu, User, Box, Truck, Landmark, Search, Clock, History, FileText,
  Barcode, Ruler, Send, RotateCcw, ClipboardList
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabaseClient';
import { fetchMesAlerts, fetchMesAlertPage, countAlerts, formatAlertMessage } from '@/lib/mesAlertsDashboard';
import { MES_ALERT_QUERY_OPTIONS } from '@/lib/mesAlertQueryPolicy';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useAuth } from '@/lib/AuthContext';
import { formatPieceOrientingHeader } from '@/lib/pieceFormat';
import { requestPieceReplacement } from '@/lib/collectionService';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog';
import {
  resolveAlertManually
} from '@/lib/operationalAlertService';
import { useOperationalAlertDiagnostics } from '@/hooks/useOperationalAlertDiagnostics';
import AlertDiagnosticStatus from './AlertDiagnosticStatus';
import MesAlertOverview from './MesAlertOverview';
import MesAlertRules from './MesAlertRules';
import { mesAlertFullDetailTarget } from '@/lib/mesAlertDetailNavigation';

const MesAlertFullDetailDialog = lazy(() => import('./MesAlertFullDetailDialog'));
import { CONSULTATION_PIECE_DIALOG_CLASS } from '@/components/consultation/ConsultationPieceDetailContent';

function FullAlertDetailButton({ piece, lot, alert, onOpen }) {
  const target = mesAlertFullDetailTarget({ piece, lot, alert });
  return target ? <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={event => onOpen(target, event.currentTarget)}><FileText className="size-3.5" />Detalhamento completo</Button> : null;
}

const STAGE_CODE_TO_NAME = {
  cut: 'Corte',
  edge: 'Borda',
  drill: 'Furação',
  cnc: 'Usinagem',
  joinery: 'Marcenaria',
  separation: 'Separação',
  packaging: 'Embalagem',
  shipping: 'Expedição'
};

export function getStageDisplayName(stage) {
  if (!stage) return 'Geral';
  const clean = stage.trim().toLowerCase();
  if (STAGE_CODE_TO_NAME[clean]) return STAGE_CODE_TO_NAME[clean];
  const matched = Object.entries(STAGE_CODE_TO_NAME).find(([k, v]) => v.toLowerCase() === clean);
  if (matched) return matched[1];
  return stage;
}

export function getAlertSignature(alert) {
  return String(alert?.signature || `alert:${alert?.id || 'sem-id'}`);
}

export function getAlertType(alert) {
  const signature = getAlertSignature(alert);
  return signature.includes(':') ? signature.split(':')[0] : 'alerta';
}

export function getAlertTypeLabel(type) {
  switch (type) {
    case 'stuck_pieces_group': return 'Peças Retidas';
    case 'late_lot': return 'Lote Atrasado';
    case 'blocked_lot': return 'Lote Bloqueado';
    case 'pending_rework': return 'Retrabalho Pendente';
    case 'pending_replacement': return 'Reposição Pendente';
    case 'incomplete_package': return 'Embalagem Incompleta';
    case 'collection_error': return 'Erro de Coleta';
    case 'stuck_collection': return 'Coleta Travada';
    case 'high_rejections': return 'Rejeição Anormal';
    case 'high_duplicates': return 'Leitura Duplicada';
    case 'special_piece': return 'Peça Especial';
    case 'pending_special_piece': return 'Peça Especial';
    case 'automation_rule': return 'Regra de Automação';
    default: return type;
  }
}

export function getAlertKind(alert) {
  return alert?.metadata?.type || getAlertType(alert);
}

function getAlertDetailsTitle(alert) {
  switch (getAlertKind(alert)) {
    case 'high_duplicates':
      return 'Detalhes das Leituras Duplicadas';
    case 'collection_error':
      return 'Detalhes das Peças Não Registradas';
    case 'stuck_collection':
      return 'Detalhes da Coleta Travada';
    case 'high_rejections':
      return 'Detalhes das Rejeições';
    default:
      return 'Detalhes da Retenção MES';
  }
}

function getAlertDetailsDescription(alert) {
  switch (getAlertKind(alert)) {
    case 'high_duplicates':
      return 'Leituras repetidas encontradas no período do alerta, com código lido, pedido, cliente e célula.';
    case 'collection_error':
      return 'Tentativas de leitura que não foram registradas corretamente, incluindo código lido e motivo retornado.';
    case 'stuck_collection':
      return 'Coleta que ficou presa no processamento e precisa de conferência operacional.';
    case 'high_rejections':
      return 'Ocorrências de rejeição registradas no período do alerta.';
    default:
      return 'Informações detalhadas sobre onde a peça está retida e sua origem.';
  }
}

function getAlertWindow(alert) {
  const end = new Date(alert?.triggered_at || alert?.created_at || Date.now());
  const safeEnd = Number.isNaN(end.getTime()) ? new Date() : end;
  const start = new Date(safeEnd.getTime() - 60 * 60 * 1000);
  const paddedEnd = new Date(safeEnd.getTime() + 5 * 60 * 1000);
  return { start: start.toISOString(), end: paddedEnd.toISOString() };
}

export function getAlertDate(alert) {
  const date = alert?.triggered_at || alert?.created_at || alert?.created_date || alert?.date;
  if (!date) return '';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleString('pt-BR');
}

function getOriginQuery(alert) {
  const signature = getAlertSignature(alert);
  const parts = signature.split(':');
  if (parts.length > 1 && parts[0] !== 'alert') return parts[1];
  const metadata = alert?.metadata || {};
  return metadata.piece_id || metadata.lot_id || metadata.production_order_id || '';
}

function firstValue(...values) {
  return values.find((value) => value !== undefined && value !== null && String(value).trim() !== '') || null;
}

function getRelationObject(row, key) {
  const value = row?.[key];
  return Array.isArray(value) ? value[0] : value;
}

export function getPieceTraceabilityCode(piece) {
  const candidates = [
    piece?.traceability_code,
    piece?.piece_uid,
    piece?.piece_code,
    piece?.tag_value,
    piece?.raw_value,
    piece?.normalized_value,
    piece?.barcode_raw,
    piece?.barcode_normalized,
  ].filter(Boolean).map(String);

  return candidates.find((candidate) => /^\d{8}$/.test(candidate.trim()))
    || candidates[0]
    || 'N/A';
}

export function formatPieceMeasure(piece) {
  const width = firstValue(piece?.width, piece?.width_mm, piece?.cut_width);
  const thickness = firstValue(piece?.thickness, piece?.thickness_mm);
  const length = firstValue(piece?.length, piece?.length_mm, piece?.height, piece?.height_mm, piece?.cut_length);

  if (width && thickness && length) return `${width} x ${thickness} x ${length} mm`;
  if (width && length) return `${width} x ${length} mm`;
  return firstValue(piece?.measure, piece?.measurement, piece?.dimensions, piece?.dimension) || 'N/A';
}

export function getPieceOrderLabel(piece, lot, source) {
  const order = getRelationObject(piece, 'production_orders') || getRelationObject(lot, 'production_orders');
  return firstValue(
    order?.order_number,
    order?.customer_order_number,
    order?.system_order_number,
    order?.order_code,
    piece?.order_number,
    source?.order_number,
    source?.production_order_number,
    lot?.order_number
  ) || 'N/A';
}

export function getPieceCustomerLabel(piece, lot, alert, source) {
  const order = getRelationObject(piece, 'production_orders') || getRelationObject(lot, 'production_orders');
  const pieceLot = getRelationObject(piece, 'production_lots');
  return firstValue(
    order?.customer_trade_name,
    order?.customer_legal_name,
    order?.customer_name,
    piece?.customer_name,
    source?.customer_name,
    source?.client_name,
    pieceLot?.customer_name,
    lot?.customer_name,
    alert?.metadata?.customer_name
  ) || 'Geral';
}

function getPieceLoadLabel(piece, lot, source) {
  const order = getRelationObject(piece, 'production_orders') || getRelationObject(lot, 'production_orders');
  return firstValue(order?.load_number, piece?.load_number, source?.load_number) || 'N/A';
}

export function getAlertIssueTraceabilityCode(issue) {
  const source = issue?.source || issue || {};
  const piece = issue?.piece || {};
  return getPieceTraceabilityCode({
    traceability_code: firstValue(source?.traceability_code, piece?.traceability_code),
    piece_uid: firstValue(piece?.piece_uid, source?.piece_uid),
    piece_code: firstValue(source?.piece_code, piece?.piece_code),
    tag_value: firstValue(source?.tag_value, piece?.tag_value),
    raw_value: firstValue(source?.raw_value, source?.normalized_value, piece?.raw_value),
    barcode_raw: firstValue(source?.barcode_raw, source?.barcode_normalized),
  });
}

function getIssueStatusLabel(issue) {
  const status = String(issue?.source?.result_status || issue?.source?.status || issue?.kind || '').toLowerCase();
  if (status === 'duplicated' || status === 'duplicate') return 'Leitura duplicada';
  if (status === 'not_found') return 'Peça não cadastrada';
  if (status === 'invalid') return 'Código inválido';
  if (status === 'error') return 'Erro de coleta';
  if (issue?.kind === 'collection_error') return 'Não registrada';
  return 'Ocorrência';
}

function getIssueMessage(source) {
  return firstValue(
    source?.message,
    source?.error_message,
    source?.result_payload?.message,
    source?.result_payload?.result?.message,
    source?.result_payload?.error,
  );
}

export default function OperationalAlertsPanel({ detailAlert = null, onDetailClose, detailsOnly = false, contextScope = null, presentation = null, heading = null, headerActions = null }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const context = workspace?.context;
  const cacheScope = [user?.id, user?.permission_version, context?.id, context?.generation];
  const scopeKey = JSON.stringify([...cacheScope, contextScope?.clientLot, contextScope?.generalLot]);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const previousScope = useRef(scopeKey);
  const [selectedScope, setSelectedScope] = useState(null);
  const detailRequest = useRef(0);
  const closeDetails = () => {
    detailRequest.current += 1;
    setFullDetail(null);
    setSelectedAlert(null);
    onDetailClose?.();
  };
  const diagnostic = useOperationalAlertDiagnostics({ enabled: !detailsOnly && !contextScope?.clientLot });
  const runningDiag = diagnostic.isFetching;
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [fullDetail, setFullDetail] = useState(null);
  const openFullDetail = (target, returnFocus) => setFullDetail({ target, returnFocus, scope: scopeKey, alertId: selectedAlert?.id });
  const [alertDetails, setAlertDetails] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [page, setPage] = useState(0);
  const [replacementSubmitting, setReplacementSubmitting] = useState({});
  
  // Estado para os filtros
  const [filterSeverity, setFilterSeverity] = useState('all');
  const [filterCell, setFilterCell] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [filterGeneralLot, setFilterGeneralLot] = useState(contextScope?.generalLot || 'all');
  const [filterStatus, setFilterStatus] = useState('unresolved'); // 'unresolved', 'resolved', 'all'

  // Estados para modal de observação de resolução
  const [resolvingAlert, setResolvingAlert] = useState(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolvingIds, setResolvingIds] = useState({});

  const filters = {
    ...(contextScope?.clientLot && { client_lot_id: contextScope.clientLot }),
    ...(filterSeverity !== 'all' && { severity: filterSeverity }),
    ...(filterCell !== 'all' && { cell: filterCell }),
    ...(filterType !== 'all' && { type: filterType }),
    ...(filterGeneralLot !== 'all' && { lot: filterGeneralLot }),
    ...(filterStatus !== 'all' && { resolved: filterStatus === 'resolved' }),
  };
  // Counts use server aggregates; cards and actions use complete alert rows.
  const { data: alertPage, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['all-alerts-list', 'operational-page', ...cacheScope, filters, page],
    enabled: !detailsOnly,
    queryFn: ({ signal }) => fetchMesAlertPage(supabase, filters, page, signal),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const { data: summary = [], isError: summaryError, isPending: summaryPending } = useQuery({
    queryKey: ['all-alerts-list', 'operational-summary', ...cacheScope, filters],
    enabled: !detailsOnly,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, filters),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const { data: facets = [], isError: facetsError } = useQuery({
    queryKey: ['all-alerts-list', 'facets', ...cacheScope, ...(contextScope?.clientLot ? [contextScope.clientLot] : [])],
    enabled: !detailsOnly,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, contextScope?.clientLot ? { client_lot_id: contextScope.clientLot } : {}),
    ...MES_ALERT_QUERY_OPTIONS,
    refetchInterval: false,
    staleTime: 60000,
  });
  const filteredAlerts = alertPage?.alerts || [];
  const totalAlerts = alertPage?.count ?? 0;
  useEffect(() => {
    if (alertPage && page > 0 && page * 40 >= totalAlerts) {
      setPage(Math.max(0, Math.ceil(totalAlerts / 40) - 1));
    }
  }, [alertPage, page, totalAlerts]);
  useEffect(() => {
    detailRequest.current += 1;
    setFullDetail(null);
    setSelectedAlert(null);
    setAlertDetails(null);
    setPage(0);
    setLoadingDetails(false);
    setDetailsError('');
    setResolvingAlert(null);
    setResolutionNote('');
    setFilterSeverity('all'); setFilterCell('all'); setFilterType('all');
    setFilterGeneralLot(contextScope?.generalLot || 'all'); setFilterStatus('unresolved');
    if (previousScope.current !== scopeKey) onDetailClose?.();
    previousScope.current = scopeKey;
  }, [scopeKey]);

  // Buscar histórico de ações
  const { data: actionHistory = [], refetch: refetchHistory, isError: historyError } = useQuery({
    queryKey: ['alert-action-history', ...cacheScope],
    enabled: !detailsOnly && !contextScope?.clientLot,
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from('alert_action_history')
          .select(`
            id,
            alert_id,
            action,
            note,
            created_at,
            metadata,
            profiles:user_id ( name, email )
          `)
          .order('created_at', { ascending: false })
          .limit(10);
        if (error) throw error;
        return data || [];
      } catch (error) {
        throw error;
      }
    },
    ...MES_ALERT_QUERY_OPTIONS,
  });

  // Filtros dinâmicos calculados a partir dos dados retornados
  const cells = useMemo(() => {
    const set = new Set(facets.map(a => a.cell).filter(Boolean));
    return ['all', ...Array.from(set)];
  }, [facets]);

  const alertTypes = useMemo(() => {
    const set = new Set(facets.map(a => getAlertKind(a)).filter(Boolean));
    return ['all', ...Array.from(set)];
  }, [facets]);

  const generalLots = useMemo(() => {
    const set = new Set(facets.map(a => a.metadata?.general_lot_code).filter(Boolean));
    if (contextScope?.generalLot) set.add(contextScope.generalLot);
    return ['all', ...Array.from(set)];
  }, [facets, contextScope?.generalLot]);

  const handleOpenAlertDetails = async (alert) => {
    const request = ++detailRequest.current;
    const capturedScope = scopeKey;
    setFullDetail(null);
    setSelectedScope(capturedScope);
    setSelectedAlert(alert);
    setLoadingDetails(true);
    setDetailsError('');
    setAlertDetails(null);
    try {
      if (!alert?.id || '_count' in alert) {
        throw new Error('Selecione uma ocorrência completa na lista de alertas.');
      }
      const metadata = alert.metadata || {};
      const alertType = getAlertKind(alert);
      const canSendReplacement = alertType === 'stuck_pieces_group';
      const pieceId = metadata.piece_id;
      const pieceIds = Array.from(new Set([
        ...(Array.isArray(metadata.piece_ids) ? metadata.piece_ids : []),
        pieceId
      ].filter(Boolean)));
      const lotId = metadata.lot_id || metadata.client_lot_id;

      let pieceData = null;
      let piecesData = [];
      let lastReading = null;
      let readingsByPieceId = {};
      let lotData = null;
      let replacementsByPieceId = {};
      let duplicateReadings = [];
      let collectionEvents = [];
      let issueItems = [];

      const loadPiecesByIds = async (ids) => {
        const cleanIds = Array.from(new Set((ids || []).filter(Boolean)));
        if (!cleanIds.length) return [];
        let query = supabase
          .from('production_pieces')
          .select(`
            *,
            production_orders (
              id,
              order_code,
              order_number,
              system_order_number,
              customer_order_number,
              customer_name,
              customer_trade_name,
              customer_legal_name,
              load_number
            ),
            production_lots (
              id,
              lot_code,
              customer_name,
              order_number
            )
          `)
          .in('id', cleanIds);
        if (contextScope?.clientLot) query = query.eq('lot_id', contextScope.clientLot);
        const { data: pieces, error: piecesError } = await query;
        if (piecesError) throw piecesError;
        const order = new Map(cleanIds.map((id, index) => [id, index]));
        return (pieces || []).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      };

      const loadDuplicateReadings = async () => {
        const { start, end } = getAlertWindow(alert);
        const selectFull = 'id, piece_id, operator, machine_name, cell_name, step_name, created_at, tag_value, piece_code, raw_value, traceability_code, load_number, status, lot_id, lot_code, order_number, customer_name';
        const selectFallback = 'id, piece_id, operator, machine_name, cell_name, step_name, created_at, tag_value, piece_code, load_number, status';
        const buildQuery = (select) => {
          let query = supabase
            .from('production_stage_readings')
            .select(select)
            .in('status', ['duplicate', 'duplicated'])
            .gte('created_at', start)
            .lte('created_at', end)
            .order('created_at', { ascending: false })
            .limit(30);
          if (alert.cell) query = query.eq('cell_name', alert.cell);
          if (contextScope?.clientLot) query = query.eq('lot_id', contextScope.clientLot);
          return query;
        };

        let { data, error } = await buildQuery(selectFull);
        if (error) {
          const fallback = await buildQuery(selectFallback);
          data = fallback.data;
          error = fallback.error;
        }
        if (error) throw error;
        return data || [];
      };

      const loadCollectionEvents = async () => {
        const { start, end } = getAlertWindow(alert);
        const selectFull = 'id, piece_id, reading_id, created_at, created_at_client, processed_at, raw_value, normalized_value, piece_code, cell_name, machine_name, station_name, operator_name, result_status, status, error_message, lot_id, lot_code, order_number, load_number, customer_name, result_payload';
        const selectFallback = 'id, piece_id, reading_id, created_at, created_at_client, processed_at, raw_value, normalized_value, cell_name, operator_name, result_status, status, error_message, lot_id, lot_code, customer_name';
        const buildQuery = (select) => {
          let query = supabase
            .from('production_collection_events')
            .select(select)
            .order('created_at', { ascending: false })
            .limit(metadata.event_id ? 1 : 30);
          if (contextScope?.clientLot) query = query.eq('lot_id', contextScope.clientLot);
          if (metadata.event_id) return query.eq('id', metadata.event_id);
          query = query
            .gte('created_at', start)
            .lte('created_at', end)
            .or('status.eq.error,result_status.eq.error,result_status.eq.not_found,result_status.eq.invalid');
          if (alert.cell) query = query.eq('cell_name', alert.cell);
          return query;
        };

        let { data, error } = await buildQuery(selectFull);
        if (error) {
          const fallback = await buildQuery(selectFallback);
          data = fallback.data;
          error = fallback.error;
        }
        if (error) throw error;
        return data || [];
      };

      if (pieceIds.length > 0) {
        piecesData = await loadPiecesByIds(pieceIds);
        pieceData = piecesData.find((p) => p.id === pieceId) || piecesData[0] || null;
        // Grouped alerts can span orders. Readings and actions follow only the
        // pieces actually returned under the selected client-lot scope.
        const scopedPieceIds = piecesData.map(piece => piece.id);

        const { data: readings } = scopedPieceIds.length ? await supabase
          .from('production_stage_readings')
          .select('id, piece_id, operator, machine_name, cell_name, step_name, created_at, tag_value, piece_code, load_number, status')
          .in('piece_id', scopedPieceIds)
          .order('created_at', { ascending: false }) : { data: [] };

        if (readings) {
          readings.forEach((reading) => {
            if (reading.piece_id && !readingsByPieceId[reading.piece_id]) {
              readingsByPieceId[reading.piece_id] = reading;
            }
          });
          lastReading = readings[0] || null;
        }

        const { data: activeReplacements } = scopedPieceIds.length ? await supabase
          .from('replacement_orders')
          .select('id, original_piece_id, replacement_code, status, priority, created_at')
          .in('original_piece_id', scopedPieceIds)
          .not('status', 'in', '(completed,cancelled)')
          .order('created_at', { ascending: false }) : { data: [] };

        if (activeReplacements) {
          activeReplacements.forEach((order) => {
            if (order.original_piece_id && !replacementsByPieceId[order.original_piece_id]) {
              replacementsByPieceId[order.original_piece_id] = order;
            }
          });
        }
      } else if (pieceId) {
        const { data: piece } = await supabase
          .from('production_pieces')
          .select('*')
          .eq('id', pieceId)
          .maybeSingle();
        pieceData = piece;
        piecesData = piece ? [piece] : [];
      }

      if (alertType === 'high_duplicates') {
        duplicateReadings = await loadDuplicateReadings();
      }

      if (['collection_error', 'stuck_collection'].includes(alertType) || metadata.event_id) {
        collectionEvents = await loadCollectionEvents();
      }

      const detailPieceIds = [
        ...duplicateReadings.map((reading) => reading.piece_id),
        ...collectionEvents.map((event) => event.piece_id),
      ].filter(Boolean);
      const loadedPieceIds = new Set(piecesData.map((piece) => piece.id));
      const missingDetailPieceIds = detailPieceIds.filter((id) => !loadedPieceIds.has(id));
      if (missingDetailPieceIds.length > 0) {
        piecesData = [...piecesData, ...await loadPiecesByIds(missingDetailPieceIds)];
      }

      const piecesById = new Map(piecesData.map((piece) => [piece.id, piece]));
      issueItems = [
        ...duplicateReadings.map((reading) => ({
          id: `duplicate:${reading.id || reading.created_at || reading.piece_id}`,
          kind: 'duplicate',
          source: reading,
          piece: piecesById.get(reading.piece_id) || null,
        })),
        ...collectionEvents.map((event) => {
          const resultStatus = String(event.result_status || event.status || '').toLowerCase();
          return {
            id: `event:${event.id}`,
            kind: ['not_found', 'invalid'].includes(resultStatus) ? 'unregistered' : 'collection_error',
            source: event,
            piece: piecesById.get(event.piece_id) || null,
          };
        }),
      ];

      if (!pieceData) {
        pieceData = issueItems.find((item) => item.piece)?.piece || piecesData[0] || null;
      }
      if (!lastReading) {
        lastReading = duplicateReadings[0] || collectionEvents[0] || null;
      }

      const resolvedLotId = contextScope?.clientLot || lotId || pieceData?.lot_id || piecesData[0]?.lot_id || duplicateReadings[0]?.lot_id || collectionEvents[0]?.lot_id;
      if (resolvedLotId) {
        const { data: lot } = await supabase
          .from('production_lots')
          .select(`
            id,
            lot_code,
            status,
            current_stage,
            customer_name,
            order_number,
            production_orders:production_orders!production_order_id (
              id,
              order_code,
              order_number,
              system_order_number,
              customer_order_number,
              customer_name,
              customer_trade_name,
              customer_legal_name,
              load_number
            )
          `)
          .eq('id', resolvedLotId)
          .maybeSingle();
        lotData = lot;
      } else if (pieceData && pieceData.production_order_id) {
        const { data: lot } = await supabase
          .from('production_lots')
          .select(`
            id,
            lot_code,
            status,
            current_stage,
            customer_name,
            order_number,
            production_orders:production_orders!production_order_id (
              id,
              order_code,
              order_number,
              system_order_number,
              customer_order_number,
              customer_name,
              customer_trade_name,
              customer_legal_name,
              load_number
            )
          `)
          .eq('production_order_id', pieceData.production_order_id)
          .limit(1)
          .maybeSingle();
        lotData = lot;
      }

      if (request !== detailRequest.current || capturedScope !== scopeRef.current) return;
      setAlertDetails({
        piece: pieceData,
        pieces: piecesData,
        lastReading,
        readingsByPieceId,
        replacementsByPieceId,
        issueItems,
        duplicateReadings,
        collectionEvents,
        alertType,
        canSendReplacement,
        lot: lotData
      });
    } catch (e) {
      if (request === detailRequest.current && capturedScope === scopeRef.current) {
        setDetailsError(e.message || 'Não foi possível carregar os detalhes.');
        toast.error(`Erro ao carregar detalhes: ${e.message}`);
      }
    } finally {
      if (request === detailRequest.current && capturedScope === scopeRef.current) setLoadingDetails(false);
    }
  };

  useEffect(() => {
    if (detailAlert) handleOpenAlertDetails(detailAlert);
    return () => { detailRequest.current += 1; };
  }, [detailAlert]);

  // Rodar diagnóstico
  const handleRunDiagnostics = async () => {
    try {
      await diagnostic.refetch({ cancelRefetch: false, throwOnError: true });
      toast.success('Diagnóstico concluído! Banco reconciliado.');
      await Promise.all([refetch(), refetchHistory()]);
    } catch (e) {
      toast.error(`Erro ao rodar diagnóstico: ${e.message}`);
    }
  };

  // Solicitar observação de resolução
  const askForResolutionNote = (alert) => {
    if (contextScope?.clientLot) return;
    setResolvingAlert(alert);
    setResolutionNote('');
  };

  // Executar resolução
  const handleResolveAlert = async (alertId, note) => {
    setResolvingIds(prev => ({ ...prev, [alertId]: true }));
    
    try {
      const result = await resolveAlertManually(alertId, note);
      if (!result) {
        throw new Error('Nenhuma linha retornada pelo servidor.');
      }
      toast.success('Alerta marcado como resolvido!');
      await refetch();
      await refetchHistory();
      qc.invalidateQueries({ queryKey: ['all-alerts-list'] });
      qc.invalidateQueries({ queryKey: ['unresolved-alerts-list'] });
      qc.invalidateQueries({ queryKey: ['mes-hub-kpis'] });
    } catch (e) {
      toast.error(`Erro ao resolver alerta: ${e.message}`);
      // Reverter alteração otimista em caso de falha
      await refetch();
    } finally {
      setResolvingIds(prev => ({ ...prev, [alertId]: false }));
    }
  };

  const requestReplacementForPiece = async (piece, { silent = false } = {}) => {
    if (!piece?.id) return { ok: false, error: new Error('Peça inválida para reposição.') };
    setReplacementSubmitting(prev => ({ ...prev, [piece.id]: true }));

    try {
      const traceabilityCode = getPieceTraceabilityCode(piece);
      const result = await requestPieceReplacement({
        pieceId: piece.id,
        reason: 'Peça retida em alerta MES',
        priority: 'critical',
        notes: [
          `Envio para reposição a partir do alerta de retenção MES.`,
          `Alerta: ${selectedAlert?.signature || selectedAlert?.id || 'N/A'}.`,
          `Código da peça: ${traceabilityCode}.`,
          `Etapa retida: ${selectedAlert?.metadata?.stage_name || selectedAlert?.cell || piece.current_stage || 'N/A'}.`
        ].join(' ')
      });

      const replacementOrder = {
        id: result?.replacement_order_id,
        original_piece_id: piece.id,
        replacement_code: result?.replacement_code,
        status: result?.status || 'requested',
        priority: 'critical',
        created_at: new Date().toISOString()
      };

      setAlertDetails(prev => ({
        ...prev,
        replacementsByPieceId: {
          ...(prev?.replacementsByPieceId || {}),
          [piece.id]: replacementOrder
        }
      }));

      qc.invalidateQueries({ queryKey: ['replacement-orders'] });
      qc.invalidateQueries({ queryKey: ['replacements'] });
      qc.invalidateQueries({ queryKey: ['all-alerts-list'] });

      if (!silent) {
        toast.success(`Peça ${traceabilityCode} enviada para reposição (${replacementOrder.replacement_code || 'ordem criada'}).`);
      }
      return { ok: true, result: replacementOrder };
    } catch (err) {
      if (!silent) {
        toast.error(err.message || 'Falha ao enviar peça para reposição.');
      }
      return { ok: false, error: err };
    } finally {
      setReplacementSubmitting(prev => ({ ...prev, [piece.id]: false }));
    }
  };

  const handleSendAllDelayedPiecesToReplacement = async () => {
    const pieces = (alertDetails?.pieces || []).filter((piece) => !alertDetails?.replacementsByPieceId?.[piece.id]);
    if (!pieces.length) {
      toast.info('Todas as peças deste alerta já possuem reposição ativa.');
      return;
    }

    setReplacementSubmitting(prev => ({ ...prev, __batch: true }));
    let successCount = 0;
    const failures = [];

    for (const piece of pieces) {
      const response = await requestReplacementForPiece(piece, { silent: true });
      if (response.ok) {
        successCount += 1;
      } else {
        failures.push({ piece, error: response.error });
      }
    }

    if (successCount > 0) {
      toast.success(`${successCount} peça(s) atrasada(s) enviada(s) para o fluxo de reposição.`);
    }
    if (failures.length > 0) {
      toast.error(`${failures.length} peça(s) não foram enviadas para reposição. Verifique se já existe ordem ativa.`);
    }

    setReplacementSubmitting(prev => ({ ...prev, __batch: false }));
  };

  return (
    <div className={presentation === 'reference' && !detailsOnly ? 'mes-operational-panel' : 'space-y-6'}>
      {!detailsOnly && <>
      {contextScope?.clientLot && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-sm space-y-2">
          <p className="font-semibold">Alerta de Fluxo · Lote {contextScope.generalLot || 'selecionado'} · Pedido {contextScope.order || 'selecionado'}</p>
          <p>Os alertas e seus detalhes estão limitados às peças deste pedido. Alertas agrupados podem ter uma mensagem geral; a lista de peças respeita o pedido selecionado.</p>
          <div className="flex flex-wrap gap-4 text-xs underline">
            <Link to={contextScope.backUrl}>Voltar à integridade deste pedido</Link>
            <Link to="/alertas-mes">Ver central completa</Link>
          </div>
        </div>
      )}
      {/* Cabeçalho */}
      <div className={cn("flex items-center justify-between gap-4 flex-wrap pb-2", presentation === 'reference' && "mes-operational-toolbar")}>
        <div>{heading || <>
          <h3 className="text-lg font-bold text-foreground">Alertas de Rastreabilidade MES</h3>
          <p className="text-xs text-muted-foreground">
            Acompanhe peças paradas, falhas de coleta, lotes atrasados e retrabalhos pendentes no chão de fábrica.
          </p>
        </>}</div>
        <div className="flex items-center gap-2 flex-wrap">
          {headerActions}
          <Button variant="outline" className="gap-2 text-xs h-9" onClick={() => {
            void refetch();
            void qc.invalidateQueries({ queryKey: ['all-alerts-list', 'operational-summary', ...cacheScope] });
            void qc.invalidateQueries({ queryKey: ['all-alerts-list', 'facets', ...cacheScope] });
            void qc.invalidateQueries({ queryKey: ['unresolved-alerts-list'] });
            if (!contextScope?.clientLot) void refetchHistory();
          }}><RefreshCw className="h-4 w-4" /> Atualizar alertas</Button>
          <Button
            className="gap-2 bg-rose-600 hover:bg-rose-700 text-white text-xs h-9 shadow-sm"
            onClick={handleRunDiagnostics}
            disabled={runningDiag || !diagnostic.canDiagnose}
          >
            {runningDiag ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <BellRing className="w-4 h-4" />
            )}
            Rodar Diagnóstico e Atualizar
          </Button>
        </div>
      </div>

      {(presentation !== 'reference' || diagnostic.error) && <AlertDiagnosticStatus diagnostic={diagnostic} />}
      {facetsError && <p role="alert" className="text-sm text-destructive">Não foi possível atualizar os filtros. Tente atualizar novamente.</p>}
      {/* Painel de Filtros */}
      <div className={cn("bg-slate-50 dark:bg-slate-900/30 p-4 border border-border/50 rounded-2xl grid grid-cols-2 md:grid-cols-5 gap-3", presentation === 'reference' && "mes-operational-filters")}>
        <div>
          <label htmlFor="filter-status" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Situação
          </label>
          <select
            id="filter-status"
            value={filterStatus}
            onChange={(e) => { setPage(0); setFilterStatus(e.target.value); }}
            className="w-full bg-background border border-border/80 rounded-xl px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-rose-500 focus:outline-none"
          >
            <option value="unresolved">Ativos (Pendentes)</option>
            <option value="resolved">Resolvidos</option>
            <option value="all">Todos</option>
          </select>
        </div>

        <div>
          <label htmlFor="filter-general-lot" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Lote
          </label>
          <select
            id="filter-general-lot"
            disabled={Boolean(contextScope?.clientLot)}
            value={filterGeneralLot}
            onChange={(e) => { setPage(0); setFilterGeneralLot(e.target.value); }}
            className="w-full bg-background border border-border/80 rounded-xl px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-rose-500 focus:outline-none font-mono"
          >
            <option value="all">Todos os lotes</option>
            {generalLots.filter(l => l !== 'all').map(l => (
              <option key={l} value={l}>Lote: {l}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-severity" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Gravidade
          </label>
          <select
            id="filter-severity"
            value={filterSeverity}
            onChange={(e) => { setPage(0); setFilterSeverity(e.target.value); }}
            className="w-full bg-background border border-border/80 rounded-xl px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-rose-500 focus:outline-none"
          >
            <option value="all">Todas as Gravidades</option>
            <option value="critical">Crítico (Vermelho)</option>
            <option value="high">Alto</option>
            <option value="warning">Advertência (Laranja)</option>
            <option value="info">Informativo</option>
          </select>
        </div>

        <div>
          <label htmlFor="filter-cell" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Posto / Célula
          </label>
          <select
            id="filter-cell"
            value={filterCell}
            onChange={(e) => { setPage(0); setFilterCell(e.target.value); }}
            className="w-full bg-background border border-border/80 rounded-xl px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-rose-500 focus:outline-none capitalize"
          >
            <option value="all">Todos os Postos</option>
            {cells.filter(c => c !== 'all').map(c => (
              <option key={c} value={c}>{getStageDisplayName(c)}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-type" className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Tipo de Alerta
          </label>
          <select
            id="filter-type"
            value={filterType}
            onChange={(e) => { setPage(0); setFilterType(e.target.value); }}
            className="w-full bg-background border border-border/80 rounded-xl px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-rose-500 focus:outline-none"
          >
            <option value="all">Todos os Tipos</option>
            {alertTypes.filter(t => t !== 'all').map(t => (
              <option key={t} value={t}>{getAlertTypeLabel(t)}</option>
            ))}
          </select>
        </div>
      </div>

      {(filterSeverity !== 'all' || filterCell !== 'all' || filterType !== 'all' || filterGeneralLot !== 'all' || filterStatus !== 'unresolved') &&
        <Button variant="outline" size="sm" onClick={() => { setPage(0); setFilterSeverity('all'); setFilterCell('all'); setFilterType('all'); setFilterGeneralLot(contextScope?.generalLot || 'all'); setFilterStatus('unresolved'); }}>{contextScope?.clientLot ? 'Limpar filtros deste pedido' : 'Limpar filtros e ver todos os ativos'}</Button>}
      <MesAlertOverview variant={presentation} summary={summary} ready={!summaryError && !summaryPending && !isError}
        onRetentions={() => { setPage(0); setFilterStatus('unresolved'); setFilterSeverity('all'); setFilterType('stuck_pieces_group'); }}
        onLot={lot => { setPage(0); setFilterStatus('unresolved'); setFilterSeverity('all'); setFilterType('stuck_pieces_group'); setFilterGeneralLot(lot || 'all'); }} />
      {presentation === 'reference' ? <details className="mes-operational-info"><summary>Critérios e regras</summary><div><MesAlertRules />{!diagnostic.error && <AlertDiagnosticStatus diagnostic={diagnostic} />}</div></details> : <MesAlertRules />}

      {isLoading ? (
        <div className="flex items-center gap-3 p-8 justify-center text-sm text-muted-foreground">
          <RefreshCw className="w-5 h-5 animate-spin text-rose-500" /> Carregando alertas do chão de fábrica…
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50/30 p-4 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/10 dark:text-red-300">
          <p className="font-semibold">Não foi possível carregar os alertas.</p>
          <p className="mt-1 text-xs opacity-90">{error?.message || 'Erro desconhecido ao consultar alert_logs.'}</p>
        </div>
      ) : filteredAlerts.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-border/40 rounded-2xl bg-card">
          <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto mb-3 opacity-60" />
          <p className="font-semibold text-sm">Nenhum alerta localizado!</p>
          <p className="text-xs text-muted-foreground mt-1.5">
            Os filtros selecionados não retornaram ocorrências de fábrica ativas ou resolvidas.
          </p>
        </div>
      ) : (
        <div className={cn("grid grid-cols-1 lg:grid-cols-3 gap-6", presentation === 'reference' && "mes-operational-workspace")}>
          {/* Estatísticas Rápidas de Alertas */}
          <div className={cn("lg:col-span-1 space-y-4", presentation === 'reference' && "mes-operational-sidebar")}>
            <Card className="border-border/60 shadow-sm bg-card">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <FileText className="w-4 h-4 text-rose-500" /> Painel de Diagnóstico
                </CardTitle>
                <CardDescription className="text-[11px]">Resumo de anomalias no estado selecionado</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div className="flex justify-between items-center py-2 border-b">
                  <span className="text-muted-foreground flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-red-500" /> Críticos (Atraso/Bloqueio)
                  </span>
                  <Badge variant="destructive" className="font-mono">
                    {summaryError || summaryPending ? '—' : countAlerts(summary.filter(a => a.severity === 'critical'))}
                  </Badge>
                </div>
                <div className="flex justify-between items-center py-2 border-b">
                  <span className="text-muted-foreground">Gravidade alta</span>
                  <Badge variant="outline" className="font-mono text-rose-600">{summaryError || summaryPending ? '—' : countAlerts(summary.filter(a => a.severity === 'high'))}</Badge>
                </div>
                <div className="flex justify-between items-center py-2 border-b">
                  <span className="text-muted-foreground flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-500" /> Advertências (Retenção/Pendências)
                  </span>
                  <Badge variant="warning" className="font-mono bg-amber-500 text-white">
                    {summaryError || summaryPending ? '—' : countAlerts(summary.filter(a => a.severity === 'warning'))}
                  </Badge>
                </div>
                <div className="flex justify-between items-center py-2">
                  <span className="text-muted-foreground flex items-center gap-1.5">
                    <CheckCircle className="w-4 h-4 text-emerald-500" /> Resolvidos
                  </span>
                  <Badge variant="outline" className="font-mono border-emerald-500 text-emerald-500 bg-emerald-50/10">
                    {summaryError || summaryPending ? '—' : countAlerts(summary.filter(a => a.resolved === true))}
                  </Badge>
                </div>
                <div className="pt-2 text-[10px] text-muted-foreground leading-relaxed">
                  O diagnóstico completo confirma as condições antes de normalizar alertas. A resolução manual é preservada enquanto a mesma condição continua ativa.
                </div>
              </CardContent>
            </Card>

            {/* The global action history is not a history of this order. */}
            {!contextScope?.clientLot && <Card className="border-border/60 shadow-sm bg-card">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <History className="w-4 h-4 text-indigo-500" /> Histórico de Resoluções
                </CardTitle>
                <CardDescription className="text-[11px]">Últimas reaberturas e resoluções no banco</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {historyError ? <p role="alert" className="p-4 text-xs text-destructive">Não foi possível consultar o histórico.</p> : actionHistory.length === 0 ? (
                  <div className="p-4 text-center text-xs text-muted-foreground">
                    Sem histórico de ações registrado.
                  </div>
                ) : (
                  <div className="divide-y divide-border/40 text-[11px]">
                    {actionHistory.map(hist => {
                      const date = new Date(hist.created_at).toLocaleString('pt-BR');
                      const userLabel = hist.profiles?.name || hist.profiles?.email || 'Sistema';
                      
                      let actionBadge = (
                        <Badge className="text-[9px] bg-slate-500/10 text-slate-600 hover:bg-slate-500/10 leading-none py-0.5" variant="outline">
                          {hist.action}
                        </Badge>
                      );
                      if (hist.action === 'resolve_manual') {
                        actionBadge = <Badge className="text-[9px] bg-emerald-500/10 text-emerald-600 border-emerald-200 leading-none py-0.5" variant="outline">Resolvido</Badge>;
                      } else if (hist.action === 'resolve_auto') {
                        actionBadge = <Badge className="text-[9px] bg-sky-500/10 text-sky-600 border-sky-200 leading-none py-0.5" variant="outline">Auto-Resolvido</Badge>;
                      } else if (hist.action === 'reopen') {
                        actionBadge = <Badge className="text-[9px] bg-rose-500/10 text-rose-600 border-rose-200 leading-none py-0.5" variant="outline">Reaberto</Badge>;
                      } else if (hist.action === 'create') {
                        actionBadge = <Badge className="text-[9px] bg-amber-500/10 text-amber-600 border-amber-200 leading-none py-0.5" variant="outline">Novo</Badge>;
                      }

                      return (
                        <div key={hist.id} className="p-3 space-y-1">
                          <div className="flex justify-between items-center">
                            <span className="font-semibold text-foreground truncate max-w-[120px]">
                              {hist.metadata?.signature ? getAlertTypeLabel(hist.metadata.signature.split(':')[0]) : 'Alerta'}
                            </span>
                            {actionBadge}
                          </div>
                          {hist.note && (
                            <p className="text-muted-foreground leading-normal italic text-[10px]">
                              "{hist.note}"
                            </p>
                          )}
                          <div className="flex justify-between text-[9px] text-muted-foreground pt-0.5">
                            <span>Por: {userLabel}</span>
                            <span>{date}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>}
          </div>

          {/* Lista de Alertas */}
          <div className={cn("min-w-0 lg:col-span-2 space-y-4", presentation === 'reference' && "mes-operational-list")}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs" aria-label="Paginação dos alertas">
              <span>{totalAlerts} alerta(s) · Página {page + 1} de {Math.max(1, Math.ceil(totalAlerts / 40))}</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page === 0 || isLoading} onClick={() => setPage(value => value - 1)}>Anterior</Button>
                <Button variant="outline" size="sm" disabled={(page + 1) * 40 >= totalAlerts || isLoading} onClick={() => setPage(value => value + 1)}>Próxima</Button>
              </div>
            </div>
            {filteredAlerts.map(alert => {
              const signature = getAlertSignature(alert);
              const isCritical = alert.severity === 'critical';
              const isResolved = alert.resolved === true;
              const isResolving = resolvingIds[alert.id] === true;

              return (
                <div
                  key={alert.id || signature}
                  data-critical={isCritical}
                  data-resolved={isResolved}
                  className={cn(
                    'border rounded-2xl p-4 flex items-start gap-3.5 transition-all duration-150 relative bg-card shadow-sm',
                    presentation === 'reference' && 'mes-operational-alert',
                    isResolved
                      ? 'border-emerald-100 bg-emerald-50/5 opacity-80'
                      : isCritical
                        ? 'border-red-200/80 bg-red-50/5 dark:border-red-950/40'
                        : 'border-amber-200/80 bg-amber-50/5 dark:border-amber-950/40'
                  )}
                >
                  <div className={cn(
                    'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm border',
                    isResolved
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-600 dark:bg-emerald-950/20'
                      : isCritical
                        ? 'bg-red-50 border-red-200 text-red-600 dark:bg-red-950/20'
                        : 'bg-amber-50 border-amber-200 text-amber-600 dark:bg-amber-950/20'
                  )}>
                    {isResolved ? (
                      <CheckCircle className="w-5 h-5" />
                    ) : isCritical ? (
                      <AlertCircle className="w-5 h-5" />
                    ) : (
                      <AlertTriangle className="w-5 h-5" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5 text-xs">
                    <div className="flex justify-between items-start gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-foreground text-sm">Posto: {getStageDisplayName(alert.cell)}</span>
                        <Badge variant="outline" className="text-[9px] font-mono leading-none py-0.5 uppercase">
                          {getAlertTypeLabel(getAlertType(alert))}
                        </Badge>
                        {alert.occurrence_count > 1 && (
                          <Badge variant="secondary" className="text-[9px] bg-rose-500/10 text-rose-500 font-bold leading-none py-0.5">
                            Ocorrência: {alert.occurrence_count}x
                          </Badge>
                        )}
                      </div>
                      {getAlertDate(alert) && (
                        <span className="text-[10px] text-muted-foreground flex items-center gap-1 font-medium">
                          <Clock className="w-3 h-3" /> {getAlertDate(alert)}
                        </span>
                      )}
                    </div>

                    <p className="text-foreground leading-relaxed text-xs">
                      {formatAlertMessage(alert.message) || 'Alerta operacional sem mensagem detalhada.'}
                    </p>

                    {/* Detalhes de Lote Geral / Pedido e Progresso */}
                    {alert.metadata && (
                      <div className="mes-alert-metadata mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-border/40 text-[11px]">
                        {alert.metadata.general_lot_code && (
                          <div className="space-y-0.5">
                            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider font-semibold">Lote</span>
                            <span className="font-bold text-foreground flex items-center gap-1">
                              {alert.metadata.general_lot_code}
                              {alert.metadata.general_lot_progress !== undefined && (
                                <Badge className="bg-indigo-500/10 text-indigo-600 font-mono text-[9px] leading-none py-0.5" variant="outline">
                                  {alert.metadata.general_lot_progress}%
                                </Badge>
                              )}
                            </span>
                          </div>
                        )}
                        {alert.metadata.client_lot_code && (
                          <div className="space-y-0.5">
                            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider font-semibold">Pedido</span>
                            <span className="font-bold text-foreground flex items-center gap-1">
                              {alert.metadata.client_lot_code}
                              {alert.metadata.client_lot_progress !== undefined && (
                                <Badge className="bg-emerald-500/10 text-emerald-600 font-mono text-[9px] leading-none py-0.5" variant="outline">
                                  {alert.metadata.client_lot_progress}%
                                </Badge>
                              )}
                            </span>
                          </div>
                        )}
                        {alert.metadata.customer_name && (
                          <div className="space-y-0.5 col-span-1">
                            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider font-semibold">Cliente</span>
                            <span className="font-bold text-foreground truncate block max-w-[150px]">{alert.metadata.customer_name}</span>
                          </div>
                        )}
                        {alert.metadata.piece_count && (
                          <div className="space-y-0.5">
                            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider font-semibold">Qtd Peças</span>
                            <span className="font-bold text-rose-600 font-mono text-sm">{alert.metadata.piece_count}</span>
                          </div>
                        )}
                        {alert.metadata.last_operator && (
                          <div className="space-y-0.5">
                            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider font-semibold">Último Operador</span>
                            <span className="font-semibold text-foreground truncate block max-w-[120px]">{alert.metadata.last_operator}</span>
                          </div>
                        )}
                        {alert.metadata.last_machine && (
                          <div className="space-y-0.5">
                            <span className="text-muted-foreground block text-[9px] uppercase tracking-wider font-semibold">Máquina</span>
                            <span className="font-semibold text-foreground truncate block max-w-[120px]">{alert.metadata.last_machine}</span>
                          </div>
                        )}
                        {alert.metadata.last_movement_at && (
                          <div className="space-y-0.5 col-span-2 sm:col-span-3 border-t border-border/30 pt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                            <span>Atualização mais recente das peças retidas:</span>
                            <span className="font-semibold text-foreground">{new Date(alert.metadata.last_movement_at).toLocaleString('pt-BR')}</span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mes-alert-footer flex flex-wrap items-center justify-between gap-3 pt-2.5">
                      {presentation === 'reference' ? <details className="mes-alert-source"><summary>Identificação do alerta</summary><p>Assinatura: {signature}</p></details> : <span className="text-[10px] text-muted-foreground font-mono truncate max-w-[200px]">
                        Assinatura: {signature}
                      </span>}
                      <div className="flex gap-2 shrink-0 flex-wrap">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[10px] text-blue-600 hover:text-blue-700 hover:bg-blue-50/50 rounded-lg px-2.5"
                          onClick={() => handleOpenAlertDetails(alert)}
                        >
                          Abrir Detalhes
                        </Button>
                        {!isResolved && !contextScope?.clientLot && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-[10px] text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50/50 rounded-lg px-2.5 border border-emerald-100 hover:border-emerald-200 font-semibold"
                            onClick={() => askForResolutionNote(alert)}
                            disabled={isResolving}
                          >
                            {isResolving ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" />
                            ) : null}
                            Resolver Alerta
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal para Observação da Resolução Individual */}
      <Dialog open={!!resolvingAlert} onOpenChange={(open) => { if (!open) setResolvingAlert(null); }}>
        <DialogContent className="max-w-md bg-card border border-border/70 rounded-2xl shadow-2xl p-6">
          <DialogHeader className="space-y-1">
            <DialogTitle className="flex items-center gap-2 text-foreground font-bold text-base">
              <CheckCircle className="w-5 h-5 text-emerald-500 shrink-0" />
              Resolver Alerta MES
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Insira uma observação justificando ou descrevendo a resolução deste alerta.
            </DialogDescription>
          </DialogHeader>

          <div className="py-4">
            <label htmlFor="resolution-note-input" className="block text-xs font-semibold text-muted-foreground mb-1">
              Observação de Resolução
            </label>
            <textarea
              id="resolution-note-input"
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder="Ex: Peça encontrada e encaminhada manualmente para a bordadeira."
              className="w-full min-h-[80px] p-2.5 rounded-xl border border-border/80 bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-rose-500 placeholder:text-muted-foreground/60 resize-none"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="secondary"
              onClick={() => setResolvingAlert(null)}
              className="text-xs h-9"
            >
              Cancelar
            </Button>
            <Button
              onClick={() => {
                const alertId = resolvingAlert.id;
                setResolvingAlert(null);
                handleResolveAlert(alertId, resolutionNote);
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-9 font-semibold"
            >
              Confirmar Resolução
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      </>}
      {/* Modal de Detalhes da Peça / Retenção MES */}
      <Dialog open={!!selectedAlert && selectedScope === scopeKey} onOpenChange={(open) => { if (!open) closeDetails(); }}>
        <DialogContent className="mes-alert-detail w-[calc(100vw-2rem)] max-w-2xl min-w-0 grid-cols-[minmax(0,1fr)] max-h-[90dvh] overflow-y-auto bg-card border border-border/70 rounded-2xl shadow-2xl p-4 sm:p-6 [overflow-wrap:anywhere] [&_*]:min-w-0">
          <DialogHeader className="space-y-1 pr-6 text-left">
            <DialogTitle className="flex items-center gap-2 text-foreground font-bold text-base">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
              {selectedAlert ? getAlertDetailsTitle(selectedAlert) : 'Detalhes do Alerta MES'}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {selectedAlert ? getAlertDetailsDescription(selectedAlert) : 'Informações detalhadas do alerta operacional.'}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-xl border border-border/60 bg-muted/30 p-3 text-xs space-y-2">
            <p className="font-semibold">{selectedAlert && getAlertTypeLabel(getAlertKind(selectedAlert))} · {selectedAlert?.resolved ? 'Resolvido' : 'Ativo'}</p>
            <p className="break-words">{formatAlertMessage(selectedAlert?.message)}</p>
            <p className="text-muted-foreground">{getStageDisplayName(selectedAlert?.cell)} · {getAlertDate(selectedAlert)}</p>
            {(selectedAlert?.metadata?.order_number || selectedAlert?.metadata?.client_lot_code) && <p>Pedido: {selectedAlert.metadata.order_number || selectedAlert.metadata.client_lot_code}</p>}
            {selectedAlert?.metadata?.customer_name && <p>Cliente: {selectedAlert.metadata.customer_name}</p>}
          </div>
          {loadingDetails ? (
            <div className="animate-pulse space-y-4 py-4">
              <div className="h-4 bg-muted rounded w-2/3"></div>
              <div className="h-16 bg-muted rounded w-full"></div>
              <div className="h-16 bg-muted rounded w-full"></div>
            </div>
          ) : alertDetails ? (
            <div className="space-y-4 py-2 text-foreground">
              {alertDetails.issueItems?.length > 0 && (
                <div className={cn(
                  "border rounded-xl p-3.5 space-y-3",
                  alertDetails.alertType === 'high_duplicates'
                    ? "bg-amber-50/70 dark:bg-amber-950/20 border-amber-200/70 dark:border-amber-900/50"
                    : "bg-rose-50/70 dark:bg-rose-950/20 border-rose-200/70 dark:border-rose-900/50"
                )}>
                  <div>
                    <h4 className={cn(
                      "text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5",
                      alertDetails.alertType === 'high_duplicates' ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300"
                    )}>
                      <AlertCircle className="w-3.5 h-3.5" />
                      {alertDetails.alertType === 'high_duplicates' ? 'Leituras duplicadas neste alerta' : 'Leituras não registradas neste alerta'}
                    </h4>
                    <p className="text-[11px] text-muted-foreground mt-1">
                      Conferência dos códigos lidos com pedido, medida, cliente, célula e motivo retornado pela coleta.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {alertDetails.issueItems.map((issue, index) => {
                      const source = issue.source || {};
                      const piece = issue.piece;
                      const traceabilityCode = getAlertIssueTraceabilityCode(issue);
                      const issueDate = source.created_at || source.created_at_client || source.processed_at;
                      const parsedDate = issueDate ? new Date(issueDate) : null;
                      const message = getIssueMessage(source);

                      return (
                        <div key={issue.id || index} className="bg-card/90 border border-border/60 rounded-xl p-3 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-bold text-sm text-foreground break-words">
                                {piece?.piece_name || (issue.kind === 'duplicate' ? 'Leitura duplicada' : 'Peça não registrada')}
                              </p>
                              <p className="text-[10px] text-muted-foreground font-mono mt-0.5">
                                Código lido: {traceabilityCode}
                              </p>
                            </div>
                            <Badge
                              className={cn(
                                "text-[10px] shrink-0",
                                issue.kind === 'duplicate'
                                  ? "bg-amber-500/10 text-amber-700 border-amber-200"
                                  : "bg-rose-500/10 text-rose-700 border-rose-200"
                              )}
                              variant="outline"
                            >
                              {getIssueStatusLabel(issue)}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <ClipboardList className="w-3.5 h-3.5 text-indigo-500 shrink-0" /> Pedido
                              </p>
                              <p className="font-bold text-foreground mt-1 break-words">
                                {getPieceOrderLabel(piece, alertDetails.lot, source)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <Barcode className="w-3.5 h-3.5 text-sky-500 shrink-0" /> Código de barras 8 dígitos
                              </p>
                              <p className="font-bold text-foreground mt-1 font-mono tracking-wide">
                                {traceabilityCode}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <Ruler className="w-3.5 h-3.5 text-amber-500 shrink-0" /> Medida
                              </p>
                              <p className="font-bold text-foreground mt-1 break-words">
                                {formatPieceMeasure(piece)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <Landmark className="w-3.5 h-3.5 text-teal-500 shrink-0" /> Cliente
                              </p>
                              <p className="font-bold text-foreground mt-1 break-words">
                                {getPieceCustomerLabel(piece, alertDetails.lot, selectedAlert, source)}
                              </p>
                            </div>
                          </div>

                          <div className="text-[10px] text-muted-foreground border-t border-border/40 pt-2 flex flex-wrap gap-x-3 gap-y-1">
                            <span>Célula: <strong className="text-foreground">{source.cell_name || selectedAlert?.cell || 'N/A'}</strong></span>
                            <span>Máquina/Posto: <strong className="text-foreground">{source.machine_name || source.station_name || 'N/A'}</strong></span>
                            <span>Operador: <strong className="text-foreground">{source.operator || source.operator_name || 'N/A'}</strong></span>
                            {parsedDate && !Number.isNaN(parsedDate.getTime()) && (
                              <span>Data: <strong className="text-foreground">{parsedDate.toLocaleString('pt-BR')}</strong></span>
                            )}
                          </div>

                          {message && (
                            <div className="text-[11px] text-muted-foreground bg-muted/50 border border-border/40 rounded-lg p-2">
                              <span className="font-bold text-foreground">Motivo: </span>{message}
                            </div>
                          )}
                          <FullAlertDetailButton piece={piece} lot={alertDetails.lot} alert={selectedAlert} onOpen={openFullDetail} />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {alertDetails.canSendReplacement && alertDetails.pieces?.length > 0 && (
                <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/50 rounded-xl p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h4 className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                        <RotateCcw className="w-3.5 h-3.5" /> Peças atrasadas neste alerta
                      </h4>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Cada peça abaixo pode ser enviada para o fluxo produtivo de reposição com o código correto de rastreabilidade.
                      </p>
                    </div>
                    {alertDetails.pieces.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 text-[10px] bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold shrink-0"
                        onClick={handleSendAllDelayedPiecesToReplacement}
                        disabled={replacementSubmitting.__batch || alertDetails.pieces.every((piece) => alertDetails.replacementsByPieceId?.[piece.id])}
                      >
                        {replacementSubmitting.__batch ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" />
                        ) : (
                          <Send className="w-3.5 h-3.5 mr-1" />
                        )}
                        Enviar todas
                      </Button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {alertDetails.pieces.map((piece) => {
                      const traceabilityCode = getPieceTraceabilityCode(piece);
                      const replacementOrder = alertDetails.replacementsByPieceId?.[piece.id];
                      const isSubmitting = replacementSubmitting[piece.id] === true;
                      const pieceReading = alertDetails.readingsByPieceId?.[piece.id];

                      return (
                        <div key={piece.id} className="bg-card/90 border border-border/60 rounded-xl p-3 space-y-3">
                          <FullAlertDetailButton piece={piece} lot={alertDetails.lot} alert={selectedAlert} onOpen={openFullDetail} />
                          <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-sm text-foreground break-words">
                                {piece.piece_name || piece.description || 'Peça sem descrição'}
                              </p>
                              <p className="text-[10px] text-muted-foreground font-mono mt-0.5">
                                ID peça: {piece.piece_uid || piece.id}
                              </p>
                            </div>
                            {replacementOrder ? (
                              <Badge className="bg-emerald-500/10 text-emerald-700 border-emerald-200 text-[10px] shrink-0" variant="outline">
                                Reposição: {replacementOrder.replacement_code || replacementOrder.status}
                              </Badge>
                            ) : (
                              <Badge className="bg-amber-500/10 text-amber-700 border-amber-200 text-[10px] shrink-0" variant="outline">
                                Aguardando reposição
                              </Badge>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <ClipboardList className="w-3.5 h-3.5 text-indigo-500 shrink-0" /> Pedido
                              </p>
                              <p className="font-bold text-foreground mt-1 break-words">
                                {getPieceOrderLabel(piece, alertDetails.lot)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <Barcode className="w-3.5 h-3.5 text-sky-500 shrink-0" /> Código de barras 8 dígitos
                              </p>
                              <p className="font-bold text-foreground mt-1 font-mono tracking-wide">
                                {traceabilityCode}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <Ruler className="w-3.5 h-3.5 text-amber-500 shrink-0" /> Medida
                              </p>
                              <p className="font-bold text-foreground mt-1 break-words">
                                {formatPieceMeasure(piece)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                                <Landmark className="w-3.5 h-3.5 text-teal-500 shrink-0" /> Cliente
                              </p>
                              <p className="font-bold text-foreground mt-1 break-words">
                                {getPieceCustomerLabel(piece, alertDetails.lot, selectedAlert)}
                              </p>
                            </div>
                          </div>

                          {pieceReading && (
                            <div className="text-[10px] text-muted-foreground border-t border-border/40 pt-2 flex flex-wrap gap-x-3 gap-y-1">
                              <span>Última célula: <strong className="text-foreground">{pieceReading.cell_name || selectedAlert?.cell || 'N/A'}</strong></span>
                              <span>Máquina: <strong className="text-foreground">{pieceReading.machine_name || 'N/A'}</strong></span>
                              <span>Operador: <strong className="text-foreground">{pieceReading.operator || 'N/A'}</strong></span>
                            </div>
                          )}

                          <div className="flex justify-end">
                            <Button
                              type="button"
                              size="sm"
                              className="h-8 text-[10px] bg-[#00522d] hover:bg-[#004022] text-white rounded-xl font-bold"
                              onClick={() => requestReplacementForPiece(piece)}
                              disabled={Boolean(replacementOrder) || isSubmitting || replacementSubmitting.__batch}
                            >
                              {isSubmitting ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1.5" />
                              ) : (
                                <Send className="w-3.5 h-3.5 mr-1.5" />
                              )}
                              {replacementOrder ? 'Já enviada para reposição' : 'Enviar para reposição'}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Seção 1: Dados da Peça */}
              {alertDetails.piece && (
                <div className="bg-slate-50 dark:bg-slate-900/40 border border-border/40 rounded-xl p-3.5 space-y-2">
                  <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Peça / Kit</h4>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm text-foreground">{alertDetails.piece.piece_name}</p>
                      <p className="text-xs text-muted-foreground font-mono mt-0.5">{alertDetails.piece.piece_uid}</p>
                    </div>
                    {alertDetails.piece.material && (
                      <Badge variant="outline" className="text-[10px] bg-card shrink-0">
                        {alertDetails.piece.material}
                      </Badge>
                    )}
                  </div>
                  {/* Banner Orientativo Completo */}
                  <div className="bg-emerald-500/10 border border-emerald-500/30 p-2.5 rounded-lg text-[11px] font-mono font-bold text-emerald-800 dark:text-emerald-300 leading-snug">
                    {formatPieceOrientingHeader(alertDetails.piece)}
                  </div>
                </div>
              )}

              {/* Seção 2: Localização Física */}
              <div className="bg-slate-50 dark:bg-slate-900/40 border border-border/40 rounded-xl p-3.5 space-y-2.5">
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Localização da Retenção</h4>
                <div className="grid grid-cols-1 gap-2.5">
                  <div className="flex items-center gap-2 text-xs">
                    <MapPin className="w-4 h-4 text-rose-500 shrink-0" />
                    <div>
                      <p className="text-[10px] text-muted-foreground leading-none">Estação / Célula</p>
                      <p className="font-semibold text-foreground mt-0.5">
                        {alertDetails.lastReading?.cell_name || selectedAlert?.cell || 'Geral'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <Cpu className="w-4 h-4 text-blue-500 shrink-0" />
                    <div>
                      <p className="text-[10px] text-muted-foreground leading-none">Máquina / Posto</p>
                      <p className="font-semibold text-foreground mt-0.5">
                        {alertDetails.lastReading?.machine_name || 'N/A'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <User className="w-4 h-4 text-emerald-500 shrink-0" />
                    <div>
                      <p className="text-[10px] text-muted-foreground leading-none">Operador Responsável</p>
                      <p className="font-semibold text-foreground mt-0.5">
                        {alertDetails.lastReading?.operator || 'N/A'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Seção 3: Relações Lote / Carga / Cliente */}
              <div className="bg-slate-50 dark:bg-slate-900/40 border border-border/40 rounded-xl p-3.5 space-y-2.5">
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Origem e Rastreabilidade</h4>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                      <ClipboardList className="w-3.5 h-3.5 text-indigo-500 shrink-0" /> Pedido
                    </p>
                    <p className="font-bold text-foreground mt-1 break-words">
                      {getPieceOrderLabel(alertDetails.piece, alertDetails.lot)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                      <Box className="w-3.5 h-3.5 text-indigo-500 shrink-0" /> Lote
                    </p>
                    <p className="font-bold text-foreground mt-1 break-words">
                      {alertDetails.lot?.lot_code || selectedAlert?.metadata?.client_lot_code || selectedAlert?.metadata?.lot_code || 'Geral'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                      <Truck className="w-3.5 h-3.5 text-sky-500 shrink-0" /> Carga
                    </p>
                    <p className="font-bold text-foreground mt-1 break-words">
                      {getPieceLoadLabel(alertDetails.piece, alertDetails.lot, alertDetails.lastReading)}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-[10px] text-muted-foreground leading-none flex items-center gap-1">
                      <Landmark className="w-3.5 h-3.5 text-teal-500 shrink-0" /> Cliente
                    </p>
                    <p className="font-bold text-foreground mt-1 break-words">
                      {getPieceCustomerLabel(alertDetails.piece, alertDetails.lot, selectedAlert, alertDetails.lastReading)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div role="alert" className="space-y-3 text-center py-6 text-muted-foreground text-xs">
              <p>{detailsError || 'Não foi possível carregar os detalhes do alerta.'}</p>
              <Button variant="outline" onClick={() => handleOpenAlertDetails(selectedAlert)}>Tentar novamente</Button>
            </div>
          )}

          <DialogFooter className="sm:justify-between gap-2 border-t pt-4">
            <FullAlertDetailButton piece={alertDetails?.piece} lot={alertDetails?.lot} alert={selectedAlert} onOpen={openFullDetail} />
            {alertDetails?.piece?.piece_uid && (
              <Button
                asChild
                variant="default"
                className="gap-1.5 text-xs h-9 bg-[#00522d] hover:bg-[#004022] text-white font-bold rounded-xl"
              >
                <Link to={`/coleta?code=${encodeURIComponent(alertDetails.piece.piece_uid)}`}>
                  <Search className="w-3.5 h-3.5 text-white" /> Rastreabilidade Completa
                </Link>
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={closeDetails}
              className="text-xs h-9"
            >
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {fullDetail?.scope === scopeKey && fullDetail.alertId === selectedAlert?.id && selectedScope === scopeKey && <Suspense fallback={
        <Dialog open onOpenChange={open => { if (!open) setFullDetail(null); }}><DialogContent onCloseAutoFocus={event => event.preventDefault()}><DialogHeader><DialogTitle>Detalhamento completo</DialogTitle><DialogDescription>Preparando os detalhes do alerta.</DialogDescription></DialogHeader><p role="status">Carregando detalhamento completo…</p></DialogContent></Dialog>
      }>
        <MesAlertFullDetailDialog key={`${scopeKey}:${fullDetail.alertId}:${fullDetail.target.kind}:${fullDetail.target.id}`}
          target={fullDetail.target} returnFocus={fullDetail.returnFocus} clientLotId={contextScope?.clientLot || null} onClose={() => setFullDetail(null)}
          pieceDialogClassName={CONSULTATION_PIECE_DIALOG_CLASS} />
      </Suspense>}
    </div>
  );
}

