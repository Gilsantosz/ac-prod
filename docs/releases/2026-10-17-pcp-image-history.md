# Imagens no histórico PCP

O histórico agora separa o status do arquivo PCP da cobertura das imagens do lote. Cada importação mostra imagens vinculadas/referenciadas, pendências, peças com imagem e horário do último envio. Os estados são Completo, Parcial, Aguardando imagens e Sem referências importadas. Erros da consulta são visíveis e não são apresentados como zero pendências.

O botão Atualizar histórico consulta os dados novamente. Enquanto houver referências pendentes, a consulta é renovada a cada 15 segundos somente na aba Histórico visível. Os totais usam as referências dos registros realmente importados; um CSV parcial continua com seu próprio status.

Uma RPC somente leitura atende os IDs da página, limitada a 100 importações. Ela mantém SECURITY INVOKER, as permissões existentes e o setor selecionado. Não envia imagens ou conteúdo do CSV ao histórico. Não adiciona publicação Realtime para cada imagem.

Na validação com o perfil Embalagem/LSM, o resumo do lote 15937 confirmou 1.459/1.459 imagens, zero pendentes e 2.549 peças com imagem. A versão inicial de consulta levou 11.256 ms; ao usar diretamente a tabela pública já protegida pela mesma RLS, o filtro pelo lote voltou a usar o índice e a RPC levou 415 ms na medição seguinte. A função continua invoker, sem retirar políticas ou ampliar permissões. Esses tempos são SQL, sem rede/renderização e sem afirmar SLO geral.

Verificação: casos de cobertura parcial/completa, nomes Windows e Unix, desenhos compartilhados por peças, mesmo nome em lotes de setores distintos, arquivos sem referência, usuário sem permissão/sessão, ausência de setor, acesso anônimo, limite de IDs, reaplicação e rollback. O ensaio de banco usa dados locais sintéticos. Os dados reais foram apenas consultados.

Documentação oficial consultada: [funções e segurança no Supabase](https://supabase.com/docs/guides/database/functions).
