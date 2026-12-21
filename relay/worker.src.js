// ===== Worker: relay do site + alertas no Telegram =====
// (o arquivo publicado, relay/cloudflare-worker.js, é gerado por scripts/build-worker.mjs:
//  js/core.js + este arquivo num arquivo só, para colar no painel da Cloudflare)
//
// 1) RELAY: GET /data/..., /gamma/..., /clob/... repassam a API pública do Polymarket com CORS.
// 2) ALERTAS (Cron Trigger "* * * * *"), a cada minuto, nesta ordem:
//    - entradas AO VIVO novas dos traders de data/traders_live.json (+ alerta SAIR de quem vende)
//    (futebol Under e basquete seguir RETIRADOS em 24/10/2026: sinais reais −11,8% e −9,1%; voltam pelo git)
//    - PRÉ-JOGO: os traders de data/traders.json, metade por minuto (+ alerta SAIR)
//    Plano pago (Workers Paid, desde 18/10/2026). Com PLANO=gratis volta ao rodízio de um trader de
//    pré-jogo por minuto e ao limite de 50 consultas. O contador corta o trabalho antes do limite.
//    Cada sinal vai uma vez só para o Telegram (memória no KV "ENVIADOS").
// 3) GET /teste       -> manda uma mensagem de teste no Telegram
//    GET /verificar   -> roda a verificação agora e devolve o resumo em JSON (?pre=NOME: só esse trader)
//    GET /status      -> últimas execuções do agendamento (para ver se algum minuto foi pulado)
//    GET /registro    -> todos os sinais enviados (últimos 90 dias) com o resultado, para o placar
//    GET /teste-saida -> mostra (sem enviar) como fica o alerta SAIR
//
// KV "ENVIADOS":
//   r:          registro dos sinais (90 dias; dados nos metadados, uma listagem traz tudo). A cada
//               10 min o Worker confere o resultado de até 8 sinais cujo jogo já acabou.
//   v: / p:     sinal ao vivo / pré-jogo já enviado
//   s: / x:     sinal lembrado para o alerta SAIR / saída já avisada
//   us: / bk20: / bk30: / bks:  das estratégias retiradas (futebol Under, basquete seguir): expiram sozinhas
//   status:     log das execuções
//   edgely:pedido  hora do último pedido de "Buscar projeções" (props.html; /edgely-atualizar, /edgely-pedido)
//
// Configuração no painel (Settings → Variables and Secrets):
//   TELEGRAM_TOKEN   (secret)  token do bot, do @BotFather
//   TELEGRAM_CHAT_ID (secret)  seu chat id
//   BANCA, PCT       (opcional) para sugerir o valor da aposta (ex.: 1000 e 1.5)
//   SITE_URL         (opcional) padrão https://maxmox.github.io/Trader_Poly
//   GH_TOKEN         (secret, opcional) dispara a publicação do site a cada 10 min (ver dispararPublicacao)
//   PLANO=gratis     (opcional) plano grátis
//   PROPLINE_KEY     (secret) chave do PropLine para /pl/vivo e /pl/escalacao (30/11/2026; ver o bloco PropLine)
//   PL_TETO          (opcional) máximo de consultas do Worker ao PropLine por dia UTC (padrão 6000)
//   PL_ACESSO        (secret, opcional) token do login do site (node scripts/acesso.mjs token): com ele, /pl/* só
//                    responde a quem entrou no site (?acesso= ou cabeçalho X-Acesso, mandado por js/mercado.js)
// KV: crie um namespace e ligue com o nome ENVIADOS (Settings → Bindings → KV).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Acesso",
};
const SITE_PADRAO = "https://maxmox.github.io/Trader_Poly";

let listas = null, listasEm = 0;
async function carregarListas(env) {
  if (listas && Date.now() - listasEm < 5 * 60_000) return listas;
  const base = (env.SITE_URL || SITE_PADRAO).replace(/\/$/, "");
  const get = async (p) => (await fetch(`${base}/${p}?t=${Date.now()}`, { cf: { cacheTtl: 0 } })).json();
  const [pre, vivo, prefixos, indices] = await Promise.all([get("data/traders.json"), get("data/traders_live.json"), get("data/prefixos.json"),
    get("data/indices.json").catch(() => null)]);
  listas = { pre: pre.traders, vivo: vivo.traders, prefixos, indices };
  listasEm = Date.now();
  return listas;
}

const memoria = new Map(); // fallback quando não há KV (dura enquanto a instância vive)
async function jaEnviado(env, chave) {
  if (env.ENVIADOS) return (await env.ENVIADOS.get(chave)) !== null;
  return memoria.has(chave);
}
async function marcar(env, chave, ttlSeg) {
  if (env.ENVIADOS) await env.ENVIADOS.put(chave, "1", { expirationTtl: Math.max(60, ttlSeg) });
  else memoria.set(chave, Date.now());
}

async function telegram(env, texto) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return { ok: false, erro: "TELEGRAM_TOKEN / TELEGRAM_CHAT_ID não configurados" };
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: texto, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const j = await r.json().catch(() => ({}));
  return j.ok ? { ok: true } : { ok: false, erro: j.description || `HTTP ${r.status}` };
}

const h = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const usd = (v) => "$" + Math.round(v).toLocaleString("pt-BR");
const horaBR = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dataBR = (ms) => new Date(ms).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function aposta(env, teto) {
  const banca = parseFloat(env.BANCA || "0"), pct = parseFloat(env.PCT || "0");
  if (!banca || !pct) return "";
  const v = (banca * pct) / 100;
  return `\nAposta: <b>${usd(v)}</b> → retorno <b>${usd(v / custoCopia(teto))}</b> se ganhar (com a taxa)`;
}

function linhaNota(n) {
  if (!n) return "";
  const ic = { forte: "🟢", boa: "🔵", neutra: "⚪", fraca: "🔴" }[n.rotulo];
  return `\n${ic} Nota <b>${n.nota}</b> (${n.rotulo}) · trader ${n.trader} · mercado ${n.mercado} · odd/tempo ${n.odd}`;
}

