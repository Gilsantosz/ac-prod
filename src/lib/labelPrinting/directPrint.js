import { createBrowserPrintClient, BrowserPrintUnavailableError } from './browserPrintClient.js';
import { DIRECT_PRINT_FAILURE_REASON, PrinterNotReadyError } from './stationPrinter.js';

let sharedClient = null;
/** Um cliente por aba: lembra em qual porta o Browser Print respondeu. */
export function stationPrintClient() {
  sharedClient ??= createBrowserPrintClient();
  return sharedClient;
}

export const isReprintReasonError = error => /exige motivo/i.test(String(error?.message || ''));
export const isPrinterUnavailable = error => error instanceof BrowserPrintUnavailableError;

/** Mensagem para o operador, dizendo também se algo foi registrado. */
export function directPrintErrorMessage(error) {
  if (error instanceof PrinterNotReadyError) return `${error.message} Nada foi registrado nem impresso.`;
  if (error?.registeredBeforeFailure) {
    return `${error.message} A via já foi registrada no histórico: se a etiqueta não saiu, reimprima com o motivo “${DIRECT_PRINT_FAILURE_REASON}”.`;
  }
  if (isPrinterUnavailable(error)) {
    return `${error.message} Confira se o Zebra Browser Print está aberto (ícone perto do relógio) ou use o PDF.`;
  }
  return error?.message || 'Não foi possível imprimir a etiqueta.';
}
