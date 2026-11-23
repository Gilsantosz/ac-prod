import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TraceabilityKpiCards, { stationShiftProduction } from './TraceabilityKpiCards';

describe('TraceabilityKpiCards', () => {
  it('exibe o volume manual como produção do turno sem alterar a contagem aprovada acumulada', () => {
    render(
      <TraceabilityKpiCards
        kpis={{
          total: 0,
          produced_this_shift: 39,
          approved: 40,
          rejected: 0,
          blocked: 0,
        }}
      />,
    );

    expect(screen.getByText('Produzido no turno')).toBeInTheDocument();
    expect(screen.getByText('39')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
    expect(screen.queryByText('Leituras hoje')).not.toBeInTheDocument();
  });

  it('mostra o Bordo em metros contra a meta do turno e as leituras em peças', () => {
    render(<TraceabilityKpiCards kpis={{
      metric_unit_label: 'metros', approved_quantity: 1096.74, shift_goal: 3000,
      produced_this_shift: 800, approved: 799, rejected: 1, blocked: 1,
    }} />);
    expect(screen.getByText('Produzido no turno (metros)')).toBeInTheDocument();
    expect(screen.getByText('1.096,7')).toBeInTheDocument();
    expect(screen.getByText('Meta 3.000 metros · 37%')).toBeInTheDocument();
    expect(screen.getByText('Aprovadas (peças)')).toBeInTheDocument();
    expect(screen.getByText('799')).toBeInTheDocument();
    expect(screen.queryByText('Aprovadas (metros)')).not.toBeInTheDocument();
  });

  it('mostra o Corte em chapas equivalentes', () => {
    render(<TraceabilityKpiCards kpis={{ metric_unit_label: 'chapas', approved_quantity: 22.04, approved: 400, rejected: 0, blocked: 0 }} />);
    expect(screen.getByText('Produzido no turno (chapas)')).toBeInTheDocument();
    expect(screen.getByText('22')).toBeInTheDocument();
    expect(screen.getByText('Aprovado na unidade da célula')).toBeInTheDocument();
  });

  it('avisa quando o operador coleta fora do turno cadastrado', () => {
    render(<TraceabilityKpiCards kpis={{ metric_unit_label: 'metros', approved_quantity: 12.5, off_shift: true, approved: 9, rejected: 0, blocked: 0 }} />);
    expect(screen.getByText('12,5')).toBeInTheDocument();
    expect(screen.getByText('Fora do turno cadastrado')).toBeInTheDocument();
  });
});

describe('stationShiftProduction', () => {
  it('conta peças quando a célula não tem unidade própria', () => {
    expect(stationShiftProduction({ metric_unit_label: 'peças', approved_quantity: 7, produced_this_shift: 9, shift_goal: 18 }))
      .toEqual({ unit: 'peças', inUnit: false, value: 9, goal: 18, percent: 50 });
  });

  it('ignora meta ausente ou zerada', () => {
    expect(stationShiftProduction({ metric_unit_label: 'metros', approved_quantity: 5, shift_goal: 0 }).goal).toBeNull();
  });
});
