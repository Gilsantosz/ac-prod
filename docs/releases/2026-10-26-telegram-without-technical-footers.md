# Telegram sem rodapé técnico e sem legenda externa do gráfico

Novos relatórios produtivos mantêm o texto validado e a imagem do painel, com duas omissões solicitadas pelo usuário: o rodapé `Revisão …` com o link e toda a legenda enviada abaixo da foto (título, explicações de metas e link do painel).

A preferência fica congelada em `deliveryPresentation` no snapshot. O transporte aceita foto sem legenda, conservando PNG, chat, tópico e identificação da resposta do Telegram. A execução usa a legenda congelada da parte e respeita a omissão, sem reconstruí-la a partir dos metadados internos do gráfico. Ocorrências anteriores continuam compatíveis na retomada.

A versão da identidade produtiva permanece estável: esta mudança cosmética não provoca reenvio de ocorrências já aceitas. Snapshots, mensagens antigas, destinos, horários e ativação não são alterados. Os dados da produção e o gráfico gerado permanecem iguais.

Validação: 47 testes de mensagens, gráficos, períodos e escopos; 190 verificações do banco isolado; 42 verificações dos canais; lint, typecheck e Deno check dos dois emissores passaram. Os novos testes falhavam antes da correção porque o rodapé permanecia, a foto exigia legenda e a execução reconstruía a legenda a partir do gráfico.

O caso real do relatório de 23/10/2026 exibido na captura foi conferido em uma cópia local do snapshot, sem envio: conteúdo produtivo idêntico, rodapé ausente, foto preservada e nenhuma legenda externa. A fonte permaneceu intacta.

Publicar os pacotes de `telegram-reports` e `send-scheduled-reports`, preservando suas dependências e autenticação atuais. Não há migração. Para rollback, reimplantar os pacotes anteriores; registros e histórico ficam preservados.
