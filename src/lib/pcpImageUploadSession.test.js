import {beforeEach,expect,it,vi} from 'vitest';
import {createPcpImportSession} from './pcpImportSession';
import {runPcpImageUploadJob} from './pcpImageUploadSession';
const mocks=vi.hoisted(()=>({save:vi.fn(),scope:null}));
vi.mock('./pcpImageService',()=>({savePcpImages:mocks.save}));
vi.mock('./sectorWorkspaceRuntime.mjs',()=>({sectorRuntime:{snapshot:()=>mocks.scope}}));
beforeEach(()=>{mocks.scope={enabled:true,context:{id:'LSM',accountId:'actor',generation:1}};mocks.save.mockReset();});
const scope={accountId:'actor',sectorId:'LSM',generation:1};
function make(){
  const disk={};const persistence={load:async()=>disk.payload?{...disk.payload,checkpoint:disk.checkpoint}:null,
    savePayload:async(_key,value)=>{disk.payload=structuredClone(value);},saveCheckpoint:async(_key,value)=>{disk.checkpoint=structuredClone(value);},
    clear:vi.fn(async()=>{delete disk.payload;delete disk.checkpoint;})};
  const session=createPcpImportSession('test/images',{persistence,execute:runPcpImageUploadJob,runExclusive:async(_key,run)=>run(),resetOnComplete:true});
  return{session,persistence,disk};
}
function select(session,name='drawing.bmp'){
  session.set('images',[{name}]);session.set('fileItems',[{id:'batch',file:{name:'Imagens do lote 15954'},preview:{validRows:[{imageFileName:name,width:210,height:540}],committed:true,import_batch_id:'batch'}}]);
}
it('keeps an image upload running without a page subscriber, notifies once and clears only after success',async()=>{
  const{session,persistence}=make();let finish;
  mocks.save.mockImplementationOnce((_batch,_rows,_files,progress)=>new Promise(resolve=>{progress({completed:0,total:1});finish=resolve;}));
  select(session);const onComplete=vi.fn(),onImagesSaved=vi.fn();const unmount=session.subscribe(vi.fn());
  const running=session.start(scope,{onComplete,onImagesSaved});await vi.waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());unmount();
  expect(session.start(scope)).toBe(running);expect(persistence.clear).not.toHaveBeenCalled();
  finish({saved:1,unchanged:0,failures:[]});await running;
  expect(onComplete).toHaveBeenCalledOnce();expect(onImagesSaved).toHaveBeenCalledWith('batch');
  expect(session.getSnapshot()).toMatchObject({status:'completed',importing:false,files:[],images:[],fileItems:[],knownJobId:null});
  expect(session.getSnapshot().lastCompletion.batches[0].imageReport.saved).toBe(1);expect(persistence.clear).toHaveBeenCalledOnce();
  mocks.save.mockResolvedValue({saved:1,unchanged:0,failures:[]});select(session,'next.bmp');await session.start(scope,{onComplete});
  expect(mocks.save).toHaveBeenCalledTimes(2);expect(onComplete).toHaveBeenCalledTimes(2);
});
it('preserves partial failures for replay instead of clearing the selected folder or announcing completion',async()=>{
  const{session,persistence}=make();const onComplete=vi.fn();select(session);
  mocks.save.mockResolvedValueOnce({saved:0,unchanged:0,failures:[{name:'drawing.bmp',message:'network'}]});
  await session.start(scope,{onComplete});expect(session.getSnapshot().status).toBe('paused');expect(session.getSnapshot().images).toHaveLength(1);
  expect(persistence.clear).not.toHaveBeenCalled();expect(onComplete).not.toHaveBeenCalled();
  mocks.save.mockResolvedValueOnce({saved:0,unchanged:1,failures:[]});await session.start(scope,{onComplete});
  expect(onComplete).toHaveBeenCalledOnce();expect(session.getSnapshot().images).toEqual([]);
});
it('does not reset the form or report success if account/sector changed before the upload',async()=>{
  const{session,persistence}=make();select(session);mocks.scope={enabled:false,context:null};const onComplete=vi.fn();
  await session.start(scope,{onComplete});expect(mocks.save).not.toHaveBeenCalled();expect(onComplete).not.toHaveBeenCalled();
  expect(session.getSnapshot().status).toBe('failed');expect(persistence.clear).not.toHaveBeenCalled();
});
