# PDF: cotas do esquema dentro da área do desenho

Ao gerar o relatório A4 de um produto documentado no CSV sem desenho do PCP, a cota vertical do esquema ilustrativo podia entrar na coluna dos códigos de identificação. O caso reproduzido usa a descrição de tamburato 1436 × 215 mm, como no pedido 146572 do lote 15940, com identificadores sintéticos no teste.

O alinhamento central do texto girado no jsPDF deslocava o eixo horizontal antes da rotação. A correção centraliza explicitamente a linha de base vertical, mantendo a cota dentro da região à direita dos códigos. A posição reservada ao desenho continua sob Destaques/Situação.

## Evidências

- O verificador novo falhou com o código anterior: os caracteres de `215 mm` ocupavam x=155,235–156,909 mm, sobre a borda do quadro de códigos, que termina em x=156 mm.
- Depois da correção, os mesmos caracteres ocupam x=159,351–161,025 mm. A área do desenho começa em x=158 mm; há mais de 3 mm entre o quadro dos códigos e a primeira letra da cota.
- O teste verifica os limites reais dos caracteres extraídos do PDF, em três esquemas distribuídos por duas páginas, além dos limites da área reservada.
- Cinco PDFs (Sorrento, desenho vertical, várias páginas, código longo e tamburato) foram renderizados a 203 e 300 dpi: 10 verificações passaram, com leitura dos códigos de barras esperados nos casos com identidade física.
- 20 testes unitários passaram; lint, typecheck, build e orçamento de carregamento passaram.

## Reproduzir

```sh
node tests/piece-labels/generate-side-report.mjs /tmp/consulta-desenhos
python3 tests/piece-labels/verify-side-report.py /tmp/consulta-desenhos
npx vitest run src/lib/exportOrderConsultation.test.js src/lib/consultationReportDrawings.test.js
npm run lint
npm run typecheck
npm run build -- --manifest
npm run check:page-loading
```

O verificador Python usa `pypdf`, `pypdfium2` e `zxingcpp`. A validação gera PDFs de teste; não executa impressão física nem altera registros produtivos. A mudança não requer migração. Para reverter, restaurar a posição anterior em `consultationReportDrawings.js`.
