// Worker do pdfjs para a leitura dos cartões de ponto. Fica num arquivo próprio para o Vite gerar um .js
// (servido com o tipo correto) e só ser baixado quando alguém carrega uma pasta de ponto.
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