// o quanto ele apostou pesa tanto quanto a odd: $1 de um profissional é só marcação
function linhaTamanho(x) {
  const tm = x.tamanho;
  if (!tm) return x.valorDele ? `\n💵 Ele apostou <b>${usd(x.valorDele)}</b>` : "";
  const ic = { grande: "💰", normal: "💵", pequena: "⚠️", simbolica: "⛔", "sem-ref": "💵" }[tm.classe];
  return `\n${ic} Ele apostou <b>${h(tm.texto)}</b> · ${h(tm.rotulo)}`;
}

// trader que vende antes do fim: avisa no sinal de entrada como ele costuma sair (seguraMelhor: core.js)
function linhaSaida(t, x) {
  const sd = t.saida;
  if (!sd) return "";
  const alvo = sd.lucro_c ? Math.min(0.99, x.precoDele + sd.lucro_c / 100) : null;
  return `\n🚪 Ele vende antes do fim em ${sd.pct_sai}% das apostas${sd.min_med ? ` (em ~${sd.min_med} min)` : ""}.`
    + (alvo ? ` Realiza lucro perto de odd ${odd(alvo)}.` : "")
    + (seguraMelhor(sd) ? " Segurar até o fim rendeu mais; o alerta SAIR é informativo." : " <b>Fique atento ao alerta SAIR.</b>");
}

function msgVivo(env, t, s) {
  const fim = s.entrouEm + t.janelaSeg * 1000;
  return `${t.nivel === "teste" ? "🧪 <b>TESTE</b> (não é recomendação) · " : ""}🔴 <b>AO VIVO · ${h(t.nome)}</b> (${h(rotuloEsporte(s.esporte))}${s.tipo ? " · " + h(rotuloTipo(s.tipo)) : ""})${t.nivel === "observar" ? " · em observação" : ""}
${h(s.tituloEvento)}${s.placar ? ` · ${h(s.placar)}` : ""}
Entrar: <b>${h(s.aposta || s.lado)}</b>${s.pergunta && s.pergunta !== s.tituloEvento ? `
Mercado: ${h(s.pergunta)} · lado ${h(s.lado)}` : ""}
Odd dele ${odd(s.precoDele)} · agora ${odd(s.ask)} · <b>mínima ${odd(s.teto)}</b>${linhaTamanho(s)}${linhaNota(s.nota)}${linhaSaida(t, s)}${t.nivel === "teste" ? `
Veredito: <b>${s.status === "COPIAR" ? "copiar" : "não copiar"}</b> — ${h(s.motivos.join("; "))}` : ""}
⏱ Vale até <b>${horaBR(fim)}</b> (janela de ${Math.round(t.janelaSeg / 60)} min)
Entrou às ${horaBR(s.entrouEm)} · detectado às ${horaBR(Date.now())}${aposta(env, s.teto)}
No Polymarket: ordem limitada a ${cents(s.teto)} · ${t.saida && !seguraMelhor(t.saida) ? "saia junto com ele" : "segure até o fim"}
${linkMercado(s)}`;
}

function msgPre(env, t, p) {
  return `${t.nivel === "teste" ? "🧪 <b>TESTE</b> (não é recomendação) · " : ""}🟢 <b>PRÉ-JOGO · ${h(t.nome)}</b> (${h(rotuloEsporte(p.esporte))}${p.tipo ? " · " + h(rotuloTipo(p.tipo)) : ""})${t.nivel === "observar" ? " · em observação" : ""}
${h(p.tituloEvento)} · começa ${p.inicio ? dataBR(p.inicio) : "?"}
Entrar: <b>${h(p.aposta || p.lado)}</b>${p.pergunta && p.pergunta !== p.tituloEvento ? `
Mercado: ${h(p.pergunta)} · lado ${h(p.lado)}` : ""}
Odd dele ${odd(p.precoDele)} · agora ${odd(p.ask)} · <b>mínima ${odd(p.teto)}</b>${linhaTamanho(p)}${linhaNota(p.nota)}${linhaSaida(t, p)}${t.props ? `
⚠️ Prop de jogador: mercado raso. Ordem limitada (sem taxa) e no máximo <b>${usd(t.props.max_usd)}</b>. Livre até o teto agora: ${usd(p.liquidez || 0)}` : ""}${aposta(env, p.teto)}
Detectado às ${horaBR(Date.now())}${p.entrouEm ? ` · ele entrou às ${horaBR(p.entrouEm)}` : ""}
No Polymarket: ordem limitada a ${cents(p.teto)} · ${t.saida && !seguraMelhor(t.saida) ? "saia junto com ele" : "segure até o fim"}
${linkMercado(p)}`;
}

// ---------- registro dos sinais enviados ----------
const corta = (v, n) => String(v ?? "").slice(0, n);
async function registrarSinal(env, t, x, tipo) {
  if (!env.ENVIADOS || t.nivel === "teste") return;
  const md = {
    w: t.carteira, n: corta(t.nome, 30), m: tipo, e: corta(x.tituloEvento, 70), l: corta(x.aposta || x.lado, 60), s: corta(x.slug, 90),
    ev: corta(x.eventSlug, 90), oi: x.oi, p: +x.precoDele.toFixed(4), a: x.ask == null ? null : +x.ask.toFixed(4), mi: +x.teto.toFixed(4),
    nt: x.nota?.nota ?? null, rt: x.nota?.rotulo ?? null, sp: corta(x.esporte, 20), tp: corta(x.tipo, 20),
    u: x.valorDele == null ? null : Math.round(x.valorDele), tc: x.tamanho?.classe ?? null,
    t: x.entrouEm || Date.now(), i: x.inicio || null, env: Date.now(), r: null,
  };
  const chave = `r:${Date.now()}:${corta(x.asset, 12)}`;
  await env.ENVIADOS.put(chave, "", { metadata: md, expirationTtl: 90 * 86400 });
  cacheRegistro = null; // a próxima leitura busca de novo
  return chave;
}

