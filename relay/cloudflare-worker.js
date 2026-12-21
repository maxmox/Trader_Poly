// relay/cloudflare-worker.js — GERADO por scripts/build-worker.mjs. Não edite à mão:
// edite js/core.js ou relay/worker.src.js e rode o build de novo.
// Como publicar: veja "Alertas no Telegram" no README.

// ===== js/core.js =====
// core.js — busca posições abertas dos traders e decide se dá para copiar AGORA.
// Usado pelo site (navegador) e pela GitHub Action (scripts/snapshot.mjs), então
// não pode tocar no DOM.

const HOSTS = {
  data: "https://data-api.polymarket.com",
  gamma: "https://gamma-api.polymarket.com",
  clob: "https://clob.polymarket.com",
  espn: "https://site.api.espn.com", // placar do futebol (Under) e NBA (props.html)
};
// Hosts que nunca passam pelo relay. A ESPN tem CORS aberto, mas em 20/10/2026 o navegador recusou
// site.api.espn.com ("Failed to fetch") enquanto o relay funcionava: com relay, ela passa por ele.
const DIRETO = new Set();

// Regras de cópia (mesmas do backtest): teto de 2 centavos acima do preço dele,
// nada depois do início do jogo, nada acima de 97 centavos (sem margem).
// Em azarões o teto é proporcional (no máximo 10% do preço): 2¢ sobre um preço de 2¢
// dobraria o preço (odd 47 → 24).
const PADRAO = { tetoCentavos: 2, tetoRelativo: 0.10, toleranciaCentavos: 5, toleranciaRelativa: 0.25, precoMax: 0.97, pisoCentavos: 10 };
// Piso: se o preço caiu mais de 10¢ desde a entrada dele (a odd subiu muito), o cenário mudou
// (ex.: gol contra) e copiar é outra aposta. Na auditoria, essas cópias ao vivo deram -22% de ROI.
const pisoDe = (preco, r = PADRAO) => preco - (r.pisoCentavos ?? 10) / 100;

// TRADER QUE VENDE ANTES DO FIM (trader.saida, de polymarket_traders/saidas_analise.py): segurar até o fim
// rendeu pelo menos 2 pontos a mais que sair junto com ele -> o alerta SAIR é só informativo.
const seguraMelhor = (sd) => sd?.roi_segurando != null && sd?.roi_saida != null && sd.roi_segurando >= sd.roi_saida + 2;

// TAMANHO DA APOSTA DELE: quanto ele pôs neste mercado (total, não só o 1º minuto) contra a
// aposta típica dele (mediana, data/indices.json). Profissional que marca entrada com $1 para
// conferir depois não está apostando: isso não é sinal.
//   simbólica = menos de $20 ou menos de 10% da mediana -> não vira sinal
//   pequena   = menos de 50% da mediana                 -> só aviso (no histórico não rendeu menos)
// Histórico (5.443 entradas, total por mercado): < $20 copiando -15%; < 10% do normal -2%;
// 10–50% +7,7%; normal +2,7%; > 2x +5,6% (acerto 66%).
const APOSTA = { minUsd: 20, simbolica: 0.10, pequena: 0.5, grande: 2 };
const usdTxt = (v) => "$" + Math.round(v).toLocaleString("pt-BR");
function tamanhoAposta(valor, mediana) {
  if (valor == null || !(valor >= 0)) return null;
  const r = mediana ? valor / mediana : null;
  const classe = valor < APOSTA.minUsd || (r != null && r < APOSTA.simbolica) ? "simbolica"
    : r == null ? "sem-ref" : r < APOSTA.pequena ? "pequena" : r <= APOSTA.grande ? "normal" : "grande";
  const rel = r == null ? "" : r < 0.995 ? (r < 0.01 ? "menos de 1%" : `${Math.round(100 * r)}%`) + " da aposta típica dele" : `${r.toFixed(1).replace(".", ",")}× a aposta típica dele`;
  const ref = mediana ? ` (${usdTxt(mediana)})` : "";
  const rot = { simbolica: "aposta simbólica", pequena: "aposta pequena para ele", normal: "aposta normal dele", grande: "aposta grande, acima do normal dele", "sem-ref": "sem histórico para comparar" }[classe];
  return { valor, mediana: mediana || null, razao: r, classe, rotulo: rot, texto: `${usdTxt(valor)}${rel ? ` = ${rel}${ref}` : ""}` };
}
// Taxa de taker do Polymarket: 5% x p x (1 - p) por cota (quem compra do livro paga; quem deixa
// ordem parada no livro e é executado não paga). Medida na auditoria de out/2026.
const taxa = (p) => 0.05 * p * (1 - p);
const custoCopia = (p) => p + taxa(p);
const tetoDe = (preco, r = PADRAO) => Math.min(preco + Math.min(r.tetoCentavos / 100, preco * (r.tetoRelativo ?? 1)), r.precoMax);
const toleranciaDe = (preco, r = PADRAO) => preco + Math.min(r.toleranciaCentavos / 100, preco * (r.toleranciaRelativa ?? 1));

// Data API v2 (a v1 saiu do ar em 02/11/2026): linha em snake_case volta com os nomes da v1, usados no resto do código.
// Em /positions, initialValue = custo de entrada do que ele ainda tem e cashPnl = ganho não realizado (como na v1).
const linhaV1 = (x) => ({
  ...x, proxyWallet: x.proxy_wallet, conditionId: x.condition_id, asset: x.token_id, usdcSize: x.usdc_size, eventSlug: x.event_slug, outcomeIndex: x.outcome_index,
  ...(x.current_size != null && { size: x.current_size, avgPrice: x.avg_price, curPrice: x.current_price, initialValue: x.entry_cost_usdc, cashPnl: x.unrealized_pnl }),
});

function criarApi({ relay = "", fetchFn = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const base = (host) => (relay && !DIRETO.has(host) ? `${relay.replace(/\/$/, "")}/${host}` : HOSTS[host]);
  async function get(host, path) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetchFn(base(host) + path, { signal: ctrl.signal });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`${host}${path.split("?")[0]} respondeu ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  }
  // v2: { data, pagination } com cursor (sem offset); continuar(página) decide se busca a próxima
  async function dados(path, { maxPaginas = 1, continuar = () => true } = {}) {
    const linhas = [];
    let cursor = null;
    for (let i = 0; i < maxPaginas; i++) {
      const j = await get("data", `/v2${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      const pagina = (j?.data || []).map(linhaV1);
      linhas.push(...pagina);
      cursor = j?.pagination?.next_cursor;
      if (!cursor || !pagina.length || !continuar(pagina)) break;
    }
    return linhas;
  }
  return { get, dados };
}

// Negócios de um mercado entre a e b (segundos). A v2 ignora start/end quando filtra por mercado e entrega do mais novo
// para o mais antigo: anda pelas páginas até passar de a. Sem chegar lá em maxPaginas, a janela fica incompleta ou vazia.
async function negociosDoMercado(api, cond, a, b, maxPaginas = 5) {
  const linhas = await api.dados(`/trades?condition=${cond}&limit=1000`, { maxPaginas, continuar: (p) => p[p.length - 1].timestamp >= a });
  return linhas.filter((x) => x.timestamp >= a && x.timestamp <= b);
}

// "nfl-chi-atl-2026-10-18" -> "nfl"; slugs antigos sem esse formato caem nas tags do evento
const SLUG_JOGO = /^([a-z0-9]+)-[a-z0-9]+-[a-z0-9]+-\d{4}-\d{2}-\d{2}/;
const TAGS = [
  ["counter-strike", "CS2"], ["cs2", "CS2"], ["league-of-legends", "LoL"], ["dota", "Dota 2"], ["valorant", "Valorant"],
  ["soccer", "Futebol"], ["basketball", "Basquete"], ["nba", "Basquete"], ["tennis", "Tenis"], ["nfl", "Futebol Americano"],
  ["baseball", "Beisebol"], ["mlb", "Beisebol"], ["hockey", "Hoquei"], ["nhl", "Hoquei"], ["ufc", "MMA/Boxe"], ["mma", "MMA/Boxe"],
  ["boxing", "MMA/Boxe"], ["cricket", "Criquete"], ["golf", "Golfe"], ["f1", "F1"], ["esports", "eSports"],
];

function esporte(slug, evento, prefixos) {
  const m = SLUG_JOGO.exec(slug || "");
  if (m && prefixos[m[1]]) return prefixos[m[1]];
  const tags = (evento?.tags || []).map((t) => (t.slug || "").toLowerCase());
  for (const [k, nome] of TAGS) if (tags.includes(k)) return nome;
  return m ? m[1].toUpperCase() : FORA;
}

const FORA = "Fora de esporte";

// Trader com "expira" (ISO) some sozinho depois do horário (usado para testes).
const vigentes = (traders, agora = Date.now()) => (traders || []).filter((t) => !t.expira || Date.parse(t.expira) > agora);

// Nicho = esporte + tipo de mercado + momento. Um trader pode ter "esportes" (qualquer
// mercado daquele esporte) e/ou "nichos" (só aquele tipo de mercado, naquele momento).
const NOME_TIPO = {
  moneyline: "vencedor", spreads: "handicap", totals: "total (mais/menos)", child_moneyline: "vencedor do mapa",
  map_handicap: "handicap de mapas", team_totals: "total do time", both_teams_to_score: "ambos marcam",
  points: "pontos do jogador", rebounds: "rebotes do jogador", assists: "assistências do jogador", threes: "cestas de 3 do jogador",
};
const rotuloTipo = (t) => NOME_TIPO[t] || t || "outro";
const rotuloNicho = (n) => [rotuloEsporte(n.area), n.tipo ? rotuloTipo(n.tipo) : null, n.momento || null].filter(Boolean).join(" · ");

function volumeMercado(evento, slug) {
  const mk = (evento?.markets || []).find((m) => m.slug === slug);
  return Number(mk?.volumeNum ?? mk?.volume ?? 0) || 0;
}

