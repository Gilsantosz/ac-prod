import { describe, it, expect, vi } from 'vitest';
import { createPcpImportSession, isPcpImportCancelled } from './pcpImportSession.mjs';

describe('PCP job lifetime', () => {
  it('keeps files, batch identity and progress with no mounted subscriber', () => {
    const store = createPcpImportSession();
    const file = { name: 'lote.csv' }, image = { name: 'peca.png' };
    store.set('files', [file]); store.set('images', [image]);
    store.set('fileItems', [{ file, preview: { import_batch_id: 'same-batch' } }]);
    const unsubscribe = store.subscribe(vi.fn());
    const task = store.begin('production'); unsubscribe();
    store.set('importProgress', { processed: 50, total: 100 });
    store.set('imageProgress', { completed: 2, total: 10 });
    expect(store.isRunning()).toBe(true); expect(task.cancelRequested).toBe(false);
    expect(store.getSnapshot().files[0]).toBe(file);
    expect(store.getSnapshot().images[0]).toBe(image);
    expect(store.getSnapshot().fileItems[0].preview.import_batch_id).toBe('same-batch');
    const subscriber = vi.fn(); store.subscribe(subscriber);
    store.set('imageProgress', { completed: 3, total: 10 });
    expect(subscriber).toHaveBeenCalledOnce(); task.finish();
    expect(store.getSnapshot().status).toBe('completed');
    expect(store.getSnapshot().imageProgress.completed).toBe(3);
  });
  it('only a manual request cancels; an in-flight unit can still finish safely', () => {
    const store = createPcpImportSession(), cleanup = vi.fn();
    const task = store.begin('production', () => {}, cleanup);
    expect(() => task.check()).not.toThrow();
    expect(store.requestCancel()).toBe(true);
    expect(store.getSnapshot().cancelRequested).toBe(true);
    expect(store.isRunning()).toBe(true); expect(cleanup).not.toHaveBeenCalled();
    expect(() => task.assertContext()).not.toThrow();
    try { task.check(); throw new Error('should cancel'); } catch (error) { expect(isPcpImportCancelled(error)).toBe(true); }
    task.finish('cancelled'); task.finish('cancelled');
    expect(cleanup).toHaveBeenCalledOnce(); expect(store.isRunning()).toBe(false);
  });
  it('does not accept a second run or clear while a run is active', () => {
    const store = createPcpImportSession(), task = store.begin('production');
    expect(() => store.begin('images')).toThrow(/Já existe/);
    expect(() => store.reset()).toThrow(/Cancele/);
    task.finish(); store.reset(); expect(store.getSnapshot().status).toBe('idle');
  });
  it('uses the latest value for functional updates after the page remounts', () => {
    const store = createPcpImportSession();
    store.set('images', ['a']); const late = () => store.set('images', images => [...images, 'b']);
    store.set('images', images => [...images, 'c']); late();
    expect(store.getSnapshot().images).toEqual(['a', 'c', 'b']);
  });
  it('does not share data between workspace sessions', () => {
    const first = createPcpImportSession(), second = createPcpImportSession();
    first.set('files', ['private.csv']); expect(second.getSnapshot().files).toEqual([]);
  });
  it('revalidates the captured security context before the next step', () => {
    let valid = true; const store = createPcpImportSession();
    const task = store.begin('production', () => { if (!valid) throw new Error('different account'); });
    valid = false; expect(() => task.check()).toThrow('different account'); task.finish('error');
  });
  it('clears sensitive state on disposal and ignores old async callbacks', () => {
    const store = createPcpImportSession(), cleanup = vi.fn();
    const task = store.begin('images', () => {}, cleanup);
    store.set('images', ['private.png']); store.dispose();
    store.set('images', ['late.png']);
    expect(store.getSnapshot().images).toEqual([]);
    expect(() => task.assertContext()).toThrow(/sessão/);
    task.finish('error'); expect(cleanup).toHaveBeenCalledOnce();
  });
});
