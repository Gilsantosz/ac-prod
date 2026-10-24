# Importação PCP e conciliação de faltantes

O PCP segue a referência visual de “Importar plano e imagens”: área única para selecionar ou arrastar planos e imagens, dois quadros de conferência, opção de lote já importado e ações no rodapé. Arquivos de imagem não passam pelo parser do plano. A seleção repetida da mesma imagem é deduplicada; nomes iguais em pastas diferentes continuam exigindo revisão.

Pedidos, peças, correspondências, desenhos e cálculo de bordo B1 continuam disponíveis em detalhes recolhidos. A conferência por setor, os programas de usinagem P/Q, o roteiro do arquivo e o processamento por blocos permanecem nos serviços existentes. Pausa, retomada e navegação durante a importação são preservadas.

O painel de faltantes de embalagem começa recolhido, com resumo do arquivo vigente e opção de expandir. Seus dados continuam sendo enviados à seleção e aos documentos da consulta, mesmo com os detalhes fechados. O diálogo de conciliação tem largura limitada, cabeçalho e ações fixos, área de rolagem interna e opções de mapeamento recolhidas. Conflitos, declaração do responsável e validação no servidor continuam obrigatórios. Nenhuma regra de baixa ou reposição foi alterada.

O carregamento de planos, imagens e CSV tem indicação visível de etapa. O percentual só aparece quando existe um total real de itens confirmados. Durante a leitura do CSV, o sistema bloqueia aplicação e fechamento até concluir a validação.

## Importações antigas sem setor

A migração `20261024003148_retire_cancelled_unassigned_legacy_imports.sql` retira das pendências as importações 15803, 15808 e 15815, por código, nome exato do arquivo e revisão. Somente os cabeçalhos passam para `cancelled`; peças, lotes, apontamentos, notas, imagens e CSVs permanecem intactos. A lista de classificação deixa de exibir importações canceladas. Os cabeçalhos originais e a autorização ficam em `system_audit_logs`, ação `legacy_import.retired_preserving_history`. A migração não atribui setor nem remove dados industriais.

Aplicada em produção e conferida: zero importações sem setor pendentes; impressões digitais das 6.207 peças, 70 lotes, eventos e cinco apontamentos manuais idênticas antes e depois. Sem novos avisos de segurança do Supabase.

## Verificação

- 78 testes de interface, seleção conjunta, parser, navegação e conciliação.
- 98 testes dos serviços de sessão, retomada, imagens e CSV.
- 20 testes da página de consulta de lotes e pedidos.
- ESLint nos componentes e testes alterados.
- Compilação de prévia e de produção pelo fluxo Cloudflare conectado ao GitHub.

Os testes de interface e serviços estão incluídos em `.github/workflows/file-upload-ui-ci.yml`.