// Preço médio negociado (no lado dele) nos 2 min antes da entrada, sem as ordens dele.
// Serve para saber se ele "absorveu" (pagou no/acima do mercado) ou "pescou" preço abaixo.
async function nivelAntes(api, cond, asset, carteira, t0seg) {
  if (!cond || !t0seg) return null;
  const tr = await negociosDoMercado(api, cond, t0seg - 120, t0seg - 5).catch(() => null);
  let s = 0, u = 0;
  for (const x of tr || []) {
    if ((x.proxyWallet || "").toLowerCase() === carteira.toLowerCase()) continue;
    const q = x.asset === asset ? x.price : 1 - x.price;
    const usd = x.size * x.price;
    s += q * usd; u += usd;
  }
  return u > 0 ? s / u : null;
}

function tipoMercado(evento, slug) {
  const mk = (evento?.markets || []).find((m) => m.slug === slug);
  return mk?.sportsMarketType || "";
}
// esportes em que vale gastar consulta (filtro rápido pelo slug)
const areasDo = (trader) => new Set([...(trader.esportes || []), ...(trader.nichos || []).map((n) => n.area)]);
function liberado(trader, sp, tipo, momento) {
  if ((trader.esportes || []).includes(sp)) return { ok: true, nicho: null };
  const n = (trader.nichos || []).find((x) => x.area === sp && (!x.tipo || x.tipo === tipo) && (!x.momento || x.momento === momento));
  return n ? { ok: true, nicho: n } : { ok: false, nicho: null };
}
// Como o trader se sai num mercado (data/mercados_trader.json, de polymarket_traders/mercados_trader.py):
// o recorte mais específico com amostra suficiente (esporte·tipo·momento > esporte·tipo > esporte·momento > esporte)
function historicoNoMercado(mt, carteira, sp, tipo, momento) {
  const R = mt?.traders?.[carteira];
  if (!R) return null;
  const chaves = [`${sp}|${tipo}|${momento}`, `${sp}|${tipo}|*`, `${sp}|*|${momento}`, `${sp}|*|*`];
  const min = mt.jogos_min || 15;
  for (const k of chaves) if (R[k]?.jogos >= min) return { chave: k, ...R[k] };
  for (const k of chaves) if (R[k]) return { chave: k, ...R[k] };
  return null;
}
// momento em que ELE entrou (para o recorte certo do histórico)
const momentoDaEntrada = (x) => (x.entrouEm && x.inicio ? (x.entrouEm >= x.inicio ? "ao vivo" : "pré-jogo") : x.momento || "pré-jogo");

const NOME_ESPORTE = { Tenis: "Tênis", Hoquei: "Hóquei" };
const rotuloEsporte = (s) => NOME_ESPORTE[s] || s;

function inicioDoJogo(evento, slug) {
  const mk = (evento?.markets || []).find((m) => m.slug === slug) || evento?.markets?.[0];
  const s = mk?.gameStartTime || evento?.startTime;
  if (!s) return null;
  const t = Date.parse(s.replace(" ", "T").replace(/\+00$/, "Z"));
  return Number.isFinite(t) ? t : null;
}

function melhorAsk(book) {
  const asks = (book?.asks || []).map((a) => ({ p: +a.price, q: +a.size })).sort((a, b) => a.p - b.p);
  const bids = (book?.bids || []).map((a) => ({ p: +a.price, q: +a.size })).sort((a, b) => b.p - a.p);
  return { asks, ask: asks[0]?.p ?? null, bid: bids[0]?.p ?? null };
}

// Veredito de uma posição aberta: COPIAR / ESPERAR / NAO
function avaliar({ pos, evento, book, trader, agora, regras = PADRAO, prefixos }) {
  const sp = esporte(pos.eventSlug || pos.slug, evento, prefixos);
  const inicio = inicioDoJogo(evento, pos.slug);
  const { asks, ask, bid } = melhorAsk(book);
  const preco = pos.avgPrice;
  const teto = tetoDe(preco, regras);
  const motivos = [];
  let status = "COPIAR";
  const piora = (s) => {
    if (s === "NAO" || (s === "ESPERAR" && status === "COPIAR")) status = s;
  };

  const encerrado = !book || evento?.closed || evento?.ended;
  // "period" varia por esporte (NS, 0/3, Q1...), então vale a flag ao vivo + o horário
  const comecou = evento?.live === true || evento?.ended === true || (inicio != null && agora >= inicio);
  if (encerrado) { piora("NAO"); motivos.push("mercado fechado para ordens"); }
  else if (comecou) { piora("NAO"); motivos.push("jogo já começou — regra: nunca copiar ao vivo"); }

  const tipo = tipoMercado(evento, pos.slug);
  const lib = liberado(trader, sp, tipo, "pré-jogo");
  const daEspecialidade = lib.ok;
  if (!daEspecialidade) {
    piora("NAO");
    motivos.push(areasDo(trader).has(sp) ? `${rotuloEsporte(sp)} · ${rotuloTipo(tipo)} não é o nicho dele` : `${rotuloEsporte(sp)} não é a especialidade dele`);
  }

  if (!encerrado) {
    if (ask == null) { piora("NAO"); motivos.push("sem ofertas de venda no livro"); }
    else if (ask < pisoDe(preco, regras)) { piora("NAO"); motivos.push(`o cenário mudou: a odd subiu de ${odd(preco)} para ${odd(ask)} desde a entrada dele`); }
    else if (ask >= regras.precoMax) { piora("NAO"); motivos.push(`odd ${odd(ask)} — sem margem`); }
    else if (ask > toleranciaDe(preco, regras)) { piora("NAO"); motivos.push(`odd caiu: ${odd(ask)} vs ${odd(preco)} dele`); }
    else if (ask > teto) { piora("ESPERAR"); motivos.push(`odd ${odd(ask)} abaixo da mínima ${odd(teto)} — deixe ordem limitada`); }
  }
  if (status === "COPIAR") motivos.push(`aceite odd a partir de ${odd(teto)}`);

  // quanto dá para comprar até o teto sem subir o preço
  const liquidez = asks.filter((a) => a.p <= teto).reduce((s, a) => s + a.p * a.q, 0);

  return {
    status, motivos, esporte: sp, tipo, nicho: lib.nicho, daEspecialidade, inicio,
    horasParaInicio: inicio ? (inicio - agora) / 3.6e6 : null,
    ask, bid, teto, liquidez, precoDele: preco,
    placar: evento?.score || null, periodo: evento?.period || null,
  };
}

// Odd decimal = 1 / preço: odd 2,00 paga $20 para uma aposta de $10.
const odd = (p) => (p == null || p <= 0 ? "–" : (1 / p).toFixed(2).replace(".", ","));

const cents = (p) => {
  if (p == null) return "–";
  const c = Math.round(p * 1000) / 10;
  return `${Number.isInteger(c) ? c : c.toFixed(1).replace(".", ",")}¢`;
};

async function emLotes(itens, n, fn) {
  const out = new Array(itens.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (i < itens.length) { const k = i++; out[k] = await fn(itens[k], k); }
  }));
  return out;
}

// VENDAS recentes do trader (para o alerta "SAIR"): agrupa por lado, com a fração vendida.
// restante[asset] = cotas que ele ainda tem (posições); sem isso, usa as compras da lista.
function vendasRecentes(atividade, desdeSeg, restante = {}) {
  const por = new Map();
  for (const t of atividade || []) {
    if (t.side !== "SELL" || t.timestamp < desdeSeg) continue;
    const v = por.get(t.asset) || { asset: t.asset, cond: t.conditionId, titulo: t.title, lado: t.outcome, slug: t.slug, eventSlug: t.eventSlug, t: t.timestamp, cotas: 0, valor: 0 };
    v.t = Math.min(v.t, t.timestamp); v.cotas += t.size; v.valor += t.size * t.price;
    por.set(t.asset, v);
  }
  return [...por.values()].map((v) => {
    const comprou = (atividade || []).filter((t) => t.side === "BUY" && t.asset === v.asset).reduce((s, t) => s + t.size, 0);
    const base = restante[v.asset] != null ? restante[v.asset] + v.cotas : comprou;
    return { ...v, preco: v.valor / v.cotas, frac: base > 0 ? Math.min(1, v.cotas / base) : null, aposta: descreverAposta(v.titulo, v.lado) };
  });
}