// ---------- saída: o trader vendeu um lado que virou sinal ----------
// Ao enviar um sinal, guarda "s:<ativo>" (3 dias). Quando ele vende esse lado, manda "SAIR"
// uma vez por venda e anota a saída no registro (o placar passa a contar o ROI com a saída).
async function lembrarSinal(env, t, x, chaveRegistro) {
  if (!env.ENVIADOS) return;
  await env.ENVIADOS.put(`s:${x.asset}`, chaveRegistro || "", {
    metadata: { n: corta(t.nome, 30), l: corta(x.aposta || x.lado, 60), p: +x.precoDele.toFixed(4), e: corta(x.tituloEvento, 70) },
    expirationTtl: 3 * 86400,
  });
}

function msgSaida(t, v, s) {
  const dif = v.preco - s.p;
  const pct = v.frac == null ? "parte" : v.frac >= 0.95 ? "tudo" : `~${Math.round(100 * v.frac)}%`;
  return `🚪 <b>SAIR · ${h(t.nome)}</b>
${h(s.e)}
Ele vendeu <b>${pct}</b> de: <b>${h(s.l)}</b>
Odd de entrada ${odd(s.p)} → saiu a ${odd(v.preco)} (${dif >= 0 ? "+" : "−"}${Math.abs(Math.round(100 * dif))}¢, ${dif >= 0 ? "lucro" : "perda"}) às ${horaBR(v.t * 1000)}
Faça o mesmo: venda <b>${pct === "tudo" ? "toda a sua posição" : pct + " da sua posição"}</b> · ordem limitada a ~${cents(Math.max(0.01, v.preco - 0.01))}
${linkMercado(v)}`;
}

async function avisarSaidas(env, t, vendas, resumo) {
  if (!env.ENVIADOS || !vendas?.length) return;
  for (const v of vendas) {
    const s = await env.ENVIADOS.getWithMetadata(`s:${v.asset}`);
    if (s.value === null || !s.metadata) continue; // esse lado nunca virou sinal
    const chave = `x:${v.asset}:${v.t}`;
    if (await jaEnviado(env, chave)) continue;
    const r = await telegram(env, msgSaida(t, v, s.metadata));
    if (!r.ok) { resumo.erros.push(`telegram: ${r.erro}`); continue; }
    resumo.saidas = (resumo.saidas || 0) + 1;
    await marcar(env, chave, 3 * 86400);
    if (s.value) { // anota no registro: [preço, fração] de cada saída
      const reg = await env.ENVIADOS.getWithMetadata(s.value);
      if (reg.metadata) {
        const sx = [...(reg.metadata.sx || []), [+v.preco.toFixed(4), v.frac == null ? 1 : +v.frac.toFixed(3)]].slice(-4);
        await env.ENVIADOS.put(s.value, "", { metadata: { ...reg.metadata, sx }, expirationTtl: 90 * 86400 });
        cacheRegistro = null;
      }
    }
  }
}

let cacheRegistro = null, cacheRegistroEm = 0;
async function listarRegistro(env, fresco = false) {
  if (!env.ENVIADOS) return [];
  if (!fresco && cacheRegistro && Date.now() - cacheRegistroEm < 120_000) return cacheRegistro;
  const out = [];
  let cursor;
  do {
    const r = await env.ENVIADOS.list({ prefix: "r:", cursor });
    for (const k of r.keys) out.push({ chave: k.name, ...(k.metadata || {}) });
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  cacheRegistro = out; cacheRegistroEm = Date.now();
  return out;
}

// confere o resultado dos sinais cujo jogo já deve ter acabado
async function resolverRegistro(env, api) {
  const agora = Date.now();
  const pend = (await listarRegistro(env, true))
    .filter((x) => x.r == null && (x.i ? agora > x.i + 2 * 3600e3 : agora > x.env + 6 * 3600e3))
    .slice(0, 8);
  let resolvidos = 0;
  for (const x of pend) {
    const ev = (await api.get("gamma", `/events?slug=${encodeURIComponent(x.ev)}`).catch(() => null))?.[0];
    const r = resultadoMercado(ev, x.s, x.oi);
    if (r == null) continue;
    const { chave, ...md } = x;
    await env.ENVIADOS.put(chave, "", { metadata: { ...md, r }, expirationTtl: 90 * 86400 });
    resolvidos++;
  }
  if (resolvidos) cacheRegistro = null;
  return resolvidos;
}

const execucoes = []; // log em memória; vai para o KV a cada 5 min (limite grátis: 1.000 gravações/dia)
async function registrar(env, item, persistir) {
  execucoes.unshift(item);
  execucoes.length = Math.min(execucoes.length, 60);
  if (!persistir || !env.ENVIADOS) return;
  const antigo = JSON.parse((await env.ENVIADOS.get("status")) || "[]");
  const todos = [...execucoes, ...antigo].filter((x, i, a) => a.findIndex((y) => y.inicio === x.inicio) === i)
    .sort((a, b) => b.inicio.localeCompare(a.inicio)).slice(0, 60);
  await env.ENVIADOS.put("status", JSON.stringify(todos));
}

// consultas à API por execução: plano pago permite 1.000 (sobra para listas, KV e Telegram);
// plano grátis permite 50
const ORCAMENTO = { pago: 800, gratis: 40 };
const gratis = (env) => env.PLANO === "gratis";

// ---------- PUBLICAÇÃO DO SITE ----------
// O agendamento do GitHub Actions ("a cada 10 min") atrasa horas na prática. Com o secret GH_TOKEN (token
// fine-grained só do repositório, permissão Actions: read and write), o Worker dispara a Action a cada 10 min:
// placar, entradas recentes e retrato do pré-jogo ficam com no máximo ~20 min de atraso.
const REPO = "maxmox/Trader_Poly", WORKFLOW = "pages.yml";
async function dispararPublicacao(env) {
  if (!env.GH_TOKEN) return null;
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "trader-poly-worker", "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main" }),
  });
  if (r.status === 204) return "ok";
  // a mensagem do GitHub diz o motivo (ex.: "Resource not accessible by personal access token" = falta permissão)
  const msg = await r.json().then((j) => j.message).catch(() => "");
  return `HTTP ${r.status}${msg ? `: ${String(msg).slice(0, 120)}` : ""}`;
}

