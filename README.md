# AetherForge

Painel de treino contínuo. A versão só entra se a nota do exame sobe e os itens antigos não pioram. Sem uma chave de GPU aceita no teste, o pedido fica recusado. Não há perda inventada.

O treinador pequeno é o do Folio: um modelo de caracteres que grava checkpoint quando a nota sobe.

- Painel: `src/components/aether-app.tsx`
- Exame: `src/lib/aether/engine.ts`
- Folio, a Wikipédia e o caderno: `src/routes/folio.tsx`
- Programa para Mac: `public/baixar/Folio-Programa.dmg`
- Caderno: `public/caderno/artigos.json`

O modelo só viu o caderno e as lições. Um acerto maior não é inteligência geral.
