// Diagnostico antecipado: captura falhas durante os requires iniciais, antes de carregar o bot.
console.log("[Startup] Iniciando Flux Applications...");
process.on("uncaughtException", (err) => {
    console.error("[Startup][uncaughtException] Falha fatal:", err && err.stack ? err.stack : err);
    process.exit(1);
});
process.on("unhandledRejection", (reason) => {
    if (reason && reason.code && [10062, 40060, 50001, 10008].includes(reason.code)) return;
    console.error("[Startup][unhandledRejection] Rejeicao nao tratada:", reason && reason.stack ? reason.stack : reason);
});

const { EmojisHelper: Emojis } = require("./DataBaseJson");
const { eAuto } = require("./Functions/EmojiAuto");
const { GatewayIntentBits, IntentsBitField, Client, Collection, ChannelType, EmbedBuilder, Partials, Events } = require("discord.js");
const { GarantirIntents } = require("./Functions/StartIntents");
const { UploadEmojis } = require('./FunctionEmojis/EmojisFunction.js');
const { carregarCache } = require('./Handler/EmojiFunctions');
const express = require("express");
const { agendarRepostagem } = require('./Functions/repostagem');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const criarCanais = require('./Functions/CriarCanais.js');
const { startImapMonitor } = require('./Functions/ImapMonitor');

// Higieniza emojis invalidos em todas as respostas (evita o painel inteiro falhar com COMPONENT_INVALID_EMOJI)
try { require('./Lib/EmojiGuard').instalar(); } catch (e) { console.error('[EmojiGuard] Nao instalou:', e.message); }

const app = express();
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildInvites,      // Invite Tracker: eventos de convite criado/apagado
        GatewayIntentBits.GuildModeration,   // auditoria em tempo real (Anti-Nuke) e eventos de ban
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.DirectMessages,
    ],
    partials: [
        Partials.Channel,
        Partials.Message,
        Partials.User,
        Partials.GuildMember,
    ],
    
    sweepers: {
        messages: {
            interval: 300, 
            lifetime: 600, 
        },
        users: {
            interval: 3600, 
            filter: () => user => user.bot && user.id !== client.user?.id,
        },
    },
});

client.setMaxListeners(100);

// MULTI-SERVIDOR: cada evento roda no contexto do seu servidor (bancos separados + licenca). Ver Lib/Tenant.js
const Tenant = require('./Lib/Tenant');
Tenant.install(client);

// Envia erros/avisos estranhos para o webhook de logs (ver Functions/ErrorWebhook.js)
require('./Functions/ErrorWebhook').instalar(client);

// Silenciar DiscordAPIError 10062 (Unknown interaction) e 40060 (already acked) globalmente
const estatisticasStormInstance = require("./Functions/VariaveisEstatisticas");
const EstatisticasStorm = new estatisticasStormInstance();
module.exports = { EstatisticasStorm }

function getSaudacao() {
    const brazilTime = new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" });
    const hora = new Date(brazilTime).getHours();

    if (hora < 12) {
        return "Bom dia";
    } else if (hora < 18) {
        return "Boa tarde";
    } else {
        return "Boa noite";
    }
}

const config = require("./config.json");
const events = require("./Handler/events");
const slash = require("./Handler/slash");

client.slashCommands = new Collection();

slash.run(client);
events.run(client);

// O bot Flux pode ser adicionado a varios servidores; o perfil global ja e configurado no ready.

const login = require("./routes/login");
app.use("/", login);

const callback = require("./routes/callback");
app.use("/", callback);

const PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
app.listen(PORT, "0.0.0.0", () => {
    console.log(`Servidor online na porta ${PORT}`);
});

