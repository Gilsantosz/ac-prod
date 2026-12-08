import { useSyncExternalStore } from 'react';
import { getStationPrinterSnapshot, subscribeStationPrinter } from '@/lib/labelPrinting/stationPrinter';

/** Impressora padrão deste computador para a impressão direta das etiquetas (ou null). */
export function useStationPrinter() {
  return useSyncExternalStore(subscribeStationPrinter, getStationPrinterSnapshot, () => null);
}
