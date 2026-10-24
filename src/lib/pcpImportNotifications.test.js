import {expect,it,vi} from 'vitest';
const toast=vi.hoisted(()=>({success:vi.fn()}));
vi.mock('sonner',()=>({toast}));
import {notifyPcpImportComplete} from './pcpImportNotifications';
it('announces each confirmed job once even when the page and global indicator observe the same receipt',()=>{
  const receipt={id:'once',batches:[{rejectedLines:0}]};notifyPcpImportComplete(receipt);notifyPcpImportComplete(receipt);
  expect(toast.success).toHaveBeenCalledOnce();expect(toast.success.mock.calls[0][0]).toBe('Carregamento completo');
  notifyPcpImportComplete({id:'partial',batches:[{rejectedLines:2}]});
  expect(toast.success.mock.calls[1][1].description).toMatch(/2 linha/);
});