// Busca tudo de um trader: posições abertas + primeira compra de cada uma + evento + livro
async function carregarTrader(api, trader, { prefixos, regras = PADRAO, agora = Date.now(), cacheEventos = new Map(), limiteAtividade = 500, soEspecialidade = false, maxPosicoes = Infinity, comNivel = true, indices = null, comLivro = true } = {}) {
  const w = trader.carteira;
  const [posicoes, atividade] = await Promise.all([
    // a v2 inclui as já resolvidas (redeemable, filtradas abaixo) e ordena por valor: limite alto para não perder as abertas
    api.dados(`/positions?user=${w}&filter_type=TOKENS&filter_amount=1&limit=1000`),
    limiteAtividade ? api.dados(`/activity?user=${w}&type=TRADE&limit=${limiteAtividade}`) : Promise.resolve([]),
  ]);
  const primeiraCompra = {}, usdEntrada = {};
  const ultimaAtividade = (atividade || []).reduce((m, t) => Math.max(m, t.timestamp), 0);
  for (const t of atividade || []) {
    if (t.side !== "BUY") continue;
    primeiraCompra[t.asset] = Math.min(primeiraCompra[t.asset] ?? Infinity, t.timestamp);
  }
  // valor da primeira entrada (compras no 1º minuto), mesma base do modelo da nota
  for (const t of atividade || []) {
    if (t.side === "BUY" && t.timestamp <= primeiraCompra[t.asset] + 60) usdEntrada[t.asset] = (usdEntrada[t.asset] || 0) + t.usdcSize;
  }
  const maisAntigo = (atividade || []).length ? Math.min(...atividade.map((t) => t.timestamp)) : Infinity;
  let abertas = (posicoes || []).filter((p) => !p.redeemable && p.curPrice > 0.005 && p.curPrice < 0.995);
  // modo econômico (Worker): o esporte sai do slug, sem gastar consulta com o que nunca seria "Copiar"
  if (soEspecialidade) abertas = abertas.filter((p) => areasDo(trader).has(esporte(p.eventSlug || p.slug, null, prefixos)));
  if (abertas.length > maxPosicoes) abertas = abertas.sort((x, y) => (y.initialValue || 0) - (x.initialValue || 0)).slice(0, maxPosicoes);
  // dois lados no mesmo mercado = proteção/arbitragem: o lado menor nunca é sinal e o maior
  // só é se a posição líquida for relevante (lado menor < 50% das cotas do maior)
  const ladosPorMercado = {};
  for (const p of posicoes || []) if (!p.redeemable && p.size > 0) (ladosPorMercado[p.conditionId] ||= []).push(p);
  const itens = await emLotes(abertas, 4, async (pos) => {
    let ev = cacheEventos.get(pos.eventSlug);
    if (ev === undefined) {
      const r = await api.get("gamma", `/events?slug=${encodeURIComponent(pos.eventSlug)}`).catch(() => null);
      ev = r?.[0] || null;
      cacheEventos.set(pos.eventSlug, ev);
    }
    // sem livro (só para mostrar onde ele está): economiza uma consulta por posição
    const book = comLivro ? await api.get("clob", `/book?token_id=${pos.asset}`).catch(() => null) : null;
    const v = avaliar({ pos, evento: ev, book, trader, agora, regras, prefixos });
    const outros = (ladosPorMercado[pos.conditionId] || []).filter((o) => o.asset !== pos.asset);
    if (outros.length) {
      const maior = Math.max(...outros.map((o) => o.size));
      if (maior >= pos.size) { v.status = "NAO"; v.motivos = ["ele tem mais cotas no outro lado deste mercado", ...v.motivos.filter((m) => !m.startsWith("aceite"))]; }
      else if (maior >= 0.5 * pos.size) { v.status = "NAO"; v.motivos = [`posição quase neutra: ele também tem ${Math.round(100 * maior / pos.size)}% disso no outro lado`, ...v.motivos.filter((m) => !m.startsWith("aceite"))]; }
      else if (maior >= 0.05 * pos.size) v.motivos.push(`ele também tem ${Math.round(100 * maior / pos.size)}% disso no outro lado (aposta líquida continua neste)`);
    }
    // "SIM, A vence" + "SIM, B vence" no mesmo jogo é proteção, não palpite (só vale o maior, se dominar)
    const vence = (p) => /^yes$/i.test(p.outcome) && /^Will .+ win/i.test(p.title || "");
    if (vence(pos)) {
      const rivais = (posicoes || []).filter((o) => o.asset !== pos.asset && o.eventSlug === pos.eventSlug && !o.redeemable && vence(o));
      const maiorRival = rivais.length ? Math.max(...rivais.map((o) => o.initialValue || 0)) : 0;
      if (rivais.length && maiorRival * 2 > (pos.initialValue || 0)) {
        v.status = "NAO";
        v.motivos = ["ele apostou na vitória dos dois times deste jogo (proteção)", ...v.motivos.filter((m) => !m.startsWith("aceite"))];
      }
    }
    // aposta simbólica (ex.: $1 só para marcar a entrada) não é sinal
    const tamanho = tamanhoAposta(pos.initialValue, indices?.mediana_total?.[w]);
    if (tamanho?.classe === "simbolica") {
      v.status = "NAO";
      v.motivos = [`aposta simbólica: ${tamanho.texto}`, ...v.motivos.filter((m) => !m.startsWith("aceite"))];
    }
    // a primeira compra só é confiável se aconteceu depois do início da lista de atividade
    const t0 = primeiraCompra[pos.asset] && primeiraCompra[pos.asset] > maisAntigo ? primeiraCompra[pos.asset] : null;
    const antes = comNivel && t0 && v.status !== "NAO" ? await nivelAntes(api, pos.conditionId, pos.asset, w, t0) : null;
    return {
      titulo: pos.title, lado: pos.outcome, slug: pos.slug, eventSlug: pos.eventSlug, asset: pos.asset, cond: pos.conditionId, oi: pos.outcomeIndex,
      valorDele: pos.initialValue, cotasDele: pos.size, pnlDele: pos.cashPnl, tamanho, precoAtual: pos.curPrice,
      entrouEm: primeiraCompra[pos.asset] ? primeiraCompra[pos.asset] * 1000 : null,
      usdEntrada: t0 ? usdEntrada[pos.asset] : null, momento: "pré-jogo", antes, volMercado: volumeMercado(ev, pos.slug),
      tituloEvento: ev?.title || pos.title, pergunta: pos.title, aposta: descreverAposta(pos.title, pos.outcome), ...v,
    };
  });
  const ordem = { COPIAR: 0, ESPERAR: 1, NAO: 2 };
  itens.sort((a, b) => ordem[a.status] - ordem[b.status] || (a.inicio ?? 9e15) - (b.inicio ?? 9e15));
  const restante = Object.fromEntries((posicoes || []).map((p) => [p.asset, p.size]));
  const vendas = vendasRecentes(atividade, agora / 1000 - 3600, restante);
  return { carteira: w, posicoes: itens, vendas, ultimaAtividade: ultimaAtividade ? ultimaAtividade * 1000 : null };
}

async function carregarTodos(api, traders, opts = {}) {
  const cacheEventos = new Map();
  const res = await emLotes(traders, 3, async (t) => {
    try {
      return await carregarTrader(api, t, { ...opts, cacheEventos });
    } catch (e) {
      return { carteira: t.carteira, erro: String(e.message || e), posicoes: [] };
    }
  });
  return { geradoEm: Date.now(), traders: res };
}

// ---------------------------------------------------------------------------
// AO VIVO: sinais de entrada que ainda dá para replicar.
// Um sinal = primeira compra do trader num mercado com o jogo em andamento,
// feita há menos de `janelaSeg`, com a odd atual ainda perto da dele.
// Precisa de acesso em tempo real (direto ou relay); o retrato de 10 min não serve.
async function carregarSinaisAoVivo(api, trader, { prefixos, agora = Date.now(), regras = PADRAO, cacheEventos = new Map(), historicoSeg = 900, limiteAtividade = 100, soCopiaveis = false, comNivel = true, indices = null } = {}) {
  const w = trader.carteira;
  const atividade = await api.dados(`/activity?user=${w}&type=TRADE&limit=${limiteAtividade}`);
  const corte = agora / 1000 - historicoSeg;
  // primeira compra de cada ativo dentro da lista (se já comprava antes da janela, não é entrada nova)
  const porAtivo = new Map();
  for (const t of [...atividade].sort((a, b) => a.timestamp - b.timestamp)) {
    if (t.side !== "BUY") continue;
    const e = porAtivo.get(t.asset) || { t0: t.timestamp, usd: 0, cotas: 0, valor: 0, usdTotal: 0, ex: t };
    // usd inclui a taxa (se ele foi taker); valor = cotas x preço de mercado (sem taxa)
    if (t.timestamp <= e.t0 + 60) { e.usd += t.usdcSize; e.cotas += t.size; e.valor += t.size * t.price; }
    e.usdTotal += t.usdcSize; // tudo o que ele pôs neste lado até agora
    porAtivo.set(t.asset, e);
  }
  const maisAntigo = atividade.length ? Math.min(...atividade.map((t) => t.timestamp)) : 0;
  let novos = [...porAtivo.values()].filter((e) => e.t0 >= corte && e.t0 > maisAntigo && e.usd >= (trader.minUsd || 0));
  // modo econômico (Worker): só gasta consulta com entrada da especialidade e ainda dentro da janela
  if (soCopiaveis) {
    novos = novos.filter((e) => agora / 1000 - e.t0 <= trader.janelaSeg
      && areasDo(trader).has(esporte(e.ex.eventSlug || e.ex.slug, null, prefixos)));
  }
  const sinais = await emLotes(novos, 4, async (e) => {
    const t = e.ex;
    let ev = cacheEventos.get(t.eventSlug);
    if (ev === undefined) {
      const r = await api.get("gamma", `/events?slug=${encodeURIComponent(t.eventSlug)}`).catch(() => null);
      ev = r?.[0] || null;
      cacheEventos.set(t.eventSlug, ev);
    }
    const book = await api.get("clob", `/book?token_id=${t.asset}`).catch(() => null);
    const sp = esporte(t.eventSlug || t.slug, ev, prefixos);
    const inicio = inicioDoJogo(ev, t.slug);
    const { asks, ask } = melhorAsk(book);
    const preco = e.valor / e.cotas; // preço de mercado da entrada dele (sem taxa)
    const teto = tetoDe(preco, regras);
    const idadeSeg = agora / 1000 - e.t0;
    const aoVivo = ev?.live === true || (inicio != null && e.t0 * 1000 >= inicio);
    const motivos = [];
    let status = "COPIAR";
    const nao = (m) => { status = "NAO"; motivos.push(m); };
    if (!aoVivo) nao("entrada antes do jogo (aparece na aba pré-jogo)");
    const tipo = tipoMercado(ev, t.slug);
    const lib = liberado(trader, sp, tipo, "ao vivo");
    if (!lib.ok) nao(areasDo(trader).has(sp) ? `${rotuloEsporte(sp)} · ${rotuloTipo(tipo)} não é o nicho dele` : `${rotuloEsporte(sp)} não é a especialidade dele`);
    if (!book || ev?.closed || ev?.ended) nao("mercado fechado");
    else if (ask == null) nao("sem ofertas no livro");
    else if (ask < pisoDe(preco, regras)) nao(`o cenário mudou: a odd subiu de ${odd(preco)} para ${odd(ask)} desde a entrada dele`);
    else if (ask > teto) nao(`odd caiu: ${odd(ask)} vs ${odd(preco)} dele`);
    if (idadeSeg > trader.janelaSeg) nao(`passou da janela de ${Math.round(trader.janelaSeg / 60)} min`);
    const outroLado = atividade.some((a) => a.side === "BUY" && a.conditionId === t.conditionId && a.asset !== t.asset);
    if (outroLado) nao("ele também comprou o outro lado deste mercado (proteção, não é aposta direcional)");
    const tamanho = tamanhoAposta(e.usdTotal, indices?.mediana_total?.[w]);
    if (tamanho?.classe === "simbolica") nao(`aposta simbólica: ${tamanho.texto}`);
    if (status === "COPIAR") motivos.push(`aceite odd a partir de ${odd(teto)}`);
    const antes = comNivel && status === "COPIAR" ? await nivelAntes(api, t.conditionId, t.asset, w, e.t0) : null;
    return {
      cond: t.conditionId, oi: t.outcomeIndex, usdEntrada: e.usd, momento: "ao vivo", antes, volMercado: volumeMercado(ev, t.slug), inicio,
      carteira: w, asset: t.asset, titulo: t.title, lado: t.outcome, slug: t.slug, eventSlug: t.eventSlug,
      tituloEvento: ev?.title || t.title, pergunta: t.title, aposta: descreverAposta(t.title, t.outcome),
      esporte: sp, tipo, nicho: lib.nicho, placar: ev?.score || null, periodo: ev?.period || null,
      entrouEm: e.t0 * 1000, idadeSeg, restanteSeg: trader.janelaSeg - idadeSeg, valorDele: e.usdTotal, tamanho, precoDele: preco,
      ask, teto, liquidez: asks.filter((a) => a.p <= teto).reduce((s, a) => s + a.p * a.q, 0), status, motivos,
    };
  });
  sinais.sort((a, b) => (a.status === b.status ? b.entrouEm - a.entrouEm : a.status === "COPIAR" ? -1 : 1));
  return { carteira: w, sinais, vendas: vendasRecentes(atividade, corte), ultimaAtividade: atividade[0]?.timestamp ? atividade[0].timestamp * 1000 : null };
}