client.on("ready", async () => {
    console.log("Bot online!");
    try { await require("./Functions/PerfilBot").iniciarPerfilFlux(client); } catch (e) { console.warn("[Flux] Perfil:", e.message); }

    // Oryn Wallet: garante (idempotente) a Wallet deste bot na Dashboard. Nunca derruba o boot.
    try { require("./Lib/OrynWallet").initWallet(client).catch(() => {}); } catch (e) {}

    // Dashboard remota: sincroniza os módulos de configuração com a Dashboard (só conexões de saída, sem abrir porta).
    // Nunca derruba o boot: se faltar link.json/api_key.json, apenas fica desligada.
    // MULTI-SERVIDOR: a Dashboard remota e uma integracao de UMA conta/loja. Ela roda no contexto do "guildId" (servidor principal)
    // do config.json; sem "guildId" ela fica desligada.
    try {
        if (config.guildId && String(config.guildId).trim()) Tenant.run(String(config.guildId).trim(), () => require("./Lib/DashboardRemote").start(client));
    } catch (e) { console.error("[Dashboard] sincronização não iniciou:", e.message); }

    try { require('./Lib/LicencaPagamento').iniciar(client); } catch (e) { console.error('[LicencaPagamento] nao iniciou:', e.message); }

    // MULTI-SERVIDOR: reconstroi o registro "aplicacao OAuth -> servidor" (usado pelas rotas web de verificacao).
    try {
        const r = require("./Lib/AuthServidor").reconstruirRegistro();
        console.log(`\x1b[36m[Auth]\x1b[35m ${r.apps} aplicacao(oes) OAuth em ${r.servidores} servidor(es).`);
        for (const c of r.conflitos) console.warn(`[Auth] A aplicacao ${c.app} esta em 2 servidores (${c.mantido} e ${c.ignorado}); vale so o primeiro.`);
    } catch (e) { console.error("[Auth] registro OAuth nao reconstruido:", e.message); }

    // MULTI-SERVIDOR: prepara cada servidor ja presente (pasta de dados + permissoes do dono do servidor e do dono do bot).
    try {
        for (const g of client.guilds.cache.values()) Tenant.prepararServidor(g);
        console.log(`\x1b[36m[Tenant]\x1b[35m ${client.guilds.cache.size} servidor(es) preparado(s).`);
        agendarRepostagem(client); // 1 cron por servidor (so dos que ligaram a repostagem)
    } catch (error) {
        console.error('\x1b[31m[Tenant]\x1b[0m Erro ao preparar servidores:', error);
    }

    // Status: controlado por Functions/PerfilBot.js (iniciado no evento ready de Eventos/teste/FunctionReady.js).

    
    await UploadEmojis(client)
        .then(() => console.log('\x1b[36m[Emojis]\x1b[35m Todos os emojis foram carregados com sucesso.'))
        .catch(err => console.error('\x1b[31m[Emojis]\x1b[0m Erro ao carregar os emojis:', err));
    // Lista de emojis que o bot realmente pode usar (o EmojiGuard remove os demais antes de enviar ao Discord)
    try {
        const EG = require('./Lib/EmojiGuard');
        await EG.registrarIds(client);
        setInterval(() => EG.registrarIds(client).catch(() => {}), 10 * 60 * 1000).unref();
    } catch (e) { console.error('[EmojiGuard] Falha ao registrar emojis:', e.message); }
        console.log(`\x1b[36m[Log Principal]\x1b[35m ${client.user.tag} Iniciado Atualmente em ${client.guilds.cache.size} servidores, ${client.channels.cache.size} canais e ${client.guilds.cache.reduce((a, b) => a + b.memberCount, 0)} usuarios`);

    
    carregarCache();

    // Iniciar monitoramento IMAP para aprovacao automatica de PIX
    try { startImapMonitor(client); } catch (e) { console.error('[IMAP Monitor] Erro ao iniciar:', e.message); }  // roda 1 ciclo por servidor (ver ImapMonitor.js)


    // Recarregar punicoes temporarias pendentes (tempban/mute)
    try {
        const { loadAndSchedule } = require('./Functions/PunishmentScheduler');
        await Tenant.paraCadaServidor(client, () => loadAndSchedule(client));
    } catch (e) { console.error('[PunishmentScheduler] Erro ao carregar:', e.message); }
});

client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;

    
    try {
        const { ProcessarSugestao } = require("./Functions/SistemaSugestoes.js");
        await ProcessarSugestao(message, client);
    } catch (e) {}

    // Responde somente quando o usuario menciona diretamente este bot.
    // @everyone e @here nunca devem disparar esta resposta.
    const mencionouBot = message.mentions.users.has(client.user.id);
    if (mencionouBot && !message.mentions.everyone && !/@everyone|@here/i.test(message.content)) {
        const botaoSup = require("./Lib/Suporte").botaoSuporte(ButtonBuilder, { label: "Entrar no servidor de suporte", emoji: eAuto("suporte") });
        const row = botaoSup ? new ActionRowBuilder().addComponents(botaoSup) : null;

        const reply = await message.reply({
            content: `🤖 | **Flux Applications**\nPrecisa de ajuda ou quer conhecer nossos sistemas? Entre no nosso servidor oficial de suporte pelo botao abaixo.`,
            components: row ? [row] : [],
            allowedMentions: { repliedUser: false, parse: [] }
        });

        setTimeout(() => reply.delete().catch(() => {}), 15_000);
    }
});
client.on("interactionCreate", async (interaction) => {
    if (!interaction.isButton()) return;

    
    if (interaction.customId === "criarcanaisfds") {
        const embed = new EmbedBuilder()
            .setAuthor({ name: `Flux Applications - Auto Config`, iconURL: "https://i.ibb.co/J3rR09C/Gif-Bot-Cyans.gif" })
            .setDescription(`-# Ola Senhor(a) ${interaction.user}, este comando ira criar uma categoria no fundo do seu servidor e ira criar os canais e auto configurar automaticamente. Deseja continuar com a acao?`)
            .setColor("#2F3136");

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setEmoji(eAuto("_confirm_emoji"))
                .setCustomId("confirmarCriacao")
                .setLabel("Confirmar")
                .setStyle(3),
            new ButtonBuilder().setEmoji(eAuto("erro"))
                .setCustomId("cancelarCriacao")
                .setLabel("Cancelar")
                .setStyle(ButtonStyle.Danger)
        );

        return interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
    }

    
    if (interaction.customId === "confirmarCriacao") {
        criarCanais.criarCanais(interaction);
    }

    
    if (interaction.customId === "cancelarCriacao") {
        return interaction.update({ content: `${Emojis.get('negative') || ''} Criacao de canais cancelada!`, embeds: [], components: [] });
    }
});


