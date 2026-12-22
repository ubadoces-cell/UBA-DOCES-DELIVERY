# UBA Doces · Delivery

App de delivery próprio da UBA Doces, para vender sem comissão de iFood / Quero Delivery.

| Pasta | App | Quem usa | Projeto no Vercel |
|---|---|---|---|
| `cliente/` | **UBA Delivery Cliente** | quem compra (web app, sem login) | `uba-delivery-cliente` (Root Directory `cliente`) |
| `central/` | **UBA Delivery Central** | a equipe: pedidos, cardápio, loja, Pix; guarda a API e o banco | `uba-delivery-central` (Root Directory `central`) |
| `entregador/` | **UBA Entregador** | o motoboy: entregas, rota, cobrança | `uba-delivery-entregador` (Root Directory `entregador`) |

Só a Central fala com o banco (Neon exclusivo). Cliente e Entregador repassam `/api/*` para `https://uba-delivery-central.vercel.app`.
Detalhes de cada app no README da pasta.

## Endereços

- Cliente: https://uba-delivery-cliente.vercel.app
- Central: https://uba-delivery-central.vercel.app
- Entregador: https://uba-delivery-entregador.vercel.app

## Central como aplicativo

`central/manifest.webmanifest` + `central/sw.js` deixam a Central instalável e recebem o aviso de pedido novo com o app fechado (Web Push, `server/push.js` + `api/push.js`). O aviso não leva nome, telefone nem endereço do cliente. Ao mudar css/js da Central: subir o `?v=` no `index.html` e em `SHELL` do `sw.js`, e trocar o nome do `CACHE`. A música do pedido (`music.js`) toca enquanto existir pedido com status `novo`.
