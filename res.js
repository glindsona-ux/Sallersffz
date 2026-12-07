const { createContainer, isAttachment, withProperties } = require("@magicyan/discord");
const { MessageFlags, ContainerBuilder } = require("discord.js");
const { EmojisHelper, configuracao } = require("./DataBaseJson");

// ─────────────────────────────────────────────────────────────────────────────
// LOGO ORYN: DESATIVADO (injetarLogo abaixo nao insere mais nada no topo dos paineis).
// ─────────────────────────────────────────────────────────────────────────────
function getLogoOryn() {
    try {
        // 7 pecas coladas (sem espaco entre elas), na ordem 1..7
        let logo = "";
        for (let i = 1; i <= 7; i++) {
            const e = EmojisHelper.get(`oryn_wide_${i}`);
            if (!e) return "";           // se faltar alguma peca, nao mostra o logo quebrado
            logo += e;
        }
        return logo;
    } catch { return ""; }
}

// Titulos (ja normalizados: sem emoji, sem #, *, - e espacos iniciais) que contam como PAINEL.
// Para incluir/excluir algum painel, mexa so nesta lista.
const PANEL_HEADERS = [
    /^(Painel|Flux Applications)\b/i,          // -# Painel > ... | Flux Applications - Painel Principal | **Flux Applications - Formas de Pagamentos**
    /^Central de Configuracoes/i,
    /^Configurar\b/i,                           // Configurar Mercado Pago / Efi Bank / Mistic Pay / Canais / Cargos / Pagamento Manual
    /^(Bloquear Bancos|Contas Bloqueadas)/i,
    /^Monitoramento via IMAP/i,
    /- EfiBank/i,
    /^Moderacao > Punicoes por Warns/i,
    /^Gerenciar Sugestao/i,
    /^Selecione a moeda/i,                       // moedaConfig
    /^As "?posicoes"?/i,                         // PosicoesFunction
    /^Aqui, voce pode escolher o logo da sua marca/i, // QRCode
    /> (Gerenciar Cupons|Gerenciar Campos|Gerenciar Estoque)\b/i, // paineis de produto (nome dinamico)
    /> Campos >/i,
];

function normalizarTitulo(content) {
    return content
        .replace(/<a?:\w+:\d+>/g, "")
        .replace(/\p{Extended_Pictographic}/gu, "")
        .replace(/^[#*\-\s]+/, "")
        .trim();
}

function ehTituloDePainel(content) {
    if (typeof content !== "string" || !content) return false;
    const t = normalizarTitulo(content);
    return PANEL_HEADERS.some(rx => rx.test(t));
}

// Emoji customizado (<:nome:id>) NAO renderiza dentro de `codigo` no Discord: aparece o texto cru "<:negative:123...>".
// Aqui o emoji sai de dentro do codigo e o resto do texto continua em codigo:  `<:ok:1> Ativo`  ->  <:ok:1> `Ativo`
const EMOJI_CUSTOM_RE = /<a?:\w+:\d+>/g;

function corrigirEmojiEmCodigo(texto) {
    if (typeof texto !== "string" || !texto.includes("<") || !texto.includes("`")) return texto;
    // nao mexe em blocos de codigo com ``` ... ```
    return texto
        .split(/(```[\s\S]*?```)/g)
        .map((parte, i) => {
            if (i % 2 === 1) return parte;
            return parte.replace(/`([^`\n]+)`/g, (full, dentro) => {
                const emojis = dentro.match(EMOJI_CUSTOM_RE);
                if (!emojis) return full;
                const resto = dentro.replace(EMOJI_CUSTOM_RE, "").replace(/\s+/g, " ").trim();
                return resto ? `${emojis.join("")} \`${resto}\`` : emojis.join("");
            });
        })
        .join("");
}

// Aplica o mesmo padrao de emoji aos componentes V2 montados como objetos crus.
const { preencherEmojis: _fluxEmojis } = require('./Functions/EmojiAuto');
function sanitizarComponente(c) {
    if (_fluxEmojis && c && c.constructor === Object) _fluxEmojis(c);
    if (!c || typeof c !== "object") return c;
    if (c.type === 10 && typeof c.content === "string") {
        const content = corrigirEmojiEmCodigo(c.content);
        return content === c.content ? c : { ...c, content };
    }
    if (c.data && c.data.type === 10 && typeof c.data.content === "string") {
        c.data.content = corrigirEmojiEmCodigo(c.data.content);
        return c;
    }
    if (Array.isArray(c.components) && c.components.length && c.constructor === Object) {
        return { ...c, components: c.components.map(sanitizarComponente) };
    }
    return c;
}