async function verificar(env, { minuto = new Date().getUTCMinutes(), preTrader = null } = {}) {
  let usadas = 0;
  // conta as consultas e, se o Polymarket responder 429 (muitas consultas), espera ~0,5 s e tenta mais uma vez
  const fetchContado = async (url, opts) => {
    if (++usadas > ORCAMENTO[gratis(env) ? "gratis" : "pago"]) throw new Error("orçamento de consultas desta execução esgotado");
    const r = await fetch(url, opts);
    if (r.status !== 429 || usadas >= ORCAMENTO[gratis(env) ? "gratis" : "pago"]) return r;
    resumo.repetidas = (resumo.repetidas || 0) + 1;
    await new Promise((ok) => setTimeout(ok, 400 + Math.random() * 400));
    usadas++;
    return fetch(url, opts);
  };
  const l = await carregarListas(env);
  const pre = vigentes(l.pre), vivo = vigentes(l.vivo), prefixos = l.prefixos;
  const api = criarApi({ relay: env.RELAY_INTERNO || "", fetchFn: fetchContado });
  const resumo = { em: new Date().toISOString(), aoVivo: [], preJogo: [], preTrader: null, enviados: 0, consultas: 0, erros: [] };

  // atividade por trader: no plano grátis só as últimas 30 (pouco CPU); no pago, 100
  const rv = await carregarAoVivo(api, vivo, { prefixos, limiteAtividade: gratis(env) ? 30 : 100, historicoSeg: +(env.VIVO_HISTORICO_SEG || 300), soCopiaveis: true, indices: l.indices });
  for (const [k, d] of rv.traders.entries()) {
    const t = vivo[k];
    if (d.erro) resumo.erros.push(`${t.nome}: ${d.erro}`);
    for (const s of d.sinais) {
      resumo.aoVivo.push({ trader: t.nome, evento: s.tituloEvento, aposta: s.aposta, status: s.status, motivos: s.motivos });
      // trader de teste manda toda entrada nova (com o veredito), para conferir o fluxo
      if (s.status !== "COPIAR" && t.nivel !== "teste") continue;
      const chave = `v:${s.asset}:${s.entrouEm}`;
      s.nota = notaEntrada(s, t, l.indices);
      if (await jaEnviado(env, chave)) continue;
      const r = await telegram(env, msgVivo(env, t, s));
      if (r.ok) { resumo.enviados++; await marcar(env, chave, 6 * 3600); await lembrarSinal(env, t, s, await registrarSinal(env, t, s, "v")); } else resumo.erros.push(`telegram: ${r.erro}`);
    }
    if (t.nivel !== "teste") await avisarSaidas(env, t, d.vendas, resumo);
  }

  // pré-jogo: plano pago = metade dos traders em cada minuto (cada um visto a cada 2 min: com todos a cada
  // minuto o Polymarket respondia 429 em ~1 de cada 6 execuções); grátis = um por execução, em rodízio
  // (cada um visto a cada ~14 min). Trader de teste entra em toda execução.
  const normais = pre.filter((t) => t.nivel !== "teste");
  const lista = preTrader
    ? pre.filter((t) => t.nome === preTrader || t.carteira === preTrader)
    : [...pre.filter((t) => t.nivel === "teste"), ...(gratis(env) ? (normais.length ? [normais[minuto % normais.length]] : []) : normais.filter((_, i) => i % 2 === minuto % 2))];
  resumo.preTrader = lista.map((t) => t.nome).join(", ");
  {
    const rp = await carregarTodos(api, lista, { prefixos, limiteAtividade: gratis(env) ? 20 : 50, soEspecialidade: true, maxPosicoes: gratis(env) ? 8 : 15, indices: l.indices });
    for (const [k, d] of rp.traders.entries()) {
      const t = lista[k];
      if (d.erro) resumo.erros.push(`${t.nome}: ${d.erro}`);
      for (const p of d.posicoes) {
        if (p.status !== "COPIAR") continue;
        resumo.preJogo.push({ trader: t.nome, evento: p.tituloEvento, aposta: p.aposta });
        const chave = `p:${p.asset}`;
        p.nota = notaEntrada(p, t, l.indices);
        if (await jaEnviado(env, chave)) continue;
        if (t.nivel === "teste" && resumo.enviados >= 3) continue; // teste: no máximo 3 por execução
        const r = await telegram(env, msgPre(env, t, p));
        const ttl = p.inicio ? (p.inicio - Date.now()) / 1000 + 3600 : 3 * 86400;
        if (r.ok) { resumo.enviados++; await marcar(env, chave, ttl); await lembrarSinal(env, t, p, await registrarSinal(env, t, p, "p")); } else resumo.erros.push(`telegram: ${r.erro}`);
      }
      if (t.nivel !== "teste") await avisarSaidas(env, t, d.vendas, resumo);
    }
  }
  if (minuto % 10 === 0) {
    try { resumo.resolvidos = await resolverRegistro(env, api); } catch (e) { resumo.erros.push(`registro: ${e.message || e}`); }
  }
  if (minuto % 10 === 5 && !preTrader) {
    try { resumo.publicacao = await dispararPublicacao(env); } catch (e) { resumo.erros.push(`publicação: ${e.message || e}`); }
  }
  resumo.consultas = usadas;
  return resumo;
}

