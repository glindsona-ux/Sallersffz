# Sallers multi-servidor + licenças

Cada servidor tem seus próprios dados em `DataBaseJson/guilds/<id>/` e sua própria licença.

## Subir
1. `config.json`: `token`, `owner` (SEU id = dono do bot), `guildId` (seu servidor principal, opcional).
2. **Já tem loja rodando?** Com o bot desligado: `node Scripts/migrar_para_multi.js <ID_DO_SEU_SERVIDOR>` (copia, não apaga) e ponha o mesmo ID em `guildId`.
3. `npm install` e inicie.

## Vender
- `/gerarkey plano:SEMANAL quantidade:3` (ou pelo painel > 🔑 Keys) gera keys `SLR-XXXX-...`.
- O cliente adiciona o bot, o admin usa `/ativar key:...`, depois `/panel`.
- `/testar` (admin do servidor) inicia o teste grátis, uma vez por servidor (dias e liga/desliga no painel > 🎁 Teste grátis).
- Ao entrar num servidor o bot explica como ativar; N dias antes de vencer (padrão 3, configurável no painel) ele avisa o dono do servidor por DM.
- `/licenca` mostra o status. `/licencas listar | conceder | revogar` (dono do bot).
- Renovar = ativar outra key (os dias somam). Sem licença/vencida: bot ignora o servidor e responde com aviso (só `/ativar` e `/licenca` funcionam).

## Painel do dono (V2) — configura tudo sem mexer em arquivo
`/painel_dono` (só você, resposta privada, fecha sozinho em 14 min). Tudo que você muda vale **na hora**, sem reiniciar:

