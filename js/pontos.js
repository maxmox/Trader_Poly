// Pontos da partida (pontos.html, protótipo de 12/12/2026): total, tempos e quartos com a projeção do motor (pontos-motor.js).
// Lê data/pontos/dia.enc (pré de cada jogo; CIFRADO: sai das linhas do PropLine), gerado no PC por motor_pontos/site_pontos.py, e o
// jogo ao vivo pela ESPN (relay) + lances do PropLine. Linha e odd vêm da tela da Stake (pontos-casa.js + pontos.user.js) ou são
// digitadas, e ficam só neste navegador.
// Verde = Over, vermelho = Under. Aviso de sinal só para o que passou nos testes (D.sinais).
import { $, esc, hora } from "./formato.js";
import { consertarResumo, emQuadra } from "./jogada.js";
import { fundirPropLine } from "./plvivo.js";
import { Motor, Phi, iniPer, durPer, perDe } from "./pontos-motor.js";
import { iniciarCasa, daCasa, estadoCasa, ligarCasa } from "./pontos-casa.js";

const ESPN_NBA = "/apis/site/v2/sports/basketball/nba";
const ST = { D: null, motor: null, anc: {}, sb: null, sum: {}, sel: null, relay: null, demo: null };
const v1 = (x, c = 1) => (x == null || !isFinite(x) ? "–" : Number(x).toFixed(c).replace(".", ","));
const pc0 = (x) => `${Math.round(100 * x)}%`;
const CH = "traderpoly.pontos.linhas";
const linhas = () => { try { return JSON.parse(localStorage.getItem(CH) || "{}"); } catch { return {}; } };

