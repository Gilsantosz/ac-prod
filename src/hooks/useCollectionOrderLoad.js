import { useQuery } from '@tanstack/react-query';
import { useSectorWorkspace } from '@/components/sectors/sectorWorkspaceContext';
import { getPcpOrderLoadCode } from '@/lib/pcpOrderLoadService';

/**
 * Carga do pedido em coleta: o mesmo vínculo (e a mesma consulta guardada) do
 * detalhamento de Lotes e Pedidos. É só informação: se falhar, a bipagem não para.
 * `code` é o número da carga; `text` explica a falta dele.
 */
export function useCollectionOrderLoad({ batchId, orderNumber, allowed = true }) {
  const sector = useSectorWorkspace()?.context;
  const known = Boolean(batchId && orderNumber);
  const enabled = Boolean(allowed && sector?.id && known);
  const { data, isPending, isError } = useQuery({
    queryKey: ['pcp-order-load', sector?.accountId, sector?.id, sector?.generation, batchId, orderNumber],
    queryFn: ({ signal }) => getPcpOrderLoadCode(batchId, orderNumber, sector.id, signal),
    enabled,
    retry: 1,
    staleTime: 300_000,
  });
  if (data) return { code: data, text: null };
  if (!known) return { code: null, text: 'Aguardando leitura' };
  if (!enabled || isError) return { code: null, text: 'Indisponível' };
  return { code: null, text: isPending ? 'Consultando…' : 'Não informada' };
}
