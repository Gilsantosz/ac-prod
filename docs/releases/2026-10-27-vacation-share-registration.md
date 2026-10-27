# Matrícula no compartilhamento de férias

A prévia e o calendário compartilhado mostram a matrícula corporativa abaixo do nome. O mesmo identificador acompanha o texto copiado, o compartilhamento nativo com imagem e a descrição do evento `.ics`. Nome, datas inclusivas, duração, meses e destaques do calendário são mantidos. Os zeros à esquerda são preservados; cadastros sem matrícula mostram “Não informada”.

Os três pontos de entrada usam `hr_employees.corporate_id`: prévia do agendamento simples, simulação detalhada e compartilhamento de um período salvo. Não há fallback para `operators.registration`, credenciais ou UUIDs internos.

A migração `20261027165149_people_vacation_share_registration` acrescenta somente esse campo à projeção operacional da função existente para quem já pode gerenciar escalas ou férias. Os filtros de setor, equipe e célula são preservados, assim como ACL, contexto de execução e redação dos demais campos. Perfis de consulta continuam sem a matrícula. A migração é idempotente e tem rollback que restaura a definição anterior. Nenhum cadastro ou período real é alterado.

Verificações: 25 testes de componentes/domínio; 272 verificações no banco isolado, incluindo autorização e rollback; dois testes de navegador em 1440 px e 390 px cobrindo imagem PNG, texto, compartilhamento nativo interceptado, calendário `.ics` e reabertura do período salvo. A imagem PNG baixada também foi conferida visualmente. Os testes usam pessoas sintéticas.