async function carregarAoVivo(api, traders, opts = {}) {
  const cacheEventos = opts.cacheEventos || new Map();
  const res = await emLotes(traders, 4, async (t) => {
    try { return await carregarSinaisAoVivo(api, t, { ...opts, cacheEventos }); }
    catch (e) { return { carteira: t.carteira, erro: String(e.message || e), sinais: [] }; }
  });
  return { geradoEm: Date.now(), traders: res };
}

// ---------------------------------------------------------------------------
// INÍCIO CONFIRMADO (auditoria de 18/10/2026): em ~5% dos jogos o horário oficial está adiantado (início
// atrasado) e o "minuto 10" ainda é pré-jogo. Ao vivo o preço mexe muito mais que antes: só vale o sinal se
// a soma das variações minuto a minuto nos 10 min depois do início for >= 3x a dos 10 min antes.
// Na auditoria: futebol (contra) com início confirmado +8,7% (355 jogos, P 0,00); basquete (seguir) +20% a +27%.
// preço do lado 0 no instante t (último ponto até t, se não for mais velho que velhoSeg)
const precoEm = (hist, t, velhoSeg = 900) => {
  let p = null, tt = null;
  for (const x of hist) { if (x.t <= t) { p = x.p; tt = x.t; } else break; }
  return p != null && t - tt <= velhoSeg ? p : null;
};
const variacao = (hist, a, b) => {
  let s = 0, ant = null;
  for (let t = a; t <= b; t += 60) { const p = precoEm(hist, t, 300); if (p != null && ant != null) s += Math.abs(p - ant); if (p != null) ant = p; }
  return s;
};
function inicioConfirmado(hists, inicioSeg, agoraSeg) {
  const fim = Math.min(agoraSeg, inicioSeg + 600);
  const antes = hists.reduce((s, h) => s + variacao(h, inicioSeg - 600, inicioSeg), 0);
  const depois = hists.reduce((s, h) => s + variacao(h, inicioSeg, fim), 0);
  return depois >= 3 * antes + 0.01;
}

// ---------------------------------------------------------------------------
// BASQUETE AO VIVO, SEGUIR QUEM DISPAROU (polymarket_traders/basquete_vivo_real.py, 18/10/2026)
// Aos 20 ou 30 min de jogo, o preço de um time subiu >= 5% (odd caiu) desde o início -> comprar esse time.
// Base completa (918 jogos, 90 dias, sem filtro de volume), 1º negócio real + taxa: só FORA da NBA/WNBA:
// Euroliga/Eurocup +33% a +46% (30-46 jogos), outras ligas +13% a +19% (113-180), metades positivas;
// NBA/WNBA -11% a +2,5% (preço eficiente). Mercados rasos ($10-170 perto do preço): EM OBSERVAÇÃO.
const SEGUIR_BKT = { checagens: [20, 30], janelaMin: 2, forte: 0.10, moderado: 0.05, fora: ["nba", "wnba"], nivel: "observar" };
// hist = [{t, p}] do lado 0 (ordenado); devolve o lado que disparou ou null
function avaliarSeguirBkt(hist, inicioSeg, agoraSeg) {
  if (!inicioConfirmado([hist], inicioSeg, agoraSeg)) return null;
  const p0 = precoEm(hist, inicioSeg, 900), pN = precoEm(hist, agoraSeg, 900);
  if (p0 == null || pN == null || !(p0 > 0.05 && p0 < 0.95 && pN > 0.05 && pN < 0.95) || pN === p0) return null;
  const lado = pN > p0 ? 0 : 1;
  const var_ = lado === 0 ? p0 / pN - 1 : (1 - p0) / (1 - pN) - 1; // variação da odd do lado (negativa = caiu)
  if (var_ > -SEGUIR_BKT.moderado) return null;
  return { lado, p0: lado === 0 ? p0 : 1 - p0, preco: lado === 0 ? pN : 1 - pN, var: var_, forca: var_ <= -SEGUIR_BKT.forte ? "forte" : "moderado" };
}

// ---------------------------------------------------------------------------
// FUTEBOL UNDER AO VIVO (polymarket_traders/fut_under_placar.py; 19/10/2026)
// 0x0 entre 28' e 33' (placar da ESPN) -> Under 0,5 do 1º tempo. Negócio real (1º negócio de compra + taxa),
// 60 dias: +16% (385 jogos, P 0,00), positivo nos dois períodos de 30 dias; odd 1,60-2,10: +12%.
// Mecanismo: o 0x0 sai mais do que o modelo de Poisson simples prevê.
// O Under PRÉ-JOGO (1º tempo e Under 1,5 a 0,25-0,40, 10-30 min antes; backtest +11% a +13%) foi RETIRADO em
// 19/10/2026 a pedido do usuário: nos sinais reais deu 34, -26% (1º tempo) e 22, -19,5% (Under 1,5).
// Os sinais antigos ficam no registro com a regra "pre".
// (O "contra o movimento" do futebol foi retirado em 19/10/2026 a pedido do usuário.)
// Os mercados do 1º tempo e as linhas extras ficam no evento "<jogo>-more-markets" (tag soccer, mesmo horário).
const UNDER_FUT = {
  vivo: { minDe: 28, minAte: 33, precoMin: 0.30, precoMax: 0.77, mercado: ["first_half_totals", 0.5] },
  nivel: "observar",
};
const ESPN_PLACAR = "/apis/site/v2/sports/soccer/all/scoreboard";
const PALAVRAS_FORA = new Set(["fc", "cf", "sc", "afc", "ac", "club", "cd", "sk", "fk", "the", "de", "ca", "sv", "as", "us", "if", "bk", "ssc", "rc", "cp", "ud", "sd", "rcd", "vfb", "vfl", "tsg", "fsv", "1", "04", "05", "1899", "1909"]);
const palavras = (s) => new Set(String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !PALAVRAS_FORA.has(w)) || []);
// semelhança entre um nome do Polymarket e os nomes de um time da ESPN (0-1; mesma regra do fut_under_placar.py)
function semelhanca(nome, nomes) {
  const A = palavras(nome);
  let melhor = 0;
  for (const n of nomes) {
    const B = palavras(n);
    if (!A.size || !B.size) continue;
    let comum = 0;
    for (const w of A) if (B.has(w)) comum++;
    melhor = Math.max(melhor, comum / Math.min(A.size, B.size));
  }
  return melhor;
}
const tituloJogo = (t) => String(t || "").replace(/\s*-\s*More Markets$/i, "");
const timesDe = (txt) => { const a = String(txt || "").split(":")[0].split(/\s+vs\.?\s+/i); return a.length === 2 ? a.map((s) => s.trim()) : null; };

function underDe(ev, tipo, linha) {
  for (const m of ev.markets || []) {
    if (m.sportsMarketType !== tipo || !m.clobTokenIds || m.closed || /corner/i.test(m.question || "")) continue;
    if (!(Math.abs(+m.line - linha) < 1e-6)) continue;
    const ku = JSON.parse(m.outcomes || "[]").findIndex((o) => /^under/i.test(o));
    if (ku >= 0) return { m, ku, tok: JSON.parse(m.clobTokenIds) };
  }
  return null;
}

async function eventosFutebol(api, deMs, ateMs) {
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
  const out = [];
  for (let off = 0; off < 400; off += 100) {
    const p = (await api.get("gamma", `/events?tag_slug=soccer&closed=false&active=true&start_time_min=${iso(deMs)}&start_time_max=${iso(ateMs)}&limit=100&offset=${off}`).catch(() => null)) || [];
    out.push(...p);
    if (p.length < 100) break;
  }
  return out;
}

