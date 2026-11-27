import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LotProgress from './LotProgress';
import { lotPickerProgress } from '@/lib/lotProgress';
import QuickLotAccess from '@/components/consultation/QuickLotAccess';

describe('progresso do lote', () => {
  it('itens fora da rastreabilidade não seguram a conclusão do lote', () => {
    expect(lotPickerProgress({ total_parts: 10, completed_parts: 10, pending_parts: 0 })).toMatchObject({ done: true, untracked: 0 });
    expect(lotPickerProgress({ total_parts: 10, completed_parts: 10, pending_parts: 0, documented_missing_parts: 6 })).toMatchObject({ done: true, untracked: 6 });
    expect(lotPickerProgress({ total_parts: 10, completed_parts: 9, pending_parts: 1, documented_missing_parts: 3 })).toMatchObject({ done: false, pending: 1, untracked: 3 });
    expect(lotPickerProgress({ total_parts: 0 })).toBeNull();
  });
  it('mostra percentual e faltantes, conclusão e faltantes do relatório', () => {
    const { rerender } = render(<LotProgress lot={{ total_parts: 3067, completed_parts: 3019, pending_parts: 48, progress_percent: 98.49 }} />);
    expect(screen.getByText(/48 peças faltantes/)).toBeInTheDocument();
    expect(screen.getByText('98,5%')).toBeInTheDocument();
    rerender(<LotProgress lot={{ total_parts: 1999, completed_parts: 1998, pending_parts: 1, progress_percent: 99.95 }} />);
    expect(screen.getByText('99,9%')).toBeInTheDocument();
    rerender(<LotProgress lot={{ total_parts: 1783, completed_parts: 1783, pending_parts: 0, documented_missing_parts: 6, production_archived: true }} />);
    expect(screen.getByText('Lote concluído')).toBeInTheDocument();
    expect(screen.getByText('6 itens fora da rastreabilidade no relatório')).toBeInTheDocument();
    rerender(<LotProgress lot={{ total_parts: 10, completed_parts: 10, pending_parts: 0 }} />);
    expect(screen.getByText('Todas as peças concluídas')).toBeInTheDocument();
  });
  it('cartões da Consulta usam a barra de progresso quando o progresso chega', () => {
    render(<QuickLotAccess options={[{ id: 'a', code: '16070', context: 'arquivo.csv' }, { id: 'b', code: '16081', context: 'outro.csv' }]}
      progressById={{ a: { id: 'a', total_parts: 2008, completed_parts: 1786, pending_parts: 222, progress_percent: 88.97 } }} onChoose={() => {}} />);
    expect(screen.getByText(/222 peças faltantes/)).toBeInTheDocument();
    // Sem progresso disponível, o cartão continua com o texto anterior.
    expect(screen.getByText('outro.csv')).toBeInTheDocument();
  });
});