async function espn(caminho) {
  if (ST.relay == null) {
    let relay = "";
    try { relay = (await (await fetch("data/config.json", { cache: "no-cache" })).json()).relay || ""; } catch { /* sem relay */ }
    try { relay = JSON.parse(localStorage.getItem("traderpoly.cfg") || "{}").relay || relay; } catch { /* padrão */ }
    ST.relay = relay.replace(/\/$/, "");
  }
  const r = await fetch(`${ST.relay}/espn${ESPN_NBA}${caminho}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`ESPN ${r.status}`);
  return r.json();
}

// ---------- estado do jogo pelos lances (mesma contagem de motor_pontos/eventos.py e base.py)
function tipoLance(x) {
  const tt = x.type?.text || "";
  if (/free ?throw/i.test(tt)) return "ll";
  if (x.shootingPlay) return "fg";
  if (tt === "Offensive Rebound") return "oreb";
  if (/Turnover/.test(tt) || tt === "Traveling") return "perda";
  if (/Foul/.test(tt)) return /Offensive|Technical|Double/.test(tt) ? "falta_of" : "falta";
  return "outro";
}
const segundos = (r) => { const s = String(r || "0"); if (!s.includes(":")) return Number(s) || 0; const [m, x] = s.split(":"); return 60 * Number(m) + Number(x); };

export function estadoDe(s) {
  const cp = s.header?.competitions?.[0], cs = cp?.competitors || [], C = cs.find((c) => c.homeAway === "home"), F = cs.find((c) => c.homeAway === "away");
  const st = cp?.status || s.header?.status || {}, plays = s.plays || [];
  const perSt = Number(st.period) || plays.at(-1)?.period?.number || 1, clk = st.displayClock ?? plays.at(-1)?.clock?.displayValue ?? "12:00";
  const fim = st.type?.state === "post", antes = st.type?.state === "pre" || (!plays.length && !fim);
  let t = antes ? 0 : iniPer("nba", perSt) + durPer("nba", perSt) - segundos(clk);
  const idC = String(C?.team?.id ?? C?.id), idF = String(F?.team?.id ?? F?.id);
  const z = () => ({ fga: 0, oreb: 0, perda: 0, fta: 0 }), a = { c: z(), f: z() }, fal = {}, f2 = {}, ini = {}, placar = [];
  const poss = (l) => a[l].fga - a[l].oreb + a[l].perda + 0.44 * a[l].fta;
  let pc = 0, pf = 0, per = 1, ultCesta = null;
  ini[1] = { pc: 0, pf: 0, c: 0, f: 0 };
  for (const x of plays) {
    const p = x.period?.number || 1, tx = iniPer("nba", p) + durPer("nba", p) - segundos(x.clock?.displayValue);
    if (p > per) { for (let q = per + 1; q <= p; q++) ini[q] = { pc, pf, c: poss("c"), f: poss("f") }; per = p; }
    const tid = String(x.team?.id || ""), l = tid === idC ? "c" : tid === idF ? "f" : null, k = tipoLance(x);
    if (l) {
      if (k === "fg") a[l].fga++; else if (k === "ll") a[l].fta++; else if (k === "oreb") a[l].oreb++; else if (k === "perda") a[l].perda++;
      else if (k === "falta") { const c = `${l}${p}`; fal[c] = (fal[c] || 0) + 1; if (iniPer("nba", p) + durPer("nba", p) - tx <= 120) f2[c] = (f2[c] || 0) + 1; }
    }
    const nc = x.homeScore ?? pc, nf = x.awayScore ?? pf;
    if (nc !== pc || nf !== pf) { pc = nc; pf = nf; ultCesta = x.wallclock ? Date.parse(x.wallclock) : ultCesta; placar.push([tx, pc, pf]); }
    if (!antes) t = Math.max(t, tx);
  }
  const p0 = Math.max(perDe("nba", t + 1e-6), antes ? 1 : Math.min(perSt, 9));
  for (let q = per + 1; q <= p0; q++) ini[q] = { pc, pf, c: poss("c"), f: poss("f") };
  const resta = iniPer("nba", p0) + durPer("nba", p0) - t;
  const bonus = (l) => ((fal[l + p0] || 0) >= (p0 > 4 ? 3 : 4) || (resta <= 120 && (f2[l + p0] || 0) >= 1) ? 1 : 0);
  const tit = {};
  if (!antes) for (const tm of s.boxscore?.players || []) {
    const l = String(tm.team?.id) === idC ? "c" : "f", T = (tm.statistics?.[0]?.athletes || []).filter((y) => y.starter);
    if (T.length === 5) tit[l] = T.filter((y) => emQuadra(plays, String(y.athlete.id), true).quadra).length;
  }
  const pts = {}; // pontos já feitos em cada período
  for (let q = 1; q <= p0; q++) { const b = ini[q], n = ini[q + 1]; pts[q] = (n ? n.pc + n.pf : pc + pf) - b.pc - b.pf; }
  return { antes, fim, per: p0, resta, rel: clk, pts, ultCesta, intervalo: !antes && resta < 1,
    E: { t: Math.min(t, 2880 + 1500), pc, pf, poss_c: poss("c"), poss_f: poss("f"), bonus_c: bonus("c"), bonus_f: bonus("f"),
      tit_c: tit.c ?? null, tit_f: tit.f ?? null, fbloco_c: fal["c" + p0] || 0, fbloco_f: fal["f" + p0] || 0, i0_poss_c: ini[p0].c, i0_poss_f: ini[p0].f } };
}

// mercados do momento: [chave, nome, pontos já feitos no mercado]
export function mercados(e) {
  const soma = (a, b) => { let s = 0; for (let q = a; q <= b; q++) s += e.pts[q] || 0; return s; }, tot = e.E.pc + e.E.pf, L = [];
  const p = e.intervalo && e.per < 4 ? e.per + 1 : e.per;
  for (let q = p; q <= Math.min(4, e.antes ? 4 : p + 1); q++) L.push([`q${q}`, `${q}º quarto`, e.pts[q] || 0, !e.antes && q === e.per && !e.intervalo ? "em andamento" : q === p + 1 || e.antes ? "" : "a seguir"]);
  if (p <= 2) L.push(["h1", "1º tempo", soma(1, 2), ""]);
  else L.push(["h2", "2º tempo", tot - soma(1, 2), "com prorrogação"]);
  L.push(["jogo", "Jogo", tot, "com prorrogação"]);
  return L;
}

// o pré do jogo com o total digitado no campo "total do jogo antes de começar" (a linha anda entre a foto da manhã e o jogo)
export function preAgora(g) {
  const L = linhas()[`${g.ch}|pre`]?.L, k = L >= 150 && L <= 320 ? L / (g.pre.pre_c + g.pre.pre_f) : 1;
  return k === 1 ? g.pre : { ...g.pre, pre_c: g.pre.pre_c * k, pre_f: g.pre.pre_f * k, ppp_c: g.pre.ppp_c * k, ppp_f: g.pre.ppp_f * k, ppp_tm_c: g.pre.ppp_tm_c * k, ppp_tm_f: g.pre.ppp_tm_f * k };
}

export function projetar(g, e) {
  const pre = preAgora(g), k = `${g.id}|${pre.pre_c.toFixed(2)}`;
  ST.anc[k] ??= ST.motor.ancorar(pre);
  return ST.motor.projetar(e.E, pre, ST.anc[k]);
}

// o sinal validado que vale para este mercado agora (ou null)
export function sinal(D, mk, e, lado, ev, minCesta = 30) {
  if (e.fim) return null;
  if (e.antes) return (D.sinais || []).find((x) => !x.curva && x.mercado === `pre_${mk}` && ev >= x.ev_min && ev <= (x.ev_max ?? 0.3)) || null;
  const tipo = tipoDe(mk, e);
  const quieto = e.ultCesta == null || Date.now() - e.ultCesta >= minCesta * 1e3;
  return (D.sinais || []).find((x) => !x.curva && x.mercado === tipo && (!x.lado || x.lado === lado) && ev >= x.ev_min && ev <= (x.ev_max ?? 0.3) && e.resta >= (x.resta_min ?? 0) && e.resta <= (x.resta_max ?? 1e9)
    && (!x.periodos || x.periodos.includes(e.per)) && quieto) || null;
}

// casa fora da curva: a linha dela é pior que a das outras casas e o motor concorda (a favor) ou discorda (contra) daquele lado
export function curva(D, tipo, L, outras, centroMotor, centroCasa) {
  const r = (D.sinais || []).find((x) => x.curva && x.mercado === tipo), d = L - outras;
  if (!r || !isFinite(d) || Math.abs(d) < r.curva.dif) return null;
  const lado = d > 0 ? "Under" : "Over", m = (d > 0 ? -1 : 1) * (centroMotor - centroCasa);
  return { lado, dif: Math.abs(d), forte: r.curva.forte && m >= r.curva.forte, estado: m >= r.curva.motor && r.roi > 0 ? "favor" : m < 0 ? "contra" : "neutro", r };
}

// linha que vale para o mercado: a da tela da Stake (viva) ou a digitada; "outras casas" é sempre digitada
const VZ = { antes: true, fim: false, per: 1, resta: 720, pts: {}, E: { t: 0, pc: 0, pf: 0, poss_c: 0, poss_f: 0, bonus_c: 0, bonus_f: 0, tit_c: null, tit_f: null } };
const estadoG = (g) => (ST.sum[g.id] ? estadoDe(ST.sum[g.id]) : VZ);
const linhaDe = (g, mk, casa = daCasa(g)) => { const d = linhas()[`${g.ch}|${mk}`] || {}, a = casa.mk[mk]; return a ? { L: a.L, o: a.O, u: a.U, x: d.x, auto: a } : d; };
// a casa já contou uma cesta que o nosso placar ainda não tem (ou o contrário): a conta não vale
export const placarDifere = (casa, e) => !!casa.pl && (casa.pl[0] !== e.E.pc || casa.pl[1] !== e.E.pf);
const haQuanto = (ms) => { const x = Math.max(0, Math.round(ms / 1e3)); return x < 60 ? `${x} s` : x < 3600 ? `${Math.floor(x / 60)} min` : `${Math.floor(x / 3600)} h`; };
// com a Stake aberta antes do jogo, o total dela vira o total do pré (se ele não digitou um)
function guardarPre(g, e, casa) {
  const a = casa.mk.jogo;
  if (!e.antes || !a || a.susp || placarDifere(casa, e) || Math.abs(a.L - g.pre_tot) > 10) return;
  const M = linhas(), k = `${g.ch}|pre`;
  if ((M[k]?.L != null && !M[k].auto) || M[k]?.L === a.L) return;
  M[k] = { L: a.L, auto: true };
  try { localStorage.setItem(CH, JSON.stringify(M)); } catch { /* sem armazenamento */ }
}

const meia = (x) => Math.round(x - 0.5) + 0.5;

function linhaHtml(g, e, D, [mk, nome, feito, nota]) {
  const dist = D[mk];
  if (!dist) return "";
  const s = linhaDe(g, mk, g._casa), L = s.L ?? "", med = feito + dist.quantil(0.5);
  const a = feito + dist.quantil(0.1), b = feito + dist.quantil(0.9);
  return `<tr data-mk="${mk}"><td><b>${nome}</b>${nota ? `<br><span class="muted">${nota}</span>` : ""}</td>
    <td class="num">${e.antes ? "" : feito}</td>
    <td class="num pt-justa">${v1(med)}</td><td class="num pt-faixa">${Math.round(a)}–${Math.round(b)}</td>
    <td><input class="pt-in${s.auto ? " pt-auto" : ""}" ${s.auto ? "readonly " : ""}inputmode="decimal" data-k="L" value="${esc(String(L).replace(".", ","))}" placeholder="${v1(meia(med))}" aria-label="linha ${nome}"></td>
    <td><input class="pt-in pt-odd${s.auto ? " pt-auto" : ""}" ${s.auto ? "readonly " : ""}inputmode="decimal" data-k="o" value="${esc(String(s.o ?? "").replace(".", ","))}" placeholder="1,87" aria-label="odd Over ${nome}"></td>
    <td><input class="pt-in pt-odd${s.auto ? " pt-auto" : ""}" ${s.auto ? "readonly " : ""}inputmode="decimal" data-k="u" value="${esc(String(s.u ?? "").replace(".", ","))}" placeholder="1,87" aria-label="odd Under ${nome}"></td>
    <td><input class="pt-in" inputmode="decimal" data-k="x" value="${esc(String(s.x ?? "").replace(".", ","))}" placeholder="–" aria-label="linha das outras casas, ${nome}"></td>
    <td class="pt-res">${resultado(g, e, dist, mk, feito, s)}</td></tr>`;
}

// quanto pesa o motor contra a linha digitada, por mercado (medido fora da amostra em mistura.py; vem no dia.enc)
function tipoDe(mk, e) {
  if (e.antes) return `pre_${mk}`;
  const p = e.intervalo && e.per < 4 ? e.per + 1 : e.per;
  if (mk === `q${e.per}` && !e.intervalo) return "andamento";
  if (mk === "jogo") return "jogo";
  if (mk[0] === "q") return "proximo";
  return mk === "h2" && p <= 2 ? "tempo2" : "tempo";
}
const invPhi = (p) => { let a = -6, b = 6; for (let i = 0; i < 50; i++) { const c = (a + b) / 2; if (Phi(c) < p) a = c; else b = c; } return (a + b) / 2; };

export function avaliar(D, dist, tipo, feito, s) {
  const L = Number(s.L), f = L - feito, oO = Number(s.o) || 1.87, oU = Number(s.u) || 1.87;
  // centro da casa pela linha e pelas odds sem margem; o centro usado mistura motor e casa
  // com a linha das outras casas, o lado "casa" da mistura é o consenso (¼ desta casa, ¾ das outras)
  const pc = 1 / oO / (1 / oO + 1 / oU), cs = L + dist.dp() * invPhi(pc), outras = s.x == null || s.x === "" ? null : Number(s.x), c = outras == null ? cs : 0.25 * cs + 0.75 * outras, w = D.pesos?.[tipo] ?? (tipo.startsWith("pre") ? 0.3 : 0.75), desl = (1 - w) * (c - (feito + dist.media()));
  const inteira = Number.isInteger(L), P = (x) => dist.pOver(x - desl);
  const empate = inteira ? Math.max(0, P(f - 0.5) - P(f + 0.5)) : 0, pO = P(inteira ? f + 0.5 : f), pU = 1 - pO - empate;
  return { pO, pU, empate, evO: pO * oO + empate - 1, evU: pU * oU + empate - 1, cm: feito + dist.media(), cc: cs };
}

function resultado(g, e, dist, mk, feito, s) {
  if (s.L == null || s.L === "") return `<span class="muted">digite a linha</span>`;
  if (s.auto?.susp) return `<span class="muted">suspenso na Stake há ${haQuanto(Date.now() - s.auto.mudou)}</span>`;
  if (s.auto && placarDifere(g._casa, e)) return `<span class="muted">placar da Stake (${g._casa.pl[1]}–${g._casa.pl[0]}) diferente do nosso: espere</span>`;
  const { pO, pU, empate, evO, evU, cm, cc } = avaliar(ST.D, dist, tipoDe(mk, e), feito, s);
  const lado = evO >= evU ? "o" : "u", ev = Math.max(evO, evU), p = lado === "o" ? pO : pU;
  const sg = sinal(ST.D, mk, e, lado === "o" ? "Over" : "Under", ev), forte = ev >= 0.03 ? `pt-${lado}` : "pt-n";
  const cv = s.x == null || s.x === "" ? null : curva(ST.D, tipoDe(mk, e), Number(s.L), Number(s.x), cm, cc);
  const cvTxt = !cv || e.resta > (cv.r.curva.resta_max ?? 1e9) ? "" : cv.estado === "favor" ? `<br><span class="pt-sinal pt-s${cv.lado === "Over" ? "o" : "u"}" title="${esc(cv.r.porque)}">casa fora da curva e motor ${cv.forte ? "2+ pontos " : ""}a favor do ${cv.lado} · ROI +${Math.round(100 * (cv.forte ? cv.r.roi_forte : cv.r.roi))}%</span>`
    : cv.estado === "contra" ? `<br><span class="muted" title="${esc(cv.r.porque)}">linha boa de ${cv.lado} só na aparência: motor contra (${Math.round(100 * cv.r.contra)}%)</span>` : "";
  return `<span class="${forte}"><b>${lado === "o" ? "Over" : "Under"}</b> ${pc0(p / (1 - empate))} · justa ${v1((1 - empate) / p, 2)} · EV ${ev >= 0 ? "+" : "−"}${Math.abs(Math.round(100 * ev))}%</span>`
    + (sg ? `<br><span class="pt-sinal pt-s${lado}" title="${esc(sg.porque)}">sinal · ROI ${sg.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(100 * sg.roi))}% em ${sg.jogos} jogos · ${sg.validado ? "validado" : "a validar"}</span>` : "")
    + cvTxt + (s.auto ? `<br><span class="muted">linha da Stake ${s.auto.pri ? "parada há mais de" : "mudou há"} ${haQuanto(Date.now() - s.auto.mudou)}</span>` : "") + (ev > 0.3 ? `<br><span class="muted">EV alto demais: confira a linha e o placar</span>` : "");
}

const siglaJogo = (g) => `${g.fora} @ ${g.casa}`;

function barra() {
  $("#pt-jogos").innerHTML = ST.D.jogos.map((g) => {
    const x = ST.sb?.events?.find((y) => String(y.id) === String(g.id) || (y.competitions?.[0]?.competitors || []).filter((c) => [g.casa, g.fora].includes(c.team?.abbreviation)).length === 2);
    if (x && g.id !== String(x.id)) { if (ST.sel === g.id) ST.sel = String(x.id); g.id = String(x.id); } // passa para o id da ESPN sem perder o jogo aberto
    const st = x?.status, vivo = st?.type?.state === "in", pl = x?.competitions?.[0]?.competitors || [], pt = (h) => pl.find((c) => c.homeAway === h)?.score ?? "";
    return `<button type="button" data-g="${esc(g.id)}" class="pt-jogo${ST.sel === g.id ? " on" : ""}${vivo ? " vivo" : ""}"><b>${esc(siglaJogo(g))}</b>
      <span>${vivo ? `${pt("away")}–${pt("home")} · Q${st.period} ${esc(st.displayClock)}` : st?.type?.state === "post" ? `final ${pt("away")}–${pt("home")}` : hora(g.inicio)}</span></button>`;
  }).join("");
}

function preHtml(g, e) {
  const L = linhas()[`${g.ch}|pre`]?.L;
  return `<p class="muted pt-pre" data-mk="pre"><label>Total do jogo antes de começar <input class="pt-in" inputmode="decimal" data-k="L" value="${esc(String(L ?? "").replace(".", ","))}" placeholder="${v1(g.pre_tot)}"></label>
    ${e.antes ? "Se a linha mudou desde a manhã, digite a de agora: a justa dos quartos acompanha." : "Foi o total usado na conta."} ${esc(g.casa)} ${g.pre_hcp > 0 ? "+" : ""}${v1(g.pre_hcp)}.</p>`;
}

export function quadro(g, e) {
  g._casa = daCasa(g);
  guardarPre(g, e, g._casa);
  const D = projetar(g, e);
  g._D = D; g._e = e;
  const cab = e.antes ? "ainda não começou" : e.fim ? "encerrado" : `${esc(g.fora)} ${e.E.pf} × ${e.E.pc} ${esc(g.casa)} · ${e.per > 4 ? "prorrogação" : `Q${e.per}`} ${esc(e.rel)}`;
  return `<div class="sec-head"><h2>${esc(siglaJogo(g))}</h2><span class="${e.antes ? "muted" : "num"}">${cab}</span></div>
    <div class="tbl-wrap"><table class="pt-tab"><thead><tr><th>Mercado</th><th>Feitos</th><th>Justa</th><th>Faixa 80%</th><th>Linha</th><th>Odd Over</th><th>Odd Under</th><th title="média das linhas das outras casas no mesmo instante (opcional)">Outras casas</th><th>Melhor lado</th></tr></thead>
    <tbody>${e.fim ? "" : mercados(e).map((m) => linhaHtml(g, e, D, m)).join("")}</tbody></table></div>${preHtml(g, e)}`;
}

function desenhar() {
  const g = ST.D.jogos.find((x) => x.id === ST.sel);
  if (!g) return;
  const foco = document.activeElement?.closest?.("#pt-quadro") ? [document.activeElement.closest("[data-mk]")?.dataset.mk, document.activeElement.dataset.k] : null;
  if (foco) return; // não apaga o que está sendo digitado
  $("#pt-quadro").innerHTML = quadro(g, estadoG(g));
}

// ---------- todos os jogos que estão na tela da Stake, do maior EV para o menor
export function linhasStake(D, jogos) {
  const R = [];
  for (const g of jogos) {
    const casa = daCasa(g), e = estadoG(g);
    if (!casa.n || e.fim) continue;
    guardarPre(g, e, casa);
    const P = projetar(g, e), dif = placarDifere(casa, e);
    for (const [mk, nome, feito] of mercados(e)) {
      const a = casa.mk[mk], dist = P[mk];
      if (!a || !dist) continue;
      const tipo = tipoDe(mk, e), r = { g, e, mk, nome, a, just: feito + dist.quantil(0.5), ev: -9 };
      if (!a.susp && !dif) {
        const v = avaliar(D, dist, tipo, feito, { L: a.L, o: a.O, u: a.U, x: linhas()[`${g.ch}|${mk}`]?.x });
        r.lado = v.evO >= v.evU ? "Over" : "Under"; r.ev = Math.max(v.evO, v.evU); r.odd = r.lado === "Over" ? a.O : a.U;
        r.sg = sinal(D, mk, e, r.lado, r.ev);
      }
      r.nota = a.susp ? "suspenso" : dif ? "placar diferente: espere" : "";
      R.push(r);
    }
  }
  return R.sort((x, y) => (y.sg ? 1 : 0) - (x.sg ? 1 : 0) || y.ev - x.ev);
}

function stakeHtml() {
  const c = estadoCasa();
  const bt = `<button type="button" id="pt-liga" class="pill">${c.ligada ? "Pausar leitura" : "Ligar leitura"}</button>`;
  if (!c.instalado) return `<p class="muted">Leitura automática da Stake: <a href="js/pontos.user.js">instalar o coletor</a> (precisa do Tampermonkey) e recarregar esta página.</p>`;
  if (!c.ligada) return `<p class="muted">Leitura da Stake pausada. ${bt}</p>`;
  if (!c.abas) return `<p class="muted">Coletor ${esc(c.versao)} pronto. Abra na Stake um jogo da NBA (aba Todos, Quarters ou Half) ou a lista de jogos. ${bt}</p>`;
  const R = linhasStake(ST.D, ST.D.jogos), lidos = new Set(R.map((r) => r.g.id)).size, fora = c.jogos.length - lidos;
  const cab = `<p class="muted">Lendo ${c.abas} ${c.abas === 1 ? "janela" : "janelas"} da Stake · ${lidos} ${lidos === 1 ? "jogo" : "jogos"} do painel${fora > 0 ? ` · ${fora} fora do painel` : ""}. ${bt}</p>`
    + (c.naoLi.length ? `<p class="muted">Mercados que não entendi: ${esc(c.naoLi.join(" | "))}</p>` : "");
  if (!R.length) return cab;
  return `${cab}<div class="tbl-wrap"><table class="pt-regras pt-stake"><thead><tr><th>Jogo</th><th>Mercado</th><th>Linha</th><th>Justa</th><th>Melhor lado</th><th>Linha mudou há</th></tr></thead><tbody>${R.slice(0, 24).map((r) => {
    const cor = r.ev >= 0.03 ? `pt-${r.lado === "Over" ? "o" : "u"}` : "pt-n";
    return `<tr data-g="${esc(r.g.id)}"><td><b>${esc(siglaJogo(r.g))}</b></td><td>${esc(r.nome)}</td><td class="num">${v1(r.a.L)}</td><td class="num">${v1(r.just)}</td>
      <td>${r.nota ? `<span class="muted">${esc(r.nota)}</span>` : `<span class="${cor}"><b>${r.lado}</b> a ${v1(r.odd, 2)} · EV ${r.ev >= 0 ? "+" : "−"}${Math.abs(Math.round(100 * r.ev))}%</span>${r.sg ? ` <span class="pt-sinal pt-s${r.lado === "Over" ? "o" : "u"}" title="${esc(r.sg.porque)}">sinal · ${r.sg.validado ? "validado" : "a validar"}</span>` : ""}${r.ev > 0.3 ? ` <span class="muted">alto demais: confira</span>` : ""}`}</td>
      <td class="num">${r.a.pri ? "> " : ""}${haQuanto(Date.now() - r.a.mudou)}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function desenharStake() { $("#pt-stake").innerHTML = stakeHtml(); }

function sinaisHtml(S) {
  if (!S?.length) return `<p class="muted">Nenhum sinal passou nos testes ainda.</p>`;
  return `<table class="estreita pt-regras"><thead><tr><th>Sinal</th><th>Quando</th><th>Motor a favor</th><th>Motor contra</th><th>Jogos</th><th>Situação</th></tr></thead><tbody>${S.map((x) =>
    `<tr><td>${x.lado ? `<b class="pt-${x.lado === "Over" ? "o" : "u"}">${x.lado}</b> ` : ""}${esc(x.nome)}</td><td>${esc(x.quando)}</td><td class="num">${x.roi ? `${x.roi > 0 ? "+" : "−"}${Math.abs(Math.round(100 * x.roi))}%` : "não entrar"}</td><td class="num">${x.contra ? `−${Math.abs(Math.round(100 * x.contra))}%` : ""}</td>
    <td class="num">${x.jogos}</td><td>${x.validado ? "validado" : "a validar"}</td></tr>`).join("")}</tbody></table>`;
}

async function atualizar() {
  if (document.hidden) return;
  try { ST.sb = await espn(`/scoreboard?dates=${ST.D.data.replaceAll("-", "")}`); } catch { /* fica com o anterior */ }
  barra();
  // o jogo aberto e os que estão na tela da Stake
  const ids = ST.D.jogos.filter((g) => g.id === ST.sel || daCasa(g).n).map((g) => g.id)
    .filter((id) => { const x = ST.sb?.events?.find((y) => String(y.id) === id); return x && x.status?.type?.state !== "pre" && !(x.status?.type?.state === "post" && ST.sum[id]?._fim); });
  await Promise.all(ids.map(async (id) => {
    try {
      ST.sum[id] = await fundirPropLine(consertarResumo(await espn(`/summary?event=${id}`)), ST.relay);
      ST.sum[id]._fim = ST.sum[id].header?.competitions?.[0]?.status?.type?.state === "post";
    } catch { /* fica com o anterior */ }
  }));
  desenhar();
  desenharStake();
}

export function preparar(D) {
  ST.D = D; ST.motor = new Motor(D.param);
  D.jogos.forEach((g) => { g.id = String(g.id); g.ch = g.id; }); // ch = chave fixa das linhas digitadas
  return ST;
}

// de quando é a projeção; o dia do site vira às 6 h de Nova York
export function fotoHtml(D, agora = Date.now()) {
  const hoje = new Date(agora - 6 * 36e5).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), dm = D.data.split("-").reverse().slice(0, 2).join("/");
  return D.data === hoje ? `Projeções de ${dm}, com as linhas das ${hora(D.gerado_em)}.` : `<b class="pt-u">Projeções de ${dm}: ainda não há as de hoje.</b>`;
}

async function iniciar() {
  try { preparar(await globalThis.TP_ACESSO.decifrar("data/pontos/dia.enc")); } catch (e) {
    $("#pt-quadro").innerHTML = `<p class="muted">Projeções do dia indisponíveis (${esc(e.message)}).</p>`;
    return;
  }
  ST.sel = ST.D.jogos[0]?.id;
  $("#pt-gerado").innerHTML = fotoHtml(ST.D);
  $("#pt-sinais").innerHTML = sinaisHtml(ST.D.sinais);
  $("#pt-jogos").onclick = (ev) => {
    const b = ev.target.closest("[data-g]");
    if (b) { ST.sel = b.dataset.g; barra(); desenhar(); atualizar(); }
  };
  $("#pt-stake").onclick = (ev) => {
    if (ev.target.closest("#pt-liga")) { ligarCasa(!estadoCasa().ligada); return; }
    const tr = ev.target.closest("tr[data-g]");
    if (tr) { ST.sel = tr.dataset.g; barra(); desenhar(); }
  };
  iniciarCasa(() => { desenhar(); desenharStake(); });
  $("#pt-quadro").addEventListener("input", (ev) => {
    const el = ev.target, tr = el.closest("[data-mk]"), g = ST.D.jogos.find((x) => x.id === ST.sel);
    if (!tr || !g) return;
    const M = linhas(), k = `${g.ch}|${tr.dataset.mk}`, v = el.value.trim().replace(",", ".");
    M[k] = { ...(M[k] || {}), auto: undefined, [el.dataset.k]: v === "" || !isFinite(Number(v)) ? null : Number(v) };
    try { localStorage.setItem(CH, JSON.stringify(M)); } catch { /* sem armazenamento: vale só na tela */ }
    if (tr.dataset.mk === "pre") { // refaz as justas sem mexer no campo que está sendo digitado
      const n = document.createElement("div");
      n.innerHTML = quadro(g, g._e);
      document.querySelectorAll("#pt-quadro tr[data-mk]").forEach((x) => { const y = n.querySelector(`tr[data-mk="${x.dataset.mk}"]`); if (y) x.innerHTML = y.innerHTML; });
      return;
    }
    const m = mercados(g._e).find((x) => x[0] === tr.dataset.mk);
    tr.querySelector(".pt-res").innerHTML = resultado(g, g._e, g._D[tr.dataset.mk], tr.dataset.mk, m[2], linhaDe(g, tr.dataset.mk, g._casa));
  });
  barra(); desenhar(); desenharStake();
  await atualizar();
  setInterval(atualizar, 12e3);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizar(); });
}

if (globalThis.document?.querySelector("#pt-quadro")) iniciar();