const discordToken = process.env.DISCORD_TOKEN || config.token;
if (!discordToken || !String(discordToken).trim()) {
    console.error('[Config] Token ausente. Configure "token" em config.json ou a variavel de ambiente DISCORD_TOKEN na Shard Cloud.');
    process.exit(1);
}

{
    const mb = (n) => Math.round(n / 1048576);
    let limiteMb = 256;
    try {
        const raw = require('fs').readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
        if (raw !== 'max' && Number(raw) > 0) limiteMb = mb(Number(raw));
    } catch {}
    console.log(`[Startup] Node ${process.version} | RAM em uso: ${mb(process.memoryUsage().rss)}MB de ~${limiteMb}MB`);

    // Aviso antes de a hospedagem derrubar o bot por falta de memoria (queda "silenciosa").
    const avisoMemoria = setInterval(() => {
        const usado = mb(process.memoryUsage().rss);
        if (usado >= limiteMb * 0.85) console.warn(`[Memoria] ATENCAO: ${usado}MB de ~${limiteMb}MB em uso. Risco de queda por falta de RAM.`);
    }, 30 * 1000);
    avisoMemoria.unref();
}

console.log('[Startup] Arquivos carregados. Tentando conectar ao Discord...');

const DICAS_LOGIN = {
    TokenInvalid: 'O token e invalido. Gere um novo em discord.com/developers > Bot > Reset Token e atualize o token.',
    TOKEN_INVALID: 'O token e invalido. Gere um novo em discord.com/developers > Bot > Reset Token e atualize o token.',
    DisallowedIntents: 'Faltam intents privilegiadas. Em discord.com/developers > Bot > Privileged Gateway Intents, ative: Server Members Intent e Message Content Intent.',
    DISALLOWED_INTENTS: 'Faltam intents privilegiadas. Em discord.com/developers > Bot > Privileged Gateway Intents, ative: Server Members Intent e Message Content Intent.',
};

(async () => {
    // 1) Confere (e tenta ligar sozinho) as intents privilegiadas ANTES de conectar.
    //    Antes o bot conectava direto e, se elas estivessem desligadas, o Discord recusava e o processo caia em ~2s.
    let st = await GarantirIntents(discordToken);
    if (!st.conhecido) {
        // Falha de rede/consulta: tenta mais 2 vezes antes de seguir sem a confirmacao.
        for (let i = 0; i < 2 && !st.conhecido; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            st = await GarantirIntents(discordToken);
        }
    }
    if (st.tentouLigar) {
        if (st.members && st.messageContent) console.log('[Intents] Estavam desligadas e foram ativadas automaticamente.');
        else console.warn(`[Intents] Tentei ativar automaticamente e nao consegui: ${st.erro || 'motivo desconhecido'}.`);
    }

    // 2) Se continuam desligadas, o bot sobe em modo reduzido (sem as privilegiadas) em vez de cair.
    if (st.conhecido && (!st.members || !st.messageContent)) {
        console.warn('[Intents] ATENCAO: Server Members e/ou Message Content estao DESLIGADAS no Developer Portal.');
        console.warn('[Intents] O bot vai ligar em modo reduzido (sem comandos por prefixo e sem eventos de membros). ' + DICAS_LOGIN.DisallowedIntents);
        client.options.intents = new IntentsBitField([
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.GuildInvites,
            GatewayIntentBits.GuildModeration,
            GatewayIntentBits.GuildVoiceStates,
            GatewayIntentBits.DirectMessages,
        ]);
    }

    // 3) Login.
    try {
        await client.login(discordToken);
    } catch (err) {
        const codigo = err && (err.code || err.name);
        console.error('[Discord Login] Nao foi possivel conectar o bot:', err && err.stack ? err.stack : err);
        if (DICAS_LOGIN[codigo]) console.error('[Discord Login] COMO RESOLVER:', DICAS_LOGIN[codigo]);
        process.exit(1);
    }
})();
