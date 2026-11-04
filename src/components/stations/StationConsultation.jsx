import { useId } from 'react';
import { Barcode, Box, Check, CheckCircle2, ChevronRight, Circle, Clock3, FileText, Grid2X2, Info, LockKeyhole, Package, RefreshCw, Search } from 'lucide-react';
import './stationConsultation.css';

const n = value => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('pt-BR');
const dimensions = piece => {
  const values = [piece?.length ?? piece?.height, piece?.width, piece?.thickness];
  return values.every(x => x != null && Number(x) > 0) ? values.map(n).join(' × ') : '—';
};
const code = (row, covers) => covers ? row.cover_code : row.lot_code;
const customer = (row, covers) => covers ? row.customer_name_exact : row.production_orders?.customer_name;

function ScopeTabs({ tab, onChange, underline = false }) {
  return <div className={underline ? 'st-tabs st-underlined' : 'st-tabs'} role="group" aria-label="Escopo da fila">
    {[['covers','Capas de Cliente'],['lots','Lotes Individuais']].map(([key,label])=><button key={key} type="button" aria-pressed={tab===key} onClick={()=>onChange(key)}>{label}</button>)}
  </div>;
}

function SearchBox({label, value, change, disabled}) {
  return <label className="st-search"><Search aria-hidden="true"/><input type="search" aria-label={label} placeholder={label+'…'} value={value} onChange={event=>change(event.target.value)} disabled={disabled}/></label>;
}
function Meter({percent, label}) {
  return <div className="st-meter-line"><div className="st-meter" role={percent == null ? undefined : 'meter'} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent??undefined}><span style={{width:`${Math.max(0,Math.min(100,Number(percent)||0))}%`}}/></div><b>{percent==null?'—':n(percent)+'%'}</b></div>;
}
function StationHeading({shipping=false, children}) {
  const Icon=shipping?Grid2X2:Package;
  return <header className="st-heading"><div className="st-heading-primary"><span className="st-heading-icon"><Icon aria-hidden="true"/></span><div><small>{shipping?'Expedição':'Produção'}</small><h1>{shipping?'Expedição de Cargas':'Embalagem (Scan-to-Pack)'}</h1></div>{shipping && <span className="st-readonly"><Info size={13}/>Consulta · Promob</span>}</div><div className="st-tools">{children}</div></header>;
}
function Queue({shipping=false, tab, rows, selectedId, onSelect, search, onSearch, loading, error, hasMore, loadingMore, onMore, onRefresh}) {
  const covers=tab==='covers';
  const title=shipping?'Itens embalados na fila':covers?'Capas de Cliente':'Lotes individuais';
  return <section className="st-panel st-queue" aria-label={title}>
    <header className="st-panel-head"><h2>{title}</h2><button type="button" className="st-icon-button" onClick={onRefresh} aria-label="Atualizar consulta" title="Atualizar consulta"><RefreshCw/></button></header>
    <SearchBox label={shipping?'Buscar por pedido, cliente ou item':covers?'Buscar capa, cliente ou pedido':'Buscar lote, cliente ou pedido'} value={search} change={onSearch}/>
    <div className="st-queue-list">
      {error || loading || !rows.length ? <div className="st-empty" role={error?'alert':'status'}><Package/><strong>{error?'Fila indisponível':loading?'Carregando fila…':search?'Nenhum resultado':'Fila vazia'}</strong><span>{error?'Use Atualizar consulta para tentar novamente.':loading?'Consultando os registros deste setor.':search?'Tente outro código ou nome.':'Não há registros neste escopo da fila.'}</span></div> : rows.map((row,index)=>{
        const Icon=shipping?Box:FileText, selected=row.id===selectedId;
        return <button key={row.id} type="button" className="st-queue-row" data-tone={index%5} aria-pressed={selected} aria-label={`Abrir ${covers?'capa':'lote'} ${code(row,covers) || ''} · ${customer(row,covers)||'Cliente não informado'}`} onClick={()=>onSelect(row.id)}><Icon/><span className="st-queue-label"><strong>{code(row,covers)||'Sem código'}</strong><small>{customer(row,covers)||'Cliente não informado'}</small></span><span className="st-queue-meta">{shipping ? row.total_volumes != null && <strong>{n(row.total_volumes)} vol.</strong>:<>{row.total_pieces!=null && <strong>{n(row.total_pieces)} peças</strong>}{row.total_volumes!=null ? <small>{n(row.total_volumes)} vol.</small> : row.total_lots!=null && <small>{n(row.total_lots)} lote(s)</small>}</>}</span>{shipping && <ChevronRight size={14}/>}</button>;
      })}
    </div>
    {!loading && !error && <footer>{n(rows.length)} {rows.length===1?'item':'itens'} {hasMore?'nos registros carregados':'na fila'}{hasMore && <button type="button" disabled={loadingMore} onClick={onMore}>{loadingMore?'Carregando…':'Carregar mais registros'}</button>}</footer>}
  </section>;
}
function QueueFilter({value,onChange,options}) {
  return <label className="st-queue-filter"><span>Fila de produção</span><select aria-label="Filtrar fila de produção" value={value} onChange={e=>onChange(e.target.value)}>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>;
}

