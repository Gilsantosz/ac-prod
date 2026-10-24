# LeoFlow: segundo banco para consultas e histórico

Decisão de 24/10/2026: usar um segundo banco é tecnicamente viável como projeção de consulta; não está homologado como forma de operar integralmente no gratuito. Não dividir a produção em dois bancos ativos. Nenhuma migração de dados, criação/exclusão de projeto Firebase, troca de plano ou integração de Drive foi executada por esta proposta.

## Responsabilidades

```mermaid
flowchart TD
  UI[LeoFlow: 50 máquinas] --> API[API: identidade Supabase e autorização atual]
  API --> PG[Supabase: produção e transações oficiais]
  PG --> OUT[Fila durável de alterações por lote e revisão]
  OUT --> SYNC[Sincronizador com repetição e reconciliação]
  SYNC --> FS[Firestore: resumos por setor, célula, mês e unidade]
  API --> FS
  API --> CAT[Catálogo privado de arquivos e hashes]
  CAT --> COLD[Drive ou armazenamento de objetos: CSV, imagens e relatórios]
  API --> PG
```

- Supabase é a única fonte de gravação de ordens, peças, baixas, reposições, permissões, configurações e estado produtivo. Mantém as transações e RPCs já usadas no produto.
- Firestore Standard, em um projeto novo e isolado, recebe somente resumos pequenos e reproduzíveis. Não recebe uma cópia de cada peça, imagens, senhas, nomes de operadores ou a fila operacional.
- O catálogo de arquivos permanece privado e autorizado no Supabase. Drive/armazenamento de objetos guarda originais, imagens e relatórios; o Firebase Spark não resolve armazenamento de imagens.
- A autenticação existente continua no Supabase. O navegador não recebe credencial administrativa Firebase nem presume que o token Supabase é um token Firebase.

## Modelo da projeção

Caminho conceitual: `sectors/{sector}/summaries/{year-month-cell-unit-source}`. Cada documento contém versão do esquema, revisão monotônica da fonte, mês, célula, unidade, origem, quantidade conhecida, quantidade sem medição, horário do processamento e hash. Um manifesto de geração identifica quais documentos pertencem à publicação completa; leitores não misturam gerações durante reconstrução. Documento abaixo de 1 MiB; nenhum histórico anual inteiro é empilhado em um único documento.

Total de etapas não é total de peças físicas únicas. Metros, chapas e peças são séries diferentes. O CSV comparativo não fornece tempo produtivo suficiente para produzir OEE. As mesmas regras do histórico anual preservado no Supabase devem ser reutilizadas.

## Gravação e sincronização

1. A operação atual grava a produção e um item de fila na mesma transação PostgreSQL. Se a produção falhar, não há item; se o Firebase estiver indisponível, a produção ainda conclui e a fila continua pendente.
2. O sincronizador calcula a projeção a partir do servidor, nunca de totais enviados pelo navegador. Chave estável por setor/célula/período e revisão monotônica tornam a repetição idempotente. Revisões antigas não sobrescrevem novas.
3. Publica documentos de uma nova geração, confere hashes e só então atualiza o manifesto. A versão anterior permanece até os leitores migrarem e a reconciliação aprovar a retirada.
4. Controla tentativas, atraso, erros e fila de revisão. Uma falha é visível; não vira quantidade zero nem atualização silenciosamente perdida.
5. Reconcilia quantidades da projeção com as RPCs oficiais por unidade, origem e escopo. Não limpar fontes para fazer os valores coincidirem.

O sincronizador e a fila são trabalho de implementação adicional: este documento não os apresenta como serviços implantados. O runtime deverá ter orçamento de CPU, invocações e autenticação validado. Cloud Functions no Spark não é uma dependência disponível para esta proposta.

## Consulta e autorização

A API valida sessão, perfil ativo, setor e células em cada solicitação. A leitura do Firestore é feita no servidor com IAM mínimo e regras de cliente fechadas. Respostas privadas usam chaves de cache que incluem setor, conjunto de células, período, geração e versão das permissões. Uma mudança de permissão invalida o acesso; um cache global público é inadequado.

Começar em modo de comparação: as telas continuam usando Supabase enquanto a projeção é comparada em segundo plano. Depois habilitar apenas o painel de histórico para um grupo controlado. Mostrar horário e eventual atraso. Em indisponibilidade, usar retorno ao Supabase com limite de concorrência e circuito de proteção; uma volta simultânea de 50 máquinas não pode despejar todas as consultas pesadas de uma vez. O detalhe de lote e etiquetas continuam nas rotas atuais.

## Arquivos e retenção

Detalhes recentes ficam disponíveis por 12 meses; o histórico quantitativo anual permanece consultável. Antes da retirada do detalhe: arquivo externo verificado por leitura de volta, hash, contagem, autorização, manifesto, resumo anual consolidado e ensaio de recuperação. Lotes abertos e retenção especial impedem descarte. O prazo sozinho não autoriza apagar.

