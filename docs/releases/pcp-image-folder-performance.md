# Pasta de imagens do PCP: carregamento e análise B1

A seleção de uma pasta iniciava a decodificação e análise B1 de todos os desenhos na thread da interface, inclusive com a seção de detalhes fechada. A galeria escondida também era montada; cada desenho analisado copiava o estado completo e provocava outra renderização. O envio voltava a analisar as mesmas imagens.

A pasta agora é indexada pelos nomes dos arquivos. Somente quatro miniaturas são montadas na seleção; a galeria paginada e a pré-análise B1 começam ao expandir os detalhes. Fechar os detalhes ou iniciar o envio cancela a pré-análise pendente. Atualizações visuais são agrupadas, em vez de uma renderização por desenho.

A análise usa um único Web Worker reutilizável, com memória e fila limitadas. BMP mantém o decodificador determinístico existente; outros formatos usam OffscreenCanvas quando disponível. Há fallback para navegadores incompatíveis. Resultados concluídos são guardados por File e dimensões, sem reter os arquivos após a seleção ser descartada, e reaproveitados no envio. Dimensões diferentes exigem nova conferência. Quantidades continuam sendo aplicadas no cálculo da metragem.

O envio passa de três para no máximo quatro operações simultâneas para sobrepor a latência de rede, mantendo apenas um worker de análise B1, a validação de assinatura/hash, os limites existentes e as guardas de setor/conta. A análise automática B1 continua sendo gravada no envio, mesmo quando os detalhes nunca foram abertos. Esta mudança não altera o algoritmo de reconhecimento, as peças, os lotes nem os arquivos já salvos.

## Evidência

- Teste de interface com 1.000 imagens: nenhuma análise B1 é disparada com detalhes fechados; somente quatro miniaturas são montadas.
- Benchmark local com 500 BMPs de referência: bloqueio máximo da thread principal de 2.883 ms antes para 5 ms com worker. As 500 análises mantiveram o reconhecimento esperado. Reaproveitar os resultados levou 11 ms no mesmo teste. Estes números medem processamento local, não velocidade da conexão ou do servidor.
- Dez contratos existentes de correspondência, orientação, vetorização e cálculo B1 preservados.
- Testes de cancelamento, respostas atrasadas, timeout, reaproveitamento, fallback, navegação, conta/setor e retomada.

Reproduzir: `node tests/pcp-images/worker-performance.mjs`. Resultado registrado em `tests/pcp-images/image-perf-benchmark.json`.

A versão publicada é carregada ao reabrir/atualizar o PCP. Uma aba que já esteja processando arquivos continua com o código que carregou inicialmente; não se deve reiniciar um envio em andamento para trocar a versão.

## Carregamento independente da página

A preparação do plano pertence à sessão e continua após navegação interna. A troca de conta/setor continua invalidando resultados antigos. O envio de imagens de um lote já importado passa a usar a mesma infraestrutura de sessão, exclusão mútua entre abas e retomada durável do PCP, em uma chave própria para não misturar planos e desenhos.

A barra global acompanha preparação, imagens e planos nas demais páginas. Após confirmação do servidor e gravação do checkpoint final, o sistema mostra “Carregamento completo”, remove os arquivos da seleção e libera o formulário para outra importação. Um recibo leve mantém os lotes importados e o atalho de planejamento. Falhas e pausas mantêm os arquivos para retomada; arquivos ou linhas ignorados continuam informados no aviso final. O aviso é emitido uma vez por trabalho.

O envio de imagens não cria nem reimporta peças. Fechar o navegador ou recarregar uma aba continua exigindo retomada; navegar entre páginas do próprio sistema não cancela o trabalho.

## Envio observado

No lote 15967 foram observados 1.360 registros importados e 661 imagens recebidas no intervalo acompanhado. Os registros de gravação de imagens e de bordo não apresentaram erros no recorte verificado. O envio de cada arquivo exige Storage, associação no banco e, quando detectado, confirmação B1; essas etapas continuam protegidas. A concorrência de rede foi ajustada de três para quatro arquivos, com teste do limite, sem aumentar o número de workers de análise.