| Tela | O que configura |
|---|---|
| 🏠 Início | Resumo: servidores, ativos, vencendo, receita 24h/7d/30d/total, keys livres |
| 📦 Planos e preços | Criar/editar/excluir planos (nome, dias, preço, descrição) e escolher quais aparecem no `/comprar`. Já vem o **SEMANAL de 7 dias (R$ 9,90)** |
| 🎁 Teste grátis | Liga/desliga e quantos dias (menu 1–30 ou valor livre até 365) |
| 🎨 Aparência | Cor (12 presets ou #hex), título, rodapé, banner e miniatura — valem no painel e nas mensagens que o cliente vê |
| 💳 Pagamento | Token do Mercado Pago (com botão **Testar token**), liga/desliga venda automática, validade do Pix, DM a cada venda |
| 👥 Clientes | Lista com filtros (ativos, vencendo, expirados, em teste, sem licença, revogados) e busca; por cliente: vender/liberar plano (registrando a receita), somar/tirar dias, definir vencimento, nota, revogar/restaurar, excluir registro |
| 💰 Vendas | Receita por período e por plano, ticket médio, lista paginada, **venda manual** (Pix fora do bot) |
| 🔑 Keys | Gerar por plano ou com dias personalizados, ver as livres, apagar |
| ⚙️ Sistema | Licença obrigatória (liga/desliga), dias de aviso de vencimento, convite de suporte, servidores livres |

Ações perigosas (excluir plano, revogar, excluir registro, remover token, desligar licença obrigatória) pedem confirmação.

**Onde fica salvo:** `DataBaseJson/licencas.json` (chave `settings`). O que você não configurar no painel continua vindo do `config.json` (valor inicial) e, depois, do padrão. A variável de ambiente `MP_ACCESS_TOKEN_LICENCAS` tem prioridade sobre o token do painel.

## Venda automática (Pix / Mercado Pago)
1. No painel: **💳 Pagamento > Definir token** (Access Token de produção da SUA conta Mercado Pago) e **🔎 Testar token**. Em **📦 Planos e preços**, marque os planos que quer vender (precisam de preço). Melhor ainda: deixe o token fora do painel e use a variável de ambiente `MP_ACCESS_TOKEN_LICENCAS` na hospedagem.
2. O cliente usa `/comprar`, escolhe o plano no menu (sempre reflete o painel), paga o Pix e a licença é ativada sozinha (confere em até ~20s; botão "Já paguei" confere na hora). Você recebe DM de cada venda (dá para desligar).
3. Segurança: só libera se a referência e o valor do pagamento baterem; entrega uma única vez mesmo com consultas simultâneas; o pedido guarda os dias comprados, então mudar/apagar o plano depois do Pix não prejudica quem já pagou; estorno/chargeback em até 7 dias revoga a licença e avisa você.
4. As cobranças ficam em `DataBaseJson/licencas.json` (`pedidos`). O token da loja de cada cliente (`pagamentos.MpAPI`) é outro e não é usado aqui.

## config.json
- Valores **iniciais** (o painel tem prioridade quando você muda algo lá): `licencaObrigatoria`, `guildsLivres`, `planos` (nome → dias), `licencaPagamento.precos`, `diasTesteGratis`, `conviteSuporte`. `multiServidor: false` volta ao modo loja única (sai de outros servidores) e só se muda aqui.
- `conviteSuporte`: link `https://discord.gg/...` mostrado nos erros e botões de suporte para o cliente. Vazio = sem link (a mensagem vira "Fale com a equipe do servidor." e o botão some).

## Como funciona
`Lib/Tenant.js` roda cada evento do Discord no contexto do servidor; os bancos (`DataBaseJson/index.js`) escolhem o arquivo por esse contexto. Código fora de evento (timers, cron) usa `Tenant.run(guildId, fn)` ou `Tenant.paraCadaServidor(client, fn)`. Código com `fs` direto usa `Tenant.caminho('arquivo.json')`.
Teste: `TENANT_STRICT=1 node index.js` lança erro se algum banco for lido sem servidor no contexto. Testes: `node --test tests/tenant.test.js`.

## Verificação / OAuth por servidor
Cada servidor tem a **sua** verificação: `configauth02api.json` (bot Auth02: `bot_id`, cargo, webhook), `configauth.json` (OAuth legado) e `users.json` (membros verificados) ficam em `DataBaseJson/guilds/<id>/`. "Recuperar Membros", "Criar GIF de membro", "Enviar Verificação" e o cargo de verificado só enxergam os dados do servidor onde o botão foi clicado.
- **Uma aplicação OAuth = um servidor.** O vínculo fica em `DataBaseJson/oauth_apps.json` (reconstruído sozinho a cada boot a partir das pastas). Se outro servidor tentar usar o mesmo bot Auth02 / `clientid`, o bot recusa e não grava nada. Cada cliente precisa criar a própria aplicação no Developer Portal.
- **Rotas web** (`/auth02/verify`, `/auth/login?app=<id>` (legado, 410)): descobrem o servidor pelo `state` (id da aplicação), conferem a licença desse servidor e rodam no contexto dele. `state` desconhecido = 404; servidor sem licença = 403.
- **Servidor principal ainda não migrado:** enquanto não existir `guilds/<id>/configauth*.json`, o servidor do `guildId` continua lendo o arquivo antigo (`DataBaseJson/configauth*.json`); o primeiro salvamento já grava na pasta dele. O `migrar_para_multi.js` agora também copia o `configauth.json`.
- O arquivo de hospedagem (`squarecloud.app` / `SUBDOMAIN`) é do bot inteiro: só o dono do bot (`owner`) consegue alterá-lo pelo painel.
- Testes: `node --test tests/auth-servidor.test.js`.

## Limitações conhecidas
- **Dashboard externa (Auth02):** quem recebe o retorno do OAuth em produção é a Dashboard, não este bot. O bot já manda `guild_id` no `configurar-geral`, mas **confirme com a Dashboard** que ela guarda uma aplicação Auth02 por servidor e não uma só por bot. Se ela guardar uma só por bot, o servidor B sobrescreveria o A lá.
- O fluxo OAuth legado foi aposentado: `/auth/login` agora responde 410 com uma mensagem clara (antes mandava o membro ao Discord e caía num 404 em `/auth/callback`, rota que não existe neste pacote). A verificação de verdade passa pelo Auth02/Dashboard (`/auth02/verify`).
- Dashboard remota e Oryn Wallet só funcionam para o servidor do `guildId`. Isso agora é garantido por uma trava única (`Tenant.integracaoLiberada()`): venda/alerta da Dashboard de outro servidor é descartado, e a Oryn Wallet (cobrança Pix, botão e painel) fica indisponível fora do servidor principal. Sem `guildId` no config, nenhum servidor usa essas integrações. Teste: `node --test tests/integracoes.test.js`.
- O dono do bot é adicionado às permissões de todos os servidores.
- `PERFIL_DISCORD.txt` (texto de divulgação, não é lido pelo bot) ainda traz o convite antigo `discord.gg/fluxpps`: troque pelo seu. O código não cita mais.
- O botão "Dashboard" do aviso de reinício agora usa o domínio do `link.json` (o mesmo do Auth02); sem domínio configurado, o botão some.
- Nada disso foi testado com Discord de verdade: faça um teste com 2 servidores antes de vender.
