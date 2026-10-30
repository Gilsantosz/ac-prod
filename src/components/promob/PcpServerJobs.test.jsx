import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PcpServerJobs from './PcpServerJobs';

const api=vi.hoisted(()=>({enabled:true,list:vi.fn(),stop:vi.fn(),resume:vi.fn()}));
vi.mock('@/lib/fileProcessingService',async importOriginal=>({
 ...await importOriginal(),durableFileProcessingRequested:()=>api.enabled,
 listPcpFileJobs:api.list,stopFileJob:api.stop,resumeFileJob:api.resume,
}));
const scope={accountId:'actor-a',sectorId:'sector-a',generation:1};
const receipt={job_id:'job-a',kind:'pcp',sector_id:'sector-a',batch_id:'batch-a',file_name:'original.csv',lot_code:'00159',state:'queued',durable:true,processed:50,total:100};
beforeEach(()=>{vi.clearAllMocks();api.enabled=true;api.list.mockResolvedValue({jobs:[receipt]});api.stop.mockResolvedValue({...receipt,state:'stopped'});api.resume.mockResolvedValue(receipt);});
afterEach(cleanup);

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