Ao consultar arquivo antigo, o LeoFlow procura o catálogo, valida o acesso e busca apenas o lote ou imagem solicitado. Pode haver tempo de recuperação, indicado na tela. Não reimportar o ano inteiro em cada pesquisa. URLs públicas permanentes de Drive não são o mecanismo de autorização. A integração atual do produto não entrega esse fluxo completo.

## Orçamentos e limites

Firestore Standard Spark: 1 GiB armazenado, 50.000 leituras, 20.000 gravações e 20.000 exclusões de documentos por dia; 10 GiB/mês de saída. Uma consulta de 4.000 documentos consome pelo menos 4.000 leituras; índices e outros acessos podem acrescentar consumo. Um banco por projeto recebe a franquia gratuita. As franquias diárias não acumulam para o dia seguinte.

Exemplo calculado, não teste de capacidade: 50 máquinas × 8 horas × uma atualização a cada 5 minutos = 4.800 atualizações/dia. Cinco documentos por atualização = 24.000 leituras/dia antes de telas extras, reconexões, permissões e processamento. Dez documentos = 48.000, margem insuficiente. Uma atualização a cada 30 segundos de 5 documentos = 240.000/dia. Cache e resumos reduzem leituras; não aumentam a franquia.

Se 50 células mudarem a cada 5 minutos durante 8 horas, são 4.800 atualizações de documentos/dia, antes de manifestos e outras gravações. Atualizar apenas partições alteradas e medir a conta inteira. Definir orçamento interno, por exemplo 30.000 leituras/dia e 10.000 gravações/dia, com redução da frequência antes da franquia. O limite interno é proposta, não bloqueio já implantado. Monitoramento baseado só no cliente não é suficiente.

Dados observados no LeoFlow: banco 1,568 GB físico e Storage 722 MB. 90.000 peças/mês e a proporção/tamanho atuais de imagens projetam aproximadamente 2,71 GB de imagens/mês ou 32,5 GB/ano. São extrapolações da amostra, não promessa de crescimento constante. Dois projetos Supabase Free não tornam 1,568 GB compatível com duas bases de 500 MB, e suas franquias de organização não se somam automaticamente.

Firebase Storage exige Blaze desde fevereiro de 2026 para manter acesso. Franquia sem cobrança no Blaze não equivale ao Spark sem faturamento. Criar outros bancos não cria uma franquia de imagens.

## Inventário e proteção dos outros produtos

| Projeto Firebase encontrado | Estado observado | Decisão nesta avaliação |
|---|---|---|
| duplaprod-system | Ativo; Firestore Standard gratuito em São Paulo | Preservar; uso descartável não demonstrado |
| lsm-controle-de-ferias | Ativo; Firestore Standard gratuito em São Paulo | Preservar; uso descartável não demonstrado |
| sentixodds | Ativo; API Firestore indisponível/desabilitada | Preservar; ausência da API não prova ausência de outros serviços |
| sistema-industrial-81775 | Ativo; Firestore Standard gratuito; projeto padrão do checkout Capacit | Preservar; excluir pode interromper Capacit |

Não há evidência de que a cota de criação esteja esgotada ou que seja necessário excluir esses projetos. Exclusão de projeto pode afetar dados, autenticação, hospedagem e outros recursos. A condição do pedido — arquitetura gratuita validada sem quebrar sistemas — não foi atendida; por isso a exclusão não foi executada.

## Implantação sem interrupção

Fases: projeto isolado sem apontar tráfego → regras/IAM fechados → fila e sincronizador → carga inicial e comparação → teste de permissões e falhas → piloto de leitura → expansão gradual. Reversão: desligar a chave de leitura do Firebase e voltar ao caminho atual, mantendo a fila e evidências para correção. A produção nunca faz uma gravação simultânea obrigatória em dois provedores.

Critérios para liberar: reconciliação sem diferenças, repetição sem duplicação, ausência de vazamento entre setores/células, restauração comprovada de imagens/arquivos, limites com folga sob 50 sessões, atrasos aceitáveis e comportamento correto no esgotamento das cotas. Não trocar os planos antes desses critérios e da redução medida do banco atual.

## Fontes oficiais

- [Firebase: preços](https://firebase.google.com/pricing)
- [Firestore: cotas](https://firebase.google.com/docs/firestore/quotas)
- [Firebase Storage: requisitos de faturamento](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)
- [Supabase: preços](https://supabase.com/pricing)
- [Supabase: cobrança por organização](https://supabase.com/docs/guides/platform/billing-on-supabase)
- [Google Drive API: limites](https://developers.google.com/workspace/drive/api/guides/limits)
