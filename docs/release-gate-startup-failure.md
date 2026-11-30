# Publicação bloqueada por `startup_failure` no commit da main

## Sintoma

O job "Gerar artefato do release comprovado" falha com:

    Required GitHub gates failed: BuildFailed: startup_failure

## Causa

Um run de `push` na `main` não chegou a iniciar (por exemplo, conta do GitHub
bloqueada por cobrança). O gate (`scripts/assert-leoflow-release-gates.mjs`)
reprova o commit enquanto esse run existir, e o GitHub não permite reexecutá-lo.
Disparar o deploy manualmente no mesmo commit não resolve.

## Correção

1. Resolver a causa (em github.com/settings/billing, no caso de cobrança).
2. Levar um novo commit para a `main` por PR, o que cria um SHA com runs limpos.

Não apague o run com falha nem afrouxe o gate para publicar.
