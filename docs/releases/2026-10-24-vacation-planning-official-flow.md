# Férias: simulação, planejamento e concessão explícita

## Problema e comportamento final

`/ferias` apresentava “Registrar férias” com uma caixa de confirmação de equipe.
Esse comando é intencionalmente operacional: grava `control_confirmed`, mantém
`status=draft` e não movimenta saldo. A página também fixava `official=false`,
escondia a aprovação implementada no servidor e não oferecia edição de concessões.
O editor básico recebia registros reduzidos, sem dados suficientes de aviso,
pagamento ou períodos para fazer a conferência legal.

A entrada principal de RH passa a ser “Simular e planejar férias”. A simulação
não chama comandos; o salvamento explícito mantém um planejamento. A linha salva
oferece “Lançar férias definitivas”: a revisão salva os documentos como solicitação
e uma segunda confirmação explícita usa `hr_command_v1/vacation/transition` para
`approved`. Somente essa transição reserva saldo. Cancelar/fechar a conferência
não concede férias. Erro de rede/revisão/saldo conserva o formulário e o plano.
Ao salvar um período fora dos filtros, a tela passa ao intervalo salvo.

“Editar lançamento” mantém identidade, período e situação. O comando existente
revalida a concessão e reconcilia somente a diferença no ledger. Uma correção de
datas exige justificativa nova, registrada na mesma auditoria de revisões. O
backend exige essa justificativa também para cancelamento de uma concessão.
O formulário não reutiliza automaticamente a justificativa anterior. A correção
de datas comunicadas orienta a revisão de necessidade imperiosa, comunicação e
eventuais prejuízos com RH; não presume que qualquer mudança seja lícita.

Previsões de cobertura permanecem disponíveis, com rótulo explícito de que não
constituem concessão. Fatos importados são identificados como origem a conferir.
O snapshot completo é consultado somente ao abrir ferramentas de RH. Registros
reduzidos são substituídos pelo registro completo antes de iniciar o editor.

## Base legal e limites da conferência

Consultados em 23/10/2026 (America/Sao_Paulo):

- [CLT consolidada, arts. 130, 134, 135, 143 e 145](https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm).
- [Ministério do Trabalho: férias individuais](https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/acoes-e-programas/programas-projetos-acoes-obras-e-atividades/proteja/duvidas-frequentes).
- [TST, Precedente Normativo 116](https://www.tst.jus.br/documents/10157/63003/Livro-Internet.pdf?version=1.13).
- [Prefeitura de Barueri: calendário municipal](https://portal.barueri.sp.gov.br/cidadao/conheca-barueri/feriados-municipais-de-barueri).

O usuário informou Leo Madeiras em Barueri/SP. Isso não identifica por si só a
CCT aplicável, os DSR individuais nem quais pontos facultativos a empresa adota.
Nenhum calendário ou instrumento foi homologado por inferência. Não são concedidos
30 dias por padrão, nem são inseridas datas fictícias de aviso/pagamento.
Pagamento informado significa realizado; pagamento pendente/atrasado é separado
da concessão, sem declarar dobra automática. A API protegida continua responsável
por autorização, escopo, revisões, conflitos, cobertura e saldo transacional.

Auditoria agregada de produção: 44 pessoas, 43 vínculos pendentes, 207 períodos
pendentes, 47 registros de férias e nenhum calendário de RH. Há fatos de origem
importada em estados aprovado/em andamento/concluído com compliance pendente e
nenhum movimento de ledger. A habilitação oficial do LSM está desligada. Existem
três perfis supervisores com permissões de RH e aprovação; o administrador atual
tem cadastro de RH, mas não aprovação. Esta entrega não altera essas permissões,
homologações, pessoas, férias, pagamentos ou saldos reais.

## Migração e reversão

`20261024024626_people_vacation_edit_audit.sql` adiciona `change_reason` e modifica
somente a whitelist e a guarda de correção/cancelamento na função existente.
Versão do banco confirmada: `20261024024626`. Cada substituição exige exatamente uma ocorrência da instrução esperada, para
falhar em caso de deriva. As permissões/RLS, chaves de idempotência e travas
existentes permanecem. Nenhum grant direto é criado. O rollback correspondente
restaura apenas a função anterior e conserva justificativas, ledger e auditoria.
Revisão de produção anterior: comando MD5 `5f4fcede949d332dd1aa59657d454a89`, ACL
MD5 `5fc13192159b7c60c3a808895ae2c2c8`; ambos alvos de substituição ocorreram uma vez.

## Verificação

- 31 testes de interface/planejamento, incluindo 10 novos de simulação sem escrita,
  confirmação separada, revisão correta, bloqueios, edição justificada e falha.
- 125 testes do domínio, serviço, snapshot, hook e configuração.
- PostgreSQL 17 isolado: concessão, reservas, alteração por diferença, replay,
  revisões, razões, isolamento, concorrência e reversão sem exclusão de dados.
- Integração no navegador com fronteira HTTP totalmente sintética: planejamento
  futuro salvo, mudança de filtros e reabertura, além das cinco telas de pessoas.
- Typecheck, ESLint dos arquivos alterados, build e orçamento de carregamento.

Logs e comprovação de publicação ficam no diretório de evidências da tarefa,
fora do Git; não são incluídos nomes, matrículas, justificativas ou documentos
pessoais reais neste documento ou nos fixtures.
