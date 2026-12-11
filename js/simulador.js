// Simulador do Painel (padroes.html, aba "Simulador", 18/11/2026, pedido do usuário): o MESMO quadro do Painel,
// congelado num momento de um jogo já encerrado (Q1 6:00, fim do Q1, Q2 6:00, intervalo, Q3 6:00, Q4 6:00). O exercício
// é bater a nossa linha justa: até 3 apostas por quadro (1 u cada desde 18/11, pedido do usuário; ou nenhuma), Over/Under contra a justa daquele
// momento, numa linha de 0,5 em 0,5 com a odd justa da nossa chance (18/11, 2ª versão; desde 04/12, na linha da FD, a odd
// real da FD). Depois de salvar: ver o gabarito ou ir ao próximo quadro (sorteado entre os jogos do time
// escolhido). Placar com acertos e erros por estatística, momento, lado, tamanho, time, ritmo e placar.
// Base: data/padroes/sim/ (nba_pbp/simulador_base.py) = análise do dia na ÚLTIMA versão gravada ANTES do início de cada
// jogo (as republicações com o jogo rolando já tinham linha ao vivo). O lance a lance da ESPN é cortado no momento e o
// box é refeito por ele (contarAte bate com o box em 310/312; minutos pelas substituições). Fica neste navegador.
// 09/12/2026 (pedido do usuário): modo REPLAY — o jogo corre pelo relógio de jogo (1×–10×, pular 1–12 min, parar no fim de
// cada quarto) e ele aposta quando quiser; linhas da FD/DK do jogo inteiro de 15 em 15 s (nba_pbp/sim_mercado_vivo.py,
// data/padroes/sim/vivo/<jogo>.enc). A caixa de aposta fica ao lado do quadro (sem rolar a página), com "ver resultado" na
// hora, e o placar filtra por time (jogadores do time × adversários) e por modo.
import { esc } from "./formato.js";
import { ESTATS, lerBox, tabelasPainel, painelCongelado, ligarDetalhes, chanceJusta, calJog, calJogHtml, mercadoSim } from "./painel.js";
import { contarAte, segundosPorPeriodo, tempoDe } from "./jogada.js";
import { lootCaixa, lootPintar } from "./achados.js";
import { alertasRodar, alertasSimJogo, faixaVazia, ligarAlertas, pausarNoAlerta } from "./alertas.js";

export const MOMENTOS = [
  { k: "q1m", nome: "Q1 · 6:00", t: 360, p: 1 },
  { k: "q1f", nome: "fim do Q1", t: 720, p: 1, fim: true },
  { k: "q2m", nome: "Q2 · 6:00", t: 1080, p: 2 },
  { k: "int", nome: "intervalo", t: 1440, p: 2, fim: true },
  { k: "q3m", nome: "Q3 · 6:00", t: 1800, p: 3 },
  { k: "q4m", nome: "Q4 · 6:00", t: 2520, p: 4 },
];
const MOM = Object.fromEntries(MOMENTOS.map((m) => [m.k, m]));
// relógio do replay: t = segundos de relógio de jogo desde o início (prorrogação: 2880 + 300 por período)
const fimPer = (p) => (p <= 4 ? 720 * p : 2880 + 300 * (p - 4));
const restaDe = (txt) => { txt = String(txt || "0:00"); return txt.includes(":") ? txt.split(":").reduce((m, s) => (Number(m) || 0) * 60 + (Number(s) || 0)) : Number(txt) || 0; };
const tAbs = (p, clock) => (p <= 4 ? tempoDe(p, clock) : fimPer(p) - restaDe(clock));
const perEm = (t) => { let p = 1; while (t >= fimPer(p)) p++; return p; }; // o período rolando (no fim exato: o seguinte)
const nomeP = (p) => (p <= 4 ? `Q${p}` : p === 5 ? "PR" : `PR${p - 4}`);
const relogio = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
// o momento do replay no instante t; k = o momento do quadro mais perto (a recalibração da odd do modelo é por momento)
function momentoEm(t0) {
  const t = Math.floor(t0), pf = perEm(t) - 1, fim = t > 0 && pf >= 1 && fimPer(pf) === t, p = fim ? pf : perEm(t);
  const tt = Math.min(t, 2880);
  const k = MOMENTOS.reduce((b, m) => (Math.abs(m.t - tt) <= Math.abs(b.t - tt) ? m : b)).k;
  return { k, t, p, fim, int: fim && p === 2, nome: fim ? (p === 2 ? "intervalo" : `fim do ${nomeP(p)}`) : `${nomeP(p)} · ${relogio(fimPer(p) - t)}` };
}
// faixa do placar: quadro = o momento dele; replay = metade de quarto, fim de quarto/intervalo ou prorrogação
function faixaDe(a) {
  if (a.t == null) return MOM[a.momento]?.nome;
  const m = momentoEm(a.t);
  if (m.fim && m.p <= 4) return m.int ? "intervalo" : `fim do ${nomeP(m.p)}`;
  if (m.p > 4) return "prorrogação";
  return `Q${m.p} ${a.t - 720 * (m.p - 1) < 360 ? "12–6" : "6–0"}`;
}
const ORDEM_FAIXA = [1, 2, 3, 4].flatMap((p) => [`Q${p} 12–6`, `Q${p} · 6:00`, `Q${p} 6–0`, p === 2 ? "intervalo" : `fim do Q${p}`]).concat("prorrogação");
const momNome = (a) => (a.t != null ? momentoEm(a.t).nome : MOM[a.momento]?.nome || "");
const STAKES = [1, 1, 1]; // 18/11: as 3 com a mesma unidade (antes 2 / 1,5 / 1)
const CHAVE = "traderpoly.simulador";
const CHAVE_FILTRO = "traderpoly.sim.filtro";
const num = (v, c = 1) => (v == null || !isFinite(v) ? "–" : Number(v).toFixed(c).replace(".", ","));
const u = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(v), 2)} u`;
const nomeK = (k) => ESTATS.find((e) => e[0] === k)?.[1] ?? k;
const dataBR = (d) => d.split("-").reverse().slice(0, 2).join("/");
// 18/11: pagamento pela taxa base (data/padroes/sim/base_lado.json, scripts/sim_base_lado.mjs): a justa é média e o final
// fica abaixo dela mais da metade das vezes (Under 53–57% até o intervalo, 72% no Q4 6:00) → cada lado paga 1 ÷ a chance
// base dele naquele momento e estatística; "sempre o mesmo lado" fica ≈ 0 e o lucro mede leitura, não o lado.
// 18/11: e por estado (em quadra/banco × titular/reserva) quando a célula tem 100+ casos — no Q4 6:00 quem está no banco
// quase não passa mais da justa; sem separar, "em quadra → Over" pagava muito sem leitura nenhuma
const chanceBase = (mk, k, lado, est) => {
  const fino = est != null ? S.base?.[`${mk}|${k}|${est}`] : null;
  const pO = (fino && fino[1] >= 100 ? fino[0] : null) ?? S.base?.[`${mk}|${k}`]?.[0] ?? 0.5;
  return lado === "O" ? pO : 1 - pO;
};
const oddDe = (mk, k, lado, est) => Math.round(100 / chanceBase(mk, k, lado, est)) / 100;
const estDe = (j) => (j ? `${j.quadra ? 1 : 0}${j.tit ? 1 : 0}` : null);
const odd2 = (v) => num(v, 2);
// aposta com a odd da base (as antigas, de antes de 18/11, foram pagas 1:1: refeitas aqui); desde 18/11 (2ª versão) a
// aposta guarda a odd e a chance da linha que o usuário escolheu (p = chance de ganhar sem contar o empate)
function pagar(a) {
  const odd = a.odd ?? oddDe(a.momento, a.k, a.lado, a.estado);
  return { ...a, odd, p: a.p ?? chanceBase(a.momento, a.k, a.lado, a.estado), lucro: a.res === "G" ? a.stake * (odd - 1) : a.res === "P" ? -a.stake : 0 };
}

// 18/11 (2ª versão, usuário: "transforma a projeção em odd de Over e Under, linhas de 0,5 em 0,5"): a aposta é numa
// LINHA (padrão = a ,5 mais perto da justa; − / + de 0,5 em 0,5, linha inteira devolve no empate) com a odd justa do
// modelo = chance pela dispersão em volta da justa (a mesma da Casa × Painel), recalibrada por momento nestes jogos
// (base_lado.json → recal; o modelo dava o Over baixo: "sempre Over" +12% a +17%; recalibrado, fora da amostra ≈ 0).
const R_KS = ["pts", "reb", "ast", "tpm", "pra"], R_ES = ["10", "01", "00"];
const lgt = (p) => { p = Math.min(0.995, Math.max(0.005, p)); return Math.log(p / (1 - p)); };
const sgm = (x) => 1 / (1 + Math.exp(-x));
function recal(mk, k, est, rem, p) {
  const w = S.recal?.w?.[mk];
  if (!w) return p;
  const x = [lgt(p), ...R_KS.map((kk) => (kk === k ? 1 : 0)), ...R_ES.map((e) => (e === est ? 1 : 0)), rem < 0.5 ? 1 : 0, rem >= 0.5 && rem < 1 ? 1 : 0];
  return sgm(x.reduce((s1, v, i) => s1 + v * (w[i] ?? 0), 0));
}
const linhaPadrao = (e) => (e?.justa == null ? null : Math.max(Math.floor(e.justa) + 0.5, e.feito + 0.5));
// 04/12/2026 (usuário: "as odds do simulador usa a odd da FD que temos"): na linha da casa daquele momento (sim_mercado: [casa
// 0 FD/1 DK, L, chance do Over sem margem, velha, recente, odd Over, odd Under, s]) cada lado paga a odd REAL dela, com a
// margem → o lucro mede se ele bate a casa. 09/12 (usuário: "a aposta sempre dê preferência para pegar uma linha com o valor
// ou da FD ou da DK real"): a DK também (sem FD) e a aposta começa sempre na linha da casa. Linha velha (a casa não mexeu
// depois do último lance dele) = SUSPENSA: a linha fica, sem odd, até a casa atualizar (pagar o preço velho daria vantagem
// falsa). Fora da linha da casa: a odd do modelo.
function linhaCasa(aid, k) {
  const e = S.q?.ctx?.jogadores?.[aid]?.est?.[k], x = S.mercQ?.[aid]?.[k] ?? S.mercQ?.[String(aid)]?.[k];
  if (!e || e.justa == null || !x || !(x[5] > 1) || !(x[6] > 1) || x[1] < e.feito + 0.5) return null;
  return { L: x[1], o: x[5], u: x[6], pO: x[2], casa: x[0] ? "DK" : "FD", velha: !!x[3] };
}
// {O: {p, odd} | null, U: {p, odd} | null, push, casa ("FD"/"DK" = odd real), susp} na linha L para o jogador aid na estatística k
function oddsLinha(aid, k, L) {
  const lc = linhaCasa(aid, k);
  if (lc && L === lc.L) return lc.velha ? { O: null, U: null, push: 0, casa: lc.casa, susp: true } : { O: { p: lc.pO, odd: lc.o }, U: { p: 1 - lc.pO, odd: lc.u }, push: 0, casa: lc.casa };
  const j = S.q?.ctx?.jogadores?.[aid], e = j?.est?.[k];
  if (!e || e.justa == null || L == null) return null;
  const c = chanceJusta(aid, S.q.m.t, k, e, L, { quadra: j.quadra, tit: j.tit, mg: j.margem });
  if (!c) return null;
  const est = estDe(j), rem = e.justa - e.feito;
  const pO = recal(S.q.m.k, k, est, rem, c.over);
  const pGE = c.push > 0 ? Math.max(pO, recal(S.q.m.k, k, est, rem, Math.min(1, c.over + c.push))) : pO;
  const push = pGE - pO, pU = 1 - pGE;
  const lado = (p) => (p < 0.04 ? null : { p, odd: Math.round((100 * (1 - push)) / p) / 100 });
  return { O: lado(pO), U: lado(pU), push };
}

const S = { el: null, espn: null, indice: null, base: null, recal: null, dias: new Map(), sums: new Map(), incompleto: new Set(), q: null, slots: [], foco: 0, salvo: false, rp: null, bol: null, vivo: new Map(), timer: null, segura: false };
const CHAVE_RP = "traderpoly.sim.replay";

// ---------- armazenamento (neste navegador) ----------
function ler() {
  try {
    const d = JSON.parse(localStorage.getItem(CHAVE) || "{}");
    return { apostas: d.apostas || [], quadros: d.quadros || [], replays: d.replays || [], atual: d.atual || null };
  } catch { return { apostas: [], quadros: [], replays: [], atual: null }; }
}
function gravar(d) {
  try { localStorage.setItem(CHAVE, JSON.stringify(d)); return true; } catch { return false; }
}
function lerFiltro() {
  try { return JSON.parse(localStorage.getItem(CHAVE_FILTRO) || "{}"); } catch { return {}; }
}

// ---------- o jogo congelado ----------
// Summary da ESPN cortado no momento m: lance a lance até ali, status "em andamento", placar do último lance e box
// refeito pelo lance a lance. Inativo no box final (fora DNP por decisão do técnico) continua fora; o resto que ainda
// não jogou aparece como "ainda não entrou" (o técnico não avisa antes).
export function congelar(s, m) {
  const plays = (s.plays || []).filter((x) => {
    const p = x.period?.number ?? 1;
    return p < m.p || (p === m.p && (m.fim || tAbs(p, x.clock?.displayValue) <= m.t));
  });
  const ult = plays[plays.length - 1];
  const comp0 = s.header.competitions[0];
  const resta = m.fim ? 0 : fimPer(m.p) - m.t;
  const relog = relogio(resta);
  const status = {
    period: m.p, displayClock: relog, clock: resta,
    type: { state: "in", completed: false, name: (m.int ?? m.k === "int") ? "STATUS_HALFTIME" : m.fim ? "STATUS_END_PERIOD" : "STATUS_IN_PROGRESS", shortDetail: m.nome, detail: m.nome },
  };
  const comp = {
    ...comp0, status,
    competitors: comp0.competitors.map((c) => ({ ...c, winner: undefined, score: String((c.homeAway === "home" ? ult?.homeScore : ult?.awayScore) ?? 0), linescores: (c.linescores || []).slice(0, m.fim ? m.p : m.p - 1) })),
  };
  const cont = contarAte(plays, 99);
  const agora = { p: m.p, resta };
  const players = (s.boxscore?.players || []).map((t) => {
    const ath = t.statistics?.[0]?.athletes || [];
    return {
      ...t,
      statistics: [{
        labels: ["MIN", "PTS", "REB", "AST", "FG", "3PT", "FT", "PF"],
        athletes: ath.map((a) => {
          const id = String(a.athlete.id);
          if (a.didNotPlay && a.reason && !/coach/i.test(a.reason)) return { ...a, stats: [] }; // inativo/lesão: já se sabia
          const x = cont[id] || {};
          const seg = segundosPorPeriodo(plays, id, agora, !!a.starter).reduce((s1, v) => s1 + v, 0);
          if (!seg && !x.pts && !x.reb && !x.ast && !x.pf) return { ...a, didNotPlay: false, stats: [] };
          return { ...a, didNotPlay: false, stats: [String(Math.round(seg / 60)), String(x.pts || 0), String(x.reb || 0), String(x.ast || 0), `${x.fgm || 0}-${x.fga || 0}`, `${x.tpm || 0}-${x.tpa || 0}`, `${x.ftm || 0}-${x.fta || 0}`, String(x.pf || 0)] };
        }),
      }],
    };
  });
  return { ...s, plays, header: { ...s.header, competitions: [comp] }, boxscore: { ...s.boxscore, players } };
}

async function json(u0) {
  const r = await fetch(u0, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${u0}: ${r.status}`);
  return r.json();
}
async function diaSim(data) {
  if (!S.dias.has(data)) S.dias.set(data, await json(`data/padroes/sim/${data}.json`));
  return S.dias.get(data);
}
// 30/11/2026: linhas da FD/DK nos momentos do quadro (nba_pbp/sim_mercado.py), cifradas — abrem com o login
async function mercadoDia(data) {
  if (!S.merc) S.merc = new Map();
  if (!S.merc.has(data)) S.merc.set(data, globalThis.TP_ACESSO ? await globalThis.TP_ACESSO.decifrar(`data/padroes/sim/mercado/${data}.enc`).catch(() => null) : null);
  return S.merc.get(data);
}
async function summary(id) {
  if (!S.sums.has(id)) S.sums.set(id, await S.espn(`/summary?event=${id}`));
  return S.sums.get(id);
}

