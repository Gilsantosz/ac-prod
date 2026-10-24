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

it('indexes 1,000 images without starting pixel analysis or mounting the hidden gallery',()=>{
  render(<PcpImagesPanel {...props}/>);
  expect(mocks.inspect).not.toHaveBeenCalled();
  expect(screen.getAllByRole('img')).toHaveLength(4);
  expect(details()).not.toHaveAttribute('open');
  expect(screen.getByText('1000 correspondências encontradas')).toBeVisible();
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
