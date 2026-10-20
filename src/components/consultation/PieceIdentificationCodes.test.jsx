import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import PieceIdentificationCodes from './PieceIdentificationCodes';

afterEach(cleanup);

describe('identificadores da peça aberta', () => {
  it('gera símbolos separados para A e B sem imprimir o Item N como usinagem', () => {
    render(<PieceIdentificationCodes piece={{ traceability_code:'00000888',piece_code:'ITEM-N',machining_code:'STALE-N',machining_side_a:'BAS00270736A',machining_side_b:'BAS00270736B' }} />);
    expect(screen.getByRole('img',{name:'Código de barras de usinagem A: BAS00270736A'})).toBeInTheDocument();
    expect(screen.getByRole('img',{name:'Código de barras de usinagem B: BAS00270736B'})).toBeInTheDocument();
    expect(screen.getByRole('img',{name:'Código de barras de rastreabilidade: 00000888'})).toBeInTheDocument();
    expect(screen.queryByText('ITEM-N')).toBeNull(); expect(screen.queryByText('STALE-N')).toBeNull();
  });
  it('preserva zeros e apresenta Code 128 vetorial separado para rastreio e usinagem', () => {
    render(<PieceIdentificationCodes piece={{ traceability_code: '00093116', machining_code: 'FUN01.000232339' }} />);
    const section = within(screen.getByRole('region', { name: 'Códigos da peça' }));
    expect(section.getByText('00093116')).toBeInTheDocument();
    expect(section.getByText('FUN01.000232339')).toBeInTheDocument();
    for (const label of ['Código de barras de rastreabilidade: 00093116', 'Código de barras de usinagem: FUN01.000232339']) {
      const barcode = section.getByRole('img', { name: label });
      expect(barcode.querySelector('svg')).toHaveAttribute('viewBox');
      expect(barcode.querySelectorAll('svg rect[fill="#000000"]').length).toBeGreaterThan(20);
      expect(barcode.querySelector('canvas, image, img')).toBeNull();
    }
  });

  it('não usa UUID, pedido ou outros campos quando um código estiver ausente', () => {
    const id = '00000000-0000-4000-8000-000000000123';
    render(<PieceIdentificationCodes piece={{ id, order_number: '15921', piece_code: 'OUTRO', traceability_code: null, machining_code: '' }} />);
    expect(screen.getAllByText('Indisponível')).toHaveLength(2);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText(id)).not.toBeInTheDocument();
    expect(screen.queryByText('15921')).not.toBeInTheDocument();
    expect(screen.queryByText('OUTRO')).not.toBeInTheDocument();
  });

  it('troca o rastreio ao abrir outra peça mesmo com usinagem compartilhada', () => {
    const view = render(<PieceIdentificationCodes piece={{ traceability_code: '00000001', machining_code: 'MOD.0001' }} />);
    view.rerender(<PieceIdentificationCodes piece={{ traceability_code: '00000002', machining_code: 'MOD.0001' }} />);
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Código de barras de rastreabilidade: 00000001' })).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000002' })).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'Código de barras de usinagem: MOD.0001' })).toHaveLength(1);
  });

  it('mantém o texto original e a outra identificação quando Code 128 não aceita um valor', () => {
    render(<PieceIdentificationCodes piece={{ traceability_code: '00000001', machining_code: 'NÃO-ASCII' }} />);
    expect(screen.getByText('NÃO-ASCII')).toBeInTheDocument();
    expect(screen.getByText('Código de barras indisponível para este identificador.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000001' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /usinagem/ })).not.toBeInTheDocument();
  });

  it('não interpreta conteúdo do identificador como marcação SVG ou HTML', () => {
    const value = '<img src=x onerror=alert(1)>';
    const { container } = render(<PieceIdentificationCodes piece={{ traceability_code: value }} />);
    expect(screen.getByText(value)).toBeInTheDocument();
    expect(container.querySelector('img, image, script, [onerror]')).toBeNull();
  });
});
