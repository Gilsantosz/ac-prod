import { toast } from 'sonner';
import { invalidateConsultationIdentifierReads } from './consultationIdentifierReadCache';
const announced=new Set();
export function notifyPcpImportComplete(receipt) {
  if(!receipt?.id || announced.has(receipt.id)) return;
  invalidateConsultationIdentifierReads();
  announced.add(receipt.id);
  if(announced.size>100) announced.delete(announced.values().next().value);
  const rejected=receipt.batches.reduce((sum,batch)=>sum+(batch.rejectedLines||0),0);
  const skipped=receipt.batches.reduce((sum,batch)=>sum+(batch.imageReport?.conflicts||0)+(batch.imageReport?.unmatched||0)+(batch.imageReport?.rejected||0)+(batch.readError?1:0),0);
  const linked = receipt.batches.reduce((sum, batch) => sum + (batch.loadOrders || 0), 0);
  const description = rejected || skipped
    ? `${rejected} linha(s) não importadas; ${skipped} pendência(s) de arquivo/imagem. Revise os arquivos originais. O formulário está pronto para outra importação.`
    : 'Arquivos confirmados. O formulário está pronto para outra importação.';
  toast.success('Carregamento completo', { description: linked ? `${linked} pedido(s) com carga vinculada. ${description}` : description });
}