// ===== PropLine (30/11/2026): linhas da DraftKings e da FanDuel AO VIVO para o Painel e o Casa × Painel =====
// A chave fica no secret PROPLINE_KEY (nunca no site, que é público). Rotas FIXAS (quem chama não escolhe parâmetro),
// cache curto em memória e TETO DIÁRIO de consultas no KV, para o endereço público do Worker não gastar a cota
// (Pro: 25.000/dia, zera 00:00 UTC = 21h de Brasília; a coleta do PC usa a mesma cota):
//   GET /pl/vivo       linha principal (Over/Under) da DK e da FanDuel em 8 mercados, todos os jogos da NBA de hoje (cache 10 s)
//   GET /pl/escalacao  escalação oficial da NBA: titular / banco / inativo (cache 60 s)
//   GET /pl/plays?ev=N lance a lance oficial do jogo N do PropLine, últimos 80 lances (cache 5 s por jogo; 07/12/2026)
//   GET /pl/cota       consultas que o Worker fez hoje, o teto e o último contador da PropLine
// Variáveis: PROPLINE_KEY (secret, obrigatória), PL_TETO (opcional, padrão 15000 consultas/dia do Worker; 6000 até 07/12, quando entrou o /pl/plays),
// PL_TETO_TOTAL (opcional, padrão 22000): para quando o contador OFICIAL do PropLine (X-Daily-Used, que soma o Worker e
// a coleta do PC) chega nisso. A Cloudflare espalha as chamadas por várias instâncias (a memória de uma não vale para a
// outra), então o teto que manda é o do contador oficial; o do Worker é só aproximado.
const PL_BASE = "https://api.prop-line.com/v1/sports/basketball_nba";
const PL_MERC = { player_points: "pts", player_rebounds: "reb", player_assists: "ast", player_threes: "tpm",
  player_points_rebounds_assists: "pra", player_points_rebounds: "pr", player_points_assists: "pa", player_rebounds_assists: "ra" };
const PL_CASAS = { draftkings: "dk", fanduel: "fd" };
const PL_ROTAS = {
  vivo: { seg: 10, url: `${PL_BASE}/odds?markets=${Object.keys(PL_MERC).join(",")}&bookmakers=${Object.keys(PL_CASAS).join(",")}`, compactar: plCompactarVivo },
  escalacao: { seg: 60, url: `${PL_BASE}/lineups`, compactar: plCompactarEscalacao },
  plays: { seg: 5, url: (ev) => `${PL_BASE}/events/${ev}/plays`, compactar: (...a) => plCompactarPlays(...a) },
};
const plMem = {}; // por isolate: { rota: { em, corpo } }
const espnMem = new Map(), ESPN_TTL_MS = 5e3; // relay da ESPN: { chave: { em, corpo } } por isolate (04/12/2026)
let plUso = { dia: "", n: 0, cab: null };

// odds americanas → decimais
const plDec = (a) => (a == null ? null : a > 0 ? +(1 + a / 100).toFixed(4) : +(1 + 100 / -a).toFixed(4));
// só a linha principal de cada jogador × mercado × casa: [linha, Over, Under (decimais), última mudança (ms)]
function plCompactarVivo(eventos) {
  const jogos = [];
  for (const e of eventos || []) {
    const j = {};
    for (const b of e.bookmakers || []) {
      const casa = PL_CASAS[b.key];
      if (!casa) continue;
      for (const m of b.markets || []) {
        const k = PL_MERC[m.key];
        if (!k || (m.line_type && m.line_type !== "main") || m.period) continue;
        const ov = (m.outcomes || []).find((o) => o.name === "Over"), un = (m.outcomes || []).find((o) => o.name === "Under");
        if (!ov || !un || ov.point == null) continue;
        const nome = ov.description || un.description;
        const p = (j[nome] ||= { id: ov.player_id || null, time: ov.player_team || null });
        const t = Date.parse(ov.last_change_at || m.last_update || "") || null;
        // 01/12/2026 (docs do PropLine): saída com last_seen_at mais antigo que o last_update do mercado já não está sendo
        // oferecida pela casa (retirada) → vai como suspensa
        const upd = Date.parse(m.last_update || "") || 0;
        const fora = [ov, un].some((o) => { const v = Date.parse(o.last_seen_at || "") || 0; return v && upd && v < upd - 1000; });
        (p[casa] ||= {})[k] = [ov.point, plDec(ov.price), plDec(un.price), t, m.suspended_at || fora ? 1 : 0];
      }
    }
    jogos.push({ id: e.id, casa: e.home_team, fora: e.away_team, inicio: e.commence_time, vivo: !!e.live, j });
  }
  return { jogos };
}
// 07/12/2026: lance a lance OFICIAL do jogo (PropLine /events/{id}/plays; teste MIA @ IND: 15 s antes da ESPN). Só os
// últimos PL_LANCES lances (pela ordem), compactos: [ordem, wall ms, período, relógio, tipo, sub, descr, lado, jogador,
// casa, fora, resultado, pontos, {a: assistência, b: toco, s: roubo}]; jog = {id: {nome, lado}}; quadra = on_court do último
const PL_LANCES = 80;
function plCompactarPlays(x) {
  const L = [...(x?.plays || [])].sort((a, b) => a.order - b.order).slice(-PL_LANCES);
  const ex = (p) => { const e = {}; if (p.assist_player_id) e.a = p.assist_player_id; if (p.block_player_id) e.b = p.block_player_id; if (p.steal_player_id) e.s = p.steal_player_id; return e; };
  return {
    ev: x?.event_id, status: x?.game_status, final: x?.final === true || x?.final === "True",
    jog: Object.fromEntries((x?.players || []).map((p) => [p.player_id, { nome: p.name, lado: p.team }])),
    quadra: L.length ? L[L.length - 1].on_court || null : null,
    // quem COMEÇOU cada período (on_court do 1º lance do período; a ESPN não registra as trocas entre quartos)
    inicio: (() => { const o = {}; for (const p of [...(x?.plays || [])].sort((a, b) => a.order - b.order)) if (!(p.period in o) && p.on_court) o[p.period] = p.on_court; return o; })(),
    lances: L.map((p) => [p.order, Date.parse(p.wall_time) || 0, p.period, p.clock, p.type, p.sub_type, p.descriptor, p.team, p.player_id,
      p.score_home, p.score_away, p.shot_result || null, p.points ?? null, ex(p)]),
  };
}
function plCompactarEscalacao(x) {
  return { jogos: (x?.games || []).map((g) => ({ id: g.event_id, data: g.game_date, times: (g.teams || []).map((t) => ({
    sigla: t.team_abbr, status: t.status, em: t.updated_at, j: (t.players || []).map((p) => [p.player_name, p.role, p.status, p.position, p.player_id]) })) })) };
}

