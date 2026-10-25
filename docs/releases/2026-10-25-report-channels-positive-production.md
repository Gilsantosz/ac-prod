# Relatórios produtivos, contatos e canais — 25/10/2026

## Resultado

O painel apresenta Telegram, e-mail e WhatsApp. Mensagens produtivas usam apenas quantidades positivas registradas. O Telegram reutiliza o modelo do relatório manual, com supervisores preenchidos e somente totais de ausências. Excluir um contato remove sua participação nas distribuições do setor com restauração disponível, preservando a conta e o histórico. Editar configurações deixa o estado de ativação da agenda existente intacto.

WhatsApp foi preparado para prévia autorizada e compartilhamento manual. A empresa informou possuir somente o aplicativo no celular. Não há credencial, número empresarial conectado ou modelo aprovado para o disparo automático. O produto mostra essa pendência expressamente; este release não declara o WhatsApp automático ativo.

## Implantação de servidor

Projeto Supabase confirmado: `ac-prod`, `uozuzdfvnufsjsonswag`. Migração aplicada: `20261025225912_report_contacts_manual_messages_delivery_state`. Funções publicadas: `telegram-reports` v14 com `verify_jwt=true` e `send-scheduled-reports` v33 com `verify_jwt=false`, conservando a autenticação própria existente do executor. A migração inclui privilégios exclusivos de serviço, RLS, checagem de ator/setor/células, auditoria e funções para agregação das ausências sem dados individuais.

A agenda produtiva existente estava ativa durante a intervenção: último envio registrado às 18h50 de 25/10, próxima ocorrência às 18h46 de 26/10, Brasília. Três agendas antigas marcadas como teste permanecem fora da operação produtiva. Nenhum contato real foi excluído e nenhuma mensagem real de teste foi enviada nesta validação.

O rollback SQL preserva histórico e contatos, restaura os três corpos anteriores das funções alteradas e recusa a reversão enquanto houver perfis removidos do setor, para evitar reativar destinatários por acidente. Artefatos anteriores das duas Edge Functions foram guardados para recuperação operacional fora do repositório. Snapshots antigos e entregas com confirmação incerta continuam protegidos contra reenvio automático.

## Evidências locais

- Banco isolado: 36 verificações novas e 178 existentes aprovadas, incluindo permissões, isolamento, exclusão/restauração, preservação da ativação e rollback.
- Mensagens e execução: 35 testes Node aprovados, mais a regressão de retomada limitada da agenda.
- Interface, formulário e importação manual: 161 testes em 13 arquivos aprovados.
- Navegador: 27 cenários aprovados na rodada completa. Dois testes obsoletos de painel salvo também falhavam na versão pública anterior; foram atualizados para a tela de relatório salvo atual e os dois passaram em 390 e 1280 px. Os novos casos exercitam os três canais e exclusão cancelada/confirmada com APIs sintéticas e sem publicação de mensagens.
- Lint, TypeScript, build, auditoria estática de coleta, busca de segredos nos arquivos novos e orçamento de carregamento aprovados. Entrada: 709.651 bytes; total inicial: 1.547.481 bytes; gzip inicial: 457.588 bytes.

A verificação pública final deve confirmar o commit integrado em `/build-info.json`, o build Cloudflare concluído, as três abas, a agenda produtiva ativa e uma prévia autorizada com dados reais sem envio externo. A integração empresarial do WhatsApp permanece uma dependência externa explícita.

## Complemento da validação pública

PR 270 integrado como `4fd4d397c15a964121a41bc093d9a1b200cc23de`; build Cloudflare `ebbce5a4-d79b-4deb-88e8-47a9164a2d97` concluído com sucesso e commit confirmado em `/build-info.json`. As três abas foram verificadas na sessão real.

A prévia revelou um bloqueio excessivo quando o destinatário administrador tinha mais células que o supervisor preparando o relatório. A migração complementar `20261025231241_report_preview_actor_scope` retorna somente a interseção das células permitidas para ambos; uma interseção vazia continua negada, sem concessão de acesso. A regressão de banco passou com 42 verificações novas e 178 existentes, incluindo reversão da função original.

Prévia real de 23/10/2026 conferida na sessão publicada: 2.663 peças embaladas, 6 capas, 72 unidades de Leo Mob, supervisores preenchidos e uma ausência agregada. Sem itens zerados ou detalhes pessoais de ausência. Nenhuma mensagem foi enviada pelo botão de compartilhar. A validação preservou os dados registrados e a ativação da agenda.

O titular concluiu o cadastro Meta para desenvolvedores e escolheu tentar o número atual do WhatsApp Business pelo fluxo oficial de coexistência. A configuração da Meta ainda não apresenta portfólio empresarial disponível para conectar o aplicativo; cadastro/identificação empresarial, elegibilidade e conexão do número permanecem pendentes.

Funções após o complemento de apresentação (singular de uma ocorrência): `telegram-reports` v15 e `send-scheduled-reports` v34, autenticação anterior preservada.
