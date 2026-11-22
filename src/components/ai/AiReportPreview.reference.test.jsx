import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AiReportPreview from './AiReportPreview';

const report = {
  id:'report-1', traceId:'trace-1', title:'Relatório Operacional — Produção e Eficiência', generatedAt:'2026-10-31T14:32:00Z', format:'pdf', jobId:'job-1',
  options:{ includeCharts:true, includeLots:true },
  analysis:{ kpis:{ produced:1240, target:1600, efficiency:77.5, records:30, lots:51, completedLots:3, downtime:18, occurrences:2, scrap:4, scrapRate:0.3, blockedLots:1, lateLots:2 },
    insights:[{severity:'critical',title:'Rendimento abaixo da meta',detail:'Verificar a célula no próximo turno.'}], recommendations:['Verificar máquina e insumos.'],
    byCell:Array.from({length:9},(_,i)=>({cell:`Célula ${i+1}`,target:100,efficiency:78+i})),
  },
  context:{ warnings:[], lots:Array.from({length:51},(_,i)=>({id:`lot-${i+1}`,lot_code:`LT-${i+1}`,current_stage:'cut',status:'in_progress',progress_percent:i,production_orders:{order_code:`PED-${i+1}`,customer_name:'Cliente sintético'}})) },
};

describe('Prévia operacional conectada',()=>{
  it('mostra todos os lotes por paginação e traduz estágio e situação',async()=>{
    render(<AiReportPreview report={report} onExport={vi.fn()} onEmail={vi.fn()} />);
    const user=userEvent.setup();
    expect(screen.getByText('LT-1',{exact:true})).toBeInTheDocument();
    expect(screen.queryByText('LT-51',{exact:true})).not.toBeInTheDocument();
    expect(screen.getAllByText('Em produção')).toHaveLength(10);
    expect(screen.getAllByText('Corte')).toHaveLength(10);
    for(let page=0;page<5;page++)await user.click(screen.getByRole('button',{name:'Próxima página dos lotes'}));
    expect(screen.getByText('LT-51',{exact:true})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Próxima página dos lotes'})).toBeDisabled();
    expect(screen.getByText('51–51 de 51 lotes')).toBeInTheDocument();
  });
  it('exporta o formato escolhido e mantém envio dependente do histórico salvo',async()=>{
    const onExport=vi.fn().mockResolvedValue(undefined), onEmail=vi.fn();
    render(<AiReportPreview report={{...report,jobId:null,persistenceWarning:'Migração 013 pendente'}} onExport={onExport} onEmail={onEmail} />);
    const user=userEvent.setup();
    expect(screen.getByRole('button',{name:'Enviar',exact:true})).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Formato para baixar o relatório'),'xlsx');
    await user.click(screen.getByRole('button',{name:'Baixar',exact:true}));
    expect(onExport).toHaveBeenCalledWith('xlsx');
    expect(onEmail).not.toHaveBeenCalled();
    expect(screen.queryByText(/migração 013/i)).not.toBeInTheDocument();
    expect(screen.getByText(/não foi salvo no histórico/)).toBeInTheDocument();
  });
  it('respeita opções de inclusão e torna todas as células acessíveis',async()=>{
    const {rerender}=render(<AiReportPreview report={report} />);
    expect(screen.queryByText('Célula 9',{exact:true})).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button',{name:'Ver todas as 9 células'}));
    expect(screen.getByText('Célula 9',{exact:true})).toBeInTheDocument();
    rerender(<AiReportPreview report={{...report,options:{includeCharts:false,includeLots:false}}} />);
    expect(screen.queryByText('Eficiência por célula')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
  it('não transforma ausência de progresso ou meta em zero medido',()=>{
    render(<AiReportPreview report={{...report,analysis:{...report.analysis,kpis:{...report.analysis.kpis,target:0}},context:{lots:[{id:'unknown',lot_code:'SEM-PROGRESSO',status:'planned',progress_percent:null}]}}} />);
    expect(screen.getByText('Sem meta informada para calcular a eficiência')).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
    expect(screen.getByText('Planejado',{exact:true})).toBeInTheDocument();
  });
});

it('exibe carga do PCP, lote geral, pedido, cliente e situação encerrada sem trocar lote por pedido', () => {
  render(<AiReportPreview report={{...report,context:{lots:[{id:'a',lot_code:'780022',general_lot_code:'14001',load_number:'CARGA-42',status:'closed',current_stage:'completed',production_orders:{order_code:'780022',customer_name:'Cliente real do cadastro'}}]}}} />);
  expect(screen.getByRole('columnheader',{name:'Carga',exact:true})).toBeVisible();
  for (const text of ['CARGA-42','14001','780022','Cliente real do cadastro','Concluído','Finalizado']) expect(screen.getByText(text,{exact:true})).toBeVisible();
});
