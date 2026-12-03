// Linhas da DraftKings e da FanDuel AO VIVO (30/11/2026, PropLine Pro assinado pelo usuário) pelo Worker (/pl/vivo).
// A chave do PropLine fica só no Worker (secret PROPLINE_KEY); o Worker guarda 10 s em memória e tem teto diário.
// Aqui: busca (no máximo 1 vez a cada 8 s, DIVIDIDA entre as abas abertas do navegador pelo localStorage), casa jogo e jogador, tira a margem e leva a chance do mercado
// para outra linha (a da casa) com a dispersão do jogador — a mesma conta do pré-jogo (chanceLinhaPre), mas com o que
// ele já fez: o mercado diz P(final > L_mercado); acha-se a média do que falta que reproduz isso e calcula-se a chance
// na linha da casa. Só informa e compara: não muda a justa.
import { nomeChave } from "./core.js";
import { chanceAcima, chanceLinha, phiDe } from "./painel.js";

export const NOMES = { // sigla da ESPN → nome do PropLine
  ATL: "Atlanta Hawks", BOS: "Boston Celtics", BKN: "Brooklyn Nets", CHA: "Charlotte Hornets", CHI: "Chicago Bulls",
  CLE: "Cleveland Cavaliers", DAL: "Dallas Mavericks", DEN: "Denver Nuggets", DET: "Detroit Pistons", GS: "Golden State Warriors",
  HOU: "Houston Rockets", IND: "Indiana Pacers", LAC: "Los Angeles Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies",
  MIA: "Miami Heat", MIL: "Milwaukee Bucks", MIN: "Minnesota Timberwolves", NO: "New Orleans Pelicans", NY: "New York Knicks",
  OKC: "Oklahoma City Thunder", ORL: "Orlando Magic", PHI: "Philadelphia 76ers", PHX: "Phoenix Suns", POR: "Portland Trail Blazers",
  SAC: "Sacramento Kings", SA: "San Antonio Spurs", TOR: "Toronto Raptors", UTAH: "Utah Jazz", WSH: "Washington Wizards" };
export const CASAS_MERCADO = { dk: "DK", fd: "FD" };
// 30/11/2026 (usuário: odds a cada ~10 s, com 5–7 abas abertas): o Painel/Casa × Painel/Celular redesenham a cada 10 s; o
// mercado é buscado por UMA aba e as outras usam a mesma resposta (localStorage), para não multiplicar as consultas à cota
const INTERVALO = 8e3;
const ST = { relay: null, em: 0, d: null, erro: null, pedindo: null };
const CH_DADOS = "traderpoly.mk.vivo", CH_TRAVA = "traderpoly.mk.buscando";
function lerCompartilhado() {
  try { const x = JSON.parse(localStorage.getItem(CH_DADOS) || "null"); return x?.em && x.d && Date.now() - x.em < 300e3 ? x : null; } catch { return null; }
}

