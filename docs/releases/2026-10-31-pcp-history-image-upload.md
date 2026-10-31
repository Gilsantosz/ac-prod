# Imagens adicionadas pelo Histórico do PCP

O Histórico passa a oferecer **Carregar imagens** para lotes já importados, sem imagens ou com imagens pendentes. A ação abre uma janela no próprio Histórico e fixa a importação selecionada. A pasta é comparada às referências das linhas de CSV já armazenadas; não é necessário selecionar, baixar, processar ou importar o CSV novamente.

O fluxo reutiliza `PcpImagesPanel`, `loadPcpImageRows`, `savePcpImages` e a sessão independente de imagens. Mantém a seleção cooperativa, quatro operações de rede simultâneas, análise limitada de desenhos, paginação de correspondências, identificação de imagens já salvas e retomada de falhas. Não cria peças, pedidos ou lotes, não reinicia a produção e não altera o processo de importação de CSV.

A janela é carregada sob demanda. Consultas adicionais de peças e imagens acontecem ao abri-la; a cobertura do Histórico e os desenhos da consulta são invalidados após uma gravação confirmada. Não há nova consulta periódica. Fechar a janela não interrompe um envio já iniciado. Uma tarefa preservada de outro lote não pode ser sobrescrita por esta janela.

A ação exige edição do PCP, conta ativa e setor correspondente. Lotes cancelados, excluídos ou ainda não importados não recebem o botão. Se a consulta de cobertura falhar, um lote importado continua permitindo abrir o envio e conferir as referências salvas. Mudanças de usuário, permissões ou setor ocultam o destino antigo; respostas anteriores não repovoam o Histórico. O envio mantém a autorização do banco e os controles existentes de conta, setor e geração.

## Validação

156 testes locais aprovados em 11 arquivos; ESLint sem erros nos seis arquivos de implementação/testes alterados, com dois avisos preexistentes em `PromobIntegration.jsx`. Transformação JSX dos três componentes e leitura do YAML do workflow também aprovadas.

- Testes de Histórico: botão por situação e permissão, lote correto, ausência de reimportação, remoção/cancelamento e respostas tardias após troca de setor.
- Testes da janela: sessão exclusiva de imagens, hidratação, retomada do mesmo lote, preservação de outro envio, fechamento e invalidação do cache no contexto original.
- Testes do painel: carregamento das linhas já salvas, vínculo fixo, relatório parcial, retomada, atualização somente das imagens e proteção de callbacks após fechamento/troca de lote.
- Regressões existentes de envio, concorrência, isolamento, sessão, trabalho de importação, preparo cooperativo, análise e paginação de imagens.
- Consulta somente de leitura confirmou que o lote 15995 tem 2.560 linhas de CSV armazenadas, todas com referências de imagens, e nenhuma imagem vinculada. As políticas existentes permitem vincular imagens às referências desse lote já processado.
- Nenhuma migração, alteração de políticas, envio de imagens reais ou mutação de produção foi necessária para esta entrega. Os testes locais usam dados sintéticos; não foi realizado envio manual em uma sessão autenticada do site.

## Publicação

Esta alteração precisa da publicação do frontend. No momento da preparação, o gatilho de produção do Cloudflare não possui o segredo de build `GITHUB_TOKEN` ou `GH_TOKEN` necessário para consultar os gates do repositório privado. Os gates existentes permanecem ativos. A implementação no repositório não deve ser apresentada como já publicada sem confirmação da versão servida.
