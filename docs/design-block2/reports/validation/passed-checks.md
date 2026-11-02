# Execuções locais aprovadas antes da rodada concorrente

- 66 testes em 5 arquivos: painel manual 25, DailySummary 1, snapshot 3, parser 26, merge 11. Vitest: `5 passed`, `66 passed`, duração 27.89s.
- Revalidação posterior à tabela ATR/ausências: painel 25 + snapshot 3: `2 passed`, `28 passed`, duração 18.97s.
- 4 E2E de importação, incluindo PNG/OCR local real: `4 passed (48.0s)`.
- 4 contextos visuais/funcionais + 3 E2E originais de snapshot/escopo: `7 passed (1.0m)`.
- Typecheck e ESLint focal: exit 0.
- Renderização do PDF com Poppler e fontconfig temporário gravável: exit 0.

As execuções acima são resultados observados nesta sessão. A última rodada ampliada concorrente foi interrompida por coordenação de CPU e seus timeouts não foram tratados como sucesso. O teste adicional ATR ainda aguarda execução sequencial; os limites e asserções não foram reduzidos.