async function plContar(env) {
  const dia = new Date().toISOString().slice(0, 10);
  if (plUso.dia !== dia || Date.now() - (plUso.lido || 0) > 60e3) { // relê o KV a cada minuto (outras instâncias contam também)
    const kv = env.ENVIADOS ? JSON.parse((await env.ENVIADOS.get(`pl:uso:${dia}`)) || "null") : null;
    const base = plUso.dia === dia ? plUso : { dia, n: 0, cab: null };
    plUso = kv && kv.dia === dia ? { ...base, n: Math.max(base.n, kv.n || 0), cab: Math.max(base.cab || 0, kv.cab || 0) || null } : base;
    plUso.lido = Date.now();
  }
  return plUso;
}
async function plBuscar(env, nome, arg = null) {
  const r = PL_ROTAS[nome], chave = arg ? `${nome}:${arg}` : nome;
  const mem = plMem[chave];
  if (mem && Date.now() - mem.em < r.seg * 1000) return { ...mem.corpo, em: mem.em, cache: true };
  if (!env.PROPLINE_KEY) return { erro: "secret PROPLINE_KEY não configurado no Worker" };
  const uso = await plContar(env);
  const teto = +(env.PL_TETO || 15000), tetoTotal = +(env.PL_TETO_TOTAL || 22000);
  if (uso.cab != null && uso.cab >= tetoTotal) {
    const aviso = `cota do PropLine em ${uso.cab} (teto ${tetoTotal}); volta às 21h de Brasília`;
    return mem ? { ...mem.corpo, em: mem.em, velho: true, aviso } : { erro: aviso };
  }
  if (uso.n >= teto) return mem ? { ...mem.corpo, em: mem.em, velho: true, aviso: `teto diário do Worker (${teto}) atingido` } : { erro: `teto diário do Worker (${teto}) atingido` };
  uso.n++;
  let resp;
  try {
    resp = await fetch(typeof r.url === "function" ? r.url(arg) : r.url, { headers: { "X-API-Key": env.PROPLINE_KEY, Accept: "application/json", "User-Agent": "trader-poly-worker" },
      cf: { cacheTtl: r.seg, cacheEverything: true } }); // se a Cloudflare guardar a resposta, as instâncias dividem o cache
  } catch (e) {
    return mem ? { ...mem.corpo, em: mem.em, velho: true, aviso: String(e.message || e) } : { erro: `PropLine fora do ar: ${e.message || e}` };
  }
  const cab = +resp.headers.get("X-Daily-Used");
  if (cab) uso.cab = Math.max(uso.cab || 0, cab);
  uso.cf = resp.headers.get("cf-cache-status") || null;
  // grava a cada consulta (o KV aceita 1 gravação por segundo por chave: se recusar, fica para a próxima)
  if (env.ENVIADOS) { try { await env.ENVIADOS.put(`pl:uso:${uso.dia}`, JSON.stringify(uso), { expirationTtl: 3 * 86400 }); } catch { /* limite do KV */ } }
  if (!resp.ok) {
    const txt = (await resp.text()).slice(0, 200);
    return mem ? { ...mem.corpo, em: mem.em, velho: true, aviso: `PropLine ${resp.status}: ${txt}` } : { erro: `PropLine ${resp.status}: ${txt}` };
  }
  const corpo = r.compactar(await resp.json());
  plMem[chave] = { em: Date.now(), corpo };
  if (arg) for (const [k, v] of Object.entries(plMem)) if (k.startsWith(`${nome}:`) && Date.now() - v.em > 3600e3) delete plMem[k];
  return { ...corpo, em: plMem[chave].em };
}