// Sinais de Under agora. checar(m, regra) (opcional, assíncrono) decide se vale consultar o livro desse mercado
// (o Worker usa para não repetir o mesmo mercado a cada minuto). Cada livro consultado = 1 consulta.
async function buscarUnderFut(api, agoraMs = Date.now(), { maxLivros = 40, checar = null } = {}) {
  const out = [];
  let livros = 0;
  const avaliar = async (ev, u, regra, extra = {}) => {
    if (livros >= maxLivros || (checar && !(await checar(u.m, regra)))) return;
    livros++;
    const R = UNDER_FUT[regra];
    const book = await api.get("clob", `/book?token_id=${u.tok[u.ku]}`).catch(() => null);
    const asks = (book?.asks || []).map((a) => ({ p: +a.price, q: +a.size })).sort((a, b) => a.p - b.p);
    const ask = asks[0]?.p;
    if (ask == null || ask < R.precoMin || ask > R.precoMax) return;
    const teto = Math.min(ask + 0.01, R.precoMax);
    const ht = u.m.sportsMarketType.startsWith("first_half");
    out.push({
      regra, asset: u.tok[u.ku], cond: u.m.conditionId, oi: u.ku, slug: u.m.slug, eventSlug: ev.slug, tituloEvento: tituloJogo(ev.title),
      pergunta: u.m.question, lado: "Under", aposta: `${ht ? "1º tempo" : "Jogo"}: menos de ${num(+u.m.line)} gol${+u.m.line > 1 ? "s" : ""} (Under ${num(+u.m.line)})`,
      esporte: "Futebol", tipo: u.m.sportsMarketType, liga: ev.slug.split("-")[0].toUpperCase(),
      inicio: Date.parse(u.m.gameStartTime || ev.startTime), entrouEm: agoraMs, precoDele: ask, ask, teto,
      liquidez: asks.filter((a) => a.p <= teto).reduce((s, a) => s + a.p * a.q, 0), vol: +(u.m.volumeNum || 0), ...extra,
    });
  };
  // AO VIVO: jogos que começaram há 20-60 min com Under 0,5 do 1º tempo; placar e minuto pela ESPN
  const vivo = (await eventosFutebol(api, agoraMs - 60 * 60e3, agoraMs - 20 * 60e3)).map((ev) => ({ ev, u: underDe(ev, ...UNDER_FUT.vivo.mercado) })).filter((x) => x.u);
  if (vivo.length) {
    const esp = await api.get("espn", ESPN_PLACAR).catch(() => null);
    const nomes = (t) => [t?.displayName, t?.shortDisplayName, t?.name, t?.abbreviation].filter(Boolean);
    const jogos = (esp?.events || []).filter((e) => e.status?.type?.state === "in" && e.status?.period === 1).map((e) => {
      const cs = Object.fromEntries((e.competitions?.[0]?.competitors || []).map((c) => [c.homeAway, c]));
      return { ini: Date.parse(e.date), min: (+e.status.clock || 0) / 60, gc: +(cs.home?.score ?? -1), gf: +(cs.away?.score ?? -1), casa: nomes(cs.home?.team), fora: nomes(cs.away?.team) };
    }).filter((j) => j.min >= UNDER_FUT.vivo.minDe && j.min <= UNDER_FUT.vivo.minAte && j.gc === 0 && j.gf === 0);
    for (const { ev, u } of vivo) {
      const times = timesDe(u.m.question) || timesDe(tituloJogo(ev.title));
      if (!times || !jogos.length) continue;
      const ini = Date.parse(u.m.gameStartTime || ev.startTime);
      let melhor = null;
      for (const j of jogos) {
        if (Math.abs(j.ini - ini) > 2 * 3600e3) continue;
        const s = semelhanca(times[0], j.casa) + semelhanca(times[1], j.fora);
        if (s >= 1.3 && (!melhor || s > melhor.s)) melhor = { s, j };
      }
      if (melhor) await avaliar(ev, u, "vivo", { minuto: Math.round(melhor.j.min), placar: "0x0" });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// PROPS DA NBA NA DRAFTKINGS (API pública da ESPN, 20/10/2026; página props.html e Worker)
// sports.core.api.espn.com/.../events/<id>/competitions/<id>/odds/100/propBets: DraftKings (provedor 100),
// ~1.200 itens por jogo, com linha e odd ATUAIS e de ABERTURA (pontos, rebotes, assistências, cestas de 3 e PRA). A ESPN responde 403 ao Cloudflare (Worker); o
// navegador e a Action (scripts/linhas_dk.mjs, que grava o histórico) leem normalmente. Em "Total Points/Rebounds/Assists" cada jogador
// tem 2 itens na mesma linha: o 1º é o Over (conferido contra o Polymarket: 11/11). O nome do jogador vem do
// elenco do time (site.api.espn.com/.../teams/<id>/roster), pelo id do atleta.
const ESPN_CORE = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba";
const PROPS_DK = {
  "Total Points": "points", "Total Rebounds": "rebounds", "Total Assists": "assists",
  "Total 3-Point Field Goals": "threes", "Total Points, Rebounds, and Assists": "pra",
  // 22/10/2026: os outros mercados com projeção no Edgely (roubos e tocos direto; combinações somadas)
  "Total Steals": "steals", "Total Blocks": "blocks", "Total Points and Assists": "pa", "Total Points and Rebounds": "pr",
  "Total Assists and Rebounds": "ra", "Total Steals and Blocks": "stocks",
};
// estatísticas das props: nome curto
const TIPOS_PROP = {
  points: "Pontos", rebounds: "Rebotes", assists: "Assistências", threes: "Cestas de 3", pra: "PRA", steals: "Roubos", blocks: "Tocos",
  pa: "Pontos + assist.", pr: "Pontos + rebotes", ra: "Rebotes + assist.", stocks: "Roubos + tocos",
};
// ordem fixa do retrato das projeções p12/p30 (as 6 primeiras posições são as antigas: arquivos de 21–22/10 continuam valendo)
const ORDEM_PROJ = ["points", "rebounds", "assists", "threes", "pra", "min", "steals", "blocks", "pa", "pr", "ra", "stocks"];
// datas (AAAAMMDD, horário de Nova York, que é o dia do jogo para a ESPN) de hoje e de amanhã
const datasNba = (agoraMs = Date.now()) => [0, 1].map((d) => new Date(agoraMs + d * 864e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).replaceAll("-", ""));
// chance do Over sem a margem da casa, a partir das duas odds decimais
const semMargem = (over, under) => (over > 1 && under > 1 ? (1 / over) / (1 / over + 1 / under) : null);
// itens do propBets -> { "<idAtleta>|<tipo>": { atleta, tipo, linha, linhaAb, over, under, overAb, underAb, p, pAb, em } }
function lerPropsDk(itens) {
  const grupos = new Map();
  for (const x of itens || []) {
    const tipo = PROPS_DK[x.type?.name];
    const atleta = (x.athlete?.$ref || "").match(/athletes\/(\d+)/)?.[1];
    if (!tipo || !atleta) continue;
    const k = `${atleta}|${tipo}`;
    (grupos.get(k) || grupos.set(k, []).get(k)).push(x);
  }
  const out = {};
  for (const [k, G] of grupos) {
    // Over e Under na mesma linha (1º = Over). Com mais de 2 itens (a linha mudou enquanto as páginas eram baixadas),
    // usa o par mais recente que está na mesma linha, em vez de perder o jogador
    let L = G;
    if (G.length > 2) {
      const porLinha = new Map();
      for (const x of G) { const t = String(x.current?.target?.value); (porLinha.get(t) || porLinha.set(t, []).get(t)).push(x); }
      const pares = [...porLinha.values()].filter((P) => P.length === 2);
      L = pares.sort((a, b) => Math.max(...b.map((x) => Date.parse(x.lastUpdated) || 0)) - Math.max(...a.map((x) => Date.parse(x.lastUpdated) || 0)))[0] || [];
    }
    if (L.length !== 2) continue;
    const [o, u] = L;
    const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
    const r = {
      atleta: k.split("|")[0], tipo: k.split("|")[1],
      linha: num(o.current?.target?.value), linhaAb: num(o.open?.target?.value),
      over: num(o.odds?.decimal?.value), under: num(u.odds?.decimal?.value),
      overAb: num(o.odds?.decimal?.open), underAb: num(u.odds?.decimal?.open), em: o.lastUpdated || null,
    };
    if (r.linha == null) continue;
    r.p = semMargem(r.over, r.under);
    r.pAb = semMargem(r.overAb, r.underAb);
    out[k] = r;
  }
  return out;
}
// MERCADOS DO JOGO na DraftKings: vencedor, handicap e total vêm de .../odds (abertura e agora); total do
// 1º tempo e de cada quarto vêm do propBets (itens sem atleta; 1º item = Over, como nos props: conferido
// contra o Polymarket no 1º tempo de 3 jogos). porLinha = quanto 1 ponto de linha muda a chance perto do
// meio (normal com o desvio típico: jogo ~18 pts, 1º tempo ~12,5, quarto ~8,5, margem do jogo ~13).
const MERCADOS_JOGO = {
  ml: { nome: "Vencedor", ordem: 1 },
  spread: { nome: "Handicap", ordem: 2, porLinha: 0.031 },
  total: { nome: "Total do jogo", ordem: 3, porLinha: 0.022 },
  h1: { nome: "Total do 1º tempo", ordem: 4, porLinha: 0.032, prop: "1st Half Total" },
  q1: { nome: "Total do 1º quarto", ordem: 5, porLinha: 0.047, prop: "1st Quarter Total" },
  q2: { nome: "Total do 2º quarto", ordem: 6, porLinha: 0.047, prop: "2nd Quarter Total" },
  q3: { nome: "Total do 3º quarto", ordem: 7, porLinha: 0.047, prop: "3rd Quarter Total" },
  q4: { nome: "Total do 4º quarto", ordem: 8, porLinha: 0.047, prop: "4th Quarter Total" },
};
const decimalDe = (x) => {
  if (x == null) return null;
  const d = parseFloat(x.decimal ?? x.value);
  if (Number.isFinite(d) && d > 1) return d;
  const a = parseFloat(x.american ?? x);
  return Number.isFinite(a) && a !== 0 ? (a > 0 ? 1 + a / 100 : 1 + 100 / -a) : null;
};
const numDe = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
// item de .../odds + itens do propBets -> { "jogo|<k>": { k, linha, linhaAb, a, b, aAb, bAb, p, pAb } }
// a/b = odds decimais: Over/Under nos totais; visitante/mandante no vencedor e no handicap (linha = do visitante)
function lerJogoDk(odd, itens) {
  const out = {};
  const por = (k, r) => {
    if (r.a == null || r.b == null) return;
    r.p = semMargem(r.a, r.b); r.pAb = semMargem(r.aAb, r.bAb);
    out[`jogo|${k}`] = { k, ...r };
  };
  if (odd) {
    const fo = odd.awayTeamOdds || {}, ca = odd.homeTeamOdds || {};
    por("ml", { linha: null, linhaAb: null, a: decimalDe(fo.current?.moneyLine), b: decimalDe(ca.current?.moneyLine), aAb: decimalDe(fo.open?.moneyLine), bAb: decimalDe(ca.open?.moneyLine) });
    por("spread", { linha: numDe(fo.current?.pointSpread?.american), linhaAb: numDe(fo.open?.pointSpread?.american),
      a: decimalDe(fo.current?.spread), b: decimalDe(ca.current?.spread), aAb: decimalDe(fo.open?.spread), bAb: decimalDe(ca.open?.spread) });
    por("total", { linha: numDe(odd.current?.total?.american ?? odd.overUnder), linhaAb: numDe(odd.open?.total?.american),
      a: decimalDe(odd.current?.over), b: decimalDe(odd.current?.under), aAb: decimalDe(odd.open?.over), bAb: decimalDe(odd.open?.under) });
  }
  for (const [k, m] of Object.entries(MERCADOS_JOGO)) {
    if (!m.prop) continue;
    const L = (itens || []).filter((x) => !x.athlete && x.type?.name === m.prop);
    if (L.length !== 2) continue;
    const [o, u] = L;
    por(k, { linha: numDe(o.current?.target?.value), linhaAb: numDe(o.open?.target?.value),
      a: numDe(o.odds?.decimal?.value), b: numDe(u.odds?.decimal?.value), aAb: numDe(o.odds?.decimal?.open), bAb: numDe(u.odds?.decimal?.open) });
  }
  return out;
}

// tudo da DraftKings de um jogo: props dos jogadores + mercados do jogo (1 consulta a .../odds + páginas do propBets)
async function buscarDk(getJson, idEspn) {
  const comp = `${ESPN_CORE}/events/${idEspn}/competitions/${idEspn}`;
  // páginas de 500: com limit=1000 a ESPN devolve a página 2 VAZIA (count 99) e os últimos ~20% dos itens do jogo
  // se perdiam (22/10/2026). As páginas podem repetir um item na emenda: tira os repetidos (senão o jogador ficaria
  // com 3 itens e lerPropsDk o descartaria).
  const base = `${comp}/odds/100/propBets?lang=en&region=us&limit=500`;
  const [p1, odds] = await Promise.all([getJson(`${base}&page=1`), getJson(`${comp}/odds`).catch(() => null)]);
  const brutos = [...(p1?.items || [])];
  const resto = await Promise.all(Array.from({ length: Math.min(p1?.pageCount || 1, 8) - 1 }, (_, i) => getJson(`${base}&page=${i + 2}`).catch(() => null)));
  for (const r of resto) brutos.push(...(r?.items || []));
  const vistos = new Set();
  // repetido = item idêntico por inteiro (Over e Under podem ter a mesma linha e a mesma odd atual e só diferir na abertura)
  const itens = brutos.filter((x) => { const k = JSON.stringify(x); return vistos.has(k) ? false : vistos.add(k); });
  const odd = (odds?.items || []).find((o) => String(o.provider?.id) === "100") || null;
  return { props: lerPropsDk(itens), jogo: lerJogoDk(odd, itens) };
}

// nome de um atleta pelo id (quando ele não está no elenco do time: troca recente, contrato de duas vias, ou o
// elenco não carregou); a API "core" da ESPN responde ao navegador e à Action
const nomeAtletaEspn = (getJson, id) => getJson(`${ESPN_CORE}/athletes/${id}?lang=en&region=us`).then((a) => a?.displayName || null).catch(() => null);

// PROJEÇÃO × LINHA (aba Edge e acompanhamento das apostas do Edgely, 21/10/2026)
// chance do Over pela projeção (aproximação ainda não calibrada com resultados): pontos e PRA ~ normal com desvio
// 1,4·√projeção (25 pts → ~7, 10 → ~4,4); rebotes, assistências e cestas de 3 ~ binomial negativa com variância
// 1,25 × a média (contagem: Over 6,5 = 7 ou mais; linha inteira devolve no empate). Desde 22/10 também P+A e P+R
// (normal) e roubos, tocos, R+A e roubos + tocos (binomial negativa) — mesma aproximação, também não calibrada.
const fiNormal = (z) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - q : q;
};
// somas grandes ~ normal; contagens pequenas (rebotes, assist., 3PM, roubos, tocos, R+A) ~ binomial negativa
const NORMAIS = new Set(["points", "pra", "pa", "pr"]);
function chanceOver(tipo, media, linha) {
  if (media == null || linha == null || media <= 0) return null;
  if (NORMAIS.has(tipo)) return 1 - fiNormal((linha - media) / (1.4 * Math.sqrt(media)));
  const q = 1 / 1.25, r = (media * q) / (1 - q); // p(0) = q^r; p(k+1) = p(k)·(k+r)/(k+1)·(1−q)
  const k0 = Math.floor(linha);
  let pk = q ** r, abaixo = 0;
  for (let k = 0; k < k0; k++) { abaixo += pk; pk *= ((k + r) / (k + 1)) * (1 - q); }
  return Number.isInteger(linha) ? (1 - abaixo - pk) / (1 - pk) : 1 - abaixo - pk;
}
// lado com o maior valor esperado nas odds dadas: { dif, lado, odd, chance, mercado, ev }
function edgeProp(tipo, proj, linha, over, under) {
  if (proj == null || linha == null || !over || !under) return null;
  const po = chanceOver(tipo, proj, linha);
  if (po == null) return null;
  const evO = po * over - 1, evU = (1 - po) * under - 1, ehOver = evO >= evU, p = semMargem(over, under);
  return { dif: proj - linha, lado: ehOver ? "Over" : "Under", odd: ehOver ? over : under, chance: ehOver ? po : 1 - po,
    mercado: p == null ? null : ehOver ? p : 1 - p, ev: ehOver ? evO : evU };
}
// quanto 1 ponto de linha muda a chance do Over perto do meio (normal com o desvio típico de cada estatística:
// pontos ~6, rebotes ~2,8, assistências ~2,3, cestas de 3 ~1,5, PRA ~8). Serve para comparar a chance em linhas diferentes.
const POR_LINHA_PROPS = { points: 0.065, rebounds: 0.14, assists: 0.17, threes: 0.25, pra: 0.05,
  steals: 0.4, blocks: 0.4, pa: 0.057, pr: 0.057, ra: 0.11, stocks: 0.3 };
// movimento EQUIVALENTE de uma prop desde a abertura, em chance do Over na linha de ABERTURA: acha a média que o mercado
// precifica agora (linha + chance sem margem, pela mesma distribuição de chanceOver) e calcula a chance do Over na linha
// de abertura com ela. (Até 22/10 era linear: Δlinha × POR_LINHA + Δchance, que erra em saltos de linha baixa, ex.:
// cestas de 3 de 0,5 para 1,5.)
const mediaImplicita = (tipo, linha, p) => {
  let lo = 0.02, hi = 150;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (chanceOver(tipo, m, linha) < p) lo = m; else hi = m; }
  return (lo + hi) / 2;
};
function movimentoProp(tipo, linhaAb, linha, pAb, p) {
  if (linhaAb == null || linha == null || p == null || pAb == null) return null;
  if (linha === linhaAb) return p - pAb;
  const q = chanceOver(tipo, mediaImplicita(tipo, linha, p), linhaAb);
  return q == null ? null : q - pAb;
}
// MERCADOS DO JOGO com projeção (22/10/2026). Tipos nos registros/arquivo: "jogo-<k>" (k de MERCADOS_JOGO). Lado "O" =
// lado A (Over nos totais; VISITANTE no vencedor e no handicap, linha = do visitante), "U" = lado B.
// Projeção do Edgely (fórmula da página deles, nba.js _findBestOUPick): pontos do mandante = (ORtg mandante + DRtg
// visitante) / 200 × ritmo médio; idem visitante. Guardamos {casa, fora, total, margem = mandante − visitante}.
const DP_JOGO = { total: 18, margem: 12.5 }; // desvio típico do total e da margem de um jogo da NBA
// FORMA RECENTE DOS TIMES (25/10/2026): projeção de pontos de cada time pelos últimos N_FORMA jogos (data/forma_times.json,
// gravado pela Action em scripts/forma_times.mjs; no começo da temporada completa com o fim da anterior).
//   pontos do visitante = (média que ele marca + média que o mandante sofre) / 2; idem para o mandante; total = soma.
//   desvio-padrão da amostra: total = dos totais dos jogos dos dois times; time = raiz da média das variâncias de quanto ele
//   marca e quanto o adversário sofre. z = (projeção − linha da DraftKings) / desvio: |z| < 0,15 na linha, 0,15–0,4 leve,
//   ≥ 0,4 forte. Pontos de cada time pela DraftKings: total ± handicap (visitante +L → mandante = (T + L)/2).
const N_FORMA = 10;
function formaDoJogo(forma, siglaFora, siglaCasa) {
  const A = forma?.times?.[siglaFora]?.jogos, B = forma?.times?.[siglaCasa]?.jogos;
  if (!A?.length || !B?.length) return null;
  const est = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return { m, dp: v.length > 1 ? Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / (v.length - 1)) : null }; };
  const time = (J) => ({ marca: est(J.map((j) => j[1])), sofre: est(J.map((j) => j[2])), n: J.length, nAtual: J.filter((j) => j[4] === forma.temporada).length });
  const a = time(A), b = time(B), dpTime = (x, y) => (x != null && y != null ? Math.sqrt((x * x + y * y) / 2) : null);
  const fora = (a.marca.m + b.sofre.m) / 2, casa = (b.marca.m + a.sofre.m) / 2;
  return { fora, casa, total: fora + casa, a, b, dpTotal: est([...A, ...B].map((j) => j[1] + j[2])).dp, dpFora: dpTime(a.marca.dp, b.sofre.dp), dpCasa: dpTime(b.marca.dp, a.sofre.dp) };
}
// leitura de uma projeção × linha em desvios
const leituraZ = (z) => (z == null || !Number.isFinite(z) ? null : Math.abs(z) < 0.15 ? "na linha" : `${z > 0 ? "Over" : "Under"} ${Math.abs(z) < 0.4 ? "leve" : "forte"}`);