// ---------- sorteio ----------
function sortear() {
  const f = lerFiltro();
  const D = ler();
  const feitos = new Set(D.quadros.map((x) => `${x.jogo_id}|${x.momento}`));
  const vistos = new Set(D.quadros.map((x) => x.jogo_id));
  const jogos = (S.indice?.jogos || []).filter((j) => (!f.time || j.fora === f.time || j.casa === f.time) && !S.incompleto.has(j.id));
  const moms = f.mom ? MOMENTOS.filter((m) => m.k === f.mom) : MOMENTOS;
  const quadros = jogos.flatMap((j) => moms.map((m) => ({ data: j.data, id: j.id, m: m.k }))).filter((q) => !feitos.has(`${q.id}|${q.m}`));
  const novos = quadros.filter((q) => !vistos.has(q.id));
  const pool = novos.length ? novos : quadros;
  if (!pool.length) return null;
  return { ...pool[Math.floor(Math.random() * pool.length)], repetido: !novos.length };
}

async function novoQuadro() {
  for (let i = 0; i < 6; i++) {
    const q = sortear();
    const area = S.el.querySelector("#sim-quadro");
    if (!q) {
      area.innerHTML = `<p class="muted">Você já jogou todos os quadros deste filtro. Troque o time ou o momento.</p>`;
      return;
    }
    const ok = await abrir(q);
    if (ok) return;
  }
}

