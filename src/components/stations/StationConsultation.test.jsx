import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PackagingConsultation, ShippingConsultation } from './StationConsultation';

afterEach(cleanup);
const queue={tab:'covers',rows:[],search:'',onSearch:vi.fn(),onRefresh:vi.fn(),onSelect:vi.fn()};
const common={queue,changeTab:vi.fn(),queueStatus:'all',setQueueStatus:vi.fn(),selection:null};
const pack={...common,progress:null,volume:null,items:[],pieces:[],search:'',setSearch:vi.fn(),setVolume:vi.fn(),clear:vi.fn(),errors:{}};
const ship={...common,activeShipment:null,shipments:[],selectShipment:vi.fn(),progress:null,missing:[],itemCode:item=>item.code};

describe('Consulta de Embalagem e Expedição',()=>{
  it('mantém fila, volume e estrutura das peças antes da seleção; não inventa medições',()=>{
    render(<PackagingConsultation {...pack}/>);
    expect(screen.getByRole('region',{name:'Capas de Cliente'})).toHaveTextContent('Fila vazia');
    const volume=screen.getByRole('region',{name:'Volume em embalagem'});
    expect(volume).toHaveTextContent('— / —');
    expect(volume).not.toHaveTextContent('0%');
    expect(within(volume).getByLabelText('Bipar peça no volume aberto')).toBeDisabled();
    expect(screen.getByRole('button',{name:'Novo volume'})).toBeDisabled();
    expect(within(screen.getByRole('region',{name:'Relação de peças da capa'})).getAllByRole('columnheader')).toHaveLength(5);
  });
  it('distingue a contagem no volume selecionado das demais peças embaladas na capa',()=>{
    const piece={id:'p1',piece_name:'Prateleira',piece_uid:'PR-1',length:600,width:350,thickness:18,requires_packaging:true};
    const other={id:'p2',piece_name:'Porta',piece_uid:'PR-2',requires_packaging:true};
    const pending={id:'p3',piece_name:'Tampo',piece_uid:'PR-3',requires_packaging:true};
    const vol={id:'v1',volume_code:'CAPA-V001',status:'open'};
    render(<PackagingConsultation {...pack} selection="c1" progress={{volumes:[vol],totalExpected:3,totalPacked:2,missingPieces:[pending]}} volume={vol} items={[{piece_id:piece.id,production_pieces:piece}]} pieces={[piece,other,pending]}/>);
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow','33');
    const table=screen.getByRole('table');
    expect(within(table).getByText('600 × 350 × 18')).toBeVisible();
    expect(within(table).getAllByText('Incluída')).toHaveLength(2);
    expect(within(table).getByText('Pendente')).toBeVisible();
    expect(screen.getByRole('button',{name:'Fechar'})).toBeDisabled();
  });
  it('mantém transporte e checklist visíveis, sem ação de despacho, mesmo sem conferência',()=>{
    render(<ShippingConsultation {...ship} selection="c1"/>);
    for(const label of ['Transportadora','Placa do veículo','Motorista','Identificação da carga']){
      const input=screen.getByLabelText(label,{exact:true});
      expect(input).toHaveAttribute('readonly');expect(input).toHaveValue('');
    }
    expect(screen.getByRole('region',{name:'Volumes faltantes'})).toHaveTextContent('Não há conferência registrada');
    expect(screen.getByLabelText('Conferência de volumes',{exact:true})).toBeDisabled();
    expect(screen.getByRole('button',{name:'Liberar carga para expedição'})).toBeDisabled();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
  });
  it('conserva os valores confirmados, mostra exceções à parte e mantém a liberação no Promob',()=>{
    render(<ShippingConsultation {...ship} selection="c1" activeShipment={{id:'s1',shipment_code:'EX-1',status:'pending',driver:'Motorista teste'}} progress={{scanned:2,total:3,exceptions:1,percent:100}}/>);
    expect(screen.getByRole('region',{name:'Dados do Transporte'})).toHaveTextContent('2 de 3');
    expect(screen.getByRole('region',{name:'Dados do Transporte'})).toHaveTextContent('1 item(ns) com exceção autorizada.');
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow','100');
    expect(screen.getByRole('button',{name:'Liberar carga para expedição'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'Lotes Individuais'}));
    expect(common.changeTab).toHaveBeenCalledWith('lots');
  });
});