function projecaoJogoEdgely(advCasa, advFora) {
  if (!advCasa || !advFora) return null;
  const ritmo = ((advCasa.pace || 100) + (advFora.pace || 100)) / 2;
  const casa = (((advCasa.ortg || 110) + (advFora.drtg || 110)) / 200) * ritmo, fora = (((advFora.ortg || 110) + (advCasa.drtg || 110)) / 200) * ritmo;
  const r = (v) => Math.round(v * 10) / 10;
  return { casa: r(casa), fora: r(fora), total: r(casa + fora), margem: r(casa - fora) };
}
// valor da projeção que vai em cada mercado: total → pontos do jogo; handicap/vencedor → margem (mandante − visitante)
const projDoMercado = (k, pj) => (!pj ? null : k === "total" ? pj.total : k === "spread" || k === "ml" ? pj.margem : null);
// chance do lado A pela projeção (só total, handicap e vencedor do jogo)
function chanceLadoA(k, proj, linha) {
  if (proj == null) return null;
  if (k === "total") return linha == null ? null : 1 - fiNormal((linha - proj) / DP_JOGO.total);
  if (k === "spread") return linha == null ? null : fiNormal((linha - proj) / DP_JOGO.margem); // visitante cobre: margem < linha dele
  if (k === "ml") return fiNormal(-proj / DP_JOGO.margem);
  return null;
}
function edgeJogo(k, proj, linha, a, b) {
  const pa = chanceLadoA(k, proj, linha);
  if (pa == null || !a || !b) return null;
  const evA = pa * a - 1, evB = (1 - pa) * b - 1, ehA = evA >= evB, p = semMargem(a, b);
  return { lado: ehA ? "O" : "U", odd: ehA ? a : b, chance: ehA ? pa : 1 - pa, mercado: p == null ? null : ehA ? p : 1 - p, ev: ehA ? evA : evB };
}
// lado para onde a projeção aponta em relação a uma linha (props e totais: acima → "O"; handicap: margem projetada
// menor que a linha do visitante → visitante "O"; vencedor: margem < 0 → visitante "O")
function ladoDaProjecao(tipo, proj, linha) {
  if (proj == null) return null;
  if (tipo === "jogo-ml") return proj === 0 ? null : proj < 0 ? "O" : "U";
  if (linha == null || proj === linha) return null;
  if (tipo === "jogo-spread") return proj < linha ? "O" : "U";
  return proj > linha ? "O" : "U";
}
// lado para onde a projeção MUDOU (de p0 para p1): props/totais subir → "O"; margem do mandante subir → visitante pior
const ladoDaMudanca = (tipo, p0, p1) => (p0 == null || p1 == null || p0 === p1 ? null
  : tipo === "jogo-spread" || tipo === "jogo-ml" ? (p1 < p0 ? "O" : "U") : (p1 > p0 ? "O" : "U"));
