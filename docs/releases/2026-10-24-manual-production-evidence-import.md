# Relatório de 20/10: Linha Evidência e registro junto da análise

O relatório completo de Cristiano, de 20/10/2026 no 2º turno, era bloqueado por duas linhas sem item. O parser interpretava o `4` do título `LINHA EVIDÊNCIA — BIESSE 4` como uma quantidade e não associava `Qtd. Chapas: 30` ao campo existente de Linha Evidência.

A leitura reconhece esse título como seção e associa as abreviações de quantidade de chapas somente no contexto da Linha Evidência. O campo histórico `ev_chapas` continua sendo um detalhe: as 30 chapas não são somadas novamente às 105 chapas da Biesse 4/Leroy. O relatório original é aceito sem editar ou reformatar a mensagem. Se outro item não for reconhecido, o erro agora identifica a linha exata.

O botão `Registrar produção reconhecida` fica ao lado de `Analisar mensagem`, antes da lista de conferência, em duas colunas no celular. Ele aparece desabilitado até a análise estar pronta; as mensagens de sucesso ou erro também ficam junto dessas ações. O botão duplicado no fim da lista foi removido. O sucesso limpa o importador para receber a próxima mensagem.

## Validação

- Os sete novos cenários de reconhecimento reproduziram a falha antes da alteração e passaram depois. A fixture é a mensagem completa enviada pelo usuário, sem inferir valores.
- 114 verificações locais em oito suítes: reconhecimento, formulário, importação por imagem, serviço de salvamento, revisões/concorrência, preservação de turnos, absenteísmo zero, mesclagem e exportação. O teste do formulário confirma que a mensagem fica intacta durante a análise, os 12 itens são reconhecidos e o registro ocorre pelo botão no mesmo grupo da análise.
- 30 verificações em PostgreSQL isolado com a mesma função de salvamento da produção (hash `dd039d92995ae41f941e0b35ce3ffd20`). O relatório de 20/10 mantém data, Cristiano, 2º turno, lote 15944, 30 chapas de evidência e 105 chapas Leroy em campos separados. Os volumes produtivos são 2.511 metros, 196 chapas e 1.129 peças; sobras, evidência e ATR não geram produção adicional. Reenvio e mensagem gerada do salvo não repetem gravações.
- ESLint dos arquivos alterados e sintaxe dos módulos aprovados. O setup local de testes usa dependências isoladas e limpeza de DOM; o workflow do repositório mantém o setup completo existente.
- A tentativa de inspeção visual em navegador local não foi concluída porque o download do Chromium retornou um arquivo inválido. O agrupamento, a unicidade e a habilitação das ações foram verificados nos testes do formulário; a compilação/publicação é acompanhada na Cloudflare.

Não há alteração no banco, migração, permissão ou lançamento do exemplo na produção. A publicação deve ser confirmada pelo SHA do build Cloudflare e pelos arquivos efetivamente servidos em leoflow.net. A falha anterior do GitHub Actions, antes de iniciar runner/passos, é independente deste ajuste.
