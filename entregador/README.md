# UBA Entregador

App do motoboy da UBA Doces (web app instalável, igual no celular e no PC).

- **Entrar:** PIN de 4 a 8 números cadastrado na Central (Entregadores). Fica logado por 16 h.
- **Minhas:** entregas que a Central mandou para você, com bairro grande, endereço e o que cobrar em palavras simples
  ("Cobrar R$ 26,00 em dinheiro · levar troco de R$ 24,00", "JÁ PAGO no Pix ✓"…). O celular apita quando chega entrega nova (toque em "Ativar" uma vez).
- **Disponíveis:** pedidos sendo separados sem entregador. Toque em "Pegar esta entrega".
- **Pedido:** Mapa, WhatsApp e Ligar; "Saí para entrega"; "Cobrar e finalizar":
  - Pix: QR Code com o valor (Asaas) que confirma sozinho; sem Asaas, mostra a chave Pix da loja.
  - Dinheiro: digita quanto recebeu e o app mostra o troco.
  - Cartão: confirma que a maquininha aprovou.
- Atualiza sozinho a cada 15 s.

Não guarda dados: tudo vai para a API da Central. Em produção, `vercel.json` repassa `/api/*` para
`https://uba-delivery-central.vercel.app` (projeto Vercel `uba-delivery-entregador`, Root Directory `entregador`).

## Rodar local

```bash
# na pasta central/: ASAAS_MOCK=1 PORT=3401 npm run dev
CENTRAL_URL=http://localhost:3401 PORT=3400 npm run dev   # http://localhost:3400
```
