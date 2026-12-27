import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { server } from './mocks/server';

// findBy*/waitFor esperam 1 s por padrão; sob carga da bateria completa a
// primeira montagem de uma tela pesada passa disso. 3 s mantém a falha rápida
// quando o elemento de fato não aparece.
configure({ asyncUtilTimeout: 3000 });

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
  sessionStorage.clear();
});
afterAll(() => server.close());

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

Object.defineProperty(navigator, 'vibrate', {
  configurable: true,
  value: vi.fn(),
});

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

global.PointerEvent = global.PointerEvent || MouseEvent;
HTMLElement.prototype.scrollIntoView = vi.fn();

global.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 10);
global.cancelAnimationFrame = (id) => clearTimeout(id);

HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
HTMLMediaElement.prototype.pause = vi.fn();
