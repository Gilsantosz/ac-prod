# Preparação de pastas e importação de imagens e CSV

## Causas e mudanças

Cada um dos quatro executores anteriores esperava hash, upload, inserção, análise B1 e gravação dos bordos antes de buscar a imagem seguinte. A fila de CPU e a latência do banco deixavam a rede ociosa. A seleção também repetia índices e normalização de nomes, e a retomada voltava a gravar o mesmo conjunto de arquivos.

O pipeline agora permite avançar o envio enquanto imagens anteriores são conferidas. Mantém no máximo quatro requisições de rede por job, oito imagens em trânsito e um Worker de CPU. O orçamento inclui upload, metadados e gravação B1; não há fila de rede global bloqueando páginas independentes. Pausa e troca de identidade drenam as operações já iniciadas antes de liberar a guarda.

Hash, B1 e vetor compartilham bytes e pixels por identidade exata do `File`. O cache do Worker tem limite de quatro arquivos e 12 MiB, com descarte por uso. Algoritmos de reconhecimento, medidas, orientação e vetorização permanecem equivalentes nos desenhos de referência.

Selecionar a pasta copia e associa metadados em blocos de até 250 itens ou 8 ms. Índices usam snapshots imutáveis e não são reconstruídos a cada evento de progresso. Navegadores com `scheduler.yield` usam continuidades nativas; os demais conservam a alternativa assíncrona. A enumeração feita pelo seletor nativo, antes de entregar os arquivos ao aplicativo, continua dependendo do navegador e do disco.

A galeria monta até 24 desenhos; pendências, caminhos conflitantes e os detalhes dos CSVs têm paginação. A prévia B1 automática considera os desenhos visíveis e informa cobertura parcial; existe uma ação explícita para conferir todos. Ao salvar, todas as imagens correspondentes são processadas. Um CSV novo não utiliza os vínculos do preview anterior. Preparação, importação das peças, envio confirmado e conferência de bordos aparecem como etapas diferentes.

## Retomada, concorrência e banco

Sessões reutilizam o payload durável enquanto arquivos e imagens forem os mesmos. A leitura completa de segurança entre abas e todos os checkpoints de blocos confirmados foram mantidos. Eventos de progresso são agrupados em intervalos de 100 ms e o estado final é publicado integralmente. Não há alteração de versão do IndexedDB ou dependência nova.

Os commits do CSV continuam sequenciais, em blocos de 50, com a mesma idempotência por lote e linha. Com mais de um lote na sessão, as imagens de um lote já confirmado podem avançar enquanto o CSV seguinte é importado. Há um executor de imagens e até dois lotes em fila; a sessão espera o encerramento deles antes de liberar o job. Imagens não são vinculadas a uma composição ainda não confirmada. As sessões independentes de conciliação e exclusão continuam separadas.

A migração `20261029153711_pcp_image_membership_stored_hash` acrescenta uma pré-seleção indexável da referência da imagem. A comparação completa antiga permanece obrigatória na policy e na RPC. Isso evita examinar milhares de linhas do CSV por imagem, inclusive através da view de setor, sem ampliar acesso ou usar funções customizadas `LEAKPROOF`. Nomes longos continuam aceitos; o índice utiliza uma chave de tamanho fixo. Detalhes, rollback e provas estão em `2026-10-29-pcp-image-membership-performance.md`.

## Evidência e limites

- Imagens, 80 BMPs e algoritmos reais: 970 → 529 ms; quatro leituras por arquivo → uma no ensaio sequencial hash/B1/vetor. SHA, B1 e cobertura vetorial equivalentes. O cache pode reler arquivos após descarte.
- Serviço, 32 imagens e latências de backend simuladas: 1.633 → 1.349 ms, mantendo picos de rede quatro e CPU um.
- Sessão sintética de 10 mil linhas e duas mil imagens, com quatro inícios/retomadas: gravações grandes quatro → uma; notificações 4.033 → 39. As três leituras de segurança e os 12 checkpoints permaneceram iguais. Tempos Node observados entre 357–409 ms antes e 206–241 ms depois.
- Preparação de 20 mil linhas e 10 mil imagens em Node: equivalência completa com o matcher anterior. Nas execuções observadas, o maior trecho caiu de 48–59 ms para aproximadamente 1–2 ms; o agendador do ensaio é `setImmediate`, não um navegador real.
- Consulta real de referência, após a migração, com JWT/RLS de Gil em LSM: uma linha pelo índice e 5,9 ms. A leitura equivalente à RPC na view de setor retornou uma linha em 6,557 ms. O ensaio anterior examinava 3.061 linhas. Diferenças de cache impedem converter esses números em percentual garantido do tempo de upload.

Os testes cobrem fila e orçamento de rede, cancelamento, troca de conta/setor, drenagem, offset e ACK, arquivos retomados, falhas de CSV e de imagens, preview correto, limites de DOM, geometria e autorização SQL. Não foi executado teste de carga com usuários reais simultâneos ou medição da pasta no computador do usuário. O tempo final também depende do volume, do disco e da conexão.