// ---------- quadro ----------
async function abrir(q) {
  pararReplay();
  S.rp = null;
  const area = S.el.querySelector("#sim-quadro");
  area.innerHTML = `<p class="muted">montando o quadro…</p>`;
  let dia, s;
  try {
    [dia, s] = await Promise.all([diaSim(q.data), summary(q.id), tabelasPainel()]);
    S.mercQ = (await mercadoDia(q.data))?.[q.id]?.[q.m] ?? null;
  } catch (e) {
    area.innerHTML = `<p class="erro">Não consegui carregar o jogo (${esc(e.message)}). Tente sortear de novo.</p>`;
    return true;
  }
  if (!s?.header?.competitions?.[0]?.status?.type?.completed) { S.incompleto.add(q.id); return false; }
  const g = dia.jogos.find((x) => x.id === q.id);
  if (!g) { S.incompleto.add(q.id); return false; }
  const m = MOM[q.m];
  const sc = congelar(s, m);
  mercadoSim(S.mercQ); // justa mista com a linha da FD/DK daquele momento
  let r;
  try { r = painelCongelado(g, sc); } finally { mercadoSim(null); }
  const comp = s.header.competitions[0];
  S.q = { ...q, g, m, r, ctx: r.ctx, final: lerBox(s), placarFinal: Object.fromEntries(comp.competitors.map((c) => [c.team.abbreviation, c.score])), ot: (comp.status?.period || 4) > 4 };
  S.slots = STAKES.map(() => ({ aid: "", k: "pts", lado: "", palp: "", L: null }));
  S.foco = 0;
  S.salvo = false;
  S.verRes = false;
  const D = ler();
  D.atual = { data: q.data, id: q.id, m: q.m, repetido: !!q.repetido };
  gravar(D);
  const hora = g.gerado_em ? new Date(g.gerado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  area.innerHTML = `<div class="sim-corpo"><div class="sim-main"><div class="sim-cab"><b>🧊 Quadro congelado</b><span>${esc(g.fora)} @ ${esc(g.casa)} · ${dataBR(q.data)} · <b>${esc(m.nome)}</b></span>
      <small class="muted">análise de ${esc(hora)} (antes do início)${q.repetido ? " · todos os jogos deste filtro já apareceram: este é outro momento de um jogo que você já viu" : ""}</small></div>
    <div class="sim-painel">${r.html}</div>
    <div id="sim-gab"></div></div>
    <div class="sim-col">${lootCaixa("sim", "loot-sim")}<div id="sim-ap" class="panel sim-bol"></div><aside class="pn-rail pn-dir">${r.rail || ""}</aside></div></div>`;
  ligarDetalhes(area);
  desenharApostas();
  return true;
}

// ---------- replay (09/12/2026) ----------
async function vivoDe(id) {
  if (!S.vivo.has(id)) S.vivo.set(id, globalThis.TP_ACESSO ? await globalThis.TP_ACESSO.decifrar(`data/padroes/sim/vivo/${id}.enc`).catch(() => null) : null);
  return S.vivo.get(id);
}
// lances de cada jogador por estatística (t de jogo): linha da amostra anterior a um lance dele = linha velha
function eventosDe(s) {
  const ev = {};
  const add = (id, k, t) => ((ev[id] ||= {})[k] ||= []).push(t);
  for (const x of s.plays || []) {
    const t = tAbs(x.period?.number ?? 1, x.clock?.displayValue);
    for (const [id, v] of Object.entries(contarAte([x], 99))) {
      let algum = false;
      for (const k of ["pts", "reb", "ast"]) if (v[k]) { add(id, k, t); algum = true; }
      if (v.tpm) add(id, "tpm", t);
      if (algum) add(id, "pra", t);
    }
  }
  return ev;
}
const ultimoAte = (L, t) => { let r = null; for (const x of L || []) { if (x > t) break; r = x; } return r; };
// linhas da FD/DK no instante t, no formato do sim_mercado (o que a justa mista e o linhaCasa leem):
// [casa, L, chance do Over sem margem, velha, recente, odd Over, odd Under, segundos desde o último lance dele]
function mercadoEm(t) {
  const M = S.rp?.merc?.j;
  if (!M || t > 2880) return null; // só tempo normal (prorrogação: odd do modelo)
  const out = {};
  for (const [aid, ks] of Object.entries(M)) for (const [k, ser] of Object.entries(ks)) {
    let lo = 0, hi = ser.length - 1, i = -1;
    while (lo <= hi) { const md = (lo + hi) >> 1; if (ser[md][0] <= t) { i = md; lo = md + 1; } else hi = md - 1; }
    const x = ser[i];
    if (!x || x.length < 7) continue;
    const [t0, casa, L, O, U, velha, ue] = x;
    const te = ultimoAte(S.rp.ev[aid]?.[k], t);
    const depois = te != null && te > t0; // lance dele depois da amostra: a casa ainda não tinha mexido
    const ue2 = depois ? t - te : ue == null ? null : ue + (t - t0);
    (out[aid] ||= {})[k] = [casa, L, Math.round((1e4 * (1 / O)) / (1 / O + 1 / U)) / 1e4, depois ? 1 : velha, ue2 != null && ue2 <= 60 ? 1 : 0, O, U, ue2];
  }
  return out;
}
const lerRp = () => { try { return JSON.parse(localStorage.getItem(CHAVE_RP) || "null"); } catch { return null; } };
function guardarRp() {
  const rp = S.rp;
  if (!rp) return;
  try { localStorage.setItem(CHAVE_RP, JSON.stringify({ data: rp.data, id: rp.id, rid: rp.rid, t: rp.t, vel: rp.vel, pausaFim: rp.pausaFim, rev: [...rp.rev] })); } catch { /* sem armazenamento */ }
}
function pararReplay() {
  if (S.timer) clearInterval(S.timer);
  S.timer = null;
  if (S.rp) { S.rp.rodando = false; guardarRp(); }
}
async function abrirReplay(j, salvo = null) {
  pararReplay();
  S.rp = null;
  S.q = null;
  const area = S.el.querySelector("#sim-quadro");
  area.innerHTML = `<p class="muted">carregando o jogo…</p>`;
  let dia, s, merc;
  try { [dia, s, merc] = await Promise.all([diaSim(j.data), summary(j.id), vivoDe(j.id), tabelasPainel()]); }
  catch (e) { area.innerHTML = `<p class="erro">Não consegui carregar o jogo (${esc(e.message)}). Tente de novo.</p>`; return false; }
  const comp = s?.header?.competitions?.[0], g = dia?.jogos?.find((x) => x.id === j.id);
  if (!comp?.status?.type?.completed || !g) { S.incompleto.add(j.id); area.innerHTML = `<p class="erro">Jogo sem lance a lance completo: escolha outro.</p>`; return false; }
  const rid = salvo?.rid || `${j.id}-${Date.now()}`, ant = lerRp();
  const nP = Math.max(4, comp.status?.period || 0, ...(s.plays || []).map((x) => x.period?.number || 0)); // o header nem sempre traz o período
  S.rp = {
    data: j.data, id: j.id, g, s, merc, ev: eventosDe(s), rid, T: fimPer(nP),
    t: salvo?.t ?? 0, vel: salvo?.vel ?? ant?.vel ?? 1, pausaFim: salvo?.pausaFim ?? ant?.pausaFim ?? true, rev: new Set(salvo?.rev || []), rodando: false, ult: performance.now(), desenhado: 0, msg: "",
    final: lerBox(s), placarFinal: Object.fromEntries(comp.competitors.map((c) => [c.team.abbreviation, c.score])), ot: nP > 4,
  };
  S.bol = null;
  S.salvo = false;
  alertasSimJogo(j.id, !salvo); // 11/12: alertas do usuário neste jogo (replay novo = armados de novo)
  if (!salvo) {
    const D = ler();
    D.replays.push({ quando: new Date().toISOString(), data: j.data, jogo_id: j.id, jogo: `${g.fora} @ ${g.casa}`, rid, n: 0 });
    gravar(D);
  }
  const hora = g.gerado_em ? new Date(g.gerado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const vel = Array.from({ length: 10 }, (_, i) => `<button type="button" data-vel="${i + 1}">${i + 1}×</button>`).join("");
  const pul = Array.from({ length: 12 }, (_, i) => `<button type="button" data-pula="${i + 1}">+${i + 1}</button>`).join("");
  area.innerHTML = `<div class="sim-corpo"><div class="sim-main"><div class="sim-cab"><b>🎬 Replay</b><span>${esc(g.fora)} @ ${esc(g.casa)} · ${dataBR(j.data)}</span>
      <small class="muted">análise de ${esc(hora)} (antes do início) · linhas da FD/DK do jogo de 15 em 15 s${merc ? "" : " (sem linhas da casa neste jogo: odd do modelo)"}</small></div>
    <div class="sim-painel" id="sim-pn"></div></div>
    <div class="sim-col"><div class="panel rp-ctl">
      <div class="rp-placar"><b class="rp-rel"></b><span class="rp-pl"></span></div>
      <div class="rp-barra"><i></i></div>
      <div class="rp-linha"><button type="button" id="rp-play" class="prim"></button><label class="rp-op"><input type="checkbox" id="rp-pausa"> parar no fim de cada quarto (e nos pulos)</label></div>
      <small class="muted">velocidade</small><div class="rp-chips rp-v">${vel}</div>
      <small class="muted">pular (minutos de jogo)</small><div class="rp-chips rp-p">${pul}</div></div>
    ${faixaVazia("sim")}${lootCaixa("sim", "loot-sim")}<div id="sim-bol" class="panel sim-bol"></div><aside class="pn-rail pn-dir" id="sim-rail"></aside></div></div>`;
  desenharReplay(true);
  guardarRp();
  S.timer = setInterval(tick, 250);
  return true;
}
// o Painel congelado no instante do replay (S.q, como no quadro: as odds e a caixa leem dele)
function quadroReplay() {
  const rp = S.rp, m = momentoEm(rp.t);
  const sc = congelar(rp.s, m);
  S.mercQ = mercadoEm(m.t);
  mercadoSim(S.mercQ);
  let r;
  try { r = painelCongelado(rp.g, sc, "sim"); } finally { mercadoSim(null); }
  const comp = sc.header.competitions[0];
  S.q = { data: rp.data, id: rp.id, g: rp.g, m, r, ctx: r.ctx, final: rp.final, placarFinal: rp.placarFinal, ot: rp.ot, replay: true, placar: Object.fromEntries(comp.competitors.map((c) => [c.team.abbreviation, c.score])) };
}
function desenharReplay(forcar = false) {
  const rp = S.rp, pn = S.el.querySelector("#sim-pn");
  if (!rp || !pn || (S.segura && !forcar)) return;
  quadroReplay();
  pn.innerHTML = S.q.r.html;
  ligarDetalhes(pn);
  const rail = S.el.querySelector("#sim-rail");
  if (rail) rail.innerHTML = S.q.r.rail || "";
  lootPintar(); // Loot do Simulador: os chips acesos neste momento do replay
  // 11/12: alertas do usuário (rotação e linha) neste momento do replay; disparou = pausa (opção na faixa)
  if (S.q.r.alr) alertasRodar("sim", [S.q.r.alr], { aoDisparar: () => { if (pausarNoAlerta() && rp.rodando) { rp.rodando = false; atualizarCtl(); guardarRp(); } } });
  marcarCelula();
  rp.desenhado = performance.now();
  rp.tDesenho = Math.floor(rp.t);
  atualizarCtl();
  desenharBoleto();
  guardarRp();
}
function atualizarCtl() {
  const rp = S.rp, c = S.el.querySelector(".rp-ctl");
  if (!rp || !c || !S.q) return;
  const fim = rp.t >= rp.T, g = rp.g, pl = fim ? rp.placarFinal : S.q.placar;
  c.querySelector(".rp-rel").textContent = fim ? `final${rp.ot ? " (prorrogação)" : ""}` : momentoEm(rp.t).nome;
  c.querySelector(".rp-pl").innerHTML = `${esc(g.fora)} <b>${pl[g.fora] ?? 0}</b> × <b>${pl[g.casa] ?? 0}</b> ${esc(g.casa)}`;
  c.querySelector(".rp-barra i").style.width = `${((100 * rp.t) / rp.T).toFixed(1)}%`;
  const play = c.querySelector("#rp-play");
  play.textContent = fim ? "fim do jogo" : rp.rodando ? "⏸ pausar" : "▶ rodar";
  play.disabled = fim;
  for (const b of c.querySelectorAll("[data-vel]")) b.setAttribute("aria-pressed", String(Number(b.dataset.vel) === rp.vel));
  for (const b of c.querySelectorAll("[data-pula]")) b.disabled = fim;
  c.querySelector("#rp-pausa").checked = rp.pausaFim;
}
// anda seg segundos de jogo; com "parar no fim de cada quarto" para no fim do período que está rolando
function avancar(seg) {
  const rp = S.rp;
  let t = rp.t + seg;
  const fp = fimPer(perEm(rp.t));
  if (rp.pausaFim && t >= fp && rp.t < fp) { t = fp; rp.rodando = false; }
  if (t >= rp.T) { t = rp.T; rp.rodando = false; }
  rp.t = t;
  if (t >= rp.T && !rp.acabou) {
    rp.acabou = true;
    const D = ler(), x = D.replays.find((r) => r.rid === rp.rid);
    if (x && !x.fim) { x.fim = true; gravar(D); }
  }
}
function tick() {
  const rp = S.rp;
  if (!rp) return;
  const agora = performance.now(), dt = Math.min(1, (agora - rp.ult) / 1000);
  rp.ult = agora;
  if (!rp.rodando) return;
  if (S.el.hidden || document.hidden) { rp.rodando = false; atualizarCtl(); guardarRp(); return; } // saiu da aba: pausa
  avancar(dt * rp.vel);
  atualizarCtl();
  if ((!rp.rodando || agora - rp.desenhado >= 1500) && Math.floor(rp.t) !== rp.tDesenho) desenharReplay();
}
function marcarCelula() {
  for (const td of S.el.querySelectorAll(".sim-painel td.bol-sel")) td.classList.remove("bol-sel");
  const x = S.bol;
  if (x?.aid) S.el.querySelector(`.sim-painel td[data-aid="${x.aid}"][data-k="${x.k}"]`)?.classList.add("bol-sel");
}

// caixa de aposta do replay (ao lado do quadro): a aposta da célula clicada e as já registradas neste replay
function minhasReplay() { return ler().apostas.filter((a) => a.rid === S.rp?.rid).map(pagar); }
const resTxt = (a) => (a.res === "G" ? `<span class="sim-g">✓ acertou</span>` : a.res === "P" ? `<span class="sim-p">✗ errou</span>` : a.res === "A" ? `<span class="muted">anulada (não jogou)</span>` : `<span class="muted">empate (devolvida)</span>`);
const apTxt = (a) => `<b>${esc(a.nome)}</b> ${nomeK(a.k)} ${a.lado === "O" ? "Over" : "Under"} ${num(a.linha)} @${odd2(a.odd)}${a.fonte && a.fonte !== "modelo" ? ` ${a.fonte}` : ""}`;
function desenharBoleto() {
  const el = S.el.querySelector("#sim-bol"), rp = S.rp;
  if (!el || !rp || !S.q || S.segura) return; // botão do mouse apertado: o clique cai no botão que ele viu
  const foco = document.activeElement;
  if (foco && el.contains(foco) && /^(INPUT|SELECT)$/.test(foco.tagName)) return; // digitando ou com a lista aberta
  const x = S.bol, j = x?.aid ? S.q.ctx.jogadores[x.aid] : null;
  let topo;
  if (!x?.aid) topo = `<p class="muted" style="margin:4px 0">Clique numa célula do quadro (jogador × estatística): a aposta aparece aqui, com a linha e as odds deste instante.</p>`;
  else if (!j) topo = `<p class="muted">${esc(x.nome || "Jogador")} não está no quadro agora.</p>`;
  else {
    const L = linhaSlot(x);
    topo = `<div class="bol-quem"><b>${esc(j.nome)}</b><small class="muted">${esc(j.time)}</small><select class="bol-k" aria-label="Estatística">${ESTATS.map(([k, n]) => `<option value="${k}"${k === x.k ? " selected" : ""}>${n}</option>`).join("")}</select><button type="button" class="bol-x" title="fechar">×</button></div>
      <div class="sim-info">${infoSlot(x)}</div>
      <div class="bol-aposta">${ladoHtml(x, "")}</div>
      <div class="bol-reg"><input class="bol-palp" type="text" inputmode="decimal" autocomplete="off" placeholder="seu número (opcional)" value="${esc(x.palp || "")}">
      <button type="button" id="bol-reg" class="prim"${x.lado && L != null ? "" : " disabled"}>${x.lado && L != null ? `Registrar ${x.lado === "O" ? "Over" : "Under"} ${num(L)} · 1 u` : "Marque Over ou Under"}</button></div>`;
  }
  const minhas = minhasReplay(), fim = rp.t >= rp.T;
  const lista = minhas.slice().reverse().map((a) => {
    const e = S.q.ctx.jogadores[a.aid]?.est?.[a.k], tem = e?.feito;
    const ja = tem != null && tem > a.linha ? (a.lado === "O" ? `<span class="sim-g">já passou (${tem})</span>` : `<span class="sim-p">já passou (${tem})</span>`) : tem != null ? `tem ${tem}` : "";
    const ver = fim || rp.rev.has(a.id);
    return `<div class="bol-ap">${apTxt(a)}<small>${esc(momNome(a))} · tinha ${a.feito}${fim ? "" : ` · agora ${ja}`}</small>
      ${ver ? `<small>final <b>${a.final ?? "–"}</b> · ${resTxt(a)} · ${u(a.lucro)}</small>` : `<button type="button" class="bol-ver" data-rev="${esc(a.id)}">ver resultado</button>`}</div>`;
  }).join("");
  const vistas = minhas.filter((a) => fim || rp.rev.has(a.id)), g = vistas.filter((a) => a.res === "G").length, p = vistas.filter((a) => a.res === "P").length;
  const soma = vistas.reduce((s1, a) => s1 + a.lucro, 0);
  const rodape = !minhas.length ? `<p class="muted" style="margin:4px 0">Nenhuma ainda.</p>`
    : `<div class="sim-acoes">${vistas.length < minhas.length ? `<button type="button" id="bol-todos">ver todos os resultados</button>` : ""}${vistas.length ? `<span>${g}–${p} · <b class="${soma > 0 ? "sim-g" : soma < 0 ? "sim-p" : ""}">${u(soma)}</b>${vistas.length < minhas.length ? ` <small class="muted">(${vistas.length} de ${minhas.length})</small>` : ""}</span>` : ""}</div>`;
  const fimTxt = fim ? `<div class="bol-fim"><b>Final: ${esc(rp.g.fora)} ${rp.placarFinal[rp.g.fora]} × ${rp.placarFinal[rp.g.casa]} ${esc(rp.g.casa)}${rp.ot ? " (prorrogação)" : ""}</b><button type="button" id="rp-prox" class="prim">Próximo jogo →</button></div>` : "";
  el.innerHTML = `${fimTxt}<h3 class="sim-h3" style="margin-top:0">Aposta</h3>${topo}${rp.msg ? `<p class="bol-msg">${esc(rp.msg)}</p>` : ""}
    <h3 class="sim-h3">Minhas apostas neste jogo (${minhas.length})</h3>${lista}${rodape}
    <details class="bol-como"><summary>como funciona</summary><p class="hint">A linha começa na da casa deste instante (FD; sem FD, DK; sem nenhuma, na ,5 mais perto da nossa justa) e anda de 0,5 em 0,5 (↺ volta para a da casa). Na linha da casa paga a odd real dela, com a margem; nas outras, a odd justa da nossa chance. Depois de um lance dele, até a casa atualizar, a linha dela fica suspensa (⏸). 1 u por aposta, quantas quiser. O resultado fica escondido até o fim do jogo ou até você pedir.</p></details>`;
}
function registrarReplay() {
  const x = S.bol, rp = S.rp;
  if (!x?.aid || !x.lado || !rp) return;
  quadroReplay(); // o preço do instante exato do clique
  const j = S.q.ctx.jogadores[x.aid], e = j?.est?.[x.k];
  const erro = (m) => { rp.msg = m; desenharBoleto(); };
  if (!j) return erro("Jogador fora do quadro agora.");
  if (linhaDe(e) == null) return erro(`${j.nome}: sem linha justa em ${nomeK(x.k)}.`);
  const od0 = oddsLinha(x.aid, x.k, linhaSlot(x));
  if (!od0?.[x.lado]) return erro(od0?.susp ? `A ${od0.casa} ainda não atualizou a linha depois do lance dele: rode uns segundos ou mude a linha.` : `${j.nome}: sem odd nesse lado (chance abaixo de 4%).`);
  const { g } = S.q;
  const ap = montarAposta(x, 1, { quando: new Date().toISOString(), data: rp.data, jogo_id: rp.id, jogo: `${g.fora} @ ${g.casa}`, momento: S.q.m.k, modo: "replay", t: S.q.m.t, rid: rp.rid }, `${Date.now()}`);
  const D = ler();
  D.apostas.push(ap);
  const rr = D.replays.find((r) => r.rid === rp.rid);
  if (rr) rr.n = (rr.n || 0) + 1;
  if (!gravar(D)) return erro("Não consegui gravar neste navegador (armazenamento bloqueado).");
  rp.msg = `✓ registrada: ${j.nome} ${nomeK(x.k)} ${x.lado === "O" ? "Over" : "Under"} ${num(ap.linha)} @${odd2(ap.odd)} (${S.q.m.nome})`;
  x.lado = "";
  x.palp = "";
  desenharBoleto();
  desenharPlacar();
}
function proximoJogo() {
  const f = lerFiltro(), feitos = new Set(ler().replays.map((r) => r.jogo_id));
  const jogos = jogosFiltro(f.time), novos = jogos.filter((j) => !feitos.has(j.id)), pool = novos.length ? novos : jogos;
  if (!pool.length) return;
  return abrirReplay(pool[Math.floor(Math.random() * pool.length)]);
}
const jogosFiltro = (time) => (S.indice?.jogos || []).filter((j) => (!time || j.fora === time || j.casa === time) && !S.incompleto.has(j.id)).slice().reverse();

// ---------- apostas ----------
const jogadoresCtx = () => Object.entries(S.q?.ctx?.jogadores || {}).sort((a, b) => a[1].time.localeCompare(b[1].time) || a[1].nome.localeCompare(b[1].nome));
const linhaDe = (e) => (e?.justa == null ? null : Math.round(e.justa * 10) / 10);

function infoSlot(x) {
  if (!x.aid) return `<span class="muted">clique numa célula do quadro ou escolha o jogador</span>`;
  const j = S.q.ctx.jogadores[x.aid], e = j?.est?.[x.k];
  if (linhaDe(e) == null) return `<span style="color:var(--bad)">sem linha justa nesta estatística</span>`;
  const c = calJog(x.aid, x.k, S.q.id);
  const cal = !c ? "" : c.over == null ? ` <span class="muted">(calibração dele: ${c.n} jogo${c.n === 1 ? "" : "s"}, pouco)</span>` : ` ${calJogHtml(x.aid, x.k, S.q.id)}`;
  const lc = linhaCasa(x.aid, x.k);
  const casa = !lc ? `<span class="muted">sem linha da FD/DK agora</span>` : lc.velha ? `${lc.casa} <b>${num(lc.L)}</b> <span class="sim-susp">⏸ suspensa: a casa ainda não atualizou depois do lance dele</span>` : `${lc.casa} <b>${num(lc.L)}</b> (${odd2(lc.o)} / ${odd2(lc.u)})`;
  return `nossa justa <b>${num(linhaDe(e))}</b>${cal} · ${casa} · pré ${num(e.pre)} · tem ${e.feito} em ${num(j.min, 0)} min${e.deveria != null ? ` (deveria ${num(e.deveria)})` : ""}`;
}
// linha da aposta: a escolhida, senão a da casa (FD, senão DK) daquele momento, senão a ,5 mais perto da justa
const linhaSlot = (x) => {
  const e = S.q?.ctx?.jogadores?.[x.aid]?.est?.[x.k];
  if (!e || e.justa == null) return null;
  return x.L != null && x.L >= e.feito + 0.5 ? x.L : linhaCasa(x.aid, x.k)?.L ?? linhaPadrao(e);
};
function ladoHtml(x, trava) {
  const L = x.aid ? linhaSlot(x) : null, od = L != null ? oddsLinha(x.aid, x.k, L) : null;
  const e = S.q.ctx.jogadores[x.aid]?.est?.[x.k];
  const menos = L == null || L - 0.5 < (e?.feito ?? 0) + 0.5 || S.salvo ? " disabled" : "";
  const bt = (lado, nm) => { const o = od?.[lado]; return `<button type="button" data-lado="${lado}" aria-pressed="${x.lado === lado}"${trava || (o ? "" : " disabled")}>${nm} <small>${o ? `@${odd2(o.odd)}${od.casa ? ` ${od.casa}` : ""}` : od?.susp ? "⏸" : "—"}</small></button>`; };
  const lc = x.aid ? linhaCasa(x.aid, x.k) : null; // fora da linha da casa: um clique volta para ela
  const volta = lc && L !== lc.L && !S.salvo ? `<button type="button" class="sim-lcasa" title="voltar para a linha da casa">↺ ${lc.casa} ${num(lc.L)}</button>` : "";
  return `<span class="sim-linha"><button type="button" class="sim-lmenos" title="linha − 0,5"${menos}>−</button><b>${L == null ? "–" : num(L)}</b><button type="button" class="sim-lmais" title="linha + 0,5"${L == null || S.salvo ? " disabled" : ""}>+</button>${volta}</span>
      <span class="sim-lado">${bt("O", "Over")}${bt("U", "Under")}</span>`;
}

function desenharApostas(msg = "") {
  const el = S.el.querySelector("#sim-ap");
  if (!el || !S.q) return;
  const trava = S.salvo ? " disabled" : "";
  const ops = jogadoresCtx().map(([aid, j]) => `<option value="${aid}">${esc(j.time)} · ${esc(j.nome)}</option>`).join("");
  const slots = S.slots.map((x, i) => `<div class="sim-slot${i === S.foco && !S.salvo ? " foco" : ""}" data-i="${i}">
      <b class="sim-stake">${num(STAKES[i], STAKES[i] % 1 ? 1 : 0)} u</b>
      <select class="sim-j" aria-label="Jogador"${trava}><option value="">— sem aposta —</option>${ops.replace(`value="${x.aid}"`, `value="${x.aid}" selected`)}</select>
      <select class="sim-k" aria-label="Estatística"${trava}>${ESTATS.map(([k, n]) => `<option value="${k}"${k === x.k ? " selected" : ""}>${n}</option>`).join("")}</select>
      ${ladoHtml(x, trava)}
      <input class="sim-palp" type="text" inputmode="decimal" autocomplete="off" placeholder="seu número (opcional)" value="${esc(x.palp)}"${trava}>
      ${S.salvo ? "" : `<button type="button" class="sim-limpa" title="limpar esta aposta">×</button>`}
      <div class="sim-info">${infoSlot(x)}</div></div>`).join("");
  const nAp = S.slots.filter((x) => x.aid).length;
  const acoes = S.salvo
    ? `<span class="sim-ok">✓ Registrado no placar</span>${S.verRes ? "" : `<button type="button" id="sim-res">Ver resultado</button>`}<button type="button" id="sim-ver">Gabarito completo</button><button type="button" id="sim-prox" class="prim">Próximo quadro →</button>`
    : `<button type="button" id="sim-salvar" class="prim">${nAp ? `Salvar ${nAp} aposta${nAp > 1 ? "s" : ""}` : "Não apostar neste quadro"}</button>`;
  // 09/12: o resultado ali mesmo, na caixa ao lado (antes só no gabarito, lá embaixo)
  const minhas = S.salvo && S.verRes ? ler().apostas.filter((a) => a.jogo_id === S.q.id && a.momento === S.q.m.k && a.modo !== "replay").map(pagar) : [];
  const res = !S.salvo || !S.verRes ? "" : minhas.length
    ? `${minhas.map((a) => `<div class="bol-ap">${apTxt(a)}<small>final <b>${a.final ?? "–"}</b> · ${resTxt(a)} · ${u(a.lucro)}</small></div>`).join("")}<p style="margin:6px 0 0">Final: ${esc(S.q.g.fora)} ${S.q.placarFinal[S.q.g.fora]} × ${S.q.placarFinal[S.q.g.casa]} ${esc(S.q.g.casa)}${S.q.ot ? " (prorrogação)" : ""} · <b>${u(minhas.reduce((s1, a) => s1 + a.lucro, 0))}</b></p>`
    : `<p class="muted">Sem aposta neste quadro.</p>`;
  el.innerHTML = `<h3 class="sim-h3" style="margin-top:0">Suas apostas neste quadro</h3>
    ${slots}<div class="sim-acoes">${acoes}<span class="muted">${esc(msg)}</span></div>${res}
    <details class="bol-como"><summary>como funciona</summary><p class="hint">Bata a nossa projeção: clique numa célula do quadro (ou escolha acima). A linha começa na da casa daquele momento (FD; sem FD, DK; sem nenhuma, na ,5 mais perto da nossa justa) e anda de 0,5 em 0,5 (− / +, ↺ volta para a da casa; linha inteira devolve no empate). Na linha da casa cada lado paga a odd real dela, com a margem: o lucro ali é bater a casa. Linha suspensa (⏸) = a casa ainda não atualizou depois do lance dele. Nas outras linhas, a odd justa da nossa chance, sem margem. Até 3 apostas de 1 u cada, ou nenhuma. O "seu número" é opcional: mede se a sua estimativa erra menos que a nossa justa.</p></details>`;
}

// a aposta gravada (quadro e replay): linha, odd, chance e o resultado pelo box final
function montarAposta(x, stake, base, id) {
  const { g, ctx } = S.q;
  const j = ctx.jogadores[x.aid], e = j.est[x.k], linha = linhaSlot(x), od = oddsLinha(x.aid, x.k, linha);
  const b = S.q.final[x.aid];
  const final = !b || b.dnp ? null : b[x.k];
  const d = final == null ? null : x.lado === "O" ? final - linha : linha - final;
  const res = d == null ? "A" : d > 0 ? "G" : d < 0 ? "P" : "D";
  const odd = od[x.lado].odd, p = od[x.lado].p / (1 - od.push); // chance de ganhar entre os que não empatam
  const palp = x.palp === "" || x.palp == null ? null : Number(String(x.palp).replace(",", "."));
  return {
    ...base, id, aid: x.aid, nome: j.nome, time: j.time, adv: j.time === g.fora ? g.casa : g.fora,
    k: x.k, lado: x.lado, stake, linha, justa: linhaDe(e), p, pre: e.pre, feito: e.feito, deveria: e.deveria, min: j.min, margem: j.margem,
    palpite: palp != null && isFinite(palp) ? palp : null, final, res, odd, fonte: od.casa || "modelo", estado: estDe(j), lucro: res === "G" ? stake * (odd - 1) : res === "P" ? -stake : 0,
  };
}

function salvar() {
  const ap = S.slots.map((x, i) => ({ ...x, stake: STAKES[i] })).filter((x) => x.aid);
  const vistos = new Set();
  for (const x of ap) {
    const e = S.q.ctx.jogadores[x.aid]?.est?.[x.k];
    if (linhaDe(e) == null) return desenharApostas(`${S.q.ctx.jogadores[x.aid]?.nome}: sem linha justa em ${nomeK(x.k)}.`);
    if (!x.lado) return desenharApostas("Marque Over ou Under em cada aposta.");
    const od0 = oddsLinha(x.aid, x.k, linhaSlot(x));
    if (!od0?.[x.lado]) return desenharApostas(`${S.q.ctx.jogadores[x.aid]?.nome}: ${od0?.susp ? "linha da casa suspensa (lance dele há pouco): mude a linha" : "sem odd nesse lado (chance abaixo de 4%)"}.`);
    const ch = `${x.aid}|${x.k}`;
    if (vistos.has(ch)) return desenharApostas("A mesma aposta aparece duas vezes.");
    vistos.add(ch);
  }
  const { g, m } = S.q;
  const base = { quando: new Date().toISOString(), data: S.q.data, jogo_id: S.q.id, jogo: `${g.fora} @ ${g.casa}`, momento: m.k };
  const D = ler();
  ap.forEach((x, i) => D.apostas.push(montarAposta(x, x.stake, base, `${Date.now()}-${i}`)));
  D.quadros.push({ ...base, n: ap.length });
  D.atual = null;
  if (!gravar(D)) return desenharApostas("Não consegui gravar neste navegador (armazenamento bloqueado).");
  S.salvo = true;
  S.verRes = false;
  desenharApostas();
  desenharPlacar();
}

// ---------- gabarito ----------
function gabarito() {
  const el = S.el.querySelector("#sim-gab");
  const { g, ctx, final, placarFinal } = S.q;
  const minhas = ler().apostas.filter((a) => a.jogo_id === S.q.id && a.momento === S.q.m.k && a.modo !== "replay").map(pagar);
  const tabMinhas = minhas.length ? `<table class="sim-tab"><thead><tr><th>Aposta</th><th>Linha</th><th>Final</th><th>Resultado</th><th>Lucro</th></tr></thead><tbody>${minhas.map((a) =>
    `<tr><td><b>${esc(a.nome)}</b> ${nomeK(a.k)} ${a.lado === "O" ? "Over" : "Under"} @${odd2(a.odd)} <small class="muted">${num(a.stake, a.stake % 1 ? 1 : 0)} u${a.palpite != null ? ` · seu número ${num(a.palpite)}` : ""}</small></td><td>${num(a.linha)}${a.justa != null && a.justa !== a.linha ? `<small>justa ${num(a.justa)}</small>` : ""}</td><td><b>${a.final ?? "–"}</b></td><td>${resTxt(a)}</td><td>${u(a.lucro)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">Sem aposta neste quadro.</p>`;
  // todos os jogadores: final × justa (verde = terminou acima da justa → Over; vermelho = abaixo → Under)
  const porTime = {};
  for (const [aid, j] of jogadoresCtx()) (porTime[j.time] ||= []).push([aid, j]);
  const linhas = [g.fora, g.casa].map((t) => `<tr class="grupo"><td colspan="${ESTATS.length + 2}"><b>${esc(t)}</b> ${placarFinal[t] ?? ""}</td></tr>${(porTime[t] || []).map(([aid, j]) => {
    const b = final[aid];
    const cel = ESTATS.map(([k]) => {
      const e = j.est[k], f = !b || b.dnp ? null : b[k], L = linhaDe(e);
      if (f == null) return `<td class="muted">–</td>`;
      const d = L == null ? null : f - L;
      const cls = d == null || Math.abs(d) < 0.5 ? "" : d > 0 ? "sim-g" : "sim-p";
      return `<td><b class="${cls}">${f}</b><small>justa ${num(L)} · tinha ${e.feito}</small></td>`;
    }).join("");
    return `<tr><td><b>${esc(j.nome)}</b><small>${b && !b.dnp ? `${b.min} min (tinha ${num(j.min, 0)})` : "não jogou"}</small></td>${cel}</tr>`;
  }).join("")}`).join("");
  el.innerHTML = `<div class="panel sim-gabarito"><h2 style="margin:0 0 6px">Gabarito · final ${esc(g.fora)} ${placarFinal[g.fora]} × ${placarFinal[g.casa]} ${esc(g.casa)}${S.q.ot ? " (prorrogação)" : ""}</h2>
    ${tabMinhas}
    <h3 style="margin:14px 0 4px">Todos os jogadores: final × linha justa de ${esc(S.q.m.nome)}</h3>
    <p class="hint" style="margin:0 0 6px"><span class="sim-g">verde</span> = terminou acima da justa (Over), <span class="sim-p">vermelho</span> = abaixo (Under); diferença menor que 0,5 sem cor.</p>
    <div class="tbl-wrap"><table class="sim-tab sim-tab-gab"><thead><tr><th>Jogador</th>${ESTATS.map(([, n]) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${linhas}</tbody></table></div>
    <div class="sim-acoes"><button type="button" id="sim-prox2" class="prim">Próximo quadro →</button></div></div>`;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- placar ----------
const ritmoDe = (a) => (a.deveria == null || a.deveria < 0.5 ? "pouca base (começo)" : a.feito / a.deveria >= 1.15 ? "quente (≥ 15% acima)" : a.feito / a.deveria <= 0.85 ? "frio (≥ 15% abaixo)" : "no ritmo");
const placarDe = (a) => { const v = a.margem ?? 0, x = Math.abs(v); return x <= 6 ? "parelho (até 6)" : `${v > 0 ? "ganhando" : "perdendo"} ${x >= 16 ? "16+" : "7–15"}`; };
const justaPre = (a) => { if (a.pre == null) return "sem pré"; const d = a.linha - a.pre; return Math.abs(d) < Math.max(0.5, 0.04 * a.pre) ? "justa ≈ pré" : d > 0 ? "justa acima do pré" : "justa abaixo do pré"; };
const comJusta = (a) => { const j = justaPre(a); return j === "justa acima do pré" ? (a.lado === "O" ? "Over com a justa subindo" : "Under com a justa subindo") : j === "justa abaixo do pré" ? (a.lado === "U" ? "Under com a justa caindo" : "Over com a justa caindo") : null; };
const DIMS = [
  ["Odd paga", (a) => (a.fonte === "FD" || a.fonte === "DK" ? `${a.fonte} (real, com margem)` : "modelo (sem margem)"), ["FD (real, com margem)", "DK (real, com margem)", "modelo (sem margem)"]],
  ["Modo", (a) => (a.modo === "replay" ? "replay" : "quadro congelado"), ["replay", "quadro congelado"]],
  ["Estatística", (a) => nomeK(a.k), ESTATS.map(([, n]) => n)],
  ["Momento", faixaDe, ORDEM_FAIXA],
  ["Lado", (a) => (a.lado === "O" ? "Over" : "Under"), ["Over", "Under"]],
  ["Ritmo dele no momento", ritmoDe, ["frio (≥ 15% abaixo)", "no ritmo", "quente (≥ 15% acima)", "pouca base (começo)"]],
  ["Placar do time dele", placarDe, ["perdendo 16+", "perdendo 7–15", "parelho (até 6)", "ganhando 7–15", "ganhando 16+"]],
  ["Justa × linha pré", comJusta, null],
  ["Time do jogador", (a) => a.time, null],
];
function agrupar(L, f, ordem) {
  const m = new Map();
  for (const a of L) {
    const k = f(a);
    if (k == null) continue;
    const x = m.get(k) || { n: 0, g: 0, p: 0, uu: 0, lucro: 0, esp: 0 };
    x.n++; if (a.res === "G") x.g++; if (a.res === "P") x.p++;
    if (a.res === "G" || a.res === "P") x.esp += a.p;
    x.uu += a.stake; x.lucro += a.lucro;
    m.set(k, x);
  }
  const ks = [...m.keys()];
  ks.sort(ordem ? (a, b) => ordem.indexOf(a) - ordem.indexOf(b) : (a, b) => m.get(b).n - m.get(a).n || String(a).localeCompare(String(b)));
  return ks.map((k) => [k, m.get(k)]);
}
function linhaPlacar(rot, x) {
  const ac = x.g + x.p ? x.g / (x.g + x.p) : null, roi = x.uu ? x.lucro / x.uu : 0;
  const cor = x.lucro > 0 ? "sim-g" : x.lucro < 0 ? "sim-p" : "";
  const base = x.g + x.p ? x.esp / (x.g + x.p) : null;
  return `<tr><td>${esc(rot)}</td><td>${x.n}</td><td>${x.g}–${x.p}</td><td>${ac == null ? "–" : `${Math.round(100 * ac)}%`}<small>base ${base == null ? "–" : `${Math.round(100 * base)}%`}</small></td><td class="${cor}">${u(x.lucro)}</td><td class="${cor}">${x.uu ? `${roi > 0 ? "+" : roi < 0 ? "−" : ""}${Math.round(Math.abs(100 * roi))}%` : "–"}</td></tr>`;
}
function desenharPlacar() {
  const el = S.el.querySelector("#sim-placar");
  const D = ler();
  // 09/12/2026 (usuário: "salvando as minhas apostas por time"): filtro por time (jogos dele: jogadores do time ×
  // adversários) e por modo (replay × quadro congelado)
  const f = lerFiltro(), pt = f.ptime || "", pm = f.pmodo || "";
  const doJogo = (jogo) => !pt || String(jogo || "").split(" @ ").includes(pt);
  const L = D.apostas.filter((a) => a.res !== "A" && (!pt || a.time === pt || a.adv === pt) && (!pm || (pm === "replay") === (a.modo === "replay"))).map(pagar);
  const nQ = D.quadros.filter((q) => doJogo(q.jogo)), nR = D.replays.filter((r) => doJogo(r.jogo));
  if (!D.quadros.length && !D.replays.length) { el.innerHTML = `<div class="panel"><h2 style="margin:0">Placar do simulador</h2><p class="muted">Nenhum quadro jogado ainda.</p></div>`; return; }
  const tot = agrupar(L, () => "total")[0]?.[1] || { n: 0, g: 0, p: 0, uu: 0, lucro: 0, esp: 0 };
  const baseTot = tot.g + tot.p ? Math.round((100 * tot.esp) / (tot.g + tot.p)) : null;
  const sem = nQ.filter((q) => !q.n).length;
  const cp = L.filter((a) => a.palpite != null && a.final != null);
  const palpH = cp.length ? (() => {
    const eu = cp.reduce((s1, a) => s1 + Math.abs(a.palpite - a.final), 0) / cp.length;
    const jj = (a) => a.justa ?? a.linha;
    const nos = cp.reduce((s1, a) => s1 + Math.abs(jj(a) - a.final), 0) / cp.length;
    const perto = cp.filter((a) => Math.abs(a.palpite - a.final) < Math.abs(jj(a) - a.final)).length;
    return `<div><small class="muted">seu número × nossa justa (${cp.length})</small><b>${num(eu, 2)} × ${num(nos, 2)}</b><small class="muted">erro médio · mais perto em ${perto}/${cp.length}</small></div>`;
  })() : "";
  const ac = tot.g + tot.p ? Math.round((100 * tot.g) / (tot.g + tot.p)) : null;
  const dims = pt ? [[`Jogadores do ${pt} × adversários`, (a) => (a.time === pt ? `do ${pt}` : `adversários do ${pt}`), [`do ${pt}`, `adversários do ${pt}`]], ...DIMS, ["Jogador (15 mais apostados)", (a) => a.nome, null, 15]] : DIMS;
  const tabs = dims.map(([tit, fn, ordem, max]) => {
    const rows = agrupar(L, fn, ordem).slice(0, max || 99);
    return rows.length ? `<div><h3 class="sim-h3">${tit}</h3><table class="sim-tab"><thead><tr><th></th><th>Ap.</th><th>G–P</th><th>Acerto</th><th>Lucro</th><th>ROI</th></tr></thead><tbody>${rows.map(([k, x]) => linhaPlacar(k, x)).join("")}</tbody></table></div>` : "";
  }).join("");
  const ult = D.apostas.filter((a) => (!pt || a.time === pt || a.adv === pt) && (!pm || (pm === "replay") === (a.modo === "replay"))).slice(-15).reverse().map(pagar).map((a) => `<tr><td><small class="muted">${dataBR(a.data)} · ${esc(a.jogo)} · ${a.modo === "replay" ? "🎬 " : ""}${esc(momNome(a))}</small><br><b>${esc(a.nome)}</b> ${nomeK(a.k)} ${a.lado === "O" ? "Over" : "Under"} ${num(a.linha)} @${odd2(a.odd)} <small class="muted">${num(a.stake, a.stake % 1 ? 1 : 0)} u · tinha ${a.feito}</small></td><td><b>${a.final ?? "–"}</b></td><td>${a.res === "G" ? `<span class="sim-g">✓</span>` : a.res === "P" ? `<span class="sim-p">✗</span>` : `<span class="muted">${a.res === "A" ? "anulada" : "empate"}</span>`}</td><td>${u(a.lucro)}</td></tr>`).join("");
  const tms = [...new Set(D.apostas.flatMap((a) => [a.time, a.adv]).filter(Boolean))].sort();
  const filtro = `<div class="sim-topo sim-pfiltro"><label>Time<select id="sim-ptime"><option value="">Todos</option>${tms.map((t) => `<option value="${esc(t)}"${t === pt ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
    <label>Modo<select id="sim-pmodo"><option value="">Todos</option><option value="replay"${pm === "replay" ? " selected" : ""}>Replay</option><option value="quadro"${pm === "quadro" ? " selected" : ""}>Quadro congelado</option></select></label>${pt ? `<small class="muted">apostas nos jogos do ${esc(pt)}: nos jogadores dele e nos adversários</small>` : ""}</div>`;
  el.innerHTML = `<div class="panel"><h2 style="margin:0 0 6px">Placar do simulador</h2>${filtro}
    <div class="sim-resumo">
      <div><small class="muted">jogos</small><b>${nR.length + nQ.length}</b><small class="muted">${nR.length} replay${nR.length === 1 ? "" : "s"} · ${nQ.length} quadro${nQ.length === 1 ? "" : "s"} (${sem} sem aposta)</small></div>
      <div><small class="muted">apostas</small><b>${tot.n}</b><small class="muted">${tot.g} acertos · ${tot.p} erros</small></div>
      <div><small class="muted">acerto</small><b>${ac == null ? "–" : `${ac}%`}</b><small class="muted">base dos lados que você escolheu ${baseTot == null ? "–" : `${baseTot}%`}</small></div>
      <div><small class="muted">resultado</small><b class="${tot.lucro > 0 ? "sim-g" : tot.lucro < 0 ? "sim-p" : ""}">${u(tot.lucro)}</b><small class="muted">ROI ${tot.uu ? `${tot.lucro < 0 ? "−" : tot.lucro > 0 ? "+" : ""}${Math.abs(Math.round((100 * tot.lucro) / tot.uu))}%` : "–"} em ${num(tot.uu, 1)} u</small></div>
      ${palpH}
    </div>
    <div class="sim-grade">${tabs}</div>
    <h3 class="sim-h3">Últimas apostas</h3>
    <div class="tbl-wrap"><table class="sim-tab"><thead><tr><th>Aposta</th><th>Final</th><th></th><th>Lucro</th></tr></thead><tbody>${ult}</tbody></table></div>
    <div class="sim-acoes"><button type="button" id="sim-baixar">Baixar (JSON)</button><button type="button" id="sim-apagar">Apagar o placar</button>
    <small class="muted">Fica neste navegador. "Baixar" para levar a outro aparelho ou me mandar para analisar.</small></div></div>`;
}

// 09/12/2026: o estilo do Simulador vai junto com o script — o styles.css antigo em cache (CDN do Pages, 10 min) chegou com o
// simulador.js novo e desmontou a coluna da aposta. Só tokens de cor do :root.
const CSS = `
.sim-modo { display: inline-flex; gap: 4px; align-self: end; }
.sim-modo button[aria-pressed="true"], .rp-chips button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); color: var(--ink); font-weight: 700; }
.sim-corpo { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
.sim-main { min-width: 0; }
.sim-col { position: sticky; top: calc(var(--bar-h, 56px) + 10px); max-height: calc(100vh - var(--bar-h, 56px) - 20px); overflow-y: auto; display: grid; gap: 10px; align-content: start; overscroll-behavior: contain; }
.sim-col > .panel { margin: 0; padding: 10px 12px; }
.sim-col .pn-rail { position: static; width: auto; overflow: visible; }
.sim-col .sim-slot { padding: 6px 2px; }
.sim-col .sim-slot .sim-j { max-width: none; }
.sim-col .sim-slot .sim-palp { width: 100%; }
.sim-col .sim-info { padding-left: 0; }
.sim-painel td.bol-sel { outline: 2px solid var(--accent); outline-offset: -2px; background: var(--accent-soft); }
.rp-ctl { display: grid; gap: 7px; }
.rp-placar { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.rp-rel { font-family: var(--display); font-size: 20px; font-variant-numeric: tabular-nums; }
.rp-linha { display: flex; flex-wrap: wrap; gap: 5px 6px; align-items: center; }
.rp-chips { display: grid; gap: 3px; margin-top: -4px; }
.rp-v { grid-template-columns: repeat(10, minmax(0, 1fr)); }
.rp-p { grid-template-columns: repeat(12, minmax(0, 1fr)); }
.rp-chips button { padding: 3px 0; font-size: 12px; min-width: 0; justify-content: center; }
.rp-op { display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--ink-2); }
.rp-barra { height: 4px; background: var(--line); border-radius: 2px; overflow: hidden; }
.rp-barra i { display: block; height: 100%; width: 0; background: var(--accent); }
.sim-bol { font-size: 13px; }
.bol-quem { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.bol-quem select { font: inherit; font-size: 13px; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; }
.bol-quem .bol-x { margin-left: auto; padding: 0 8px; }
.sim-bol .sim-info { margin: 6px 0; }
.bol-aposta { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; margin: 6px 0; }
.bol-reg { display: flex; flex-wrap: wrap; gap: 6px; }
.bol-reg input { flex: 1 1 120px; min-width: 0; font: inherit; font-size: 13px; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 5px 8px; }
.bol-msg { margin: 6px 0 0; color: var(--good); font-size: 12.5px; }
.bol-ap { padding: 6px 0; border-bottom: 1px solid var(--line); }
.bol-ap small { display: block; color: var(--ink-3); }
.bol-ap .bol-ver { margin-top: 3px; padding: 1px 8px; font-size: 12px; }
.bol-fim { display: grid; gap: 6px; padding-bottom: 8px; margin-bottom: 6px; border-bottom: 1px solid var(--line); }
.bol-como { margin-top: 8px; font-size: 12px; }
.bol-como summary { cursor: pointer; color: var(--ink-3); }
.sim-pfiltro { margin: 4px 0 10px; }
.sim-susp { color: var(--warn); }
.sim-lcasa { margin-left: 4px; padding: 1px 6px; font-size: 12px; }
/* tela média: a coluna gruda à direita do quadro (o site ganha largura) */
@media (min-width: 1300px) and (max-width: 1699.98px) { body.aba-sim .wrap { max-width: min(1500px, calc(100vw - 32px)); } }
/* tela larga: relógio e aposta FIXOS na lateral esquerda (vazia no Simulador); a rotação fixa na direita, como no Painel */
@media (min-width: 1700px) {
  .sim-corpo { grid-template-columns: minmax(0, 1fr); }
  .sim-col { position: fixed; z-index: 5; left: 16px; top: calc(var(--bar-h, 56px) + 16px); bottom: 16px; max-height: none; width: min(440px, calc((100vw - 1100px) / 2 - 28px)); }
  .sim-col .pn-rail { position: fixed; right: 16px; top: calc(var(--bar-h, 56px) + 16px); bottom: 16px; width: min(300px, calc((100vw - 1100px) / 2 - 28px)); overflow-y: auto; }
}
/* tela estreita: a coluna vira uma faixa fixa embaixo (o quadro rola por cima dela, com folga no fim) */
@media (max-width: 1000px) {
  .sim-corpo { grid-template-columns: minmax(0, 1fr); padding-bottom: 44vh; }
  .sim-col { position: fixed; z-index: 20; left: 8px; right: 8px; bottom: 8px; top: auto; max-height: 42vh; padding: 6px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); background: var(--bg); border: 1px solid var(--accent); border-radius: 10px; }
  .sim-col .pn-rail { display: none; }
}
`;
function estilo() {
  if (document.getElementById("sim-css")) return;
  const st = document.createElement("style");
  st.id = "sim-css";
  st.textContent = CSS;
  document.head.appendChild(st);
}

// ---------- tela ----------
const modoDe = () => (lerFiltro().modo === "quadro" ? "quadro" : "replay");
function topoHtml() {
  const f = lerFiltro(), modo = modoDe();
  const cont = {};
  for (const j of S.indice?.jogos || []) for (const t of [j.fora, j.casa]) cont[t] = (cont[t] || 0) + 1;
  const times = Object.keys(cont).sort();
  const n = (S.indice?.jogos || []).length;
  const feitos = new Set(ler().replays.map((r) => r.jogo_id));
  const sel = modo === "replay"
    ? `<label>Jogo<select id="sim-jogo"><option value="">sortear (um que você ainda não viu)</option>${jogosFiltro(f.time).map((j) => `<option value="${j.id}">${dataBR(j.data)} · ${esc(j.fora)} @ ${esc(j.casa)}${feitos.has(j.id) ? " ✓" : ""}</option>`).join("")}</select></label>
    <button type="button" id="sim-rp" class="prim">Começar replay</button>`
    : `<label>Momento<select id="sim-mom"><option value="">Qualquer</option>${MOMENTOS.map((m) => `<option value="${m.k}"${m.k === f.mom ? " selected" : ""}>${m.nome}</option>`).join("")}</select></label>
    <button type="button" id="sim-sortear" class="prim">Sortear quadro</button>`;
  const txt = modo === "replay"
    ? "O jogo corre pelo relógio de jogo (1× = o relógio de verdade, bola rolando) e você aposta quando quiser, clicando numa célula do quadro: a caixa ao lado mostra a linha e as odds daquele instante. ✓ = jogo que você já reproduziu."
    : "O quadro é o Painel congelado no momento sorteado; até 3 apostas por quadro.";
  return `<div class="sim-topo">
    <span class="sim-modo" role="group" aria-label="Modo"><button type="button" data-modo="replay" aria-pressed="${modo === "replay"}">🎬 Replay do jogo</button><button type="button" data-modo="quadro" aria-pressed="${modo === "quadro"}">🧊 Quadro congelado</button></span>
    <label>Time<select id="sim-time"><option value="">Todos (${n} jogos)</option>${times.map((t) => `<option value="${t}"${t === f.time ? " selected" : ""}>${t} (${cont[t]} jogos)</option>`).join("")}</select></label>
    ${sel}
    <small class="muted">${txt} Jogos encerrados de ${S.indice?.jogos?.length ? `${dataBR(S.indice.jogos[0].data)} a ${dataBR(S.indice.jogos[n - 1].data)}` : "–"}, com a análise do dia de antes do início.</small></div>`;
}
const desenharTopo = () => { const t = S.el.querySelector("#sim-topo"); if (t) t.innerHTML = topoHtml(); };
function gravarFiltro(mudar) {
  const f = lerFiltro();
  mudar(f);
  try { localStorage.setItem(CHAVE_FILTRO, JSON.stringify(f)); } catch { /* sem armazenamento */ }
}
// quadro aberto e não salvo conta como pulado ao trocar (não volta no sorteio)
function pularQuadro() {
  const D = ler();
  if (S.q && !S.q.replay && !S.salvo && D.atual && !confirm("Trocar de quadro sem salvar? Este quadro conta como pulado (não volta no sorteio).")) return false;
  if (S.q && !S.q.replay && !S.salvo) { D.quadros.push({ quando: new Date().toISOString(), data: S.q.data, jogo_id: S.q.id, jogo: `${S.q.g.fora} @ ${S.q.g.casa}`, momento: S.q.m.k, n: 0, pulado: true }); D.atual = null; gravar(D); desenharPlacar(); }
  return true;
}
async function trocarModo(modo) {
  if (modo === modoDe()) return;
  if (modo === "replay" && !pularQuadro()) return;
  gravarFiltro((f) => { f.modo = modo; });
  desenharTopo();
  pararReplay();
  S.rp = null;
  S.q = null;
  const area = S.el.querySelector("#sim-quadro");
  area.innerHTML = `<p class="muted">${modo === "replay" ? "Escolha o jogo (ou deixe sortear) e clique em <b>Começar replay</b>." : "Escolha o time (ou todos) e o momento e clique em <b>Sortear quadro</b>."}</p>`;
  if (modo === "replay") { const rp = lerRp(); if (rp) await retomarReplay(rp); }
  else { const at = ler().atual; if (at && MOM[at.m]) await abrir({ data: at.data, id: at.id, m: at.m, repetido: at.repetido }); }
}
async function retomarReplay(rp) {
  const j = (S.indice?.jogos || []).find((x) => x.id === rp.id && x.data === rp.data);
  if (j) await abrirReplay(j, rp);
}

function ligar() {
  const el = S.el;
  // redesenho do quadro em pausa enquanto o botão do mouse está apertado (o clique não cai num quadro já trocado)
  el.addEventListener("pointerdown", (ev) => { if (ev.target.closest(".sim-corpo")) S.segura = true; });
  const solta = () => { S.segura = false; };
  document.addEventListener("pointerup", solta);
  document.addEventListener("pointercancel", solta);
  el.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.id === "sim-time" || t.id === "sim-mom") {
      gravarFiltro((f) => { f[t.id === "sim-time" ? "time" : "mom"] = t.value; });
      if (t.id === "sim-time" && modoDe() === "replay") desenharTopo(); // a lista de jogos é do time
      return;
    }
    if (t.id === "sim-ptime" || t.id === "sim-pmodo") {
      gravarFiltro((f) => { f[t.id === "sim-ptime" ? "ptime" : "pmodo"] = t.value; });
      return desenharPlacar();
    }
    if (t.id === "rp-pausa" && S.rp) { S.rp.pausaFim = t.checked; guardarRp(); return; }
    if (t.classList.contains("bol-k") && S.bol) { S.bol.k = t.value; S.bol.L = null; t.blur(); desenharBoleto(); marcarCelula(); return; }
    const sl = t.closest(".sim-slot");
    if (!sl || S.salvo) return;
    const x = S.slots[Number(sl.dataset.i)];
    if (t.classList.contains("sim-j")) { x.aid = t.value; x.L = null; }
    if (t.classList.contains("sim-k")) { x.k = t.value; x.L = null; }
    S.foco = Number(sl.dataset.i);
    desenharApostas();
  });
  el.addEventListener("input", (ev) => {
    const sl = ev.target.closest(".sim-slot");
    if (sl && ev.target.classList.contains("sim-palp")) S.slots[Number(sl.dataset.i)].palp = ev.target.value;
    if (ev.target.classList.contains("bol-palp") && S.bol) S.bol.palp = ev.target.value;
  });
  el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target.classList.contains("bol-palp")) { ev.target.blur(); desenharBoleto(); } });
  el.addEventListener("click", (ev) => {
    const t = ev.target;
    const b = t.closest("button");
    if (b?.dataset.modo) return trocarModo(b.dataset.modo);
    if (b?.id === "sim-sortear") {
      if (!pularQuadro()) return;
      return novoQuadro();
    }
    if (b?.id === "sim-rp") {
      const id = el.querySelector("#sim-jogo")?.value;
      const j = id && (S.indice?.jogos || []).find((x) => x.id === id);
      return j ? abrirReplay(j) : proximoJogo();
    }
    // ---- replay: controles e caixa de aposta ----
    if (S.rp) {
      const rp = S.rp;
      if (b?.id === "rp-play") { if (rp.t < rp.T) { rp.rodando = !rp.rodando; rp.ult = performance.now(); } atualizarCtl(); guardarRp(); return; }
      if (b?.dataset.vel) { rp.vel = Number(b.dataset.vel); atualizarCtl(); guardarRp(); return; }
      if (b?.dataset.pula) { avancar(60 * Number(b.dataset.pula)); return desenharReplay(true); }
      if (b?.id === "rp-prox") return proximoJogo();
      if (b?.dataset.rev) { rp.rev.add(b.dataset.rev); guardarRp(); return desenharBoleto(); }
      if (b?.id === "bol-todos") { for (const a of minhasReplay()) rp.rev.add(a.id); guardarRp(); return desenharBoleto(); }
      if (t.closest("#sim-bol") && S.bol) {
        const x = S.bol;
        if (b?.classList.contains("bol-x")) { S.bol = null; rp.msg = ""; marcarCelula(); return desenharBoleto(); }
        if (b?.dataset.lado) { x.lado = x.lado === b.dataset.lado ? "" : b.dataset.lado; rp.msg = ""; return desenharBoleto(); }
        if (b?.classList.contains("sim-lmenos") || b?.classList.contains("sim-lmais")) {
          const L = linhaSlot(x);
          if (L != null) x.L = L + (b.classList.contains("sim-lmais") ? 0.5 : -0.5);
          return desenharBoleto();
        }
        if (b?.classList.contains("sim-lcasa")) { x.L = null; return desenharBoleto(); }
        if (b?.id === "bol-reg") return registrarReplay();
      }
      const td = t.closest(".sim-painel td[data-aid]");
      if (td && S.q?.ctx?.jogadores?.[td.dataset.aid]) {
        S.bol = { aid: td.dataset.aid, k: td.dataset.k, L: null, lado: "", palp: "", nome: S.q.ctx.jogadores[td.dataset.aid].nome };
        rp.msg = "";
        document.activeElement?.blur?.();
        marcarCelula();
        return desenharBoleto();
      }
    }
    if (b?.id === "sim-prox" || b?.id === "sim-prox2") return novoQuadro();
    if (b?.id === "sim-ver") return gabarito();
    if (b?.id === "sim-res") { S.verRes = true; return desenharApostas(); }
    if (b?.id === "sim-salvar") return salvar();
    if (b?.id === "sim-baixar") {
      const blob = new Blob([JSON.stringify(ler(), null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `simulador_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5e3);
      return;
    }
    if (b?.id === "sim-apagar") {
      if (!confirm("Apagar todo o placar do simulador neste navegador? (baixe antes se quiser guardar)")) return;
      gravar({ apostas: [], quadros: [], replays: [], atual: null });
      return desenharPlacar();
    }
    const sl = t.closest(".sim-slot");
    if (sl && !S.salvo) {
      const i = Number(sl.dataset.i);
      S.foco = i;
      if (b?.dataset.lado) S.slots[i].lado = S.slots[i].lado === b.dataset.lado ? "" : b.dataset.lado;
      if (b?.classList.contains("sim-limpa")) S.slots[i] = { aid: "", k: "pts", lado: "", palp: "", L: null };
      if (b?.classList.contains("sim-lcasa")) S.slots[i].L = null;
      if (b?.classList.contains("sim-lmenos") || b?.classList.contains("sim-lmais")) {
        const L = linhaSlot(S.slots[i]);
        if (L != null) S.slots[i].L = L + (b.classList.contains("sim-lmais") ? 0.5 : -0.5);
      }
      if (b || !t.closest("select, input")) desenharApostas();
      return;
    }
    // clique numa célula do quadro → próxima aposta livre (ou a que está em foco); a caixa fica ao lado, sem rolar
    const td = t.closest(".sim-painel td[data-aid]");
    if (td && S.q && !S.q.replay && !S.salvo && S.q.ctx.jogadores[td.dataset.aid]) {
      let i = S.slots[S.foco]?.aid ? S.slots.findIndex((x) => !x.aid) : S.foco;
      if (i < 0) i = S.foco;
      S.slots[i] = { ...S.slots[i], aid: td.dataset.aid, k: td.dataset.k, L: null };
      S.foco = S.slots.findIndex((x) => !x.aid);
      if (S.foco < 0) S.foco = i;
      desenharApostas();
    }
  });
}

