import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import path from 'path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'url'
import { VitePWA } from 'vite-plugin-pwa'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => {
  const flags = loadEnv(mode, process.cwd(), 'VITE_');
  const features = { consultation_paging_v2: flags.VITE_CONSULTATION_PAGING_V2 === 'true',
    consultation_cache_v3: flags.VITE_CONSULTATION_CACHE_V3 === 'true',
    durable_file_jobs_v1: flags.VITE_DURABLE_FILE_JOBS_V1 === 'true' };
  // Build do site de teste (teste.leoflow.net): banco de teste fixo e nome próprio ao instalar o app.
  const isTestBuild = flags.VITE_APP_ENVIRONMENT === 'teste';
  // Default de produção compatível com Cloudflare Pages/custom domains.
  // Hosts que publicam em subpath (ex.: GitHub Pages) devem definir VITE_APP_BASE explicitamente.
  const appBase = process.env.VITE_APP_BASE || '/';
  const normalizedBase = appBase.endsWith('/') ? appBase : `${appBase}/`;
  const baseWithoutTrailingSlash = normalizedBase === '/' ? '' : normalizedBase.slice(0, -1);

  let commitSha = process.env.CF_BUILD_COMMIT || process.env.VITE_APP_COMMIT_SHA || '';
  if (!/^[a-f0-9]{40}$/.test(commitSha)) {
    try { commitSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { commitSha = 'unavailable'; }
  }
  return {
    base: normalizedBase,
    logLevel: 'info',
    plugins: [
      react({ jsxImportSource: '@/lib/cellNameView' }),
      { name: 'release-proof', generateBundle() { this.emitFile({ type: 'asset', fileName: 'build-info.json', source: JSON.stringify({ commit_sha: commitSha, built_at: new Date().toISOString(), production_domain: 'https://leoflow.net', environment: isTestBuild ? 'teste' : 'production', features }) }); } },
      {
        name: 'spa-fallback',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const url = req.url || '';
            // Não intercepta nem redireciona WebSockets e requisições internas do Vite.
            const isViteInternal =
              req.headers.upgrade === 'websocket' ||
              req.headers['sec-websocket-key'] ||
              url.includes('/@') ||
              url.includes('token=') ||
              url.startsWith('/@vite') ||
              url.startsWith('/@react-refresh') ||
              url.startsWith('/@id') ||
              url.startsWith('/@fs');
            if (isViteInternal) return next();

            if (normalizedBase !== '/') {
              const accept = req.headers.accept || '';
              const isHtml = accept.includes('text/html');
              if ((url === '/' || url === '' || url === '/index.html') && isHtml) {
                res.writeHead(302, { Location: normalizedBase });
                res.end();
                return;
              }
              if ((url === baseWithoutTrailingSlash || url.startsWith(`${baseWithoutTrailingSlash}?`)) && isHtml) {
                const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
                res.writeHead(302, { Location: `${normalizedBase}${query}` });
                res.end();
                return;
              }
              const isGet = req.method === 'GET';
              if (isGet && isHtml && url.startsWith(normalizedBase)) req.url = normalizedBase;
            }
            next();
          });
        },
        configurePreviewServer(server) {
          server.middlewares.use((req, res, next) => {
            const url = req.url || '';
            const accept = req.headers.accept || '';
            const isHtml = accept.includes('text/html');
            const isViteInternal =
              req.headers.upgrade === 'websocket' ||
              req.headers['sec-websocket-key'] ||
              url.includes('/@') ||
              url.includes('token=');
            if (isViteInternal) return next();
            if (normalizedBase !== '/') {
              if ((url === baseWithoutTrailingSlash || url.startsWith(`${baseWithoutTrailingSlash}?`)) && isHtml) {
                const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
                res.writeHead(302, { Location: `${normalizedBase}${query}` });
                res.end();
                return;
              }
            }
            next();
          });
        }
      },
      VitePWA({
        strategies: 'injectManifest',
        srcDir: path.join(__dirname, 'src'),
        filename: 'sw.js',
        devOptions: { enabled: false },
        registerType: 'autoUpdate',
        // The independent HTML bootstrap can recover a failed entry module;
        // App continues to own updates after a successful startup.
        injectRegister: false,
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icons/*.png'],
        manifest: {
          id: normalizedBase,
          name: isTestBuild ? 'Leo Flow TESTE' : 'Leo Flow — Controle de Produção',
          short_name: isTestBuild ? 'Flow TESTE' : 'Leo Flow',
          description: 'Sistema MES de controle de produção, rastreabilidade e painéis industriais.',
          theme_color: '#005f2f',
          background_color: '#f3f4f6',
          display: 'standalone',
          display_override: ['window-controls-overlay', 'standalone'],
          orientation: 'any',
          scope: baseWithoutTrailingSlash || '/',
          start_url: normalizedBase,
          lang: 'pt-BR',
          icons: [
            { src: `${normalizedBase}icons/icon-192-v2.png`, sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
            { src: `${normalizedBase}icons/icon-512-v2.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          ],
        },
        injectManifest: {
          // Inclui também marca legada e todos os módulos de exportação. O motor
          // Excel continua lazy no JS, mas não desaparece no primeiro uso offline.
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,woff2}'],
          // OCR, the 3D renderer and the PDF reader (time cards, page images) download only when explicitly opened.
          globIgnores: ['**/ocr/**', '**/timecardPdf*', '**/pdf-*', '**/pdfPageImages-*', '**/mobilePhotoBarcode.worker-*', '**/PieceScene-*', '**/PieceAssemblyPanel-*', '**/PieceAssemblyGuide-*', '**/PieceTechnical*', '**/PieceReference*', '**/PieceSourceEvidence-*', '**/pieceTechnical*', '**/pieceReference*', '**/pieceRasterEvidence-*'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          // Navigation order and its bounded network/offline policy live in src/sw.js.
        },
      }),
    ],
    resolve: { alias: { '@': path.resolve(__dirname, './src') } },
    // Só no servidor local: sem isto, o primeiro uso do leitor de PDF recarrega a página no meio da tarefa.
    optimizeDeps: { include: ['pdfjs-dist/legacy/build/pdf.mjs', 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'] },
    // The spreadsheet parser loads XLSX on demand inside its module worker.
    worker: { format: 'es' },
    build: {
      rollupOptions: {
        // Leave file descriptors available for Tailwind in the Cloudflare build runner.
        maxParallelFileOps: 64,
        output: {
          manualChunks: {
            // clsx fica aqui (e não junto do recharts, que também o usa): o cn() de
            // todas as telas depende dele, e senão o gráfico inteiro baixava na abertura.
            vendor: ['react', 'react-dom', 'clsx'],
            router: ['react-router-dom'],
            charts: ['recharts'],
            supabase: ['@supabase/supabase-js'],
          },
        },
      },
    },
  };
});
