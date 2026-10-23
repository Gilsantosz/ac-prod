# Pessoas e capacidade: controle operacional

As cinco telas abrem com o cadastro da equipe e os períodos de férias. Horas,
metas, modelos, cenários, PCP e referências são consultados quando solicitados.
O modo de controle preserva a autorização por conta, setor e células.

`check.sql` deve ser executado em uma conexão administrativa de teste contra o
schema migrado. Todos os dados de teste, permissões e comandos são revertidos
pela transação. O arquivo exercita também as RPCs como `authenticated`.

O contrato verifica registro e edição de férias para controle, repetição segura,
conflito de revisão, sobreposição, cancelamento, acesso de supervisão, isolamento
de setor, negação ao anônimo, redução da resposta e preservação dos registros
oficiais de férias e de produção. `control_confirmed` afeta somente a cobertura
operacional; não aprova direitos, pagamentos ou saldos oficiais.

Os testes de interface e serviço ficam em `src/components/people`,
`src/hooks/usePeopleWorkspace.test.jsx`, `src/lib/peopleControlImpact.test.js`,
`src/components/operators/OperatorList.test.jsx` e nos testes existentes de
Reposição e de exportação. A previsão em pessoas não inventa horas quando
jornadas e modelos produtivos ainda não foram cadastrados.