export async function mostrarSimulador(el, espn) {
  estilo();
  const bar = document.querySelector(".bar"); // a coluna da aposta gruda logo abaixo do cabeçalho fixo
  if (bar) document.documentElement.style.setProperty("--bar-h", `${bar.offsetHeight}px`);
  ligarAlertas();
  if (S.el === el) return; // já montado: o quadro fica como está (o replay volta pausado)
  S.el = el;
  S.espn = espn;
  el.innerHTML = `<p class="muted">carregando a base do simulador…</p>`;
  try {
    S.indice = await json("data/padroes/sim/indice.json");
    const bl = await json("data/padroes/sim/base_lado.json").catch(() => null);
    S.base = bl?.base || null;
    S.recal = bl?.recal || null;
  } catch (e) {
    el.innerHTML = `<p class="erro">Base do simulador indisponível (${esc(e.message)}).</p>`;
    S.el = null;
    return;
  }
  const modo = modoDe();
  el.innerHTML = `<div id="sim-topo">${topoHtml()}</div><div id="sim-quadro"><p class="muted">${modo === "replay" ? "Escolha o jogo (ou deixe sortear) e clique em <b>Começar replay</b>." : "Escolha o time (ou todos) e o momento e clique em <b>Sortear quadro</b>."}</p></div><div id="sim-placar"></div>`;
  ligar();
  desenharPlacar();
  if (modo === "replay") { const rp = lerRp(); if (rp) await retomarReplay(rp); return; } // replay de antes: volta pausado onde estava
  const at = ler().atual; // quadro aberto e não salvo (recarregou a página): volta para ele
  if (at && MOM[at.m]) await abrir({ data: at.data, id: at.id, m: at.m, repetido: at.repetido });
}
