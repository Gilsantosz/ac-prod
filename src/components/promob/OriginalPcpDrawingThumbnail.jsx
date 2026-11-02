import { useQuery } from '@tanstack/react-query';
import { Image as ImageIcon } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { loadConsultationPieceDrawing } from '@/lib/consultationDrawingService';
import { loadPieceLabelDrawings } from '@/lib/pieceLabelDrawingService';
import { pieceDrawingVector } from '@/lib/consultationDrawingModel.mjs';

// Thumbnails use the imported drawing and the existing private Storage reader.
// A missing drawing stays missing; no dimensional or decorative piece is generated.
export default function OriginalPcpDrawingThumbnail({ piece, batchId, savedImages, lastUploadedAt }) {
  const { user } = useAuth();
  const { context: sector } = useSectorWorkspace() || {};
  const enabled = Boolean(user?.id && user.active !== false && sector?.id
    && (!sector.accountId || sector.accountId === user.id)
    && (piece?.id && piece.pcp_import_batch_id && piece.traceability_code || batchId && Number(savedImages) > 0));
  const drawing = useQuery({
    // Keep the canonical invalidation prefixes, with a distinct thumbnail key
    // so an image upload also refreshes these views without sharing data shapes.
    queryKey: piece
      ? ['consultation-piece-drawing', user?.id, sector?.id, sector?.generation, piece.id,
        piece.pcp_import_batch_id, piece.traceability_code, 'search-thumbnail', user?.permission_version]
      : ['pcp-history-images', sector?.id, user?.id, user?.permission_version, sector?.generation,
        [[batchId, 'thumbnail', savedImages]], 'original-thumbnail', lastUploadedAt],
    enabled, retry: false, staleTime: 60_000, gcTime: 60_000,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      if (piece) return [await loadConsultationPieceDrawing(piece, sector, signal)];
      const check = () => {
        const current = getWorkspaceContext();
        if (signal.aborted) throw new DOMException('Visualização encerrada.', 'AbortError');
        if (!current || current.id !== sector.id || current.generation !== sector.generation
          || current.accountId !== sector.accountId) throw workspaceError();
      };
      check();
      const { data, error } = await supabase.from('pcp_piece_images').select('id,batch_id,file_key')
        .eq('batch_id', batchId).order('file_key').limit(2).abortSignal(signal);
      check();
      if (error) throw error;
      if (!Array.isArray(data) || data.length > 2 || data.some(asset => asset.batch_id !== batchId)) throw new Error('Desenhos do lote não confirmados.');
      const labels = data.map(asset => ({ ORIGEM_DESENHO: { batch_id: batchId, file_key: asset.file_key, raw_cells: [] } }));
      await loadPieceLabelDrawings(labels, check, signal);
      check();
      return labels.map(label => ({ label }));
    },
  });
  const vectors = (drawing.data || []).map(result => pieceDrawingVector(result.label?.DESENHO_VETOR)).filter(Boolean);
  const description = drawing.isError ? 'Desenho indisponível' : enabled && drawing.isPending ? 'Consultando desenho original' : 'Sem desenho original disponível';
  return <span className="lf-original-drawings">
    {vectors.length ? vectors.map((vector, index) => <span key={index} className="lf-original-drawing" title="Desenho original importado no PCP">
      <svg role="img" aria-label="Desenho original importado no PCP" viewBox={`0 0 ${vector.width} ${vector.height}`} preserveAspectRatio="xMidYMid meet"><path d={vector.path} fill="black" /></svg>
    </span>) : <span className="lf-original-drawing lf-original-drawing-empty" title={description} aria-label={description}><ImageIcon aria-hidden="true" /></span>}
    {batchId && Number(savedImages) > 2 && <span className="lf-original-drawing-count">+{Number(savedImages) - 2}</span>}
  </span>;
}
