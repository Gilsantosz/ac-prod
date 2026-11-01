import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PcpServerJobs from './PcpServerJobs';

const api=vi.hoisted(()=>({enabled:true,list:vi.fn(),stop:vi.fn(),resume:vi.fn()}));
vi.mock('@/lib/fileProcessingService',async importOriginal=>({
 ...await importOriginal(),durableFileProcessingRequested:()=>api.enabled,
 listPcpFileJobs:api.list,stopFileJob:api.stop,resumeFileJob:api.resume,
}));
const scope={accountId:'actor-a',sectorId:'sector-a',generation:1};
const receipt={job_id:'job-a',kind:'pcp',sector_id:'sector-a',batch_id:'batch-a',file_name:'original.csv',lot_code:'00159',state:'queued',phase:'commit',execution_token:'2',updated_at:'2026-10-30T14:00:00Z',completed_at:null,durable:true,processed:50,total:100};
beforeEach(()=>{vi.clearAllMocks();api.enabled=true;api.list.mockResolvedValue({jobs:[receipt]});api.stop.mockResolvedValue({...receipt,state:'stopped'});api.resume.mockResolvedValue(receipt);});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});

it('discovers server work without local bytes and performs no mutation while observing',async()=>{
 render(<PcpServerJobs scope={scope}/>);
 expect(await screen.findByText('original.csv · lote 00159')).toBeVisible();
 expect(screen.getByText(/50 \/ 100 peças confirmadas/)).toBeVisible();
 expect(api.list).toHaveBeenCalledWith('sector-a');expect(api.stop).not.toHaveBeenCalled();expect(api.resume).not.toHaveBeenCalled();
});
it('requires a concrete review before stopping remaining blocks',async()=>{
 render(<PcpServerJobs scope={scope}/>);
 await userEvent.click(await screen.findByRole('button',{name:'Interromper restante'}));
 const dialog=screen.getByRole('dialog');expect(within(dialog).getByText(/Os efeitos confirmados, o original e o histórico serão preservados/)).toBeVisible();
 expect(api.stop).not.toHaveBeenCalled();
 await userEvent.click(within(dialog).getByRole('button',{name:'Confirmar interrupção'}));
 await waitFor(()=>expect(api.stop).toHaveBeenCalledExactlyOnceWith('job-a','sector-a'));
});
it('resumes an exhausted transient failure only after the explicit action',async()=>{
 api.list.mockResolvedValueOnce({jobs:[{...receipt,state:'failed',error_code:'57014',error:'Tempo do checkpoint esgotado.'}]}).mockResolvedValue({jobs:[receipt]});
 render(<PcpServerJobs scope={scope}/>);
 const resume=await screen.findByRole('button',{name:'Retomar no servidor'});expect(api.resume).not.toHaveBeenCalled();
 await userEvent.click(resume);await waitFor(()=>expect(api.resume).toHaveBeenCalledExactlyOnceWith('job-a','sector-a'));
});
it('uses the current receipt while the local observer is busy without a second polling stream',async()=>{
 render(<PcpServerJobs scope={scope} busy currentReceipt={receipt}/>);
 expect(screen.getByText('original.csv · lote 00159')).toBeVisible();expect(api.list).not.toHaveBeenCalled();
});
it('keeps discovery and server controls closed when the feature is disabled',async()=>{
 api.enabled=false;render(<PcpServerJobs scope={scope}/>);
 expect(screen.queryByRole('region',{name:'Trabalhos PCP no servidor'})).not.toBeInTheDocument();expect(api.list).not.toHaveBeenCalled();
});