// ===== VIGIA pelo Telegram (21/12/2026, pedido do usuário: "eu posso pedir para o vigia parar pelo telegram?") =====
// O Telegram manda as mensagens que ele escreve ao bot para POST /tg/<segredo> (webhook; segredo tirado do PL_ACESSO, conferido
// também no cabeçalho X-Telegram-Bot-Api-Secret-Token). Só vale a conversa TELEGRAM_CHAT_ID. Comandos: parar · parar de vez ·
// voltar · status. O pedido fica no KV ("vigia:cmd"); o vigia no PC lê em GET /vigia/cmd (X-Acesso) a cada minuto.
// Ligar uma vez: GET /vigia/ligar-webhook (X-Acesso); não troca um webhook de outro endereço sem &forcar=1.
async function vigiaSegredo(env) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.PL_ACESSO}|tg-vigia`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}
function vigiaComando(txt) {
  const t = String(txt || "").trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/^\//, "").replace(/@\w+$/, "");
  if (/^(parar|para|pare|stop)\b.*\b(de vez|sempre)\b/.test(t)) return "parar_sempre";
  if (/^(parar|para|pare|stop)\b/.test(t)) return "parar";
  if (/^(voltar|volta|religar|religa|continuar|continua|start)\b/.test(t)) return "voltar";
  if (/^(status|estado|vigia)\b/.test(t)) return "status";
  return null;
}
async function vigiaWebhook(request, env) {
  const seg = await vigiaSegredo(env);
  if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== seg) return new Response("ok");
  const u = await request.json().catch(() => ({}));
  const m = u.message || u.edited_message;
  if (!m || String(m.chat?.id) !== String(env.TELEGRAM_CHAT_ID)) return new Response("ok");
  const cmd = vigiaComando(m.text);
  const visto = env.ENVIADOS ? JSON.parse((await env.ENVIADOS.get("vigia:visto")) || "null") : null;
  const vivo = visto && Date.now() - visto.em < 3 * 60e3;
  if (cmd === "status" || !cmd) {
    await telegram(env, !cmd ? "Comandos do vigia: <b>parar</b> · <b>parar de vez</b> · <b>voltar</b> · <b>status</b>"
      : vivo ? `🛰 vigia rodando${visto.parado ? " (PARADO a pedido; 'voltar' retoma)" : ""} · visto há ${Math.round((Date.now() - visto.em) / 1000)} s${visto.txt ? ` · ${h(visto.txt)}` : ""}`
        : `vigia não está rodando agora${visto ? ` (visto pela última vez ${dataBR(visto.em)})` : ""}. Ele sobe sozinho 15 min antes do 1º jogo.`);
    return new Response("ok");
  }
  if (env.ENVIADOS) await env.ENVIADOS.put("vigia:cmd", JSON.stringify({ cmd, em: Date.now() }), { expirationTtl: 2 * 86400 });
  await telegram(env, cmd === "voltar" ? `▶️ pedido recebido: o vigia volta em até 1 min${vivo ? "" : " (ele não está rodando agora; vale para a próxima subida)"}`
    : `⏹ pedido recebido: o vigia para em até 1 min${cmd === "parar_sempre" ? " e não é mais agendado (para voltar a agendar, peça no chat do Claude)" : " (só nesta noite; 'voltar' retoma)"}${vivo ? "" : " — ele não está rodando agora: vale quando subir"}`);
  return new Response("ok");
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method === "POST" && new URL(request.url).pathname.startsWith("/tg/") && env.PL_ACESSO) {
      if (new URL(request.url).pathname !== `/tg/${await vigiaSegredo(env)}`) return new Response("não", { status: 404 });
      return vigiaWebhook(request, env);
    }
    if (request.method !== "GET") return new Response('{"erro":"use GET"}', { status: 405, headers: CORS });
    const url = new URL(request.url);
    const json = (o, status = 200) => new Response(JSON.stringify(o, null, 1), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

    if (url.pathname === "/teste") {
      const r = await telegram(env, "✅ Trader Poly conectado. Os sinais ao vivo e pré-jogo vão chegar aqui.");
      return json(r, r.ok ? 200 : 500);
    }
    // 21/12/2026 (pedido do usuário): sinais do VIGIA ao vivo (nba_pbp/vivo/vigia.mjs, no PC dele) → Telegram. Fechada pelo
    // token do login (PL_ACESSO, cabeçalho X-Acesso); sem o secret a rota não abre. ?t=<texto, até 900> &id=<evento: não repete>
    if (url.pathname === "/vigia") {
      if (!env.PL_ACESSO || request.headers.get("X-Acesso") !== env.PL_ACESSO) return json({ erro: "acesso" }, 403);
      const t = String(url.searchParams.get("t") || "").slice(0, 900);
      if (!t) return json({ erro: "sem texto" }, 400);
      const id = String(url.searchParams.get("id") || "").replace(/[^\w-]/g, "").slice(0, 60);
      if (id && (await jaEnviado(env, `vigia:${id}`))) return json({ ok: true, repetido: true });
      const r = await telegram(env, t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
      if (r.ok && id) await marcar(env, `vigia:${id}`, 86400);
      return json(r, r.ok ? 200 : 502);
    }
    if (url.pathname === "/vigia/cmd" || url.pathname === "/vigia/ligar-webhook") {
      if (!env.PL_ACESSO || request.headers.get("X-Acesso") !== env.PL_ACESSO) return json({ erro: "acesso" }, 403);
      if (url.pathname === "/vigia/cmd") { // o vigia pergunta a cada minuto; fica registrado que ele está vivo (status)
        const cmd = env.ENVIADOS ? JSON.parse((await env.ENVIADOS.get("vigia:cmd")) || "null") : null;
        if (env.ENVIADOS) await env.ENVIADOS.put("vigia:visto", JSON.stringify({ em: Date.now(), parado: url.searchParams.get("parado") === "1",
          txt: String(url.searchParams.get("txt") || "").slice(0, 200) }), { expirationTtl: 2 * 86400 });
        return json({ cmd });
      }
      if (!env.TELEGRAM_TOKEN) return json({ erro: "TELEGRAM_TOKEN não configurado" }, 500);
      const tg = (m, corpo) => fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${m}`, corpo ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) } : {}).then((r) => r.json());
      const alvo = `${url.origin}/tg/${await vigiaSegredo(env)}`;
      const info = await tg("getWebhookInfo");
      const atual = info?.result?.url || "";
      if (atual && atual !== alvo && url.searchParams.get("forcar") !== "1") return json({ ok: false, erro: "o bot já tem outro webhook; nada mudou (use &forcar=1 para trocar)", outro: atual.replace(/\/tg\/.*/, "/tg/…") }, 409);
      const r = await tg("setWebhook", { url: alvo, secret_token: await vigiaSegredo(env), allowed_updates: ["message", "edited_message"], drop_pending_updates: true });
      return json({ ok: !!r?.ok, descricao: r?.description || null, antes: atual ? "tinha webhook" : "sem webhook" });
    }
    if (url.pathname === "/status") {
      const antigo = env.ENVIADOS ? JSON.parse((await env.ENVIADOS.get("status")) || "[]") : [];
      const todos = [...execucoes, ...antigo].filter((x, i, a) => a.findIndex((y) => y.inicio === x.inicio) === i)
        .sort((a, b) => b.inicio.localeCompare(a.inicio)).slice(0, 60);
      const intervalos = todos.slice(0, -1).map((x, i) => Math.round((Date.parse(x.inicio) - Date.parse(todos[i + 1].inicio)) / 1000));
      return json({
        agora: new Date().toISOString(),
        ultima_execucao_ha_seg: todos[0] ? Math.round((Date.now() - Date.parse(todos[0].inicio)) / 1000) : null,
        intervalos_seg: intervalos, minutos_pulados: intervalos.filter((v) => v > 90).length, execucoes: todos,
        obs: "intervalos ~60 s = agendamento em dia; buracos maiores = minutos sem execução (o log vai para o KV a cada 5 min)",
      });
    }
    if (url.pathname === "/teste-saida") { // mostra (sem enviar) como fica o alerta SAIR
      const v = { preco: 0.62, frac: 1, t: Date.now() / 1000, eventSlug: "exemplo", slug: "exemplo" };
      return new Response(msgSaida({ nome: "Trader" }, v, { e: "Time A vs Time B", l: "Time A vence", p: 0.55 }), { headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });
    }
    if (url.pathname === "/registro") {
      return json({ agora: Date.now(), sinais: await listarRegistro(env) });
    }
    // projeções do Edgely (página props.html, aba Edge): quem consulta o Edgely é a Action (scripts/edgely.mjs);
    // o botão da página só deixa o pedido aqui e dispara a Action, no máximo 1 vez a cada 10 min
    if (url.pathname === "/edgely-pedido") {
      return json({ pedido: env.ENVIADOS ? +((await env.ENVIADOS.get("edgely:pedido")) || 0) : 0 });
    }
    if (url.pathname === "/edgely-atualizar") {
      if (!env.ENVIADOS) return json({ ok: false, msg: "KV ENVIADOS não configurado" }, 500);
      const ultimo = +((await env.ENVIADOS.get("edgely:pedido")) || 0);
      if (Date.now() - ultimo < 10 * 60e3) return json({ ok: true, pedido: ultimo, msg: "já pedido há menos de 10 min" });
      const agora = Date.now();
      await env.ENVIADOS.put("edgely:pedido", String(agora), { expirationTtl: 2 * 86400 });
      const pub = await dispararPublicacao(env).catch((e) => String(e.message || e));
      return json({ ok: true, pedido: agora, publicacao: pub, msg: pub === "ok" ? "pedido enviado" : "pedido guardado (a Action pega na próxima rodada)" });
    }
    if (url.pathname === "/verificar") {
      // ?pre=NOME verifica o pré-jogo só desse trader; sem isso, todos (ou o rodízio no plano grátis)
      try { return json(await verificar(env, { preTrader: url.searchParams.get("pre") })); } catch (e) { return json({ erro: String(e.message || e) }, 500); }
    }

    // PropLine: só as rotas fixas acima (cache + teto diário). 30/11/2026: com o secret PL_ACESSO, só para quem entrou no
    // site (js/acesso.js gera o token a partir do usuário e da senha; js/mercado.js manda em ?acesso= ou no cabeçalho X-Acesso)
    if (url.pathname.startsWith("/pl/") && env.PL_ACESSO && (url.searchParams.get("acesso") || request.headers.get("X-Acesso")) !== env.PL_ACESSO) {
      return json({ erro: "acesso negado: entre no site" }, 401);
    }
    if (url.pathname === "/pl/vivo" || url.pathname === "/pl/escalacao") {
      const r = await plBuscar(env, url.pathname.slice(4));
      return new Response(JSON.stringify(r), { status: r.erro ? 503 : 200, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/pl/plays") { // ?ev=<id do jogo no PropLine> (só número: o caminho da consulta é fixo)
      const ev = url.searchParams.get("ev") || "";
      if (!/^\d{1,10}$/.test(ev)) return json({ erro: "ev inválido" }, 400);
      const r = await plBuscar(env, "plays", ev);
      return new Response(JSON.stringify(r), { status: r.erro ? 503 : 200, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/pl/cota") {
      const u = await plContar(env);
      return json({ worker_hoje: u.n, teto_worker: +(env.PL_TETO || 15000), propline_contador: u.cab, teto_total: +(env.PL_TETO_TOTAL || 22000),
        cache_cloudflare: u.cf ?? null, dia_utc: u.dia, chave_configurada: !!env.PROPLINE_KEY, acesso_fechado: !!env.PL_ACESSO, versao: "2026-12-07" });
    }

    const [, host, ...resto] = url.pathname.split("/");
    if (!HOSTS[host]) return json({ erro: "use /data, /gamma, /clob, /teste ou /verificar" }, 404);
    try {
      // 04/12/2026: ESPN com cache de 5 s por instância (Painel, Celular e Casa × Painel pedem o mesmo placar/resumo a cada
      // 10 s em várias abas; menos chamadas = menos 403 da ESPN ao Cloudflare, e o site não cai mais direto na ESPN).
      // Só guarda resposta 200; o "r=" das novas tentativas do site não muda a chave
      const chave = host === "espn" ? `${resto.join("/")}?${[...url.searchParams].filter(([k]) => k !== "r").map(([k, v]) => `${k}=${v}`).join("&")}` : null;
      const guardado = chave && espnMem.get(chave);
      if (guardado && Date.now() - guardado.em < ESPN_TTL_MS) {
        return new Response(guardado.corpo, { status: 200, headers: { ...CORS, "Content-Type": "application/json", "X-Relay-Cache": "hit" } });
      }
      const r = await fetch(`${HOSTS[host]}/${resto.join("/")}${url.search}`, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } });
      const corpo = await r.text();
      if (chave && r.status === 200) {
        espnMem.set(chave, { em: Date.now(), corpo });
        if (espnMem.size > 300) for (const [k, v] of espnMem) if (Date.now() - v.em >= ESPN_TTL_MS) espnMem.delete(k);
      }
      return new Response(corpo, { status: r.status, headers: { ...CORS, "Content-Type": "application/json" } });
    } catch (e) {
      return json({ erro: "falha ao alcançar o Polymarket: " + e.message }, 502);
    }
  },

  async scheduled(event, env, ctx) {
    const minuto = Math.floor(event.scheduledTime / 60000);
    const t0 = Date.now();
    ctx.waitUntil(verificar(env, { minuto })
      .then((r) => ({ consultas: r.consultas, enviados: r.enviados, aoVivo: r.aoVivo.length, erros: r.erros.slice(0, 3), ...(r.repetidas ? { repetidas: r.repetidas } : {}),
        ...(r.publicacao ? { publicacao: r.publicacao } : {}) }))
      .catch((e) => ({ erro: String(e.message || e) }))
      .then((r) => registrar(env, { inicio: new Date(event.scheduledTime).toISOString(), ms: Date.now() - t0, ...r }, minuto % 5 === 0)));
  },
};
