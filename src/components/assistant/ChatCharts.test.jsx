import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ChatCharts from './ChatCharts';
import ChatRichText from './ChatRichText';

describe('ChatCharts', () => {
  it('desenha barras com rótulo e valor', () => {
    render(<ChatCharts charts={[{ type: 'progress', title: 'Progresso', items: [{ label: 'Lote 16012', value: 92.74 }] }, { type: 'bars', title: 'Tipos', unit: 'peças', items: [{ label: 'Filete Miranda', value: 9 }] }]} />);
    expect(screen.getByText('Progresso')).toBeInTheDocument();
    expect(screen.getByText('92,7%')).toBeInTheDocument();
    expect(screen.getByText('9 peças')).toBeInTheDocument();
  });
  it('não desenha nada sem dados válidos', () => {
    const { container } = render(<ChatCharts charts={[{ type: 'bars', items: [] }]} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('negrito sem HTML', () => {
    const { container } = render(<p><ChatRichText text={'🧱 **PAINEL <b>** — código 1\n📐 Medidas'} /></p>);
    expect(container.querySelector('strong').textContent).toBe('PAINEL <b>');
    expect(container.querySelector('b')).toBeNull();
  });
});
