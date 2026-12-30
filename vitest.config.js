import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react({ jsxImportSource: '@/lib/cellNameView' })],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setupTests.js'],
    include: ['src/**/*.{test,spec}.{js,jsx}'],
    css: true,
    restoreMocks: true,
    // Telas inteiras (Consulta, Pessoas) montadas em jsdom levam 3–4 s sozinhas;
    // na bateria completa local, com todos os núcleos ocupados, passavam dos 5 s
    // padrão e falhavam por tempo, não por comportamento.
    testTimeout: 15_000,
    clearMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: [
        'src/lib/traceabilityService.js',
        'src/lib/readers/**/*.js',
        'src/components/entry/ProductionForm.jsx',
        'src/components/traceability/{TraceabilityScannerPanel,MobileCameraScanner}.jsx',
      ],
    },
  },
});