export function PackagingConsultation({queue, changeTab, queueStatus, setQueueStatus, progress, volume, items, selection, setVolume, clear, pieces, search, setSearch, errors, busy, itemsLoading, piecesLoading}) {
  const covers=queue.tab==='covers';
  const inVolume = new Set(items.map(item=>item.piece_id));
  const last=items[0]?.production_pieces, ready=Boolean(progress && selection && !errors.progress);
  const included = ready ? new Set((progress.missingPieces||[]).map(p=>p.id)) : null;
  const count=ready && volume && !itemsLoading && !errors.items ? items.length : null;
  const total=ready?progress.totalExpected:null;
  const percent=Number(total)>0 && count!=null?Math.round(count/total*100):null;
  const tableTitle='Relação de peças '+(covers?'da capa':'do lote');
  return <div className="station-view st-packaging">
    <StationHeading><ScopeTabs tab={queue.tab} onChange={changeTab}/><QueueFilter value={queueStatus} onChange={setQueueStatus} options={[[ 'all','Todas as filas'],['pending','Aguardando embalagem'],['packed','Embalados']]}/><button type="button" disabled className="st-disabled"><Box/>Novo volume</button></StationHeading>
    <div className="st-notice" role="status"><Info/><div><strong>Embalagem pelo Promob · consulta no LeoFlow</strong><p>Consulte os volumes e as peças registrados. A bipagem e o fechamento dos volumes são realizados no Promob.</p></div></div>
    <div className="st-columns">
      <Queue {...queue}/>
      <section className="st-panel st-pack-volume" aria-label="Volume em embalagem"><header className="st-panel-head"><h2>Volume em embalagem</h2><button type="button" className="st-button" onClick={clear} disabled={!selection}>Limpar</button></header>
        <div className="st-volume-totals"><div><small>Número do volume</small><div className="st-code"><Box/><strong>{volume?.volume_code||'—'}</strong></div></div><div><small>Peças no volume / previstas {covers?'na capa':'no lote'}</small><b className="st-count">{n(count)} / {n(total)}</b><Meter percent={percent} label="Peças deste volume em relação ao escopo"/></div></div>
        {ready && progress.volumes?.length>0 && <div className="st-volume-options" role="group" aria-label="Volumes disponíveis">{progress.volumes.map(v=><button key={v.id} type="button" aria-pressed={v.id===volume?.id} onClick={()=>setVolume(v.id)}>Vol. {v.volume_code?.split('-V').at(-1)||v.volume_code||'sem código'}</button>)}</div>}
        <label className="st-scan"><b>Bipar peça no volume aberto</b><span><Barcode/><input disabled aria-label="Bipar peça no volume aberto" placeholder="Leitura de peças realizada no Promob"/></span></label>
        <div className="st-last-read" data-found={Boolean(last && !errors.items)}><span className="st-last-icon">{last&&!errors.items?<Check/>:<Barcode/>}</span><div><small>Última peça bipada</small><strong>{!errors.items && last?.piece_uid || '—'}</strong><span>{errors.items?'Leitura indisponível.':itemsLoading?'Consultando itens do volume…':last?.piece_name||(!selection?'Selecione uma capa ou lote na fila.':volume?'Nenhuma leitura registrada neste volume.':'Nenhum volume selecionado.')}</span>{last && !errors.items && <small>{dimensions(last)} mm</small>}</div><aside><small>Incluída no volume</small><b>{n(count)} / {n(total)}</b></aside></div>
        {(errors.progress || errors.items) && <p role="alert" className="st-error">Não foi possível confirmar o volume e suas leituras. Atualize a consulta.</p>}
        {busy ? <p className="st-hint" role="status">Consultando o volume…</p>:null}
        {volume && <div className="st-volume-foot"><span>{volume.status==='closed'?'Volume fechado':volume.status==='open'?'Volume aberto':'Estado não informado'}</span><button type="button" disabled className="st-button"><LockKeyhole/>Fechar</button></div>}
      </section>
      <section className="st-panel st-pieces" aria-label={tableTitle}><header className="st-panel-head"><h2>{tableTitle}</h2></header><SearchBox label="Buscar peça, descrição ou código" value={search} change={setSearch} disabled={!selection}/><div className="st-table-scroll"><table><thead><tr>{['#','Cód. peça','Descrição','Dimensões (mm)','Status'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{pieces.map((p,i)=>{
        const packed = inVolume.has(p.id) || p.status==='packed' || (included && !included.has(p.id) && p.requires_packaging===true);
        return <tr key={p.id}><td>{String(i+1).padStart(2,'0')}</td><td>{p.piece_uid||'—'}</td><td>{p.piece_name||'Sem descrição'}</td><td>{dimensions(p)}</td><td><span className="st-piece-state" data-done={Boolean(packed)}>{packed?<CheckCircle2/>:<Clock3/>}{packed?'Incluída':p.requires_packaging===false?'Avulsa':'Pendente'}</span></td></tr>;
      })}</tbody></table></div>{(errors.pieces || !selection || !pieces.length) && <p className="st-table-note" role={errors.pieces?'alert':'status'}>{errors.pieces?'Não foi possível consultar as peças.':!selection?'Selecione uma capa ou lote para consultar as peças.':piecesLoading?'Carregando peças…':search?'Nenhuma peça corresponde à busca.':'Nenhuma peça registrada neste escopo.'}</p>}</section>
    </div>
  </div>;
}

function ReadField({label,value,wide=false}) {
  const id=useId();
  return <label className={wide?'st-read-field st-wide':'st-read-field'} htmlFor={id}><span>{label}</span><input id={id} readOnly value={value||''} placeholder="Não informado"/></label>;
}
export function ShippingConsultation({queue,changeTab,queueStatus,setQueueStatus,activeShipment,shipments,selectShipment,progress,missing,selection,progressError,shipmentsError,busy,itemCode}) {
  const facts=Boolean(progress && !progressError && activeShipment), scanned=facts?progress.scanned:null, total=facts?progress.total:null, exception=facts?progress.exceptions:null;
  const missingCount=facts?missing.length:null;
  const hasTransport=Boolean(activeShipment?.carrier && activeShipment?.vehicle && activeShipment?.driver);
  const done=activeShipment?.status==='shipped' || activeShipment?.status==='released';
  const checks=[
    ['Volumes conferidos',facts && total>0 && scanned===total,facts?`${n(scanned)}/${n(total)}`:'—'],
    ['Identificação da carga',!!activeShipment?.shipment_code,activeShipment?(activeShipment.shipment_code?'Conferida':'Pendente'):'—'],
    ['Dados do transporte',hasTransport,activeShipment?(hasTransport?'Preenchidos':'Pendentes'):'—'],
    ['Liberação da carga',done,activeShipment?(done?'Registrada':'Pendente'):'—'],
  ];
  return <div className="station-view st-shipping">
    <StationHeading shipping><select aria-label="Escopo da expedição" value={queue.tab} onChange={e=>changeTab(e.target.value)}><option value="covers">Capas de Cliente</option><option value="lots">Lotes Individuais</option></select><QueueFilter value={queueStatus} onChange={setQueueStatus} options={queue.tab==='covers'?[[ 'all','Todas as filas'],['packed','Embalados'],['shipped','Expedidos']]:[['all','Todas as filas'],['packed','Embalados'],['waiting_shipping','Aguardando expedição'],['completed','Concluídos']]}/></StationHeading>
    <ScopeTabs tab={queue.tab} onChange={changeTab} underline/>
    <div className="st-columns">
      <Queue {...queue} shipping/>
      <section className="st-panel st-transport" aria-label="Dados do Transporte"><header className="st-panel-head"><h2>Dados do Transporte</h2></header>
        {shipments.length>1 && <label className="st-shipment-select">Carga consultada<select value={activeShipment?.id||''} onChange={e=>selectShipment(e.target.value)}>{shipments.map(s=><option key={s.id} value={s.id}>{s.shipment_code||'Carga sem código'}</option>)}</select></label>}
        <div className="st-fields"><ReadField label="Transportadora" value={activeShipment?.carrier}/><ReadField label="Placa do veículo" value={activeShipment?.vehicle}/><ReadField label="Motorista" value={activeShipment?.driver} wide/><ReadField label="Identificação da carga" value={activeShipment?.shipment_code} wide/></div>
        {shipmentsError || progressError ? <p className="st-error" role="alert">Não foi possível confirmar a carga. Atualize a consulta.</p>:null}
        <div className="st-confirm"><h2>Conferência de volumes</h2><label className="st-scan"><span><Barcode/><input aria-label="Conferência de volumes" disabled placeholder="Leitura dos volumes realizada no Promob"/></span></label>
        <div className="st-confirm-total"><b>{n(scanned)} de {n(total)}</b><small>itens conferidos</small><Meter percent={facts && total>0?progress.percent:null} label="Progresso da conferência"/><div className="st-confirm-counters">{[[Check,'Conferidos',scanned],[Box,'Previstos',total],[Clock3,'Faltantes',missingCount]].map(([Icon,label,value])=><div key={label}><Icon/><span><strong>{n(value)}</strong><small>{label}</small></span></div>)}</div>{exception>0 && <p className="st-hint">{n(exception)} item(ns) com exceção autorizada.</p>}</div></div>
      </section>
      <div className="st-shipping-aside"><section className="st-panel st-missing" aria-label="Volumes faltantes"><header className="st-panel-head"><h2>Volumes faltantes <span>({n(missingCount)})</span></h2></header>
        {facts && missing.length ? <ul>{missing.map(item=><li key={item.id}><Box/><span><b>{itemCode(item)}</b><small>{item.production_pieces?.piece_name || (item.packing_volumes?'Volume de embalagem':'Item de conferência')}</small></span><em>Pendente</em></li>)}</ul>:<p className="st-table-note" role="status">{shipmentsError||progressError?'Consulta indisponível.':busy?'Consultando a conferência…':!selection?'Selecione uma carga na fila para ver os volumes.':!activeShipment?'Não há conferência registrada para esta carga.':!facts?'Aguardando dados da conferência.':total===0?'Nenhum item registrado nesta conferência.':'Todos os itens desta conferência foram tratados.'}</p>}</section>
        <section className="st-panel st-checklist" aria-label="Checklist da expedição"><header className="st-panel-head"><h2>Checklist da expedição</h2><b>{facts?`${n(scanned)}/${n(total)}`:'—'}</b></header><ul>{checks.map(([label,ok,value])=><li key={label} data-ready={Boolean(ok)}>{ok?<CheckCircle2/>:<Circle/>}<span>{label}</span><strong>{value}</strong></li>)}</ul><button type="button" className="st-disabled" disabled><LockKeyhole/>Liberar carga para expedição</button><p>O despacho físico e a liberação de cargas são realizados no Promob.</p></section></div>
    </div>
  </div>;
}
