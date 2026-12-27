import { AlertOctagon, AlertTriangle, Check, ChevronRight, CircleCheck, ScanLine } from 'lucide-react';
import { collectionFeedbackMessage } from '@/lib/collectionFeedback';
import { COLLECTION_STATES, collectionStateFromResult, getCollectionStatePresentation } from '@/lib/collectionStateMachine';
import { stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';

const titles = {
  [COLLECTION_STATES.APPROVED]: 'Peça aprovada',
  [COLLECTION_STATES.REJECTED]: 'Leitura reprovada',
  [COLLECTION_STATES.BLOCKED]: 'Entrada bloqueada',
  [COLLECTION_STATES.DUPLICATED]: 'Leitura duplicada',
  [COLLECTION_STATES.PENDING_REVIEW]: 'Revisão necessária',
  [COLLECTION_STATES.CAPTURED_LOCAL]: 'Leitura capturada',
  [COLLECTION_STATES.PENDING_DATABASE]: 'Aguardando envio',
  [COLLECTION_STATES.DATABASE_ACKNOWLEDGED]: 'Registrada no banco',
  [COLLECTION_STATES.PROCESSING]: 'Em processamento',
  [COLLECTION_STATES.RETRYING]: 'Reenvio programado',
  [COLLECTION_STATES.DEAD_LETTERED]: 'Falha de sincronia',
};
const icons = { approved: Check, danger: AlertOctagon, warning: AlertTriangle, neutral: ScanLine };
const timeFormat = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export default function CollectionScanFeedback({ feedback, focus = false, ready, stopped, onOpenDetails }) {
  if (!focus && !feedback) return null;
  const state = feedback ? collectionStateFromResult(feedback) : null;
  const { tone } = getCollectionStatePresentation(state);
  const Icon = stopped ? AlertTriangle : !focus && tone === 'approved' ? CircleCheck : icons[tone];
  const title = stopped ? 'Coleta pausada' : feedback?.status === 'manual_volume' ? 'Volume contabilizado' :
    feedback?.status === 'not_found' ? 'Peça não localizada' :
    titles[state] || (feedback ? 'Leitura capturada' : ready ? 'Pronto para bipar' : 'Aguardando confirmação do posto');
  const code = stripReplacementSuffix(feedback?.item?.traceability_code || feedback?.item?.piece_uid || feedback?.reading?.tag_value
    || feedback?.traceability_code || feedback?.barcode || feedback?.raw_value);
  const name = feedback?.item?.piece_name || feedback?.item?.name || feedback?.item?.description || feedback?.piece_name;
  const recordedAt = feedback?.reading?.created_at || feedback?.decided_at || feedback?.captured_at_client || feedback?.created_at;
  const timestamp = recordedAt && Number.isFinite(Date.parse(recordedAt)) ? new Date(recordedAt) : null;
  const visibleMessage = feedback && !stopped && (state !== COLLECTION_STATES.APPROVED || !code);
  const detailPiece = feedback?.item;
  const detailTarget = detailPiece?.id || detailPiece?.piece_id || detailPiece?.piece_uid || detailPiece?.traceability_code
    ? detailPiece
    : state === COLLECTION_STATES.APPROVED ? code : null;
  const showDetails = !focus && !stopped && Boolean(detailTarget && onOpenDetails);
  const Heading = focus ? 'h2' : 'h3';
  return (
    <section role="status" data-collection-state={state || undefined} data-tone={stopped ? 'warning' : tone}
      className={focus ? 'lf-focus-result' : 'lf-collection-result'}>
      <span className="lf-result-icon"><Icon aria-hidden="true" /></span>
      <div className="lf-result-copy">
        {focus && feedback && !stopped && <p className="lf-result-time">
          Última leitura{timestamp && <> · <time dateTime={timestamp.toISOString()}>{timeFormat.format(timestamp)}</time></>}
        </p>}
        <Heading>{title}</Heading>
        {!stopped && (code || name) && <p className="lf-result-piece">
          {code && <strong>{code}</strong>}{code && name && <span aria-hidden="true">·</span>}{name}
        </p>}
        {visibleMessage && <p className="lf-result-message">{collectionFeedbackMessage(feedback, state)}</p>}
      </div>
      {!focus && (timestamp || showDetails) && <div className="lf-result-actions">
        {timestamp && <span className="lf-result-time">Última leitura às <time dateTime={timestamp.toISOString()}>{timeFormat.format(timestamp)}</time></span>}
        {showDetails && <button type="button" onClick={() => onOpenDetails(detailTarget)}>
          Ver detalhes da peça <ChevronRight aria-hidden="true" />
        </button>}
      </div>}
    </section>
  );
}
