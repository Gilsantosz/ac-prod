import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import PcpImagesPanel from './PcpImagesPanel';
const mocks=vi.hoisted(()=>({inspect:vi.fn(),cached:vi.fn(),load:vi.fn(),scope:{id:'LSM',accountId:'actor',generation:1}}));
vi.mock('@/lib/pcpDiagramClient',()=>({inspectPcpDiagram:mocks.inspect,cachedPcpDiagram:mocks.cached}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',async(importOriginal)=>({...await importOriginal(),getWorkspaceContext:()=>mocks.scope}));
vi.mock('@/lib/pcpImageService',()=>({loadPcpImages:mocks.load,loadPcpImageRows:async()=>[],savePcpImages:vi.fn(),PCP_IMAGE_BUCKET:'pcp-piece-images'}));
vi.mock('./PcpImageEdges',()=>({default:()=>null}));
const images=Array.from({length:1000},(_,i)=>new File(['image'],`part-${i}.bmp`,{type:'image/bmp'}));
const rows=images.map(file=>({imageFileName:file.name,width:210,height:540}));
const preview={validRows:rows};
beforeEach(()=>{mocks.inspect.mockReset().mockResolvedValue({status:'detected',sides:['top'],horizontal_axis:0});mocks.cached.mockReset().mockReturnValue(undefined);mocks.load.mockReset().mockResolvedValue([]);URL.createObjectURL=vi.fn(()=> 'blob:test');URL.revokeObjectURL=vi.fn();});
afterEach(cleanup);
const props={preview,images,setImages:vi.fn(),busy:false,onBusyChange:vi.fn(),selectionMode:'current'};
const details=()=>screen.getByText('Correspondências e cálculo de bordo B1').closest('details');

it('opens the image folder picker without opening the plan picker or uploading',()=>{
  render(<PcpImagesPanel {...props} images={[]}/>);
  const folder=screen.getByLabelText('Selecionar pasta de imagens');
  const individual=screen.getByLabelText('Selecionar imagens das peças');
  const openFolder=vi.spyOn(folder,'click').mockImplementation(()=>{});
  const openIndividual=vi.spyOn(individual,'click').mockImplementation(()=>{});
  fireEvent.click(screen.getByRole('button',{name:'Selecionar pasta',exact:true}));
  expect(openFolder).toHaveBeenCalledOnce();expect(openIndividual).not.toHaveBeenCalled();
  expect(folder).toHaveAttribute('webkitdirectory');
  expect(folder).toHaveAttribute('multiple');
  expect(mocks.inspect).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
});

it('indexes 1,000 images without starting pixel analysis or mounting the hidden gallery',async()=>{
  render(<PcpImagesPanel {...props}/>);
  expect(mocks.inspect).not.toHaveBeenCalled();
  expect(screen.getAllByRole('img')).toHaveLength(4);
  expect(details()).not.toHaveAttribute('open');
  expect(screen.getByRole('progressbar',{name:'Conferindo nomes das imagens'})).toBeVisible();
  await waitFor(()=>expect(screen.getByText('1000 correspondências encontradas')).toBeVisible());
});

it('limits automatic B1 analysis and mounted drawings to the visible page, and reuses visited pages',async()=>{
  render(<PcpImagesPanel {...props}/>);
  await waitFor(()=>expect(screen.getByText('1000 correspondências encontradas')).toBeVisible());
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(mocks.inspect).toHaveBeenCalledTimes(24));
  await waitFor(()=>expect(screen.queryByRole('progressbar',{name:'Conferindo bordo B1 em segundo plano'})).not.toBeInTheDocument());
  expect(screen.getAllByRole('img')).toHaveLength(28);
  fireEvent.click(screen.getByRole('button',{name:'Próxima',exact:true}));
  await waitFor(()=>expect(mocks.inspect).toHaveBeenCalledTimes(48));
  fireEvent.click(screen.getByRole('button',{name:'Anterior',exact:true}));
  await waitFor(()=>expect(screen.getByText('1 / 42')).toBeVisible());
  expect(mocks.inspect).toHaveBeenCalledTimes(48);
});

it('does not index a stale CSV draft or fetch stored images until the current plan is ready',async()=>{
  const staged={...preview,import_batch_id:'batch-one'};
  const {rerender}=render(<PcpImagesPanel {...props} preview={staged} planPreparing/>);
  expect(screen.getByText(/Aguardando a análise do plano atual/)).toBeVisible();
  expect(screen.queryByText('1000 correspondências encontradas')).not.toBeInTheDocument();
  expect(mocks.load).not.toHaveBeenCalled();expect(mocks.inspect).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'Salvar imagens neste lote'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Selecionar pasta'})).toBeEnabled();
  rerender(<PcpImagesPanel {...props} preview={staged}/>);
  await waitFor(()=>expect(screen.getByText('1000 correspondências encontradas')).toBeVisible());
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it('shows local folder preparation before enumerating FileList and never starts upload for selection',async()=>{
  const selected=[new File(['image'],'folder-image.bmp',{type:'image/bmp'})];
  let reads=0;
  const fileList={length:1,get 0(){reads++;return selected[0];}};
  const setImages=vi.fn();
  render(<PcpImagesPanel {...props} images={[]} setImages={setImages}/>);
  fireEvent.change(screen.getByLabelText('Selecionar pasta de imagens'),{target:{files:fileList}});
  expect(screen.getByRole('progressbar',{name:'Organizando arquivos da pasta'})).toBeVisible();
  expect(reads).toBe(0);expect(setImages).not.toHaveBeenCalled();
  await waitFor(()=>expect(setImages).toHaveBeenCalledWith(selected));
  expect(mocks.inspect).not.toHaveBeenCalled();
});

it('keeps duplicate filename paths accessible without mounting thousands of conflict entries',async()=>{
  const duplicates=Array.from({length:1000},(_,i)=>{const file=new File(['x'],'same.bmp',{type:'image/bmp'});Object.defineProperty(file,'webkitRelativePath',{value:`folder-${i}/same.bmp`});return file;});
  render(<PcpImagesPanel {...props} images={duplicates}/>);
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(screen.getByText('Conferir caminhos dos 1000 arquivos')).toBeVisible());
  expect(screen.queryByText('folder-0/same.bmp')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Conferir caminhos dos 1000 arquivos'));
  await waitFor(()=>expect(screen.getAllByText(/^folder-\d+\/same.bmp$/)).toHaveLength(50));
  fireEvent.click(screen.getByRole('button',{name:'Próximos caminhos'}));
  expect(screen.queryByText('folder-0/same.bmp')).not.toBeInTheDocument();expect(screen.getByText('folder-50/same.bmp')).toBeVisible();
});

it('keeps large upload warning reports accessible in pages without eagerly mounting every failure',async()=>{
  const failures=Array.from({length:1000},(_,i)=>({name:`FAILURE-${i}.bmp`,message:'Arquivo não confirmado'}));
  render(<PcpImagesPanel {...props} preview={{...preview,image_upload_result:{saved:0,unchanged:0,warnings:[],failures}}}/>);
  expect(screen.queryByText(/^FAILURE-0.bmp:/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Ver avisos e falhas (1000)'));
  await waitFor(()=>expect(screen.getAllByText(/^FAILURE-\d+.bmp:/)).toHaveLength(50));
  fireEvent.click(screen.getByRole('button',{name:'Próximos avisos'}));
  expect(screen.getByText(/^FAILURE-50.bmp:/)).toBeVisible();expect(screen.queryByText(/^FAILURE-0.bmp:/)).not.toBeInTheDocument();
});

it('shows uploaded and analyzed image counts independently while analysis is still running',()=>{
  const upload={state:{fileItems:[],importing:true,importProgress:{imagePhase:'analysis',imagesUploaded:100,imagesAnalyzed:24,imagesProcessed:24,imagesTotal:100}},session:{pause:vi.fn()}};
  render(<PcpImagesPanel {...props} imageUpload={upload}/>);
  expect(screen.getByRole('progressbar',{name:'Conferindo bordos em segundo plano'})).toBeVisible();
  expect(screen.getByText(/100 \/ 100 imagens enviadas · 24 \/ 100 bordos conferidos/)).toBeVisible();
  expect(mocks.inspect).not.toHaveBeenCalled();
});
it('starts B1 only on expansion, cancels it on collapse and ignores a late result',async()=>{
  let finish;
  mocks.inspect.mockImplementationOnce((_file,_rows,{signal})=>new Promise(resolve=>{finish=()=>resolve({status:'detected',sides:['top'],horizontal_axis:0});mocks.signal=signal;}));
  render(<PcpImagesPanel {...props}/>);
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(mocks.inspect).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('progressbar',{name:'Conferindo bordo B1 em segundo plano'})).toBeVisible();
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(mocks.signal.aborted).toBe(true));
  await act(async()=>finish());
  expect(mocks.inspect).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('img')).toHaveLength(4);
});
it('uses completed cached analyses when reopening and never starts preview work while an upload is busy',async()=>{
  mocks.cached.mockReturnValue({status:'detected',sides:['top'],horizontal_axis:0});
  const {rerender}=render(<PcpImagesPanel {...props}/>);
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(details()).toHaveAttribute('open'));
  expect(mocks.inspect).not.toHaveBeenCalled();
  rerender(<PcpImagesPanel {...props} busy/>);
  expect(mocks.inspect).not.toHaveBeenCalled();
});

it('renders only 50 missing image references per page while preserving all 1,000 issues', async()=>{
  render(<PcpImagesPanel {...props} images={[]}/>);
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(screen.getAllByText(/^Imagem não selecionada:/)).toHaveLength(50));
  expect(screen.getByText('1 / 20 · 1000 pendência(s)')).toBeVisible();
  expect(screen.queryByText('Imagem não selecionada: PART-50.BMP')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Próximas pendências'}));
  expect(screen.getByText('Imagem não selecionada: PART-50.BMP')).toBeVisible();
  expect(screen.queryByText('Imagem não selecionada: PART-0.BMP')).not.toBeInTheDocument();
});

it('mounts shared-image piece details only on demand and keeps each page bounded to 50 pieces', async()=>{
  mocks.cached.mockReturnValue({status:'detected',sides:['top'],horizontal_axis:0});
  const shared = new File(['image'],'shared.bmp',{type:'image/bmp'});
  const manyRows = Array.from({length:1000},(_,i)=>({imageFileName:'shared.bmp',width:210,height:540,pieceName:`Linha física ${i}`}));
  render(<PcpImagesPanel {...props} preview={{validRows:manyRows}} images={[shared]}/>);
  fireEvent.click(details().querySelector('summary'));
  await waitFor(()=>expect(screen.getByText('Ver peças · 1000')).toBeVisible());
  expect(screen.queryByText(/Linha física 0$/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Ver peças · 1000'));
  await waitFor(()=>expect(screen.getAllByText(/Linha física \d+$/)).toHaveLength(50));
  fireEvent.click(screen.getByRole('button',{name:'Próximas peças'}));
  expect(screen.queryByText(/Linha física 0$/)).not.toBeInTheDocument();
  expect(screen.getByText(/Linha física 50$/)).toBeVisible();
});