async function relay() {
  if (ST.relay != null) return ST.relay;
  const cfg = await fetch(`data/config.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  let r = cfg.relay || "";
  try { r = JSON.parse(localStorage.getItem("traderpoly.cfg") || "{}").relay || r; } catch { /* padrão */ }
  return (ST.relay = r.replace(/\/$/, ""));
}

// {jogos:[{id, casa, fora, inicio, vivo, j:{nome:{id, time, dk:{k:[L, O, U, t, susp]}, fd:{…}}}}], em} ou null
export async function mercadoVivo() {
  if (ST.d && Date.now() - ST.em < INTERVALO) return ST.d;
  const c = lerCompartilhado(); // outra aba buscou há pouco: usa a dela
  if (c && c.em > ST.em) { ST.d = c.d; ST.em = c.em; ST.erro = c.erro || null; if (Date.now() - ST.em < INTERVALO) return ST.d; }
  let trava = 0;
  try { trava = +localStorage.getItem(CH_TRAVA) || 0; } catch { /* sem armazenamento */ }
  if (ST.d && Date.now() - trava < 6e3) { // outra aba está buscando agora: espera a resposta dela (até 2 s), senão a anterior
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const n = lerCompartilhado();
      if (n && n.em > ST.em) { ST.d = n.d; ST.em = n.em; ST.erro = n.erro || null; break; }
    }
    return ST.d;
  }
  if (ST.pedindo) return ST.pedindo;
  ST.pedindo = (async () => {
    try { localStorage.setItem(CH_TRAVA, String(Date.now())); } catch { /* sem armazenamento */ }
    const base = await relay();
    if (!base) { ST.erro = "sem relay configurado"; return ST.d; }
    try {
      // 30/11/2026: token do login (js/acesso.js) — o Worker pede quando o secret PL_ACESSO está configurado. Vai no
      // endereço (não em cabeçalho) para não exigir a consulta prévia de CORS: funciona também com o Worker antigo.
      const ac = globalThis.TP_ACESSO ? await globalThis.TP_ACESSO.pronto : null;
      const r = await fetch(`${base}/pl/vivo${ac?.token ? `?acesso=${ac.token}` : ""}`, { cache: "no-store" });
      const d = await r.json();
      if (d.erro) { ST.erro = d.erro; return ST.d; }
      ST.d = d; ST.erro = d.aviso || null; ST.em = Date.now();
      try { localStorage.setItem(CH_DADOS, JSON.stringify({ em: ST.em, d, erro: ST.erro })); } catch { /* cheio: cada aba busca a sua */ }
    } catch (e) { ST.erro = String(e.message || e); }
    try { localStorage.removeItem(CH_TRAVA); } catch { /* sem armazenamento */ }
    return ST.d;
  })();
  try { return await ST.pedindo; } finally { ST.pedindo = null; }
}
export const erroMercado = () => ST.erro;

// mapa aid → {dk, fd, id} do jogo g (análise do dia: g.casa/g.fora siglas, g.jogadores[{aid, nome}])
export function linhasDoJogo(m, g) {
  const ev = m?.jogos?.find((x) => x.casa === NOMES[g.casa] && x.fora === NOMES[g.fora]);
  if (!ev) return null;
  // a mesma pessoa pode vir com nomes diferentes por casa ("Cameron Johnson" na DK, "Cam Johnson" na FD): junta pelo id
  const porId = new Map();
  for (const v of Object.values(ev.j)) if (v.id) porId.set(v.id, { ...(porId.get(v.id) || {}), ...v, dk: { ...porId.get(v.id)?.dk, ...v.dk }, fd: { ...porId.get(v.id)?.fd, ...v.fd } });
  const porNome = new Map(Object.entries(ev.j).map(([n, v]) => [nomeChave(n), v.id ? porId.get(v.id) : v]));
  const out = {};
  for (const j of g.jogadores || []) {
    let v = porNome.get(nomeChave(j.nome));
    if (!v) { // apelido/sufixo: mesmo sobrenome e mesma inicial, único no jogo
      const p = String(j.nome).split(" "), sob = nomeChave(p.slice(1).join(" ")), ini = nomeChave(p[0])[0];
      const cand = [...porNome.entries()].filter(([n]) => sob.length >= 4 && n.endsWith(sob) && n[0] === ini);
      if (cand.length === 1) v = cand[0][1];
    }
    if (v) out[j.aid] = v;
  }
  return { ev, j: out };
}

// chance do Over sem margem numa linha do mercado: [L, O, U, t, susp] → {L, p, t, susp}
export function semMargemLinha(x) {
  if (!x || !(x[1] > 1) || !(x[2] > 1)) return null;
  const p = (1 / x[1]) / (1 / x[1] + 1 / x[2]);
  return { L: x[0], p, t: x[3], susp: !!x[4] };
}

// leva P(final > Lm) = p para a linha L: acha a média do que falta (μ) que reproduz p com a dispersão dele e
// calcula P(final > L). k = pts/reb/ast/tpm/pra; combos (pr/pa/ra) com φ fixo (passado em phiFix).
export function chanceNaLinha(tab, aid, k, t, feito, Lm, p, L, phiFix = null) {
  if (!(p > 0 && p < 1) || Lm == null || L == null) return null;
  const phi = (mu) => phiFix ?? phiDe(tab, k, t, mu, aid);
  const falta = (x) => Math.floor(x - feito) + 1;
  if (Math.abs(L - Lm) < 1e-9) return { over: p, under: 1 - p, push: 0, mu: null };
  if (falta(Lm) <= 0) return null; // a linha do mercado já foi batida: nada a transportar
  let lo = 0.02, hi = Math.max(5, 3 * (Lm - feito) + 5);
  for (let it = 0; it < 50; it++) {
    const mid = (lo + hi) / 2;
    if (chanceAcima(mid, phi(mid), falta(Lm)) < p) lo = mid; else hi = mid;
  }
  const mu = (lo + hi) / 2, ph = phi(mu);
  const over = chanceAcima(mu, ph, falta(L));
  const push = Number.isInteger(L) ? Math.max(0, chanceAcima(mu, ph, L - feito) - over) : 0;
  return { over, under: Math.max(0, 1 - over - push), push, mu };
}

// texto curto "DK 24,5 · 52%" (Over sem margem) e idade
const num = (v, c = 1) => (v == null || !Number.isFinite(v) ? "–" : Number(v).toFixed(c).replace(".", ","));
export function rotuloLinha(casa, x) {
  const s = semMargemLinha(x);
  if (!s) return "";
  const idade = s.t ? Math.round((Date.now() - s.t) / 1000) : null;
  return `${CASAS_MERCADO[casa]} ${num(s.L)} · ${Math.round(100 * s.p)}%${s.susp ? " (susp.)" : ""}${idade != null && idade > 600 ? ` · ${Math.round(idade / 60)} min` : ""}`;
}

// ---------- Linha justa MISTA com o mercado ao vivo (30/11/2026; nba_pbp/mistura_mercado.py) ----------
// Pedido do usuário: a mistura da nossa conta com a FanDuel (senão a DK) vira a linha justa do Painel, da Casa × Painel e
// do Simulador; onde a FD discorda muito e acerta mais, ela vira a referência. Estudo (269 jogos de 2026-27, sem as
// linhas já batidas): a FD ganha da nossa no regime estável (+0,011 de log-loss com o último lance há 2 min+), no Q4 e com
// o jogador no banco; a nossa ganha logo depois de um lance (≤ 30 s) e quando a casa não mudou o preço depois do último
// lance dele (linha velha: real 62% × FD 49%). A mistura (pesos por estatística, fase, quadra/banco × titular, linha
// velha, lance recente e discordância grande) ganha da FD sozinha nas duas metades dos jogos (+0,0044).
const RECENTE_S = 60;

// hora (ms) do último lance que mexeu em cada estatística de cada jogador (mesma leitura do contarAte): {aid: {pts, …}}
export function ultimosLances(plays) {
  const out = {};
  const marca = (id, ks, ms) => { const o = (out[id] ??= {}); for (const k of ks) o[k] = Math.max(o[k] || 0, ms); };
  for (const p of plays || []) {
    const ms = Date.parse(p.wallclock || "");
    const ids = (p.participants || []).map((x) => x.athlete?.id).filter(Boolean);
    if (!ms || !ids.length) continue;
    const tipo = p.type?.text || "";
    if (/turnover/i.test(tipo)) continue;
    if (/free throw/i.test(tipo)) {
      if (p.scoringPlay) marca(ids[0], ["pts", "pra"], ms);
    } else if (p.shootingPlay) {
      if (p.scoringPlay) {
        marca(ids[0], p.scoreValue === 3 ? ["pts", "tpm", "pra"] : ["pts", "pra"], ms);
        if (ids[1] && /assist/i.test(p.text || "")) marca(ids[1], ["ast", "pra"], ms);
      }
    } else if (/rebound/i.test(tipo)) marca(ids[0], ["reb", "pra"], ms);
  }
  return out;
}

// linha da casa para a mistura: FD (mais líquida), senão DK; fica de fora suspensa, sem odds ou já batida (feito > L).
// velha = a casa não mudou o preço depois do último lance dele nesta estatística; recente = esse lance há ≤ 60 s.
// 01/12/2026 (usuário, rodada de 30/11; nba_pbp/replay_fd.py): ao vivo a FD muda o preço de cada mercado a cada ~9 s
// (mediana; p90 31 s) — linha SEM MUDANÇA há mais de PARADA_S é tratada como suspensa (o PropLine não marca as suspensões
// do meio do jogo; com a bola rolando isso é 17% do tempo de cada mercado) e cai para a outra casa ou fica sem linha.
export const PARADA_S = 45;
export function linhaParaMistura(mk, k, feito, ultimo, agora) {
  for (const casa of ["fd", "dk"]) {
    const x = mk?.[casa]?.[k], s = semMargemLinha(x);
    if (!s || s.susp || feito > s.L) continue;
    const idade = s.t ? Math.round((agora - s.t) / 1000) : null;
    if (idade != null && idade > PARADA_S) continue;
    return { casa, L: s.L, pc: s.p, velha: !!(ultimo && s.t && s.t < ultimo), recente: !!(ultimo && agora - ultimo <= RECENTE_S * 1000),
      O: x[1], U: x[2], ue: ultimo ? Math.round((agora - ultimo) / 1000) : null, idade };
  }
  return null;
}
// a linha que o site NÃO usa agora (para mostrar ⏸ no lugar dela): parada há mais de PARADA_S (suspensa, presumido)
export function linhaParada(mk, k, agora) {
  for (const casa of ["fd", "dk"]) {
    const s = semMargemLinha(mk?.[casa]?.[k]);
    if (!s) continue;
    const idade = s.t ? Math.round((agora - s.t) / 1000) : null;
    if (s.susp || (idade != null && idade > PARADA_S)) return { casa, L: s.L, idade, susp: !!s.susp };
    return null;
  }
  return null;
}

// chance mista no Over da linha da casa: logit p = logit pc + a·fa + (g·fg)·(logit pn − logit pc) (mistura_mercado.py)
export function pMista(bl, casa, f) {
  const c = bl?.[casa];
  if (!c) return null;
  const lg = (p) => { p = Math.min(0.995, Math.max(0.005, p)); return Math.log(p / (1 - p)); };
  const z0 = lg(f.pc), d = lg(f.pn) - z0;
  const fk = bl.ks.slice(1).map((kk) => (f.k === kk ? 1 : 0));
  let fz = 0;
  for (let i = 0; i < bl.fases.length; i++) if (f.t >= bl.fases[i]) fz = i;
  const e = (f.quadra ? "q" : "b") + (f.tit ? "t" : "r");
  const fa = [1, ...fk, f.velha ? 1 : 0, f.recente ? 1 : 0];
  const fg = [1, ...fk, ...bl.fases.slice(1).map((_, i) => (fz === i + 1 ? 1 : 0)), ...bl.estados.slice(1).map((x) => (x === e ? 1 : 0)),
    f.velha ? 1 : 0, f.recente ? 1 : 0, d < -1 ? 1 : 0, d > 1 ? 1 : 0];
  const a = fa.reduce((s, v, i) => s + v * (c.a[i] ?? 0), 0), w = fg.reduce((s, v, i) => s + v * (c.g[i] ?? 0), 0);
  return { p: 1 / (1 + Math.exp(-(z0 + a + w * d))), w };
}

// justa mista: a média do que falta que reproduz a chance mista na linha da casa, com a NOSSA conta de chance (dispersão,
// recalibração e fase) — assim as chances em qualquer outra linha saem da mesma justa. e = {feito, justa} (a nossa);
// ctx = {quadra, tit, mg, pre} (o mesmo da chanceLinha); lm = linhaParaMistura(...). Devolve {justa, p, pn, w, casa, L, pc}.
export function justaMista(tab, aid, t, k, e, ctx, lm) {
  if (!tab?.mistura_mercado || !lm || e?.justa == null) return null;
  const feito = e.feito ?? 0, resto = Math.max(e.justa - feito, 0);
  const pOver = (r) => { const c = chanceLinha(tab, aid, t, [[k, r]], feito, lm.L, ctx); return c.push > 0 && c.push < 1 ? c.over / (1 - c.push) : c.over; };
  const pn = pOver(resto);
  const m = pMista(tab.mistura_mercado, lm.casa, { pc: lm.pc, pn, k, t, quadra: ctx?.quadra, tit: ctx?.tit, velha: lm.velha, recente: lm.recente });
  if (!m) return null;
  // a chance com a recalibração não é sempre crescente no que falta (salto quando falta < 0,5 e < 1): procura em grade
  // todos os cruzamentos com p e refina o mais perto da NOSSA justa (a mista anda da nossa em direção à da casa)
  const hi = Math.max(3 * resto, lm.L - feito) + 6;
  // grade + os pontos dos saltos (0,5 e 1,0), para não perder cruzamentos dentro de uma célula
  const rs = [...Array.from({ length: 61 }, (_, i) => (hi * i) / 60), 0.5 - 1e-6, 0.5, 1 - 1e-6, 1].sort((a, b) => a - b), ps = rs.map(pOver);
  const N = rs.length - 1;
  let melhor = null;
  for (let i = 0; i < N; i++) {
    if ((ps[i] - m.p) * (ps[i + 1] - m.p) > 0) continue;
    let lo = rs[i], up = rs[i + 1];
    const sobe = ps[i + 1] >= ps[i];
    for (let it = 0; it < 30; it++) { const mid = (lo + up) / 2; if ((pOver(mid) < m.p) === sobe) lo = mid; else up = mid; }
    const r = (lo + up) / 2;
    if (melhor == null || Math.abs(r - resto) < Math.abs(melhor - resto)) melhor = r;
  }
  if (melhor == null) return null;
  return { justa: feito + melhor, p: m.p, pn, w: m.w, casa: lm.casa, L: lm.L, pc: lm.pc };
}