// movimento de qualquer mercado: props pela média implícita; mercados do jogo linear (porLinha de MERCADOS_JOGO;
// handicap: linha do visitante mais negativa = mais difícil para ele)
function movimentoMercado(tipo, L0, L1, p0, p1) {
  if (!tipo.startsWith("jogo-")) return movimentoProp(tipo, L0, L1, p0, p1);
  if (p0 == null || p1 == null) return null;
  const k = tipo.slice(5), m = MERCADOS_JOGO[k];
  if (!m) return null;
  const dl = L0 == null || L1 == null ? 0 : L1 - L0;
  return (k === "spread" ? -1 : 1) * dl * (m.porLinha || 0) + (p1 - p0);
}
// resultado do lado A ("O"): 1 ganha, 0 devolve, −1 perde. real: props/totais = o número; handicap/vencedor = margem
// do VISITANTE (visitante − mandante)
function resultadoA(tipo, real, linha) {
  if (real == null) return null;
  const v = tipo === "jogo-ml" ? real : tipo === "jogo-spread" ? real + linha : real - linha;
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
// resultado real de um mercado do jogo a partir dos placares por período do summary da ESPN
// (linhas: [{casa: [q1..q4, prorrog.], fora: [...]}]); total → soma; h1 → 1º + 2º; qN → quarto N; spread/ml → visitante − mandante
function realDoJogo(k, casa, fora) {
  const s = (L) => L.reduce((t, v) => t + v, 0);
  if (!casa?.length || !fora?.length) return null;
  if (k === "total") return s(casa) + s(fora);
  if (k === "spread" || k === "ml") return s(fora) - s(casa);
  if (k === "h1") return casa.length >= 2 && fora.length >= 2 ? casa[0] + casa[1] + fora[0] + fora[1] : null;
  const q = { q1: 0, q2: 1, q3: 2, q4: 3 }[k];
  return q != null && casa.length > q && fora.length > q ? casa[q] + fora[q] : null;
}

// nome para casar jogadores entre fontes (sem acento, sufixo nem pontuação)
const nomeChave = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/[^a-z]/g, "");
// valor da estatística no box score da ESPN (summary → boxscore.players[].statistics[0]: keys + athletes[].stats)
function estatisticaBox(keys, stats, tipo) {
  const v = (k) => { const i = keys.indexOf(k); return i < 0 ? null : parseFloat(String(stats[i]).split("-")[0]); };
  const n = { points: v("points"), rebounds: v("rebounds"), assists: v("assists"), threes: v("threePointFieldGoalsMade-threePointFieldGoalsAttempted"),
    steals: v("steals"), blocks: v("blocks") };
  const soma = { pra: ["points", "rebounds", "assists"], pa: ["points", "assists"], pr: ["points", "rebounds"], ra: ["rebounds", "assists"], stocks: ["steals", "blocks"] }[tipo];
  if (soma) return soma.some((k) => !Number.isFinite(n[k])) ? null : soma.reduce((t, k) => t + n[k], 0);
  return Number.isFinite(n[tipo]) ? n[tipo] : null;
}

// ---------------------------------------------------------------------------
// NOTA DA ENTRADA (modelo de polymarket_traders/modelo_entrada.py, data/indices.json)
// Vantagem esperada de quem copia, somando o efeito de fatores que se repetiram no tempo:
//   trader  = convicção (aposta vs mediana dele) + como entrou (absorveu ou "pescou" preço)
//   mercado = ao vivo / pré-jogo + liquidez do mercado
//   odd     = faixa de odd + quanto a odd andou desde a entrada dele + antecedência
// Índice = 50 + 6 × efeito (em pontos de probabilidade); nota = 50 + 6 × vantagem esperada.
const faixaDe = (v, faixas) => (faixas.find(([a, b]) => v >= a && v < b) || faixas[faixas.length - 1])[2];

const ROTULO_FATOR = {
  conviccao: "Tamanho da aposta dele", entrada: "Como ele entrou", momento: "Momento", liquidez: "Liquidez do mercado",
  faixa_odd: "Faixa de odd", deriva: "Odd desde a entrada dele", antecedencia: "Antecedência", mercado_dele: "Mercado da aposta", perfil_dele: "Perfil dele",
};