// Sem logo e sem separador: o topo do painel fica exatamente como o titulo original.
function injetarLogo(components) {
    return components.filter(c => c !== undefined && c !== null).map(sanitizarComponente);
}


// ─────────────────────────────────────────────────────────────────────────────
// COR DOS CONTAINERS (Personalizar > Cores: Cores.Principal / Cores.Sucesso / Cores.Erro)
//   res.main  -> Cores.Principal      res.green -> Cores.Sucesso      res.red -> Cores.Erro
//   container(cor, ...) / containerEphemeral(cor, ...) -> a cor passada; sem cor (ou cinza padrao) -> Cores.Principal
//   novoContainer() -> ja nasce com Cores.Principal (quem chamar .setAccentColor(...) depois sobrescreve)
// A cor e lida a cada mensagem, entao mudar em Personalizar vale na hora, sem reiniciar o bot.
// Sem cor configurada o container continua sem faixa colorida (visual de antes).
// ─────────────────────────────────────────────────────────────────────────────
const CINZAS_PADRAO = new Set([0x2f3136, 0x2b2d31]);
const COR_POR_TIPO = { main: "Principal", green: "Sucesso", red: "Erro" };

function corParaInt(c) {
    if (typeof c === "number" && Number.isFinite(c)) return c;
    if (typeof c === "string" && /^#?[0-9a-fA-F]{6}$/.test(c.trim())) return parseInt(c.trim().replace("#", ""), 16);
    return null;
}

function corConfigurada(chave) {
    try {
        const n = corParaInt(configuracao.get(`Cores.${chave}`));
        return n === null || CINZAS_PADRAO.has(n) ? null : n;
    } catch { return null; }
}

function corDoContainer(cor, chave = "Principal") {
    const n = corParaInt(cor);
    if (n !== null && !CINZAS_PADRAO.has(n)) return n;
    return corConfigurada(chave);
}

function criarContainer(cor, components) {
    const ct = createContainer(null, injetarLogo(components));
    if (cor !== null && cor !== undefined && typeof ct.setAccentColor === "function") {
        try { ct.setAccentColor(cor); } catch {}
    }
    return ct;
}

const constants = {
    colors: {
        main: "#2f3136",
        green: "#2f3136",
        red: "#2f3136",
    }
};

const res = Object.entries(constants.colors)
    .reduce((acc, [key, color]) => ({
        ...acc, [key]: function(...components) {
            const container = criarContainer(corConfigurada(COR_POR_TIPO[key]), components);
            const files = components.filter(isAttachment);
            
            const defaults = {
                content: null,
                files,
                flags: [MessageFlags.IsComponentsV2], 
                components: [container],
                embeds: [],
            };

            const withFunc = (options) => {
                const newOptions = { ...options };
                if (newOptions.flags && Array.isArray(newOptions.flags)) {
                    newOptions.flags = Array.from(new Set([
                        MessageFlags.IsComponentsV2,
                        ...newOptions.flags
                    ]));
                }
                if (newOptions.files && Array.isArray(newOptions.files)) {
                    newOptions.files = [...files, ...newOptions.files];
                }
                if (newOptions.components && Array.isArray(newOptions.components)) {
                    newOptions.components = [container, ...newOptions.components];
                }
                
                const result = { ...defaults, ...newOptions };
                result.content = null;
                return result;
            }
            
            return withProperties(defaults, { with: withFunc });
        }
    }), {});


function container(color, ...components) {
    const containerObj = criarContainer(corDoContainer(color), components);
    const files = components.filter(isAttachment);
    
    return {
        files,
        flags: MessageFlags.IsComponentsV2,
        components: [containerObj],
        embeds: [],
    };
}


function containerEphemeral(color, ...components) {
    const containerObj = criarContainer(corDoContainer(color), components);
    const files = components.filter(isAttachment);
    
    return {
        files,
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
        components: [containerObj],
        embeds: [],
    };
}

// Container "cru" (ContainerBuilder do discord.js) para quem monta com encadeamento:
//   novoContainer().setAccentColor(cor).addTextDisplayComponents(...)
// Usado por Restart.js e ranking_compras.js.
function novoContainer() {
    const c = new ContainerBuilder();
    const principal = corConfigurada("Principal");
    if (principal !== null) c.setAccentColor(principal);
    return c;
}

module.exports = { res, container, containerEphemeral, novoContainer, getLogoOryn, ehTituloDePainel, corrigirEmojiEmCodigo };