it('publishes only authorized receipt values in DOM telemetry as real progress changes',async()=>{
 const completed={...receipt,state:'completed',phase:'done',processed:100,execution_token:'3',updated_at:'2026-10-30T14:00:03Z',completed_at:'2026-10-30T14:00:03Z'};
 api.list.mockResolvedValueOnce({jobs:[receipt]}).mockResolvedValue({jobs:[completed]});
 render(<PcpServerJobs scope={scope}/>);
 let item=(await screen.findByText('original.csv · lote 00159')).closest('li');
 expect(item).toHaveAttribute('data-file-job-id','job-a');expect(item).toHaveAttribute('data-file-job-state','queued');
 expect(item).toHaveAttribute('data-file-job-processed','50');expect(item).toHaveAttribute('data-file-job-phase','commit');
 expect(item).toHaveAttribute('data-file-job-execution-token','2');expect(item).toHaveAttribute('data-file-job-updated-at',receipt.updated_at);
 expect(item).not.toHaveAttribute('data-file-job-completed-at');
 await userEvent.click(screen.getByRole('button',{name:'Atualizar trabalhos'}));
 await waitFor(()=>{item=screen.getByText('original.csv · lote 00159').closest('li');expect(item).toHaveAttribute('data-file-job-state','completed');});
 expect(item).toHaveAttribute('data-file-job-processed','100');expect(item).toHaveAttribute('data-file-job-phase','done');
 expect(item).toHaveAttribute('data-file-job-execution-token','3');expect(item).toHaveAttribute('data-file-job-completed-at',completed.completed_at);
 expect(item).toHaveAttribute('data-file-job-updated-at',completed.updated_at);
});

it('recovers a transient read failure without repeating any mutation',async()=>{
 vi.useFakeTimers();vi.spyOn(Math,'random').mockReturnValue(0);
 api.list.mockRejectedValueOnce(Object.assign(new Error('Temporário'),{status:500})).mockResolvedValue({jobs:[receipt]});
 render(<PcpServerJobs scope={scope}/>);await act(async()=>{});expect(api.list).toHaveBeenCalledTimes(1);
 await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
 expect(api.list).toHaveBeenCalledTimes(2);expect(screen.getByText('original.csv · lote 00159')).toBeVisible();
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();expect(api.stop).not.toHaveBeenCalled();expect(api.resume).not.toHaveBeenCalled();
});
it.each([{status:403},{status:500,code:'42501'},{status:500,code:'SECTOR_CONTEXT_CHANGED'}])('stops read retries for authority/context failure %j',async failure=>{
 vi.useFakeTimers();api.list.mockRejectedValue(Object.assign(new Error('Acesso revogado'),failure));
 render(<PcpServerJobs scope={scope}/>);await act(async()=>{});await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});
 expect(api.list).toHaveBeenCalledTimes(1);expect(screen.getByRole('alert')).toHaveTextContent('Acesso revogado');
});
it('bounds consecutive transient read failures',async()=>{
 vi.useFakeTimers();vi.spyOn(Math,'random').mockReturnValue(0);api.list.mockRejectedValue(Object.assign(new Error('Temporário'),{status:503}));
 render(<PcpServerJobs scope={scope}/>);await act(async()=>{});await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});
 expect(api.list).toHaveBeenCalledTimes(5);expect(api.stop).not.toHaveBeenCalled();expect(api.resume).not.toHaveBeenCalled();
});
it('cancels scheduled read retries when unmounted',async()=>{
 vi.useFakeTimers();api.list.mockRejectedValue(Object.assign(new Error('Rede'),{status:0}));
 const view=render(<PcpServerJobs scope={scope}/>);await act(async()=>{});view.unmount();await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});expect(api.list).toHaveBeenCalledTimes(1);
});
it('ignores an old scope failure and never retries it in the new scope',async()=>{
 vi.useFakeTimers();let rejectOld;api.list.mockImplementationOnce(()=>new Promise((resolve,reject)=>{rejectOld=reject;})).mockResolvedValue({jobs:[{...receipt,job_id:'job-b',sector_id:'sector-b',file_name:'other.csv',state:'completed'}]});
 const view=render(<PcpServerJobs scope={scope}/>);view.rerender(<PcpServerJobs scope={{...scope,sectorId:'sector-b',generation:2}}/>);await act(async()=>{});
 await act(async()=>{rejectOld(Object.assign(new Error('Rede antiga'),{status:503}));await vi.advanceTimersByTimeAsync(60000);});
 expect(api.list.mock.calls.filter(([sector])=>sector==='sector-a')).toHaveLength(1);expect(screen.getByText('other.csv · lote 00159')).toBeVisible();expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
