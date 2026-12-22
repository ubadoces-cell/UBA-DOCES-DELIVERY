# UBA Delivery Central

Central de comando do UBA Delivery: a equipe da UBA recebe e acompanha os pedidos, e aqui também ficam **o banco e a API**.
O app do cliente é o repositório separado **uba-delivery-cliente**, que repassa `/api/*` para `https://uba-delivery-central.vercel.app`.

## Telas da Central (`/`, com senha)

- **Pedidos**: quadro por colunas (Novos · Confirmados · Separando · Em rota) no PC, abas no celular, e a lista "Finalizados hoje".
  Cada pedido mostra há quanto tempo chegou (pisca se ficar mais de 10 min sem aceitar), endereço, itens, total, pagamento/troco e a etiqueta do Pix.
  Um botão grande avança o pedido; atalhos para WhatsApp, Mapa, Mostrar QR / Verificar Pix, Imprimir comanda e Cancelar.
- Indicadores do dia: esperando, pedidos, faturamento e ticket médio. Som + notificação de pedido novo e de Pix pago (botão "Ativar som e avisos").
- **Loja aberta/fechada** sempre visível no menu (Automático pelos horários, Aberta ou Fechada na mão).
- **Navegação em vidro líquido** (padrão UBA Controles): barra de abas flutuante embaixo; abas com opções (Pedidos, Mapa, Loja) abrem um painel de vidro com as subpastas.
- **Mapa** (Leaflet + OpenStreetMap, grátis e sem cadastro, em `vendor/leaflet`): posição ao vivo de cada entregador (app aberto, enviada a cada ~20 s; cinza se sem sinal há mais de 3 min) e os pedidos em andamento no ponto fixo do cliente, com link para o Google Maps.
- **Cardápio** (preço e interruptor Tem/Esgotado), **Loja e entrega** (WhatsApp, chave Pix, aviso, taxas por bairro), **Horários** e **Pix pelo site**, cada um com seu botão Salvar.

## Como funciona

- HTML/JS estático + funções em `/api` (Vercel) + banco Neon/PostgreSQL **exclusivo** (não compartilha nada com Controles, Link Perfil ou Revendedores).
- O servidor recalcula preço, taxa e horário em todo pedido (`shared/store.js`): o navegador não consegue mudar valores.
- Horário em `America/Fortaleza`. Pedidos só entram com a loja aberta (automático pelos horários, ou forçado no painel).
- Sem banco ligado, o site continua mostrando o cardápio e manda o pedido pronto pelo WhatsApp.

## Variáveis no Vercel

```text
DELIVERY_DATABASE_DATABASE_URL (criada pela integração Neon "uba-delivery-db"; também aceita DELIVERY_DATABASE_URL ou DATABASE_URL)  conexão do Neon exclusivo deste projeto
DELIVERY_ADMIN_SECRET                    senha inicial do painel (trocada em Configurações vale a do banco; mudar aqui faz a do Vercel valer de novo)
```

As tabelas (`delivery_settings`, `delivery_orders`, `delivery_driver_locations`) são criadas sozinhas no primeiro acesso.

## Pix com confirmação automática (Asaas) — opcional

Com as variáveis abaixo, todo pedido em Pix ganha um **QR Code com o valor exato** (QR estático do Asaas, uso único, vale 6 h).
O cliente paga pela tela do pedido (ou o entregador mostra o QR no painel), e o pedido vira **PIX PAGO ✓** sozinho no painel e na tela do cliente.
Pix pelo site só aparece a partir de R$ 20 (ajustável no painel); dá também para obrigar Pix pelo site acima de um valor.
Sem as variáveis, Pix fica como "Pix na entrega".

```text
ASAAS_API_KEY         chave de API (Asaas > Integrações > Chaves de API)
ASAAS_PIX_KEY         chave Pix cadastrada na conta Asaas que recebe
ASAAS_WEBHOOK_TOKEN   texto secreto qualquer, igual ao "token de autenticação" do webhook
ASAAS_ENV             "sandbox" para testes (padrão: produção)
```

No Asaas, crie um webhook de **cobranças** (eventos PAYMENT_RECEIVED e PAYMENT_CONFIRMED) para `https://<site>/api/pix-webhook`.
O servidor nunca confia só no webhook: confere o pagamento direto na API do Asaas. Se o webhook falhar, o painel e a tela do cliente também consultam o Asaas sozinhos.

## Rodar local

```bash
npm install
npm run dev     # http://localhost:3001 , Central (senha "teste"), banco em memória
ASAAS_MOCK=1 npm run dev   # simula o Asaas; /__mock/pagar?qr=QR1 marca o Pix do QR1 como pago
npm test
```

## Próximos passos possíveis

- Cupom de desconto para quem pedir pelo app.

## Entregadores (app UBA Entregador)

- Cadastre cada motoboy em **Entregadores** (nome + PIN de 4 a 8 números, um PIN por pessoa) e salve.
- Em cada pedido do quadro, escolha o entregador no campo "Entregador". O entregador também pode **pegar** sozinho pedidos que estão sendo separados ou em rota e ainda não têm entregador.
- O app do motoboy fica na pasta `entregador/` deste repositório e conversa com esta API em `/api/driver`:
  - `POST {pin}` → token assinado (16 h). Usa `DELIVERY_DRIVER_SECRET` se existir, senão `DELIVERY_ADMIN_SECRET`.
  - `GET` → entregas do entregador + disponíveis.
  - `PATCH {id, action}` com `pegar`, `saiu`, `gerarPix` (QR do Asaas na porta), `verificarPix` e `entregue` (com `collected: {method, amount}` quando não foi Pix já pago).
- O que foi recebido na porta aparece em "Finalizados hoje" (ex.: "Recebido R$ 50,00 · dinheiro · Zé").
- Os PINs nunca saem na configuração pública (`GET /api/config` sem senha).