function notaEntrada(x, trader, ind, mt = null) {
  if (!ind?.efeitos) return null;
  const med = ind.mediana_usd?.[trader.carteira];
  const dEntrada = x.antes != null ? (x.precoDele - x.antes) * 100 : null;
  const dDeriva = x.ask != null ? (x.ask - x.precoDele) * 100 : null;
  const faixas = {
    conviccao: med && x.usdEntrada ? (x.usdEntrada / med < 0.5 ? "aposta < metade da mediana dele" : x.usdEntrada / med <= 2 ? "aposta normal" : "aposta > 2x a mediana dele") : null,
    entrada: dEntrada == null ? null : dEntrada < -1 ? "pagou abaixo do mercado (>1¢)" : dEntrada <= 1 ? "pagou no nível do mercado" : "pagou acima do mercado (>1¢)",
    momento: x.momento || null,
    liquidez: x.volMercado ? (x.volMercado < 5e4 ? "mercado < $50 mil" : x.volMercado < 5e5 ? "$50–500 mil" : "> $500 mil") : null,
    faixa_odd: faixaDe(x.precoDele, ind.faixas_odd),
    deriva: dDeriva == null ? null : dDeriva < -0.5 ? "odd melhorou (preço caiu)" : dDeriva <= 0.5 ? "igual (±0,5¢)" : "odd piorou até 2¢",
    antecedencia: x.momento === "pré-jogo" && x.inicio && x.entrouEm ? faixaDe((x.inicio - x.entrouEm) / 3.6e6, ind.faixas_lead) : null,
  };
  const soma = { trader: 0, mercado: 0, odd: 0 };
  const fatores = [];
  for (const [nome, faixa] of Object.entries(faixas)) {
    if (!ind.grupos[nome]) continue; // fator testado e deixado fora do modelo
    const e = faixa ? ind.efeitos[nome]?.[faixa]?.efeito ?? 0 : 0;
    soma[ind.grupos[nome]] += e;
    fatores.push({ nome, rotulo: ROTULO_FATOR[nome], grupo: ind.grupos[nome], faixa, efeito: e });
  }
  // MERCADO DA APOSTA (data/mercados_trader.json): fora do nicho, a vantagem esperada vai para a
  // média medida fora do nicho (~0) e só se move para o histórico dele ali com peso jogos/(jogos+K);
  // K alto porque o histórico fora do nicho quase não se repetiu na validação.
  if (mt && x.esporte && x.esporte !== FORA) {
    const mom = momentoDaEntrada(x);
    let efeito = 0, faixa = "no nicho dele";
    if (!liberado(trader, x.esporte, x.tipo, mom).ok) {
      const h = historicoNoMercado(mt, trader.carteira, x.esporte, x.tipo, mom);
      const peso = h?.edge != null ? h.jogos / (h.jogos + (mt.k_fora || 80)) : 0;
      // comparado à vantagem de uma aposta DENTRO do nicho (não à média geral do modelo)
      efeito = (1 - peso) * (mt.edge_fora ?? 0) + peso * (h?.edge ?? 0) - (mt.edge_nicho ?? 0.05);
      faixa = h?.edge != null
        ? `fora do nicho · histórico dele aqui ${h.roi_copia >= 0 ? "+" : "−"}${Math.abs(h.roi_copia).toFixed(0)}% em ${h.jogos} jogos (peso ${Math.round(100 * peso)}%)`
        : "fora do nicho · sem histórico dele aqui";
    }
    soma.trader += efeito;
    fatores.push({ nome: "mercado_dele", rotulo: ROTULO_FATOR.mercado_dele, grupo: "trader", faixa, efeito });
  }
  // PERFIL DELE (polymarket_traders/nota_trader.py, 18/10/2026): nível geral do trader + quanto ELE rende
  // nesta faixa de odd, encolhidos pela amostra (n/(n+K)). Na validação (60/40 no tempo, por trader) foi a
  // única peculiaridade pessoal que melhorou a nota; tamanho e antecedência por trader não se repetiram.
  const pf = ind.perfil?.[trader.carteira];
  if (pf && x.precoDele != null) {
    const fo = faixaDe(x.precoDele, ind.faixas_odd);
    const o = pf.odd?.[fo];
    // no máximo ±3 pts (18 pontos de nota): a validação deu 86% de chance de melhora, não o bastante para dominar
    const efeito = Math.max(-0.03, Math.min(0.03, (pf.base || 0) + (o?.efeito || 0)));
    const p1 = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(100 * v).toFixed(1).replace(".", ",")}`;
    const faixa = `nível dele ${p1(pf.base || 0)} pts (${pf.n} apostas)` + (o ? ` · ${fo}: ${p1(o.efeito)} pts (${o.n} apostas dele)` : ` · ${fo}: sem histórico dele`);
    soma.trader += efeito;
    fatores.push({ nome: "perfil_dele", rotulo: ROTULO_FATOR.perfil_dele, grupo: "trader", faixa, efeito });
  }
  const pts = (v) => Math.max(0, Math.min(100, Math.round(50 + ind.escala * 100 * v)));
  const esperado = ind.media + soma.trader + soma.mercado + soma.odd;
  let nota = pts(esperado), aviso = null;
  // o modelo mede o tamanho em faixas largas; a regra abaixo garante que aposta pequena
  // nunca sai como "boa"/"forte" e que aposta simbólica sai como "fraca"
  const tamanho = x.tamanho || tamanhoAposta(x.valorDele, ind.mediana_total?.[trader.carteira]);
  if (tamanho?.classe === "simbolica") { nota = Math.min(nota, 49); aviso = `Aposta simbólica: ${tamanho.texto}. Não é sinal.`; }
  // aposta "pequena" (10–50% do normal) não rendeu menos no histórico (+7,7% copiando, n=588): só avisa
  else if (tamanho?.classe === "pequena") aviso = `Aposta pequena para ele: ${tamanho.texto}.`;
  return {
    trader: pts(soma.trader), mercado: pts(soma.mercado), odd: pts(soma.odd), nota, esperado, tamanho, aviso,
    rotulo: nota >= 66 ? "forte" : nota >= 58 ? "boa" : nota >= 50 ? "neutra" : "fraca", fatores,
  };
}


// ---------------------------------------------------------------------------
// O QUE APOSTAR, sem ambiguidade. No Polymarket muitos mercados são perguntas de sim/não
// ("Will Como 1907 win?" -> No = Como NÃO vence), handicaps ("Spread: A (-3.5)" -> lado B
// = B +3,5) e totais ("O/U 51.5" -> Over = mais de 51,5). Mostrar só o título do jogo e o
// lado ("No", "Over") faz apostar no mercado errado.
const num = (v) => String(v).replace(".", ",");
function descreverAposta(pergunta, lado) {
  const q = String(pergunta || ""), l = String(lado || "");
  const sim = /^yes$/i.test(l), nao = /^no$/i.test(l);
  let m = q.match(/^Will (.+?) win(?: on [\d-]+)?\??$/i);
  if (m && (sim || nao)) return sim ? `${m[1]} vence` : `${m[1]} NÃO vence (empate ou derrota)`;
  m = q.match(/^Will (?:the )?(.+?) (?:end in a )?draw\b/i) || q.match(/^(.+?) end in a draw\??$/i);
  if (m && (sim || nao)) return sim ? "Empate" : "NÃO dá empate";
  m = q.match(/Spread:\s*(.+?)\s*\(([-+]?\d+(?:\.\d+)?)\)/i);
  if (m) {
    const linha = parseFloat(m[2]);
    if (l === m[1]) return `${l} ${linha > 0 ? "+" : "−"}${num(Math.abs(linha))} (handicap)`;
    return `${l} ${linha > 0 ? "−" : "+"}${num(Math.abs(linha))} (handicap)`;
  }
  m = q.match(/O\/U\s*(\d+(?:\.\d+)?)/i);
  if (m && /^(over|under)$/i.test(l)) return `${/^over$/i.test(l) ? "Mais" : "Menos"} de ${num(m[1])} (${l.toLowerCase()})`;
  if (sim || nao) return `${sim ? "SIM" : "NÃO"} para: ${q}`;
  return `${l} vence`;
}
const linkMercado = (x) => `https://polymarket.com/event/${encodeURIComponent(x.eventSlug)}${x.slug && x.slug !== x.eventSlug ? `/${encodeURIComponent(x.slug)}` : ""}`;

// ---------------------------------------------------------------------------
// PLACAR: reconstruir entradas passadas e conferir resultados
// (mesma lógica de polymarket_traders/nichos_analise.py)

// 1/0 se o mercado já resolveu para esse lado; null se ainda não
function resultadoMercado(evento, slug, oi) {
  const mk = (evento?.markets || []).find((m) => m.slug === slug);
  if (!mk || !mk.closed) return null;
  let p;
  try { p = JSON.parse(mk.outcomePrices || "[]").map(Number); } catch { return null; }
  const v = p[oi];
  return v === 0 || v === 1 ? v : null;
}

// primeira compra em cada mercado (compras no 1º minuto) a partir da atividade
function entradasDe(atividade) {
  const por = new Map();
  for (const t of [...atividade].sort((a, b) => a.timestamp - b.timestamp)) {
    if (t.side !== "BUY") continue;
    const e = por.get(t.asset) || { t0: t.timestamp, usd: 0, cotas: 0, valor: 0, usdTotal: 0, ex: t };
    if (t.timestamp <= e.t0 + 60) { e.usd += t.usdcSize; e.cotas += t.size; e.valor += t.size * t.price; }
    e.usdTotal += t.usdcSize;
    por.set(t.asset, e);
  }
  const maisAntigo = atividade.length ? Math.min(...atividade.map((t) => t.timestamp)) : 0;
  const lista = [...por.values()].filter((e) => e.t0 > maisAntigo && e.cotas > 0)
    // preco = preço de mercado (sem taxa); precoPago = custo dele (com a taxa, se foi taker)
    .map((e) => ({ ...e, preco: e.valor / e.cotas, precoPago: e.usd / e.cotas }));
  // dois lados do mesmo mercado: vale a PRIMEIRA entrada (a que viraria sinal), salvo proteção, ou seja,
  // o outro lado comprado até 15 min depois dela somando >= 50% do que ele pôs no primeiro nesse período.
  // Virar de lado mais tarde (vendeu e comprou o outro) não apaga a entrada original; a virada não conta.
  const PROTECAO_SEG = 900;
  const comprasAte = (asset, ate) => atividade.filter((t) => t.side === "BUY" && t.asset === asset && t.timestamp <= ate).reduce((s, t) => s + t.usdcSize, 0);
  const porCond = new Map();
  for (const e of lista) (porCond.get(e.ex.conditionId) || porCond.set(e.ex.conditionId, []).get(e.ex.conditionId)).push(e);
  const limpo = [];
  for (const L of porCond.values()) {
    if (L.length === 1) { limpo.push(L[0]); continue; }
    L.sort((a, b) => a.t0 - b.t0);
    const ate = L[0].t0 + PROTECAO_SEG;
    const outro = L.slice(1).reduce((s, e) => s + comprasAte(e.ex.asset, ate), 0);
    if (outro < 0.5 * comprasAte(L[0].ex.asset, ate)) limpo.push(L[0]);
  }
  return limpo.sort((a, b) => b.t0 - a.t0);
}

// preço que quem copia pagaria 1 min depois (1º negócio de compra no lado dele) e o nível antes
async function precosEntrada(api, cond, asset, carteira, t0) {
  const tr = await negociosDoMercado(api, cond, t0 - 120, t0 + 660, 30).catch(() => []);
  let s = 0, u = 0, p60 = null, t60 = Infinity;
  for (const x of tr) {
    if ((x.proxyWallet || "").toLowerCase() === carteira.toLowerCase()) continue;
    const meu = x.asset === asset;
    const q = meu ? x.price : 1 - x.price;
    if (x.timestamp >= t0 - 120 && x.timestamp < t0 - 5) { s += q * x.size * x.price; u += x.size * x.price; }
    const compra = (meu && x.side === "BUY") || (!meu && x.side === "SELL");
    if (compra && x.timestamp >= t0 + 60 && x.timestamp < t60) { t60 = x.timestamp; p60 = q; }
  }
  return { p60, antes: u > 0 ? s / u : null };
}

// usados pelo placar (scripts/desempenho.mjs) e pelo Worker
export { liberado, tipoMercado as tipoDoMercado, inicioDoJogo as inicioDoMercado, volumeMercado as volumeDoMercado };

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
