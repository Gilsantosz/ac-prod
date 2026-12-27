import { describe, expect, it, vi } from 'vitest';
import { BrowserPrintUnavailableError, createBrowserPrintClient } from './browserPrintClient.js';

const zebra = { name: 'ZD230', uid: 'usb-1', connection: 'usb', deviceType: 'printer', version: 2, provider: 'p', manufacturer: 'Zebra Technologies' };
const response = (body, status = 200) => ({ ok: status < 400, status, text: async () => body });

describe('cliente do Zebra Browser Print', () => {
  it('lista as Zebras do computador e lembra a porta que respondeu', async () => {
    const fetchImpl = vi.fn(async url => {
      if (url.startsWith('http://127.0.0.1:9100/')) throw new TypeError('Failed to fetch');
      return response(url.endsWith('available') ? JSON.stringify({ printer: [zebra, { name: 'sem uid' }] }) : JSON.stringify(zebra));
    });
    const client = createBrowserPrintClient({ fetchImpl });
    expect(await client.listPrinters()).toEqual([zebra]);
    expect(await client.defaultPrinter()).toEqual(zebra);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:9100/available', 'https://127.0.0.1:9101/available', 'https://127.0.0.1:9101/default?type=printer',
    ]);
  });

  it('avisa que o programa não está aberto quando nenhuma porta responde', async () => {
    const client = createBrowserPrintClient({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    await expect(client.listPrinters()).rejects.toBeInstanceOf(BrowserPrintUnavailableError);
  });

  it('envia a ZPL em texto simples (sem preflight) e não repete em outra porta quando o envio não confirma', async () => {
    const fetchImpl = vi.fn(async (url, init) => {
      if (url.endsWith('available')) return response(JSON.stringify({ printer: [zebra] }));
      init.signal.throwIfAborted?.();
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    });
    const client = createBrowserPrintClient({ fetchImpl, sendTimeoutMs: 20 });
    await client.listPrinters();
    await expect(client.write(zebra, '^XA^XZ')).rejects.toThrow(/não confirmou o envio/);
    const writes = fetchImpl.mock.calls.filter(([url]) => url.endsWith('write'));
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
    expect(JSON.parse(writes[0][1].body)).toEqual({ device: zebra, data: '^XA^XZ' });
  });

  it('mostra a recusa do Browser Print sem tentar a outra porta', async () => {
    const fetchImpl = vi.fn(async () => response('Unknown device', 500));
    const client = createBrowserPrintClient({ fetchImpl });
    await expect(client.write(zebra, '^XA^XZ')).rejects.toThrow('O Browser Print recusou o pedido: Unknown device');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('junta a resposta do ~HS que chega em partes', async () => {
    const parts = ['\u0002030,0,0,0720,000,0,0,0,000,0,0,0\u0003\r\n', '\u0002001,0,0,0,0,2,6,0,00000000,1,000\u0003\r\n\u00021234,0\u0003', ''];
    const fetchImpl = vi.fn(async url => response(url.endsWith('read') ? parts.shift() : ''));
    const client = createBrowserPrintClient({ fetchImpl });
    const text = await client.hostStatus(zebra, { wait: async () => {} });
    expect(text.match(/\u0003/g)).toHaveLength(3);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ device: zebra, data: '~HS' });
    expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('read'))).toHaveLength(2);
  });
});
