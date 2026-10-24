import {afterEach,expect,it,vi} from 'vitest';
import {decodeDiagram} from './pcpDiagram.mjs';
afterEach(()=>vi.unstubAllGlobals());
it('decodes non-BMP drawings with OffscreenCanvas and releases the bitmap',async()=>{
  const bitmap={width:2,height:1,close:vi.fn()};
  const context={fillRect:vi.fn(),drawImage:vi.fn(),getImageData:()=>({data:new Uint8ClampedArray([0,0,0,255,255,255,255,255])})};
  vi.stubGlobal('createImageBitmap',vi.fn().mockResolvedValue(bitmap));
  vi.stubGlobal('OffscreenCanvas',class{getContext(){return context;}});
  const image=await decodeDiagram({arrayBuffer:async()=>new ArrayBuffer(8)});
  expect([...image.mask]).toEqual([1,0]);expect(context.drawImage).toHaveBeenCalledOnce();expect(bitmap.close).toHaveBeenCalledOnce();
});
it('reports a compatible fallback when the worker has no canvas and still closes the bitmap',async()=>{
  const bitmap={width:2,height:1,close:vi.fn()};
  vi.stubGlobal('createImageBitmap',vi.fn().mockResolvedValue(bitmap));
  vi.stubGlobal('OffscreenCanvas',undefined);vi.stubGlobal('document',undefined);
  await expect(decodeDiagram({arrayBuffer:async()=>new ArrayBuffer(8)})).rejects.toMatchObject({code:'DIAGRAM_CANVAS_UNAVAILABLE'});
  expect(bitmap.close).toHaveBeenCalledOnce();
});
