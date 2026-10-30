# Publicação do Leo Flow pelo Workers Builds

O trigger de produção do Worker `ac-prod2` executa `node scripts/deploy-leoflow-gated.mjs`.
Os dois scripts e o teste foram extraídos isoladamente do commit `cc50b9b2ee5cefcb6d059d4129834785997b885a` do PR #292, sem incluir funcionalidades ou migrações daquele PR.
O CI executa explicitamente os onze testes do gate, incluindo origens HTTPS autenticadas equivalentes e rejeição de hosts e caminhos ambíguos.

## Credenciais separadas

1. O build token `ac-prod2 build token` permite ao Wrangler enviar o Worker. O mesmo token realizou com sucesso o upload de versão não produtiva no build `44dc01ba-7232-47f2-9f13-92d3dfa60fb9`.
2. O segredo de build `GITHUB_TOKEN` (ou `GH_TOKEN`) permite consultar os gates do repositório privado. Ele não estava cadastrado no trigger de produção em 30/10/2026. A integração do Cloudflare que clona o repositório não fornece automaticamente esse segredo ao script.

Para cadastrar o segundo item, criar uma credencial GitHub de escopo restrito ao repositório `Gilsantosz/ac-prod`, com **Actions: read** e **Contents: read**, além da leitura de metadados implícita. Definir validade e rotação. Inserir o valor diretamente no painel Cloudflare em **ac-prod2 → Settings → Builds → Build variables and secrets**, nome `GITHUB_TOKEN`, tipo **Secret**. Nunca usar prefixo `VITE_`, inserir no código, no histórico ou em logs.

As conexões disponíveis para esta manutenção não emitem tokens pessoais GitHub, não recuperam segredos existentes e não administram a cobrança do GitHub.

## Condições antes de publicar

- Regularizar o impedimento de execução do GitHub Actions registrado no PR #292; cobrança e limite de gastos devem ser tratados pelo titular da conta.
- Executar novamente as validações para o SHA atual de `main`.
- Confirmar os três jobs exigidos no deploy e os workflows de segurança, isolamento por setor, fechamento de qualidade e Telegram.
- Iniciar novamente o build de produção no Cloudflare após os gates aprovados. Uma execução que falhou anteriormente não é evidência de publicação.

O script confere checkout, origem, árvore sem modificações rastreadas, SHA de `dist/build-info.json`, HEAD atual de `main`, os jobs e workflows desse mesmo commit. Falta de credencial, erro de consulta ou validação reprovada bloqueia o Wrangler. Não substituir o comando por publicação direta.

## Verificação de 30/10/2026

O build de produção `a18c88e0-a72f-4f1d-937f-af646a89052a`, SHA `8e906bd038ca481f2400554a06b76b448ea540af`, compilou o front-end e falhou porque o wrapper ainda não existia em `main`. Esta correção elimina essa falha de arquivo ausente. O cadastro da credencial GitHub e a aprovação dos gates continuam necessários; o reparo do wrapper não declara uma publicação concluída.

O build seguinte `2c2527cf-de0d-4a81-ad53-130738584028` compilou e bloqueou a origem do checkout. A validação passou a aceitar representações HTTPS autenticadas equivalentes do mesmo repositório, sem registrar a URL ou credenciais e sem relaxar os gates. Essa compatibilidade é coberta localmente; a representação efetiva usada pelo build não foi exposta em logs.

