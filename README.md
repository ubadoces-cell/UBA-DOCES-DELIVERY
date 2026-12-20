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
