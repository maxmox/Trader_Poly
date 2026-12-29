// Painel da partida (padroes.html, aba "Painel", 09/11/2026, pedido do usuário): para cada jogador, quanto ele já fez,
// quanto deveria ter feito com os minutos que jogou (ritmo normal dele) e a linha justa estimada para o fim do jogo.
// Atualiza a cada 10 s (30 s até 30/11/2026) pelo box score da ESPN. Base: linha da DraftKings da análise do dia (sem linha: projeção do
// Edgely) ÷ minutos projetados. Estimativa simples e NÃO calibrada contra linhas ao vivo.
import { aplicarUso, temUso } from "./uso.js";
import { esc } from "./formato.js";
import { ACHADOS_NA_TELA, achadosChips, carregarAchados, lootCaixa, lootFimJogo, lootPintar } from "./achados.js";
import { alertasRodar, botaoAlerta, faixaVazia, jogosComAlerta, ligarAlertas } from "./alertas.js";
import { contarAte, emQuadra, segundosPorPeriodo, tempoDe, trechosHoje } from "./jogada.js";
import { atualizarRegistro, preencher, resolverPendentes } from "./registro.js";
import { mercadoVivo, linhasDoJogo, semMargemLinha, CASAS_MERCADO, ultimosLances, linhaParaMistura, linhaParada, PARADA_S, justaMista } from "./mercado.js";

export const ESTATS = [["pts", "PTS", "points"], ["reb", "REB", "rebounds"], ["ast", "AST", "assists"], ["tpm", "3PM", "threes"], ["pra", "PRA", "pra"]];
const JOGO_S = 2880;
const PESO_HOJE = 60; // peso do ritmo de hoje = min / (min + 60): 12 min → 17%, 24 → 29%, 36 → 38% (o ritmo do dia diz pouco)
const LIGA_Q4 = { ganhando: 0.6, perdendo: 0.6 }; // titulares no Q4 com 16+ × jogo normal (liga, cenarios.json)
const num = (v, c = 1) => (v == null || !isFinite(v) ? "–" : Number(v).toFixed(c).replace(".", ","));

// Segundos decorridos e restantes do jogo (prorrogação de 5 min). No último minuto a ESPN manda só os segundos ("34.5").
export function relogio(st) {
  const p = st?.period || 0, estado = st?.type?.state;
  const txt = String(st?.displayClock ?? "0:00");
  const resta = txt.includes(":") ? txt.split(":").reduce((m, s) => (Number(m) || 0) * 60 + (Number(s) || 0)) : Number(txt) || 0;
  if (estado === "post" || st?.type?.completed) return { t: JOGO_S, resta: 0, p, fim: true };
  if (estado === "pre" || !p) return { t: 0, resta: JOGO_S, p: 0, fim: false };
  if (p <= 4) { const t = (p - 1) * 720 + 720 - resta; return { t, resta: JOGO_S - t, p, fim: false }; }
  return { t: JOGO_S + (p - 5) * 300 + 300 - resta, resta, p, fim: false };
}

// Multiplicador dos minutos dele no Q4: blowout (16+) tira os titulares (política do time quando houver, senão a liga)
// e dá minutos aos reservas; jogo parelho no Q4 (até 5) dá mais minutos a quem joga 30+.
export function ajusteQ4(minEsp, margem, rel, pol) {
  if (rel.p < 3 || margem == null) return 1;
  const a = Math.abs(margem);
  if (a >= 16) {
    const lado = margem > 0 ? "ganhando" : "perdendo";
    const r = (pol?.[`${lado}_atual`] || pol?.[lado])?.razao ?? LIGA_Q4[lado];
    const efeito = minEsp >= 24 ? r : minEsp < 20 ? 1.3 : 1;
    return rel.p >= 4 ? efeito : 1 + (efeito - 1) * 0.75; // no 3º a vantagem ainda pode cair
  }
  if (rel.p >= 4 && a <= 5 && minEsp >= 30) return 1.2;
  return 1;
}

// Linha pré-jogo de uma estatística: DraftKings da análise do dia; sem ela, ritmoProprio ou a projeção do Edgely; PRA sem linha = soma.
export function linhaPre(j, k) {
  const mk = ESTATS.find((e) => e[0] === k)[2];
  // 11/11 (usuário): a projeção da linha é a MÉDIA com a odd sem margem (Over 8,5 a 1,50 ≈ 10; a 2,00 ≈ 8,6), não a linha
  if (j.linhas?.[mk]?.l != null) return { v: j.linhas[mk].m ?? j.linhas[mk].l, fonte: "DK", linha: j.linhas[mk].l };
  if (k === "pra") {
    const ps = ["pts", "reb", "ast"].map((s) => linhaPre(j, s));
    if (ps.every((x) => x)) return { v: ps.reduce((t, x) => t + x.v, 0), fonte: ps.every((x) => x.fonte === "DK") ? "DK" : "proj" };
  }
  const r = ritmoProprio(j, k);
  if (r != null) return { v: r, fonte: "ritmo" };
  const e = j.edgely?.[k] ?? j.recente?.media?.[k];
  return e != null ? { v: e, fonte: "proj" } : null;
}

// SEM linha da DK (14/12/2026, ok do usuário; nba_pbp/funil/teste_projecao): até 20 min previstos, pontos, rebotes e assistências = produção
// por minuto dele nos últimos 15 jogos no time (`por_min`; antes de 14/12, `nossa` ÷ minutos da análise) × minutos previstos de hoje; com 20+ min,
// pontos = média dela com o Edgely. Rebotes e assistências 20+ seguem no Edgely (não ganhou). 247 jogos de 06/11 a 13/12, só
// o gravado antes: erro da justa ao vivo em quem mudou, pontos 2,91 → 2,74, rebotes 1,29 → 1,18, assistências 0,79 → 0,76; contra a FD, empate.
const MIN_RITMO = 20;
function ritmoProprio(j, k) {
  if ((k !== "pts" && k !== "reb" && k !== "ast") || j.edgely?.[k] == null) return null;
  const m0 = j.min_calculado ?? j.min_final, me = minEspDe(j); // `nossa` é arredondada: abaixo de 3 min o ritmo não presta
  const r = j.por_min?.[k] ?? (m0 >= 3 && j.nossa?.[k] != null ? j.nossa[k] / m0 : null);
  if (r == null || !(me > 0)) return null;
  const v = r * me;
  if (me < MIN_RITMO) return v;
  return k === "pts" ? (v + j.edgely.pts) / 2 : null;
}

// Minutos esperados antes do jogo: nossa projeção (minutos.py, erra menos que o Edgely: 6,4 × 7,1 min no teste de 09/11),
// senão Edgely, senão a média recente.
// 11/11: primeiro a previsão combinada (nossa projeção + média recente + minutos que a linha da DK precifica;
// nba_pbp/minutos_mercado.py: erro 4,50 min × 4,90 da nossa projeção sozinha nos jogadores com linha).
export const minEspDe = (j) => j.min_final ?? j.min_proj ?? (j.darko?.min || j.edgely?.min || j.recente?.media?.min || 0);  // 11/11: DARKO antes do Edgely (usuário)

// Confiança nos minutos previstos (12/11/2026, feedback do usuário: Jarace Walker previsto 20 jogou 7 com o elenco
// inteiro saudável e a Casa × Painel "gritava" EV; nba_pbp/minutos_incerteza.py): σ dos minutos antes do jogo (variação
// dele nos últimos 10, fontes que discordam, sem linha DK, elenco cheio, reserva, titular às vezes), calibrado em ~49 mil
// jogadores-jogo. min_conf: 0 confiável, 1 atenção, 2 incerto. Ao vivo o σ do que falta = σ · √(fração do jogo que falta).
export function confMin(j, rel = null) {
  if (j?.min_sd == null) return null;
  const frac = rel ? Math.max(0, 1 - rel.t / JOGO_S) : 1;
  return { n: j.min_conf ?? 1, sd: j.min_sd, sdResto: j.min_sd * Math.sqrt(frac), mot: j.min_inc || [], risco: j.min_risco };
}
const SELO = [["min ✓", "var(--good)", "minutos confiáveis"], ["min ~", "var(--warn)", "minutos: atenção"], ["min ?", "var(--bad)", "minutos incertos"]];
// Minutos para conferir antes do jogo (09/12/2026, pedido do usuário depois do Cam Thomas; nba_pbp/minutos_aval.py): chegou
// ao time (< 5 jogos aqui, erro ~6 min) ou conta 5+ min longe da média recente (31% erram 8+ min × 11% no resto). Só pré-jogo.
export function avisoMin(j, rel = null) {
  if (!j?.min_conferir?.length || (rel && rel.t > 0)) return "";
  return ` <span class="aviso-min" title="${esc("Conferir minutos antes do jogo: " + j.min_conferir.join("; "))}">⚠</span>`;
}
export function seloMin(j, rel = null) {
  const c = confMin(j, rel);
  if (!c) return avisoMin(j, rel);
  const [txt, cor, rot] = SELO[c.n];
  const rk = c.risco ? `; em casos assim ${Math.round(100 * c.risco[0])}% jogam 70% ou menos do previsto e ${Math.round(100 * c.risco[1])}% jogam 30%+ a mais` : "";
  const tip = `${rot}: previsto ${num(minEspDe(j))} ± ${num(c.sd)} min antes do jogo${rel && rel.t > 0 ? ` (± ${num(c.sdResto)} no que falta)` : ""}${rk}${c.mot.length ? `. Por quê: ${c.mot.join("; ")}` : ""}`;
  return ` <span class="selo-min n${c.n}" style="color:${cor};border-color:${cor}" title="${esc(tip)}">${txt}</span>${avisoMin(j, rel)}`;
}

// Matchup de defesa (14/11/2026, tese do usuário: defesa que dobra/ajuda cede o chute de fora; arremessador frio com jogo
// parelho tem as oportunidades e a casa não reprecifica ao vivo; nba_pbp/matchup.py e matchup_vivo.py). Perfil dele nos
// 30 jogos anteriores (parte dos arremessos em catch-and-shoot) × o que a defesa cedeu nos últimos 10. Teste 2024-27
// contra a linha justa (arremessador com 35%+ de catch-and-shoot, frio, jogo parelho), resto do jogo a partir do
// intervalo: defesa que cede +0,09 desvio em pontos e +0,20 em cestas de 3 × defesa que fecha −0,12 e −0,03 (com 45%+:
// +0,15/+0,24); no fim do Q1 só o lado "fecha" pesa; fim do Q3 e blowout sem efeito. Marcador, não entra na justa.
export function matchupChip(j, x = null, rel = null, margem = null, ctx = null) {
  // 14/11/2026: só os marcadores escolhidos à mão (padroes/dia/marcadores_AAAA-MM-DD.json); 15/11: pode ser uma lista
  // (o mesmo jogador com Over numa estatística e Under em outra)
  const ms = Array.isArray(j?.marcador) ? j.marcador : [j?.marcador];
  return ms.map((m) => umChip(m, x, rel, margem, ctx)).join("");
}

// Cenário do jogo para o chip (17/11/2026, ideia do usuário: juntar o chip ao vivo com blowout → Under e parelho → Over).
// Chips de 15–16/11 (68): Over de titular com o jogo parelho no intervalo 6/7, em blowout 1/7. Liga: titular com 16+ no fim
// do Q3 rende ~0,4 do normal no resto, parelho ~1,24; reserva no blowout 1,2–1,3 (vira Over), em jogo parelho abaixo.
// Do Q2 em diante: parelho = |placar| ≤ 6 ou chance de clutch ≥ 50%; blowout = chance de blowout (a favor + contra) ≥ 40%
// ou |placar| ≥ 16 no 2º tempo. O chip fica sempre visível; só ganha destaque (a favor) ou aviso (contra).
function cenarioChip(rel, margem, ctx) {
  if (!rel || rel.fim || rel.p < 2 || margem == null) return null;
  const ch = ctx?.ch;
  const a = Math.abs(margem);
  const blow = (ch ? ch.bmais + ch.bmenos >= 40 : false) || (rel.t >= 1440 && a >= 16);
  const par = !blow && (a <= 6 || (ch ? ch.clutch >= 50 : false));
  return blow ? "blowout" : par ? "parelho" : null;
}

function umChip(m, x, rel, margem, ctx) {
  if (!m?.chip) return "";
  const over = m.lado !== "under";
  const e = x?.est?.pts;
  const frio = !!e && e.deveria >= 1.5 && e.feito / e.deveria <= 0.7;
  // catch-and-shoot: o teste 2024-27 só mostrou efeito com ele frio e jogo parelho, do Q1 ao Q3 → chip cheio
  const csAtivo = m.chip === "C&S" && frio && rel != null && rel.t >= 540 && rel.t < 2160 && (!over || (margem != null && Math.abs(margem) <= 8));
  // cenário: titular Over ↔ parelho, Under ↔ blowout; reserva ao contrário. O aviso contra o parelho só no 2º tempo.
  const cen = ctx ? cenarioChip(rel, margem, ctx) : null;
  let fav = false, contra = false;
  if (cen) {
    const querBlow = ctx.tit ? !over : over;
    fav = (cen === "blowout") === querBlow;
    contra = !fav && (cen === "blowout" || rel.t >= 1440);
  }
  const ativo = csAtivo || fav;
  const cor = over ? "var(--good)" : "var(--bad)";
  const sufixo = csAtivo ? (over ? " · frio, parelho" : " · frio") : fav ? ` · ${cen} ✓` : contra ? ` · ⚠ ${cen}` : "";
  const txt = `${over ? "🎯" : "🧱"} ${m.chip} ${over ? "↑" : "↓"}${sufixo}`;
  const cenTip = cen ? ` — jogo ${cen === "blowout" ? "com cara de blowout" : "parelho"} agora; ${ctx.tit ? "titular" : "reserva"}: ${fav ? "o cenário joga a favor do chip" : contra ? "o cenário joga contra o chip" : "neutro"}.` : "";
  const tip = `${m.motivo || ""}${m.chip === "C&S" ? (over ? " — vale mais com ele frio e jogo parelho (intervalo/começo do Q3); blowout anula." : " — frio contra defesa que fecha tende a continuar frio.") : ""}${cenTip} Marcador escolhido à mão; não entra na linha justa.`;
  return ` <span class="mu-chip${ativo ? " forte" : ""}${contra ? " contra" : ""}" style="color:${cor};border-color:${cor}" title="${esc(tip)}">${esc(txt)}</span>`;
}

// Chip 🏹 caça DD (04/12/2026, tese do Syro: "a casa erra mais na rotação"; nba_pbp/dd_rotacao.py, syro/rotacao_robustez.py,
// syro/rotacao_blowout.py; substituiu os chips 🎯 DD / 🧊 de 26–27/11). Aceso com 3–9 assistências/rebotes, 6+ min jogados,
// do Q1 6:00 ao Q4 3:00, quando no ritmo de hoje ele termina com 10+ pelos minutos previstos (feito + feito/min × min que
// faltam) e a outra perna (pontos ou reb/ast) já tem 10+ ou também está no ritmo de 10. "+X" = quanto passa de 10 nesse
// ritmo; "folga em min" = min que faltam − min que ele precisa no ritmo dele.
// Quando entrar (Over da linha principal, odd 30 s depois, 2026-27): em quadra −4%; logo que senta −6%; perto da VOLTA
// (volta prevista −1 min ou na mesa) FD +4% DK +10% (+9–11 pp na mesma ida ao banco: a casa baixa a linha no banco).
// Destaque = antes da volta com folga em min < 8: FD +8% DK +15% (≥ 8: −8% / −2%); perdendo de 8+: FD −10%. Sem o chip o
// mesmo momento ≈ 0. Blowout: titular que senta no Q4 com 15+ de diferença volta em 18–34% (parelho 87%). Só informa.
const CACA_OUTRA = { ast: ["pts", "reb"], reb: ["pts", "ast"] };
const CACA_NOME = { ast: "assistências", reb: "rebotes", pts: "pontos" };
// chance de o titular voltar depois de sentar, pelo quarto e placar (2026-27, uma por ida ao banco)
function cacaVolta(rel, mg) {
  const a = Math.abs(mg ?? 0);
  if (rel.p >= 4) return a >= 15 ? (mg > 0 ? 34 : 18) : a >= 8 ? (mg > 0 ? 83 : 68) : 87;
  if (rel.p === 3 && a >= 15) return mg > 0 ? 83 : 75;
  return null;
}
// o = { quadra (true/false/null), mg (placar do time dele), rinfo (rotacaoInfo: volta em s), jog (min jogados, lance a lance) }
export function cacaChip(j, b, rel, so = null, o = {}) {
  if (!b || b.dnp || !rel || rel.fim || rel.p < 1 || rel.p > 4 || rel.t < 360 || rel.t > 2700) return "";
  const jm = o.jog || b.min || 0;
  if (jm < 6) return "";
  const me = minEspDe(j), rem = Math.max(me - jm, 0);
  const noRitmo = (v) => v >= 10 || v * (1 + rem / jm) >= 10;
  return ["ast", "reb"].filter((x) => !so || so === x).map((x) => {
    const f = b[x] || 0;
    if (f < 3 || f > 9) return "";
    const rate = f / jm, proj = f + rate * rem;
    const outra = CACA_OUTRA[x].find((k) => noRitmo(b[k] || 0));
    if (proj < 10 || !outra) return "";
    const folga = proj - 10, fmin = rem - (10 - f) / rate;
    const mg = o.mg ?? 0, volta = o.rinfo?.volta, pv = cacaVolta(rel, mg);
    let acao = "", motivo = "", forte = false, agora;
    if (o.quadra !== false) {
      acao = o.quadra == null ? "" : "esperar sentar";
      agora = "Agora: em quadra — esperar ele sentar e entrar perto da volta (em quadra o Over perdeu 4%).";
    } else if (volta != null && volta > 60) {
      acao = `entrar em ~${mmssR(volta - 60)}`;
      agora = `Agora: no banco, volta típica em ~${mmssR(volta)} → entrar 1 min antes (ou quando ele for à mesa).`;
    } else if (volta == null) {
      acao = "entrar na mesa";
      motivo = pv != null && pv < 50 ? `volta ${pv}%` : "";
      agora = "Agora: no banco, sem volta típica → entrar quando ele for à mesa (logo que senta o Over perdeu 6%).";
    } else {
      acao = "entrar agora";
      motivo = fmin >= 8 ? "folga grande" : mg <= -8 ? "perdendo 8+" : pv != null && pv < 50 ? `volta ${pv}%` : "";
      forte = !motivo;
      agora = `Agora: volta típica em ~${mmssR(volta)} → é o momento${motivo ? ` (mas ${motivo})` : ""}.`;
    }
    const tip = [
      `🏹 Caça ao DD · ${CACA_NOME[x]}: ${f} em ${num(jm)} min; no ritmo termina com ~${num(proj)} (+${num(folga)}) pelos ${num(me, 0)} min previstos · folga em min ${num(fmin)}`,
      `Outra perna: ${CACA_NOME[outra]} ${b[outra] || 0}${(b[outra] || 0) >= 10 ? "" : " (no ritmo de 10)"}`,
      agora,
      pv != null && o.quadra === false ? `Titular que senta no ${rel.p}º quarto com esse placar volta em ~${pv}%.` : "",
      "Teste (Over da linha principal, 2026-27): perto da volta FD +4% DK +10%; com folga em min < 8 FD +8% DK +15% (≥ 8: −8% / −2%); perdendo de 8+ FD −10%. Sem o chip o mesmo momento ≈ 0. Validar para a frente.",
    ].filter(Boolean).join("\n");
    const txt = `🏹 DD ${x} +${num(folga)}${acao ? ` · ${acao}` : ""}${motivo ? ` · ${motivo}` : ""}`;
    return ` <span class="mu-chip${forte ? " forte" : ""}" style="color:var(--good);border-color:var(--good)" title="${esc(tip)}">${esc(txt)}</span>`;
  }).join("");
}

// Minutos esperados por quarto antes do jogo: total projetado repartido como a rotação dele nos últimos 10 jogos no
// time atual (rotacao.min_q); sem rotação, 1/4 em cada quarto.
export function minutosQuarto(j) {
  const minEsp = minEspDe(j);
  const mq = j.rotacao?.min_q;
  const soma = mq ? mq.reduce((a, b) => a + b, 0) : 0;
  return [0, 1, 2, 3].map((q) => (soma > 0 ? (minEsp * mq[q]) / soma : minEsp / 4));
}

// Minutos que faltam pela rotação (11/11/2026, ideia do usuário: a linha justa "tica" com a rotação; nba_pbp/minutos_vivo.py):
// média do que ele jogou DEPOIS deste segundo nos 10 jogos anteriores em que, neste mesmo segundo, estava no mesmo lugar
// (no banco: sentado há pelo menos o mesmo tempo, então o relógio do banco vai tirando os jogos em que ele já tinha
// voltado), na escala da projeção de hoje. Q1–Q3: puxada para a conta por quarto pelo nº de jogos parecidos (n/(n+3)) +
// ajuste pelo que ele já jogou acima/abaixo do normal até aqui; Q4: sem puxar. Teste (453 mil momentos, 2025-27, 2ª
// metade): erro 3,42 min × 3,66 da conta por quarto; o viés (em quadra −1 a −2 min, no banco +1) quase some.
const COEF_ROT = [[0.55, 0.66], [0.55, 0.64], [0.14, 0.26], [0.01, 0.08]]; // [em quadra, no banco] por quarto
const K_ROT = 3;
// 30/11/2026 (estudo da justa × FanDuel ao vivo, nba_pbp/justa_mercado.py): no Q4 NO BANCO a conta usava só os jogos
// parecidos (sentado há tanto tempo neste minuto) sem puxar — com 1–2 jogos assim (quase sempre blowout) dava ~0 min
// (15% dos titulares no banco no começo do Q4; real ~3 min; Jokic −10 aos 40 min: 0,1 previsto, jogou 12). Agora puxa para
// a conta por quarto com n/(n+2). Ajustado em 2024-26, testado em 2026-27: erro² dos minutos no Q4 5,1 → 4,8; contra a FD,
// titular no banco no Q4 perdia +0,132 de log-loss → +0,018.
const K_ROT_Q4_BANCO = 2;
const sobreS = (h, a, b) => { let s = 0; for (let i = 0; i + 1 < h.length; i += 2) s += Math.max(0, Math.min(h[i + 1], b) - Math.max(h[i], a)); return s / 60; };
function estadoH(h, t) {
  let ant = 0;
  for (let i = 0; i + 1 < h.length; i += 2) {
    if (h[i] <= t && t < h[i + 1]) return [true, t - h[i]];
    if (h[i + 1] <= t) ant = Math.max(ant, h[i + 1]);
  }
  return [false, t - ant];
}
const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// Aviso de rotação (12/11/2026, pedido do usuário: no Under do Jokic em 11/11 a linha caiu 3 pts em < 2 min quando ele
// sentou e o placar abriu; nba_pbp/rotacao_saida.py, 420 mil momentos em quadra no Q1–Q3 de 2025-27, base: senta nos 2,5 min
// seguintes em 33%). Só com rotação REGULAR (saídas nos jogos parecidos variando ≤ 3 min) e só no Q1–Q3:
//   "sai em ~X"        saída prevista em até 2 min (trechos em quadra no mesmo instante, entrada ±3 min): senta em até
//                      2,5 min em 81% (IQR ≤ 1,5 min) / 67% (1,5–3); erro mediano 0,5–0,9 min
//   "+X além do normal" passou 1–4 min da saída típica (trechos que começaram ±3 min do atual): senta em 67–78%
//   "sentou há X"      até 2,5 min no banco, com a volta típica se ela for regular
const quantilQ = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
export function rotacaoAgora(j, rel, agora) {
  const hist = j?.rotacao?.hist;
  if (!hist?.length || hist.length < 8 || !agora || rel.fim || rel.p < 1 || rel.t >= 2160) return null;
  const t = rel.t, dur = agora.dur, ini = t - dur;
  const iqr = (v) => quantilQ(v, 0.75) - quantilQ(v, 0.25);
  if (agora.quadra) {
    const E = [], E0 = [];
    for (const h of hist) {
      for (let i = 0; i + 1 < h.length; i += 2) if (h[i] <= t && t < h[i + 1] && Math.abs(t - h[i] - dur) <= 180) { E.push(h[i + 1]); break; }
      for (let i = 0; i + 1 < h.length; i += 2) if (Math.abs(h[i] - ini) <= 180 && h[i] < 2160) E0.push(h[i + 1]);
    }
    if (E0.length >= 5 && iqr(E0) <= 180) {
      const pas = t - quantilQ(E0, 0.5);
      if (pas >= 60 && pas <= 240) return { tipo: "passou", s: pas, forte: iqr(E0) <= 90, chance: pas <= 120 ? 75 : 68 };
    }
    if (E.length >= 5 && iqr(E) <= 180) {
      const falta = quantilQ(E, 0.5) - t;
      if (falta >= 0 && falta <= 120) return { tipo: "prestes", s: falta, forte: iqr(E) <= 90, chance: iqr(E) <= 90 ? 81 : 67 };
    }
    return null;
  }
  if (dur > 150) return null;
  const R = [];
  for (const h of hist) {
    const [qd, d] = estadoH(h, t);
    if (qd || d + 60 < dur) continue;
    for (let i = 0; i + 1 < h.length; i += 2) if (h[i] > t) { R.push(h[i]); break; }
  }
  const volta = R.length >= 5 && iqr(R) <= 180 ? quantilQ(R, 0.5) - t : null;
  return { tipo: "sentou", s: dur, volta };
}
// Retrato da rotação para a lateral (12/11/2026): em quadra há X (saída típica se a rotação for regular) / no banco há X
// (volta típica se regular). Mesma conta do aviso, sem a janela de 2 min.
export function rotacaoInfo(j, rel, agora) {
  if (!agora || rel.fim || rel.p < 1) return null;
  const out = { quadra: agora.quadra, dur: agora.dur };
  const hist = j?.rotacao?.hist;
  if (!hist?.length || hist.length < 8 || rel.t >= 2160) return out;
  const t = rel.t, dur = agora.dur;
  const iqr = (v) => quantilQ(v, 0.75) - quantilQ(v, 0.25);
  const v = [];
  for (const h of hist) {
    if (agora.quadra) {
      for (let i = 0; i + 1 < h.length; i += 2) if (h[i] <= t && t < h[i + 1] && Math.abs(t - h[i] - dur) <= 180) { v.push(h[i + 1]); break; }
    } else {
      const [qd, d] = estadoH(h, t);
      if (qd || d + 60 < dur) continue;
      for (let i = 0; i + 1 < h.length; i += 2) if (h[i] > t) { v.push(h[i]); break; }
    }
  }
  if (v.length >= 5 && iqr(v) <= 180) out[agora.quadra ? "sai" : "volta"] = Math.max(0, quantilQ(v, 0.5) - t);
  return out;
}
// Fase da rotação para a justa (04/12/2026; espelho base_viva.fase_rotacao): 0 sentou ≤ 1,5 min · 1 volta típica > 1,5 min ·
// 2 volta típica ≤ 1,5 min · 3 banco sem volta típica · 4 entrou < 2 min · 5 meio do trecho · 6 fim do trecho
export function faseRotacao(j, rel, agora) {
  const ri = rotacaoInfo(j, rel, agora);
  if (!ri) return null;
  const dur = agora.dur ?? 0;
  if (!agora.quadra) return dur <= 90 ? 0 : ri.volta == null ? 3 : ri.volta <= 90 ? 2 : 1;
  if (dur < 120) return 4;
  const ra = rotacaoAgora(j, rel, agora);
  return ra?.tipo === "passou" || (ri.sai != null && ri.sai <= 90 && dur >= 180) ? 6 : 5;
}
const mmssR = (s) => { const x = Math.max(0, Math.round(s)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")}`; };
// Momento da rotação × LADO da aposta (04/12/2026, pedido do usuário a partir do Syro: "as casas erram na rotação"; Over de
// quem está no banco prestes a voltar, Under de quem está no fim do trecho em quadra; nba_pbp/syro/rotacao_regras.py →
// padroes/rotacao_regras*.md). Reprodução em tempo real contra a FD (180 jogos 06–30/11, EV misto ≥ 6%, odd 30 s depois,
// mesmos jogos das regras = otimista). Aparece só na célula que já tem sinal (EV ≥ 10% ou regra) e só quando o momento
// importa. Volta/saída típica = rotacaoInfo (rotação regular, Q1–Q3). "Na mesa" = até 60 s de relógio da troca: só na TV.
// 04/12 à tarde: números remedidos com a justa nova (bloco rotacao_fase) e o tempo em quadra corrigido (emQuadra); P+R/P+A/R+A
// na reprodução das combinações (só a justa mista com a FD) com o mesmo código.
const ROT_N = {
  volta: { pts: 0.18, reb: 0.15, ast: 0.05, tpm: 0.07, pra: 0.25, pr: 0.04, pa: 0.14, ra: 0.25 },
  voltaTit: { pts: 0.25, reb: 0.23, tpm: 0.15, pra: 0.30 },
  mesaO: { pts: 0.28, reb: 0.32, ast: 0.16, tpm: 0.22, pra: 0.23, pr: 0.23, pa: 0.43, ra: 0.28 },
  sentouO: { pts: 0.22, reb: 0.07, ast: 0.14, tpm: 0.12, pra: 0.10, pr: 0.15, pa: 0.33, ra: 0.30 },
  voltou: { pts: 0.12, reb: 0.11, ast: 0.13, tpm: 0.25, pra: 0.14, pr: 0.17, pa: 0.28, ra: 0.21 },
  saiO: { pts: -0.21, reb: -0.04, ast: 0.04, tpm: 0.02, pra: -0.07, pr: -0.08, pa: -0.06, ra: 0.06 },
  fimU: { pts: 0.12, reb: 0.10, ast: 0.18, tpm: 0.01, pra: 0.08, pr: 0.10, pa: 0.09, ra: 0.16 },
  mesaU: { pts: 0.30, reb: 0.31, ast: 0.33, tpm: 0.12, pra: 0.35, pr: 0.28, pa: 0.26, ra: 0.32 },
  quadraU: { pts: 0.07, reb: 0.09, ast: 0.11, tpm: 0.05, pra: 0.05, pr: 0.02, pa: 0.07, ra: 0.10 },
  voltaU: { pts: -0.06, reb: 0.05, ast: -0.07, tpm: -0.02, pra: -0.17, pr: -0.06, pa: -0.11, ra: 0.02 },
};
const pctRot = (v) => (v == null ? "?" : Math.abs(v) < 0.025 ? "≈ 0" : `${v > 0 ? "+" : "−"}${Math.round(Math.abs(100 * v))}%`);
// estado da rotação para o aviso: rotacaoInfo (quadra, dur em s, sai/volta típica) + passou da saída típica (rotacaoAgora)
export const rotCtx = (ri, ra) => (ri && ri.quadra != null ? { quadra: !!ri.quadra, dur: ri.dur ?? 0, sai: ri.sai ?? null, volta: ri.volta ?? null, passou: ra?.tipo === "passou" } : null);
export function rotLado(c, lado, k, tit = false) {
  if (!c || !lado || ROT_N.volta[k] == null) return "";
  const n = (t) => pctRot(ROT_N[t][k]);
  let txt, cor, tip, forte = false;
  if (lado === "O") {
    if (!c.quadra) {
      const vt = tit && ROT_N.voltaTit[k] != null ? ` (titular ${pctRot(ROT_N.voltaTit[k])})` : "";
      if (c.volta != null && c.volta <= 90) {
        txt = `🔄 volta ~${mmssR(c.volta)}`; cor = "var(--good)"; forte = ROT_N.volta[k] >= 0.10;
        tip = `Over no banco perto da volta típica: ${n("volta")}${vt}; com ele na mesa ${n("mesaO")}; logo que senta ${n("sentouO")}. Na mesma ida ao banco, perto da volta rendeu +5 a +15 pp a mais: a casa baixa a linha no banco e sobe quando ele volta.`;
      } else if (c.volta != null) {
        txt = `⏳ volta ~${mmssR(c.volta)}`; cor = "var(--ink-3)";
        tip = `Over no banco: melhor ~1 min antes da volta típica (${n("volta")}${vt}) ou com ele na mesa (${n("mesaO")}); logo que senta rendeu ${n("sentouO")}.`;
      } else {
        txt = "🪑 entrar na mesa"; cor = "var(--ink-3)";
        tip = `Over no banco sem volta típica (rotação irregular ou Q4): entrar quando ele for à mesa (${n("mesaO")}); logo que senta rendeu ${n("sentouO")}.`;
      }
    } else if (c.dur < 120) {
      txt = "🔄 acabou de voltar"; cor = "var(--good)"; forte = ROT_N.voltou[k] >= 0.10;
      tip = `Over com EV logo depois de ele entrar (< 2 min): ${n("voltou")} (qualquer momento em quadra rende um pouco menos). A justa já conta que quem acabou de entrar joga mais; com EV baixo (6–10%) aqui o sinal é fraco: a FD também sabe.`;
    } else if (c.passou || (c.sai != null && c.sai <= 90)) {
      txt = "⚠ perto de sentar"; cor = "var(--warn)";
      tip = `Perto da saída típica dele. Se o substituto for à mesa, não entre no Over (${n("saiO")} com o substituto na mesa): espere ele voltar.`;
    } else return "";
  } else if (c.quadra) {
    if (!(c.passou || (c.sai != null && c.sai <= 90 && c.dur >= 180))) return "";
    txt = "🔻 fim do trecho"; cor = "var(--bad)"; forte = ROT_N.fimU[k] >= 0.10;
    tip = `Under no fim do trecho em quadra: ${n("fimU")} (qualquer momento em quadra ${n("quadraU")}); com o substituto na mesa ${n("mesaU")}. A casa ainda conta com ele em quadra.`;
  } else if (c.volta != null && c.volta <= 90) {
    txt = "⚠ vai voltar"; cor = "var(--warn)";
    tip = `Volta típica em ~${mmssR(c.volta)}: evitar o Under. Com ele na mesa o Under rendeu ${n("voltaU")} (só pelo preço, −12% a −25%): a casa sobe a linha quando ele volta.`;
  } else return "";
  tip += "\n\nTeste de 04/12 (rotacao_regras.py, refeito com a justa que conta a fase da rotação): reprodução em tempo real contra a FD, 180 jogos de 06–30/11, EV misto ≥ 6%, odd da FD 30 s depois. São os jogos em que as regras foram achadas: otimista (espere 1/3–1/2). \"Na mesa\" = até 60 s da troca: só vendo a TV.";
  return `<div class="rot-lado${forte ? " forte" : ""}" style="--rc:${cor}" title="${esc(tip)}">${txt}</div>`;
}
export function rotacaoChip(r) {
  if (!r) return "";
  const [txt, cor, tip] = r.tipo === "prestes" ? [`⏱ sai em ~${mmssR(r.s)}`, "var(--warn)", `saída típica dele neste trecho em ~${mmssR(r.s)}; em rotações assim ${r.chance}% sentam nos 2,5 min seguintes`]
    : r.tipo === "passou" ? [`⚠ +${mmssR(r.s)} além do normal`, "var(--bad)", `já passou ${mmssR(r.s)} da saída típica dele neste trecho; em rotações assim ~${r.chance}% sentam nos 2,5 min seguintes`]
    : [`🪑 sentou há ${mmssR(r.s)}${r.volta != null ? ` · volta ~${mmssR(r.volta)}` : ""}`, "var(--accent)", `no banco há ${mmssR(r.s)}${r.volta != null ? `; volta típica em ~${mmssR(r.volta)}` : "; volta irregular"}`];
  return ` <span class="rot-chip${r.forte ? " forte" : ""}" style="color:${cor};border-color:${cor}" title="${esc(tip)}">${txt}</span>`;
}

// ---------- Rotação na tela (06/12/2026, pedido do usuário: "é muito fácil perder a rotação de um jogador com 20 e poucos
// em quadra"; teste nba_pbp/syro/rot_casa_vis.py → padroes/rot_casa_visual.html, FD 327 jogos/DK 218): no último minuto de
// jogo antes de ele VOLTAR do banco o Over sai a preço justo e a margem vai toda para o Under (FD banco ≥ 5 min Over +0,2% /
// Under −12%; banco < 5 Over +7% / Under −19%; Q3 +13%, Q4 parelho +13%) × Over cego no banco −10% e em quadra −5%;
// assim que ele entra a casa corrige (−5%). Por jogador: há quanto tempo em quadra / no banco (banco ACUMULADO: entrada
// < 2 min não zera), a janela típica de saída/volta (quartis dos jogos anteriores no mesmo instante e no mesmo estado,
// a mesma busca de rotacaoInfo, também no Q4 e com rotação irregular) e o momento-chave:
//   volta  = no banco há 1:30+, volta típica ≤ 1:30 (regular) ou 3/4 dos jogos parecidos já voltaram em ≤ 2 min; jogos
//            parecidos no banco = no banco agora há tempo parecido (−1 a +3 min do de hoje)
//   sai    = em quadra há 2+ min, saída típica ≤ 1:30 (regular) ou 3/4 já saíram em ≤ 2 min
//   passou = passou 1+ min da saída típica dos trechos que começaram no mesmo horário (±3 min, regular)
//   sentou (≤ 1:30 no banco) / entrou (< 2 min em quadra) = só informativo
const CAMEO_S = 120;
export function rotVivo(j, rel, ag, plays, b) {
  if (!ag || rel.fim || rel.p < 1 || rel.p > 4) return null;
  const t = rel.t, dur = ag.dur ?? 0;
  const o = { quadra: !!ag.quadra, dur, acc: dur, cam: 0, nunca: false, lo: null, med: null, hi: null, n: 0, regular: false, passou: 0, tipico: null, fase: null };
  if (!ag.quadra && plays) {
    const tr = trechosHoje(plays, String(j.aid), { p: rel.p, resta: 720 * rel.p - t }, !!b?.starter).filter(([, c]) => c <= t + 1);
    let ini = 0, iu = -1;
    tr.forEach(([a, c], i) => { if (c - a >= CAMEO_S) { ini = c; iu = i; } });
    const cams = tr.filter(([a], i) => i > iu && a >= ini);
    o.acc = Math.max(dur, t - ini - cams.reduce((s, [a, c]) => s + (c - a), 0));
    o.cam = cams.length;
    o.nunca = !tr.length && !(b?.min > 0);
  }
  const hist = j?.rotacao?.hist;
  const iqr = (v) => quantilQ(v, 0.75) - quantilQ(v, 0.25);
  if (hist?.length >= 5) {
    const v = [], E0 = [], ini = t - dur;
    for (const h of hist) {
      if (ag.quadra) {
        for (let i = 0; i + 1 < h.length; i += 2) if (h[i] <= t && t < h[i + 1] && Math.abs(t - h[i] - dur) <= 180) { v.push(h[i + 1]); break; }
        for (let i = 0; i + 1 < h.length; i += 2) if (Math.abs(h[i] - ini) <= 180) E0.push(h[i + 1] - h[i]);
      } else {
        const [qd, d] = estadoH(h, t);
        if (qd || d + 60 < dur || d > dur + 180) continue; // no banco há tempo parecido (−1 a +3 min)
        for (let i = 0; i + 1 < h.length; i += 2) if (h[i] > t) { v.push(h[i]); break; }
      }
    }
    if (v.length >= 4) {
      o.n = v.length;
      o.lo = Math.max(0, quantilQ(v, 0.25) - t); o.med = Math.max(0, quantilQ(v, 0.5) - t); o.hi = Math.max(0, quantilQ(v, 0.75) - t);
      o.regular = v.length >= 5 && iqr(v) <= 180;
    }
    if (E0.length >= 5) {
      o.tipico = quantilQ(E0, 0.5);
      if (iqr(E0) <= 180 && dur - o.tipico >= 60) o.passou = dur - o.tipico;
    }
  }
  const perto = o.med != null && ((o.regular && o.med <= 90) || o.hi <= 120);
  if (ag.quadra) o.fase = o.passou ? "passou" : dur >= 120 && perto ? "sai" : dur < 120 ? "entrou" : null;
  else o.fase = o.nunca ? null : dur <= 90 ? "sentou" : perto ? "volta" : null;
  o.chave = o.fase === "volta" || o.fase === "sai" || o.fase === "passou";
  return o;
}
// regular: "~X"; irregular: "~X?" se a janela (quartis) cabe em 4 min, senão "X–Y" (o title traz os quartis)
const rvJanela = (rv, verbo) => (rv.med == null ? "" : rv.regular ? `${verbo} ~${mmssR(rv.med)}` : rv.hi - rv.lo <= 240 ? `${verbo} ${mmssR(rv.lo)}–${mmssR(rv.hi)}` : `${verbo} ~${mmssR(rv.med)}?`);
// texto completo (title) da rotação: o que é e o que o teste diz daquele momento
function rvDica(rv, nome) {
  const L = [];
  if (rv.quadra) {
    L.push(`${nome}: em quadra há ${mmssR(rv.dur)}.`);
    if (rv.tipico != null) L.push(`Trechos dele que começaram neste horário (±3 min): duram ~${mmssR(rv.tipico)}${rv.passou ? ` — já passou ${mmssR(rv.passou)}` : ""}.`);
    if (rv.med != null) L.push(`Saída típica (jogos em que ele estava em quadra agora, há tempo parecido; ${rv.n} jogos): ${rv.regular ? `~${mmssR(rv.med)} (regular)` : `entre ${mmssR(rv.lo)} e ${mmssR(rv.hi)} (irregular)`}.`);
    if (rv.chave) L.push("\nMomento: fim do trecho. Com o substituto na mesa e produção BAIXA no trecho, Under FD +7% / DK +11% (sem linha velha); com produção alta o Under perde (FD −9%). Over com o substituto na mesa: evitar, espere a volta.");
  } else {
    L.push(`${nome}: ${rv.nunca ? `ainda não entrou (${mmssR(rv.dur)} de jogo)` : `no banco há ${mmssR(rv.dur)}`}${rv.cam ? `; banco acumulado ${mmssR(rv.acc)} (${rv.cam} entrada${rv.cam > 1 ? "s" : ""} curta${rv.cam > 1 ? "s" : ""} < 2 min no meio não zera${rv.cam > 1 ? "m" : ""})` : ""}.`);
    if (rv.med != null) L.push(`Volta típica (jogos em que ele estava no banco agora, há tempo parecido; ${rv.n} jogos): ${rv.regular ? `~${mmssR(rv.med)} (regular)` : `entre ${mmssR(rv.lo)} e ${mmssR(rv.hi)} (irregular)`}.`);
    else L.push("Sem volta típica (poucos jogos parecidos).");
    L.push(rv.fase === "volta" || rv.fase == null
      ? `\nA VOLTA é o momento do Over: no último minuto antes de ele entrar (na TV: levantando / na mesa) o Over sai a preço justo e a margem vai toda para o Under — ${rv.acc >= 300 ? "banco ≥ 5 min: Over FD +0,2% / Under −12%" : "banco < 5 min: Over FD +7% / Under −19% (Q3 +13%, Q4 parelho +13%)"}. Longe da volta o Over cego no banco perde −10 a −15%; depois que ele entra, −5% (a casa corrige).`
      : "\nAcabou de sentar: o pior momento para o Over (a casa tira mais forte nos 2 primeiros min e ele ainda demora).");
  }
  L.push("\nTeste: nba_pbp/padroes/rot_casa_visual.html (aposta cega, odd real 30 s depois, 20/10–05/12).");
  return L.join(" ");
}
// barra compacta: tempo no estado (cheio) e janela típica de saída/volta (faixa); cor no momento-chave
export function rotBarra(rv, nome = "") {
  if (!rv) return "";
  const d = rv.quadra ? rv.dur : rv.acc, off = d - rv.dur; // janela medida a partir da última troca
  const ate = rv.hi != null ? off + rv.dur + Math.min(rv.hi, rv.lo + 240) : 0; // janela larga (irregular) não espreme a barra
  const S = Math.max(ate, d * 1.25, d + 60);
  const pc = (x) => Math.max(0, Math.min(100, (100 * x) / S)).toFixed(1);
  const jan = rv.hi != null ? `<em style="left:${pc(off + rv.dur + rv.lo)}%;width:${Math.max(3, Math.min(100 - pc(off + rv.dur + rv.lo), pc(rv.hi - rv.lo)))}%"></em>` : "";
  const cls = `rv ${rv.quadra ? "q" : "b"}${rv.fase ? ` rv-${rv.fase}` : ""}`;
  const txt = rv.quadra
    ? (rv.passou ? `+${mmssR(rv.passou)} do normal` : rvJanela(rv, "sai"))
    : rv.nunca ? (rv.med != null ? rvJanela(rv, "entra") : "não entrou") : rvJanela(rv, "volta");
  const ic = rv.quadra ? "▶" : rv.nunca ? "·" : "⏸";
  return `<span class="${cls}" title="${esc(rvDica(rv, nome))}"><b>${ic} ${rv.nunca ? "—" : mmssR(d)}${!rv.quadra && rv.cam ? "*" : ""}</b><span class="rv-bar">${jan}<span style="width:${pc(d)}%"></span></span>${txt ? `<small>${txt}</small>` : ""}</span>`;
}
export const rotClasse = (rv) => (rv?.chave ? ` rk-${rv.fase === "volta" ? "volta" : rv.fase === "passou" ? "passou" : "sai"}` : "");
const ROT_LEGENDA = "▶ em quadra · ⏸ no banco (* = acumulado: entrada < 2 min não zera) · faixa = quando ele costuma sair/voltar · <b class=\"rv-l-v\">verde</b> = perto de VOLTAR (momento do Over) · <b class=\"rv-l-s\">âmbar</b> = perto de sair · vermelho = passou do normal. Passe o mouse para os detalhes.";
// ---------- Radar da rotação em todos os jogos ao vivo (06/12/2026): quem está perto de VOLTAR ou de SAIR agora, em todos
// os jogos. O summary dos outros jogos é buscado em segundo plano a cada 30 s (só com a aba visível, como o Painel) e
// entra no redesenho seguinte (10 s).
const RADAR = { sums: {}, buscando: new Set() };
const RADAR_S = 30e3;
function radarJogo(g, s) {
  const st = s?.header?.competitions?.[0]?.status;
  if (st?.type?.state !== "in") return [];
  const rel = relogio(st), box = lerBox(s), plays = s?.plays || [];
  const out = [];
  for (const j of g.jogadores || []) {
    const b = box[j.aid];
    if (!b || b.dnp || minEspDe(j) < 10) continue;
    const rv = rotVivo(j, rel, agoraDe(plays, j.aid, b, rel, st), plays, b);
    if (rv?.chave) out.push({ g, j, rv });
  }
  return out;
}
// ---------- Loot (10/12/2026): os chips de achados acesos em TODOS os jogos ao vivo (caixa em achados.js lootCaixa) ----------
// O jogo aberto entra pelo próprio quadro (chipsJogador); os outros, pelo summary que o radar da rotação busca a cada 30 s
// (RADAR.sums, o mesmo cache: sem consulta a mais à ESPN). Cada jogo é refeito só quando chega summary novo, um por vez.
const LOOTJ = { feito: {}, rodando: false };
export async function lootTodos(dia, espn, gSel, sb = PAINEL.sb) {
  const ev = Object.fromEntries((sb?.events || []).map((e) => [e.id, e]));
  const agora = Date.now(), fila = [];
  for (const g of dia?.jogos || []) {
    if (g.id === gSel?.id) continue;
    if (ev[g.id]?.competitions?.[0]?.status?.type?.state !== "in") { lootFimJogo(g.id); continue; }
    const c = RADAR.sums[g.id];
    if ((!c || agora - c.em > RADAR_S) && !RADAR.buscando.has(g.id)) {
      RADAR.buscando.add(g.id);
      espn(`/summary?event=${g.id}`).then((s) => { RADAR.sums[g.id] = { s, em: Date.now() }; }).catch(() => null).finally(() => RADAR.buscando.delete(g.id));
    }
    if (c && (LOOTJ.feito[g.id] || 0) < c.em) fila.push([g, c]);
  }
  if (!fila.length || LOOTJ.rodando) return;
  LOOTJ.rodando = true;
  try {
    const mv = await mercadoVivo().catch(() => null);
    for (const [g, c] of fila) {
      LOOTJ.feito[g.id] = c.em;
      lootJogo(g, c.s, mv);
      await new Promise((r) => setTimeout(r, 0)); // um jogo de cada vez, sem travar a tela
    }
    lootPintar();
  } catch (e) { console.error("loot", e); } finally { LOOTJ.rodando = false; }
}
function lootJogo(g, s, mv) {
  const antes = { mkJ: PAINEL.mkJ, gid: PAINEL.gid, mkSim: PAINEL.mkSim, parada: PAINEL.parada, rail: PAINEL.rail, ctx: PAINEL.ctx };
  try {
    PAINEL.mkSim = null;
    PAINEL.mkJ = linhasDoJogo(mv, g);
    PAINEL.parada = paradaDe(g.id, s?.header?.competitions?.[0]?.status, s?.plays);
    const d = dadosJogo(g, s);
    if (d.st.type?.state !== "in") { lootFimJogo(g.id); return; }
    for (const p of Object.values(d.porTime).flat()) {
      const { j, b, x, quadra, mg, rv, tm } = p;
      achadosChips(j, { rel: d.rel, quadra, b, x, mg, sim: false, linha: (k) => linhaAch(j, x, k), rv, tm, gid: g.id });
    }
  } catch (e) { console.error("loot", g.id, e); } finally { Object.assign(PAINEL, antes); }
}
function radarRotacao(dia, espn, gSel, sumSel, sb = PAINEL.sb) {
  const ev = Object.fromEntries((sb?.events || []).map((e) => [e.id, e]));
  const agora = Date.now(), lista = [];
  for (const g of dia.jogos || []) {
    if (g.id === gSel?.id) { if (sumSel) lista.push(...radarJogo(g, sumSel)); continue; }
    if (ev[g.id]?.competitions?.[0]?.status?.type?.state !== "in") continue;
    const c = RADAR.sums[g.id];
    if (c) lista.push(...radarJogo(g, c.s));
    if ((!c || agora - c.em > RADAR_S) && !RADAR.buscando.has(g.id)) {
      RADAR.buscando.add(g.id);
      espn(`/summary?event=${g.id}`).then((s) => { RADAR.sums[g.id] = { s, em: Date.now() }; }).catch(() => null).finally(() => RADAR.buscando.delete(g.id));
    }
  }
  const urg = (rv) => (rv.quadra && rv.passou ? -rv.passou : rv.med ?? 9e3);
  lista.sort((a, c) => (a.rv.quadra - c.rv.quadra) || urg(a.rv) - urg(c.rv));
  const item = ({ g, j, rv }) => `<button type="button" class="rr-l${rotClasse(rv)}${g.id === gSel?.id ? " sel" : ""}" data-jogo="${esc(g.id)}" title="abrir ${esc(g.fora)} @ ${esc(g.casa)}"><small>${esc(j.time)}</small><span>${nomeCurto(j.nome)}</span>${rotBarra(rv, j.nome)}</button>`;
  const v = lista.filter((x) => !x.rv.quadra), q = lista.filter((x) => x.rv.quadra);
  const rail = `<div class="rr-wrap"><div class="rail-tit">Rotação · todos os jogos</div>${lista.length ? `${v.length ? `<div class="rail-sub muted">vão voltar</div>${v.slice(0, 10).map(item).join("")}` : ""}${q.length ? `<div class="rail-sub muted">vão sair</div>${q.slice(0, 10).map(item).join("")}` : ""}`
    : '<p class="muted rr-vazio">ninguém perto de voltar ou de sair agora</p>'}</div>`;
  const faixa = lista.length ? `<div class="rot-agora"><small class="muted">rotação</small> ${lista.slice(0, 10).map(item).join("")}</div>` : "";
  return { rail, faixa };
}

// ---------- Alertas do usuário (11/12/2026, js/alertas.js): o estado de cada jogador para os alertas ----------
// quadra/banco, janela típica (rotVivo), feito e as linhas da FD/DK com "limpa" = a mesma régua da justa mista: não
// suspensa, não parada há > 45 s (ao vivo), não velha (de antes do último lance dele) e lance dele há > 30 s. No replay
// a linha da gravação (velha = suspensa, como na caixa de aposta).
// duração típica das idas ao banco que começaram perto deste horário (±3 min) nos jogos anteriores dele (hist =
// [entra, sai, entra, sai…] por jogo): a volta sem depender de ele AINDA estar no banco nos jogos parecidos
function tipicoBanco(j, ini) {
  const v = [];
  for (const h of j?.rotacao?.hist || []) {
    if (ini < 1) { if (h[0] > 60) v.push(h[0]); continue; } // ainda não entrou: a 1ª entrada nos jogos em que veio do banco
    for (let i = 1; i + 1 < h.length; i += 2) if (Math.abs(h[i] - ini) <= 180) { v.push(h[i + 1] - h[i]); break; }
  }
  return v.length >= 5 ? quantilQ(v, 0.5) : null;
}
function obsAlertas(g, d) {
  const agoraMs = Date.now(), sim = !!PAINEL.mkSim, emJogo = d.st.type?.state === "in";
  const ult = !sim && emJogo && PAINEL.mkJ ? ultimosLances(d.plays) : null;
  const KS = [...ESTATS.map((e) => e[0]), ...Object.keys(COMBOS)];
  const jog = {};
  for (const p of Object.values(d.porTime).flat()) {
    const { j, x, quadra, rv } = p;
    const feito = {}, justa = {};
    for (const [k] of ESTATS) { feito[k] = x.est[k]?.feito ?? 0; justa[k] = x.est[k]?.nossa ?? x.est[k]?.justa ?? null; }
    for (const [kc, ks] of Object.entries(COMBOS)) feito[kc] = feito[ks[0]] + feito[ks[1]];
    const f = sim ? PAINEL.mkSim[j.aid] ?? PAINEL.mkSim[String(j.aid)] : PAINEL.mkJ?.j?.[j.aid] ?? PAINEL.mkJ?.j?.[String(j.aid)];
    const uA = ult?.[String(j.aid)], linhas = {};
    for (const k of KS) {
      const L = [];
      if (sim) {
        const v = f?.[k];
        if (v && v[5] > 1 && v[6] > 1) L.push({ casa: v[0] ? "DK" : "FD", L: v[1], O: v[5], U: v[6], limpa: !v[3] });
      } else {
        const um = (COMBOS[k] ? Math.max(uA?.[COMBOS[k][0]] || 0, uA?.[COMBOS[k][1]] || 0) : uA?.[k]) || null;
        for (const casa of ["fd", "dk"]) {
          const v = f?.[casa]?.[k];
          if (!v || !(v[1] > 1) || !(v[2] > 1)) continue;
          const idade = v[3] ? (agoraMs - v[3]) / 1000 : null;
          const limpa = !v[4] && !(emJogo && idade != null && idade > PARADA_S) && !(um && v[3] && v[3] < um) && !(um && agoraMs - um <= 30e3);
          L.push({ casa: casa.toUpperCase(), L: v[0], O: v[1], U: v[2], limpa });
        }
      }
      if (L.length) linhas[k] = L;
    }
    jog[j.aid] = { nome: j.nome, time: j.time, quadra, rv: rv ? { quadra: rv.quadra, dur: rv.dur, med: rv.med, passou: rv.passou, tipico: rv.quadra ? rv.tipico : tipicoBanco(j, d.rel.t - rv.dur) } : null, feito, justa, linhas };
  }
  return { gid: String(g.id), jogo: `${g.fora} @ ${g.casa}`, t: d.rel.t, estado: d.st.type?.state, quando: quandoTxt(d.st), jog };
}
// ao vivo: o jogo aberto vem pronto do quadro (sel); os outros jogos COM alerta pelo summary do radar, buscado a cada 10 s
// (sem alerta, nada a mais). Também roda fora da aba Painel (padroes.js chama a cada 10 s com a página visível).
const ALRV = { feito: {}, rodando: false };
export async function vigiarAlertasVivo(dia, espn, sel = null) {
  if (!dia || ALRV.rodando) { if (sel) alertasRodar("vivo", [sel]); return; }
  ALRV.rodando = true;
  try {
    const lista = sel ? [sel] : [];
    const gids = jogosComAlerta("vivo").filter((id) => id !== sel?.gid && dia.jogos.some((g) => String(g.id) === id));
    if (gids.length) {
      await tabelasPainel(false);
      const agora = Date.now();
      await Promise.all(gids.map((id) => {
        const c = RADAR.sums[id];
        if ((c && agora - c.em <= 10e3) || RADAR.buscando.has(id)) return null;
        RADAR.buscando.add(id);
        return espn(`/summary?event=${id}`).then((s) => { RADAR.sums[id] = { s, em: Date.now() }; }).catch(() => null).finally(() => RADAR.buscando.delete(id));
      }));
      const mv = await mercadoVivo().catch(() => null);
      for (const id of gids) {
        const c = RADAR.sums[id], g = dia.jogos.find((x) => String(x.id) === id);
        if (!c || !g || (ALRV.feito[id] || 0) >= c.em) continue;
        ALRV.feito[id] = c.em;
        const antes = { mkJ: PAINEL.mkJ, gid: PAINEL.gid, mkSim: PAINEL.mkSim, parada: PAINEL.parada };
        try {
          PAINEL.mkSim = null;
          PAINEL.mkJ = linhasDoJogo(mv, g);
          PAINEL.parada = paradaDe(g.id, c.s?.header?.competitions?.[0]?.status, c.s?.plays);
          lista.push(obsAlertas(g, dadosJogo(g, c.s)));
        } catch (e) { console.error("alertas", g.id, e); } finally { Object.assign(PAINEL, antes); }
      }
    }
    if (lista.length) alertasRodar("vivo", lista);
  } finally { ALRV.rodando = false; }
}

// P(começa o quarto seguinte) na virada (23/11/2026, nba_pbp/minutagem_viva.py → calibra_justa.json `viradas`): nos jogos
// anteriores (hist, pesos do MV2) que terminaram o quarto no mesmo estado (em quadra/no banco), quantos começaram o seguinte,
// encolhido para o grupo (quarto × estado × titular hoje) com k jogos; logística com blowout (|placar| ≥ 15) e faltas.
// Fora da amostra (3 cortes): log-loss 0,448 → 0,401 (só o grupo → com o histórico dele). Intervalo: titular começa o Q3 ~98%.
export function pComeca(j, t, quadra, minEsp, box, cal, vt) {
  const hist = j.rotacao?.hist || [];
  const pesos = hist.map((h) => Math.exp(-0.5 * ((sobreS(h, 0, 2880) - minEsp) / 5) ** 2) + 0.05);
  const wmax = Math.max(...pesos);
  let s = 0, w = 0, n = 0;
  hist.forEach((h, i) => {
    let fim = false, com = false;
    for (let k = 0; k + 1 < h.length; k += 2) {
      if (h[k] < t && t <= h[k + 1]) fim = true;
      if (h[k] <= t && t < h[k + 1]) com = true;
    }
    if (fim !== quadra) return;
    s += pesos[i] * (com ? 1 : 0);
    w += pesos[i];
    n += pesos[i] / wmax;
  });
  const qv = Math.round(t / 720), tit = box?.starter ? 1 : 0;
  const grp = (qv - 1) * 4 + (quadra ? 2 : 0) + tit;
  const pri = vt.P0[grp];
  const pk = w > 0 ? (n * (s / w) + vt.k * pri) / (n + vt.k) : pri;
  const x = Math.min(1 - 1e-4, Math.max(1e-4, pk));
  const blow = Math.abs(cal.mg ?? cal.pm ?? 0) >= vt.blow ? 1 : 0;
  const prob = (box?.pf ?? 0) >= vt.lim[qv] ? 1 : 0;
  const z = vt.w[grp] + vt.w[12] * Math.log(x / (1 - x)) + vt.w[13] * blow + vt.w[14] * prob + vt.w[15] * blow * tit;
  return 1 / (1 + Math.exp(-z));
}

export function minRestoRotacao(j, rel, agora, minEsp, base) {
  // 11/11 (nba_pbp/minutos_vivo2.py): até 20 jogos anteriores, cada um pesado pela semelhança do total de minutos com o
  // previsto de hoje (mesmo papel; σ 5 min), na escala dos minutos previstos (nossa projeção + média recente + mercado).
  // Minutos que faltam: erro 3,25 → 3,18 min; papel mudando 3,65 → 3,43.
  const hist = j.rotacao?.hist;
  if (!hist?.length || hist.length < 4 || !agora || rel.p < 1 || rel.p > 4 || rel.fim || !minEsp) return null;
  const t = rel.t;
  const tots = hist.map((h) => sobreS(h, 0, 2880));
  const pesos = tots.map((x) => Math.exp(-0.5 * ((x - minEsp) / 5) ** 2) + 0.05);
  const W = pesos.reduce((a, b) => a + b, 0), wmax = Math.max(...pesos);
  const tot = pesos.reduce((s, w, i) => s + w * tots[i], 0) / W;
  if (!tot) return null;
  const esc = minEsp / tot;
  const q = Math.min(3, Math.floor(t / 720));
  const espQ = [0, 1, 2, 3].map((k) => (pesos.reduce((s, w, i) => s + w * sobreS(hist[i], 720 * k, 720 * (k + 1)), 0) / W) * esc);
  const A = espQ[q] * (720 * (q + 1) - t) / 720 + espQ.slice(q + 1).reduce((a, b) => a + b, 0);
  let num = 0, den = 0, n = 0;
  hist.forEach((h, i) => {
    const [qd, d] = estadoH(h, t);
    if (qd !== agora.quadra || (!agora.quadra && d + 1 < agora.dur)) return;
    num += pesos[i] * sobreS(h, t, 2880) * esc;
    den += pesos[i];
    n += pesos[i] / wmax;
  });
  const B = den ? num / den : A;
  const ate = (pesos.reduce((s, w, i) => s + w * sobreS(hist[i], 0, t), 0) / W) * esc;
  const c = COEF_ROT[q][agora.quadra ? 0 : 1];
  const v = (q < 3 ? (n * B + K_ROT * A) / (n + K_ROT) : agora.quadra ? B : (n * B + K_ROT_Q4_BANCO * A) / (n + K_ROT_Q4_BANCO)) + c * (agora.jogou - ate);
  return { min: Math.max(0, Math.min(v, (2880 - t) / 60)), n: Math.round(n * 10) / 10 };
}

// Dispersão e chance de acerto (11/11/2026, pedido do usuário; nba_pbp/dispersao.py): o que falta até o fim é uma
// contagem com média μ (justa − feito) e dispersão φ = variância ÷ média (φ < 1 concentrado/binomial, 1 Poisson, > 1
// espalhado/binomial negativa). φ da liga por estatística × momento × tamanho de μ e fator de cada jogador (traço que
// repete entre metades dos jogos, encolhido), escolhidos por máxima verossimilhança; melhor que Poisson fora da amostra.
function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  let a = c[0];
  const tt = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(tt) - tt + Math.log(a);
}
function logp(k, mu, phi) {
  mu = Math.max(mu, 1e-6);
  if (phi > 1.02) {
    const r = mu / (phi - 1), p = r / (r + mu);
    return lgamma(k + r) - lgamma(r) - lgamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p);
  }
  if (phi < 0.98) {
    const pb = 1 - phi, n = mu / pb;
    if (k > n + 0.999) return -30;
    return lgamma(n + 1) - lgamma(k + 1) - lgamma(Math.max(n - k + 1, 1e-9)) + k * Math.log(pb) + (n - k) * Math.log(1 - pb);
  }
  return k * Math.log(mu) - mu - lgamma(k + 1);
}
// P(o que falta ≥ falta), falta inteiro
export function chanceAcima(mu, phi, falta) {
  if (falta <= 0) return 1;
  let s = 0;
  for (let k = 0; k < falta; k++) s += Math.exp(logp(k, mu, phi));
  if (phi < 0.98) {
    const n = mu / (1 - phi);
    let tot = 0;
    for (let k = 0; k < Math.floor(n) + 2; k++) tot += Math.exp(logp(k, mu, phi));
    if (tot > 0) s /= tot;
  }
  return Math.max(0, Math.min(1, 1 - s));
}
// φ de uma estatística (pts/reb/ast/tpm/pra) para o jogador agora
export function phiDe(tab, k, t, mu, aid) {
  const dp = tab?.dispersao;
  const i = dp?.stats?.indexOf(k) ?? -1;
  if (i < 0) return 1;
  const m = t < 720 ? 0 : t < 1440 ? 1 : t < 2160 ? 2 : 3;
  const fb = dp.mu_lim.filter((x) => mu >= x).length;
  const linha = dp.liga[k][m];
  let v = null;
  for (const d of [0, -1, 1, -2, 2, -3, 3]) if (linha[fb + d] != null) { v = linha[fb + d]; break; }
  return (v ?? 1) * (dp.jogadores?.[aid]?.[i] ?? 1);
}
// Recalibração da chance ao vivo (18/11/2026, nba_pbp/recalibrar_chance.py → calibra_justa.json "recal_chance"):
// a dispersão em volta da justa dava o Over BAIXO perto da justa (base grande, linha ,5 mais perto: pontos 38,8% ×
// real 42,4%, PRA 40,8 × 44,0) e errava o Q4 com placar aberto (titular em quadra 24,5% × 32%; titular no banco alto).
// Logística por estatística: logit(P) × (linha acima da justa) + faixa de tempo + estado (quadra/banco × titular) +
// placar ≥ 15 (× quadra) + os mesmos no Q4 + falta < 0,5 / 0,5–1. Pares × ímpares: log-loss pontos 0,4591 → 0,4556,
// PRA 0,4481 → 0,4428, Q4 0,4911 → 0,4811; nos 87 jogos do simulador (fora do ajuste) pontos real − modelo +3,1 → +1,3 pp.
// ctx = {quadra, tit, mg}; só para uma estatística (combinações P+A etc. ficam sem).
const lgt = (p) => { p = Math.min(0.997, Math.max(0.003, p)); return Math.log(p / (1 - p)); };
function recalChance(tab, k, t, ctx, p, acima, rem) {
  const w = tab?.recal_chance?.w?.[k];
  if (!w || !ctx || !(t > 0)) return p;
  const tb = t < 720 ? 0 : t < 1440 ? 1 : t < 1800 ? 2 : t < 2160 ? 3 : t < 2520 ? 4 : 5;
  const qd = ctx.quadra ? 1 : 0, ti = ctx.tit ? 1 : 0, est = qd * 2 + ti, blow = Math.abs(ctx.mg ?? 0) >= 15 ? 1 : 0, q4 = tb >= 4 ? 1 : 0;
  const lg = lgt(p);
  const x = [lg, lg * (acima ? 1 : 0), ...[0, 1, 2, 3, 4, 5].map((i) => (tb === i ? 1 : 0)), ...[0, 1, 2].map((e) => (est === e ? 1 : 0)), blow, blow * qd,
    ...[0, 1, 2].map((e) => q4 * (est === e ? 1 : 0)), q4 * blow, q4 * blow * qd, rem < 0.5 ? 1 : 0, rem >= 0.5 && rem < 1 ? 1 : 0];
  const z = x.reduce((s, v, i) => s + v * (w[i] ?? 0), 0);
  return 1 / (1 + Math.exp(-z));
}
// Correção da chance por FASE do jogo (23/11/2026, pedido do usuário: "o motor erra no começo, viés Under"; o jogo
// congelado em 0:30, 1:00 … até o Q4 nos 118 jogos do simulador, a conta do site × o final). Na linha da casa o modelo
// dava Over 1,5–3 pp abaixo do real no Q1/Q2 (via Under em 60–78% das linhas da DK com 30 s de jogo, real Over ~49%) e
// ficava confiante demais na virada do fim do Q3 (log-loss PRA 0,706 → 0,676). logit P = a + b·logit(modelo) [+ c·logit
// da DK pré-jogo levada à linha]; a DK pesa ~0,3 nos primeiros 2:30 e some depois; só nas células que ganharam fora da
// amostra (pares → ímpares e o inverso). ctx.pre = {l, over} da DK (sem ela, a versão só com o modelo).
function faseDe(t) {
  if (t === 720) return 3;
  if (t === 1440) return 5;
  if (t === 2160) return 7;
  return t < 180 ? 0 : t < 360 ? 1 : t < 720 ? 2 : t < 1440 ? 4 : t < 2160 ? 6 : 8;
}
function misturaFase(tab, k, t, aid, ctx, L, p) {
  const mf = tab?.mistura_fase;
  if (!mf || !(t > 0) || t >= 2880) return p;
  const pre = ctx?.pre?.l != null && ctx.pre.over > 0 && ctx.pre.over < 1 ? chanceLinhaPre(tab, aid, k, ctx.pre.l, ctx.pre.over, L) : null;
  const w = mf[pre ? "dk" : "sem"]?.[k]?.[faseDe(t)];
  if (!w) return p;
  const z = w[0] + w[1] * lgt(p) + (pre ? w[2] * lgt(pre.over) : 0);
  return 1 / (1 + Math.exp(-z));
}
// Chance de Over/Under numa linha L com o que ele já fez (feito) e o que falta (lista de [k, μ]); combinações somam
// as variâncias. Com ctx (ao vivo) a chance passa pela recalibração e pela correção da fase. Devolve {over, under, push, dp}.
export function chanceLinha(tab, aid, t, partes, feito, L, ctx = null) {
  const mu = partes.reduce((s, [, m]) => s + Math.max(m, 0.05), 0);
  const varr = partes.reduce((s, [k, m]) => s + phiDe(tab, k, t, Math.max(m, 0.05), aid) * Math.max(m, 0.05), 0);
  const phi = varr / mu;
  const alvo = L - feito;
  if (alvo < 0) return { over: 1, under: 0, push: 0, dp: Math.sqrt(varr) };
  let over = chanceAcima(mu, phi, Math.floor(alvo) + 1);
  let ateL = chanceAcima(mu, phi, Math.ceil(alvo)); // P(resto ≥ alvo)
  if (ctx && partes.length === 1) {
    const k = partes[0][0], rem = partes[0][1], acima = L > feito + rem;
    const o2 = misturaFase(tab, k, t, aid, ctx, L, recalChance(tab, k, t, ctx, over, acima, rem));
    ateL = Number.isInteger(alvo) ? Math.max(o2, misturaFase(tab, k, t, aid, ctx, L - 0.5, recalChance(tab, k, t, ctx, ateL, acima, rem))) : o2;
    over = o2;
  }
  const push = Number.isInteger(alvo) ? Math.max(0, ateL - over) : 0;
  let under = Math.max(0, 1 - over - push);
  if (ctx && partes.length === 1) under = underQ4(tab, t, over, push, under);
  return { over, under, push, dp: Math.sqrt(varr) };
}
// Under no meio do Q4 (15/12/2026, pedido do usuário; sim_fd no Q4 6:00): a chance de Over sai ~3,5 pp ABAIXO do real nos
// dois períodos; a recal logística (a + b·logit da chance sem empate) melhora o log-loss nas duas direções, mas dilui o
// Over EV ≥ 6% e melhora o Under → vale SÓ para o Under e nunca o sobe (o Over fica como está). Tabela "under_q4" =
// {t: [ini, fim) em segundos de jogo, w: [a, b]}; sem o bloco, nada muda.
function underQ4(tab, t, over, push, under) {
  const u = tab?.under_q4;
  if (!u?.w || !(t >= u.t[0] && t < u.t[1])) return under;
  const pr = 1 / (1 + Math.exp(-(u.w[0] + u.w[1] * lgt(over / Math.max(1e-9, 1 - push)))));
  return Math.min(under, Math.max(0, (1 - pr) * (1 - push)));
}

// Simulador (18/11, pedido do usuário: "transforma a projeção em odd de Over e Under"): chance numa linha L para o
// jogador do quadro congelado, a mesma conta da Casa × Painel (dispersão dele e da liga em volta da justa; PRA com a
// dispersão própria). e = {feito, justa} do ctx; t = segundos de jogo.
export function chanceJusta(aid, t, k, e, L, ctx = null) {
  if (!e || e.justa == null || !PAINEL.cal) return null;
  return chanceLinha(PAINEL.cal, aid, t, [[k, Math.max(e.justa - e.feito, 0)]], e.feito, L, ctx);
}

// Antes do jogo (11/11, nba_pbp/pre_jogo_chance.py): a chance pela dispersão com a linha como média PERDE da odd sem
// margem da DK (101 mil linhas; EV ≥ 5% do modelo: rebotes Under −7,6%, pontos −0,6%) — a linha é ~mediana e a DK já
// precifica a forma. Então, pré-jogo, a chance vem da DK: na mesma linha = odd sem margem dela; noutra linha = média que
// reproduz a chance da DK na linha dela, levada à linha da casa com a dispersão.
// 30/11/2026 (alertas de todos os jogos): a correção da fase chama esta conta a cada chance ao vivo, e a inversão da justa
// mista pede ~100 chances por estatística com os MESMOS argumentos aqui (não dependem do que falta) — 91% do tempo do
// Painel. Guardada por tabela: o resultado é idêntico, ~10× mais rápido.
const MEMO_PRE = new WeakMap();
export function chanceLinhaPre(tab, aid, k, Ldk, pOverDk, L) {
  if (Ldk == null || pOverDk == null || !(pOverDk > 0 && pOverDk < 1)) return null;
  if (!tab || typeof tab !== "object") return chanceLinhaPre0(tab, aid, k, Ldk, pOverDk, L);
  let m = MEMO_PRE.get(tab);
  if (!m) MEMO_PRE.set(tab, (m = new Map()));
  const ch = `${aid}|${k}|${Ldk}|${pOverDk}|${L}`;
  let v = m.get(ch);
  if (v === undefined) {
    if (m.size > 20000) m.clear();
    m.set(ch, (v = chanceLinhaPre0(tab, aid, k, Ldk, pOverDk, L)));
  }
  return v && { ...v };
}
function chanceLinhaPre0(tab, aid, k, Ldk, pOverDk, L) {
  const falta = (x) => Math.floor(x) + 1;
  const phi = (mu) => phiDe(tab, k, 0, mu, aid);
  if (Ldk == null || pOverDk == null || !(pOverDk > 0 && pOverDk < 1)) return null;
  let lo = 0.05, hi = Math.max(5, 3 * Ldk + 5);
  for (let it = 0; it < 50; it++) {
    const mid = (lo + hi) / 2;
    if (chanceAcima(mid, phi(mid), falta(Ldk)) < pOverDk) lo = mid; else hi = mid;
  }
  const mu = (lo + hi) / 2, ph = phi(mu);
  if (Math.abs(L - Ldk) < 1e-9) return { over: pOverDk, under: 1 - pOverDk, push: 0, dp: Math.sqrt(ph * mu), mu, dk: true };
  const over = chanceAcima(mu, ph, falta(L));
  const push = Number.isInteger(L) ? Math.max(0, chanceAcima(mu, ph, L) - over) : 0;
  return { over, under: Math.max(0, 1 - over - push), push, dp: Math.sqrt(ph * mu), mu, dk: true };
}

// Situação dele agora: em quadra ou no banco, há quanto tempo (s) e quantos minutos já jogou (tempo normal).
export function agoraDe(plays, aid, b, rel, st) {
  if (st?.type?.state !== "in" || !b || rel.p > 4) return null;
  const e = emQuadra(plays, String(aid), b.starter);
  const seg = segundosPorPeriodo(plays, String(aid), { p: rel.p, resta: 720 * rel.p - rel.t }, b.starter);
  const jogou = seg.slice(0, 4).reduce((a, x) => a + x, 0) / 60;
  return { quadra: e.quadra, dur: Math.max(0, rel.t - (e.desde || 0)), jogou: jogou || b.min || 0 };
}

// Calibração da linha justa (11/11/2026, nba_pbp/calibrar_justa.py → data/padroes/calibra_justa.json): fator de minutos e
// de ritmo por momento × placar projetado do time (placar + handicap pelo tempo que falta) × papel (minutos esperados),
// peso do ritmo de hoje por estatística (K) e nível do ritmo contra a linha da DK. Ajustado em metade dos jogos e
// medido na outra: viés médio por situação pontos 0,42 → 0,28, PRA 0,56 → 0,37, rebotes 0,12 → 0,08; com as estrelas
// e as faltas (jogos com lesão provável fora do ajuste e do teste) pontos 0,21, PRA 0,29.
// handicap do time (negativo = favorito); null sem linha
export const handicapTime = (g, time) => (g.handicap == null ? null : time === g.casa ? g.handicap : -g.handicap);
export function placarProj(g, time, mg, rel) {
  if (mg == null) return null;
  const h = g.handicap == null ? 0 : time === g.casa ? g.handicap : -g.handicap; // negativo = favorito
  return mg - (h * Math.max(0, JOGO_S - rel.t)) / JOGO_S;
}
// Estrela nº 1 e nº 2 de cada time (calibração das estrelas, 11/11, hipótese do usuário: no jogo apertado a estrela
// pontua mais desde o Q3 e os outros somem): maiores linhas de pontos do dia (sem linha, média recente). {aid: 0|1}
export function estrelasDe(g) {
  const out = {};
  const por = {};
  for (const j of g.jogadores || []) (por[j.time] ||= []).push(j);
  for (const js of Object.values(por)) {
    const pts = (j) => j.linhas?.points?.l ?? j.recente?.media?.pts ?? j.edgely?.pts ?? 0;
    js.slice().sort((a, b) => pts(b) - pts(a)).slice(0, 2).forEach((j, i) => { out[j.aid] = i; });
  }
  return out;
}

// Quente em pontos com o time frio/meio/normal (revalidado contra a justa nova em 11/11, nba_pbp/revalidar_insights.py):
// jogadores do dia com 4+ min; 1–2 quentes (≥ 1,15 do ritmo normal em pontos); estado = fração dos outros < 0,85.
// Devolve {aid: [estado 0 normal/1 meio/2 frio, 0 quente/1 muito quente]}.
export function quentesDoJogo(g, box) {
  const out = {};
  const por = {};
  for (const j of g.jogadores || []) {
    const b = box?.[j.aid], L = linhaPre(j, "pts"), me = minEspDe(j);
    if (!b || b.dnp || !L || !me || (b.min || 0) < 4) continue;
    (por[j.time] ||= []).push({ aid: j.aid, r: b.pts / ((L.v / me) * b.min) });
  }
  for (const com of Object.values(por)) {
    const q = com.filter((x) => x.r >= 1.15);
    if (com.length < 4 || !q.length || q.length > 2) continue;
    for (const p of q) {
      const outros = com.filter((x) => x !== p);
      const frac = outros.filter((x) => x.r < 0.85).length / outros.length;
      out[p.aid] = [frac >= 0.6 ? 2 : frac >= 0.4 ? 1 : 0, p.r >= 1.4 ? 1 : 0];
    }
  }
  return out;
}

function celulaCal(cal, t, pm, me) {
  const tb = cal.tempo.findIndex(([a, b]) => a <= t && t < b);
  const mb = cal.placar.filter((x) => pm > x).length;
  const rb = cal.papel.filter((x) => me >= x).length;
  return tb < 0 ? null : [tb, mb, rb];
}

// Estimativa de um jogador: feito, deveria (ritmo normal × minutos jogados) e linha justa ao fim.
// `agora` (agoraDe) liga a conta dos minutos que faltam pela rotação; `cal` = {tab: calibra_justa.json, pm: placarProj}
// troca o ajuste antigo do Q4 pelos fatores calibrados. Sem eles, a conta antiga.
// Grupo de incerteza dos minutos (29/11/2026, minutos_q1.py; base_viva.grupo_min_q1): titular novo = titular hoje e
// < 30% de titular nos 10 jogos anteriores; papel mudando = previsto a 6+ min da média dos 8 recentes; pouco histórico
// = < 5 jogos no time.
export function grupoMinQ1(lim, j, starter, minEsp) {
  if (starter && j.tit10 != null && j.tit10 < lim.tit10) return "titular novo";
  const rec = j.recente?.media?.min;
  if (rec != null && Math.abs(minEsp - rec) >= lim.papel) return "papel mudando";
  if (j.n_time != null && j.n_time < lim.n_ant) return "pouco histórico";
  return "outros";
}
// minutos que faltam: α·m + (1−α)·(o que ele jogou por quarto até agora × quartos que faltam, Q4 com peso_q[3])
function misturaQ1(mq1, j, starter, t, jogou, minEsp, m, cap) {
  const fase = t >= 720 && t < 1440 ? "Q2" : t === 1440 ? "int" : t > 1440 && t < 2160 ? "Q3" : null;
  if (!fase) return m;
  const a = mq1.fases?.[fase]?.[grupoMinQ1(mq1.lim, j, starter, minEsp)];
  if (a == null || a >= 1) return m;
  const taxa = jogou / (t / 720);
  let falta = 0;
  for (let k = 0; k < 4; k++) {
    const fim = 720 * (k + 1);
    if (t < fim) falta += (mq1.peso_q[k] * (fim - Math.max(720 * k, t))) / 720;
  }
  return Math.min(cap, a * m + (1 - a) * taxa * falta);
}

// grupo do ritmo_min (espelho: base_viva.grupo_ritmo_min): ritmo de pontos = feito ÷ (linha pré × jogados ÷ previstos), 6+ min;
// 0 frio < 0,7 errando · 1 frio ISOLADO (iso[0]+ tentativas FGA + 0,44·FTA e ≥ iso[1] ponto por tentativa) · 2 0,7–1 · 3 1–1,3 · 4 ≥ 1,3
export function grupoRitmoMin(rm, j, box, jog, me) {
  const lp = linhaPre(j, "pts")?.v;
  if (!(jog >= 6 && me && lp > 0)) return null;
  const pts = box?.pts ?? 0, rp = pts / ((lp * jog) / me);
  if (rp < 0.7) {
    const tsa = (box?.fga ?? 0) + 0.44 * (box?.fta ?? 0);
    return tsa >= rm.iso[0] && pts >= rm.iso[1] * tsa ? 1 : 0;
  }
  return rp < 1.0 ? 2 : rp < 1.3 ? 3 : 4;
}
// 28/12/2026 (nba_pbp/usage/): com cal.uso, `estrelas` (pts/ast/3) e `clutch` saem daqui e entram na 2ª passada (uso.js aplicarUso)
export function estimar(j, box, rel, ajQ4, agora = null, cal = null) {
  const minEsp = minEspDe(j);
  const min = box?.min || 0;
  const fora = (box?.pf ?? 0) >= 6;
  const espQ = minutosQuarto(j);
  const c = cal?.tab?.minutos && cal.pm != null && rel.p >= 1 && rel.p <= 4 && !rel.fim ? celulaCal(cal.tab, rel.t, cal.pm, minEsp) : null;
  // minutos que ainda deve jogar: o esperado dos quartos que faltam (o atual pela parte que falta), Q4 ajustado pelo placar
  let minResto = 0, rot = null, minMostra = 1; // minMostra: fator do ritmo só nos minutos mostrados (ritmo_min)
  const nm = c ? cal.tab.nivel_min ?? null : null;
  if (!rel.fim && !fora && minEsp) {
    if (rel.p > 4) minResto = (minEsp / JOGO_S) * rel.resta * 1.2; // prorrogação: quem joga muito fica
    else {
      const cur = Math.max(1, rel.p);
      const fracCur = rel.p ? (720 * cur - rel.t) / 720 : 1;
      let base = 0, q4 = 0;
      for (let q = cur; q <= 4; q++) {
        const m = espQ[q - 1] * (q === cur ? fracCur : 1);
        base += m;
        if (q === 4) q4 = m;
      }
      const cap = (JOGO_S - rel.t) / 60;
      // 23/11/2026 (nba_pbp/minutagem_viva.py, sessão 2 da calibração ao vivo): nível dos minutos que faltam refeito na base
      // viva — a cadeia estava BAIXA (real ÷ previsto 1,02 no Q1, ~1,10 no Q2, 1,11–1,27 no Q3: as tabelas eram de antes do
      // hist sem garbage time e da correção dos minutos do titular). nivel_min.f multiplica `minutos`, nivel_min.e o `estado`.
      const fMin = c ? cal.tab.minutos[c[0]][c[1]][c[2]] * (nm?.f?.[c[0]]?.[c[1]]?.[c[2]] ?? 1) : null;
      const tit = box?.starter ? 1 : 0;
      // 18/11/2026 (nba_pbp/calibrar_estado.py): estado AGORA — em quadra/banco × titular × placar já aberto (|placar| ≥ 15).
      // Corrigiu os erros que o teste "eu contra a justa" achou (Q3 6:00 titular no banco −1,5 → −0,3 min; reserva com
      // o placar aberto +1,5 → +0,4; Q2 6:00 reserva no banco −1,0 → 0; viés médio por estado 0,43 → 0,18 min).
      const fEst = (x) => {
        const e = cal.tab.estado;
        const b = Math.abs(cal.mg ?? cal.pm ?? 0) >= (e?.blow ?? 15) ? 1 : 0;
        const f = e?.f ? e.f[c[0]]?.[x]?.[tit]?.[b] : null;
        return f ? f * (nm?.e?.[c[0]]?.[x]?.[tit]?.[b] ?? 1) : null;
      };
      // 18/11 (nba_pbp/calibrar_jogador.py, usuário: "calibrar jogador por jogador, dentro do time e da rotação"): formato
      // dos minutos que faltam do PRÓPRIO jogador por quarto × em quadra/no banco × placar (|placar| ≥ 12).
      // CLE: viés por jogador × situação fora da amostra minutos −12%, pontos −4 a −7%, PRA −5 a −10% (ex.: Mitchell e Allen
      // no banco no Q4 parelho voltam mais — 1,26/1,28; reservas do CLE no Q4 parelho jogam menos).
      const fJog = (x) => {
        const fjm = cal.tab.jogador?.jogadores?.[j.aid]?.m;
        return fjm ? fjm[Math.min(3, Math.floor(rel.t / 720))]?.[x]?.[Math.abs(cal.mg ?? cal.pm ?? 0) >= (cal.tab.jogador.bl ?? 12) ? 1 : 0] : null;
      };
      const comFatores = (m, x) => {
        const fe = fEst(x);
        if (fe) m = Math.min(m * fe, cap);
        const fj = fJog(x);
        if (fj) m = Math.min(m * fj, cap);
        return m;
      };
      // VIRADA (fim do Q1, intervalo, fim do Q3; 23/11, sessão 2): o site só sabe quem TERMINOU o quarto em quadra, não quem
      // começa o seguinte → P(começa) pelo histórico dele (+ grupo, blowout, faltas) e mistura dos dois estados, cada um com
      // estado e jogador (antes desligados aqui). Fim do Q3: |erro| dos minutos 3,38 → 2,85 e viés por jogador 1,9 → 0,9.
      const vt = c && agora && rel.t > 0 && rel.t < JOGO_S && rel.t % 720 === 0 ? cal.tab.viradas : null;
      let mist = null;
      if (vt) {
        const r1 = minRestoRotacao(j, rel, { ...agora, quadra: true, dur: 0 }, minEsp, base);
        const r0 = minRestoRotacao(j, rel, { ...agora, quadra: false, dur: agora.quadra ? 0 : agora.dur }, minEsp, base);
        if (r1 && r0) {
          const P = pComeca(j, rel.t, !!agora.quadra, minEsp, box, cal, vt);
          let m = P * comFatores(Math.min(r1.min * fMin, cap), 1) + (1 - P) * comFatores(Math.min(r0.min * fMin, cap), 0);
          const fv = vt.f?.[rel.t / 720 - 1]?.[tit];
          if (fv) m = Math.min(m * fv, cap);
          mist = { min: m, rot: { min: P * r1.min + (1 - P) * r0.min, n: r1.n, p: P } };
        }
      }
      if (mist) {
        minResto = mist.min;
        rot = mist.rot;
      } else {
        rot = minRestoRotacao(j, rel, agora, minEsp, base);
        const m0 = rot ? rot.min : base;
        if (c) minResto = Math.min(m0 * fMin, cap);
        else minResto = base > 0 ? m0 * (1 + (q4 / base) * (ajQ4 - 1)) : 0; // placar no Q4 só sobre a parte do Q4
        if (c && agora && rel.t % 720 !== 0) minResto = comFatores(minResto, agora.quadra ? 1 : 0);
      }
      // 29/11/2026 (nba_pbp/minutos_q1.py, ideia do usuário): quem tem minutagem incerta tende a seguir o que o técnico já
      // deu no jogo (4 min no Q1 → ~4 no Q2, ~4 no Q3, ~2 no Q4) → α·(esta conta) + (1−α)·(regra), α por grupo × fase
      // (titular novo no Q3 0,3; pouco histórico 0,7; os outros 0,8–1). Base viva, ímpares: titular novo 4,17 → 3,99 min,
      // pouco histórico 3,80 → 3,68, os outros 3,48 → 3,46. A conta sozinha já reagia ao Q1; a regra pura perdia dela.
      const mq1 = c && agora ? cal.tab.minutos_q1 : null;
      if (mq1) minResto = misturaQ1(mq1, j, !!box?.starter, rel.t, agora.jogou || min, minEsp, minResto, cap);
      // 29/11/2026 (nba_pbp/cenario_vivo.py, pedido do usuário: ligar os minutos por cenário normal × blowout ao ao vivo): o que
      // ainda sobrava de erro nos minutos que faltam, organizado pelo cenário de agora — fase × placar do time agora (≤5, 6–10,
      // 11–15, 16+, com sinal) × papel (previsto < 18, < 28, 28+) × handicap (favorito/zebra 6+, parelho) — somado (encolhido),
      // só para quem já entrou (a base só tem quem entrou). Reservas jogavam +2 a +3 min a mais no começo e no blowout. Fora da
      // amostra (pares → ímpares / 2024-26 → 2026-27): erro quadrático dos minutos que faltam 17,41 → 16,80 / 16,79 → 16,14.
      const cm2 = c && agora && (agora.jogou || min) > 0 ? cal.tab.cenario_min : null;
      if (cm2 && rel.t >= cm2.t0 && rel.t < cm2.t1) {
        const fz = cm2.fases.filter((x) => rel.t >= x).length, mgv = cal.mg ?? 0, a = Math.abs(mgv);
        const pl = a <= cm2.placar[0] ? 0 : (a <= cm2.placar[1] ? 1 : a <= cm2.placar[2] ? 2 : 3) * (mgv >= 0 ? 1 : -1);
        const pap = minEsp < cm2.papel[0] ? 0 : minEsp < cm2.papel[1] ? 1 : 2;
        const hh = cal.h == null ? "?" : cal.h <= -cm2.hcap ? "fav" : cal.h >= cm2.hcap ? "zeb" : "par";
        const dm = cm2.cel?.[`${fz}|${pl}|${pap}|${hh}`];
        if (dm) minResto = Math.max(0, Math.min(cap, minResto + dm));
      }
      // 30/11/2026 (nba_pbp/prorrogacao.py; estudo × FanDuel): a linha da casa conta a prorrogação e a conta parava no fim do
      // tempo normal (teto `cap`) → soma, sem o teto, os minutos de prorrogação esperados = P(prorrogação | tempo, |placar|)
      // × minutos que quem está assim (em quadra/banco × titular) joga na prorrogação. Do 2º tempo em diante.
      const po = c && agora ? cal.tab.prorrogacao : null;
      if (po) {
        const tb = po.tb.filter((x) => rel.t >= x).length - 1, ab = po.ab.filter((x) => Math.abs(cal.mg ?? 0) >= x).length - 1;
        const pr = tb >= 0 ? po.p?.[tb]?.[ab] : null, mo = tb >= 0 ? po.m?.[tb]?.[agora.quadra ? 1 : 0]?.[tit] : null;
        if (pr && mo) minResto += pr * mo;
      }
      // 04/12/2026 (nba_pbp/justa_rotacao.py, pedido do usuário: levar à justa os achados de rotação do Syro): o modelo de
      // minutos não sabia há quanto tempo ele está em quadra nem o quanto falta para a volta típica. Fator dos minutos que
      // faltam por fase (faseRotacao, a mesma do aviso 🔄/🔻) × titular, Q1 4:00 até o fim do Q3, fora das viradas. Base viva
      // (3 temporadas): titular que acabou de entrar jogava +8,6% do previsto, fim do trecho −0,7% (reserva −4,5%), logo que
      // senta −3% (reserva −9%), perto da volta +3%. Fora da amostra: erro² dos minutos −0,6 a −1,0%, PRA −0,35 a −0,40%.
      const rf = c && agora ? cal.tab.rotacao_fase : null;
      if (rf && rel.t >= rf.t0 && rel.t < rf.t1 && rel.t % 720 !== 0) {
        const fz = faseRotacao(j, rel, agora), f = fz != null ? rf.f?.[fz]?.[tit] : null;
        if (f) minResto = Math.min(minResto * f, Math.max(cap, minResto));
      }
      // 04/12/2026 (nba_pbp/ritmo_min.py, tese do usuário: "o ritmo dá minutos a mais a quem tem espaço na rotação"; e "separe
      // o começo frio isolado que não tem correlação com perda de minutos"): fator dos minutos que faltam por quarto × papel ×
      // ritmo de pontos. Base viva (3 temporadas): o frio jogava 0,4–0,6 min a menos do que a conta previa e o quente 0,3–0,5 a
      // mais; o titular de 32+ igual em qualquer ritmo (já joga o máximo). Frio ISOLADO = fez pouco porque arremessou pouco, não
      // porque errou (2+ tentativas e ≥ 0,8 ponto por tentativa): não perde minutos. Relativo (a média de cada quarto × papel
      // não muda), fora das viradas. Fora da amostra: viés do frio −0,41 → −0,05 min, do quente +0,36 → +0,09.
      // SÓ NOS MINUTOS MOSTRADOS ("fim ~X"), não na justa: no simulador contra a FD a justa com o fator empatou com a de sem
      // (log-loss 0,6802 × 0,6800, Over EV ≥ 6% +5,3% × +5,9%) — a taxa (bloco comeco) e a FD já contam o ritmo.
      const rm = c && agora ? cal.tab.ritmo_min : null;
      if (rm && rel.t > 0 && rel.t % 720 !== 0) {
        const g = grupoRitmoMin(rm, j, box, agora.jogou || min, minEsp);
        const pap = tit ? (minEsp >= 32 ? 3 : 2) : (minEsp >= 20 ? 1 : 0);
        const f = g != null ? rm.f?.[Math.min(3, Math.floor(rel.t / 720))]?.[pap]?.[g] : null;
        if (f) minMostra = Math.min(minResto * f, Math.max(cap, minResto)) / (minResto || 1);
      }
    }
  }
  const minAgora = minEsp * Math.min(1, rel.t / JOGO_S);
  const rho = c && nm?.rho0 && rel.t >= 720 ? (nm.rho0[box?.starter ? 1 : 0]?.[c[2]] ?? 1) : 1; // só do Q2 em diante (o Q1 não muda)
  const est = {};
  for (const [k] of ESTATS) {
    const L = linhaPre(j, k);
    const feito = box?.[k] ?? 0;
    if (!L || !minEsp) { est[k] = { feito }; continue; }
    const taxa0 = L.v / minEsp;
    const K = c && k !== "pra" ? (cal.tab.K?.[k] ?? 1e9) : PESO_HOJE;
    const w = min > 0 ? min / (min + K) : 0;
    // ρ0 (23/11, nivel_min.rho0[titular][papel]): o nível novo dos minutos mudou os minutos do começo; a taxa pré-jogo
    // (linha ÷ minutos previstos) é dividida por ele para a justa do começo ficar igual (deveria continua com a taxa antiga)
    let taxa = (1 - w) * (taxa0 / rho) + (min > 0 ? w * (feito / min) : 0);
    if (c && k !== "pra") taxa *= (cal.tab.nivel?.[k] ?? 1) * (cal.tab.ritmo?.[k]?.[c[0]]?.[c[1]]?.[c[2]] ?? 1);
    est[k] = { feito, deveria: taxa0 * min, justa: feito + taxa * minResto, pre: L.v, fonte: L.fonte };
  }
  // estrela nº 1/nº 2: fator por cima do que falta (no parelho do Q3 em diante ~1,07–1,15; no blowout ~0,7–0,85)
  const fe = c && cal.rank != null ? cal.tab.estrelas?.[cal.rank] : null;
  if (fe) for (const k of cal.uso ? ["reb"] : ["pts", "reb", "ast", "tpm"]) {
    const e = est[k], f = fe[k]?.[c[0]]?.[c[1]];
    if (e?.justa != null && f) e.justa = e.feito + (e.justa - e.feito) * f;
  }
  let fMinFaltas = 1;
  // faltas (11/11, usuário: pivô caçado por faltas no Q1): fator por grande/outro × quarto × faixa de faltas; grande = C/PF
  // ou 0,24+ rebote por minuto pela linha (pega pivôs registrados como F); também corrige os rebotes dos grandes (~0,9)
  const ff = c ? cal.tab.faltas : null;
  if (ff?.f) {
    const rebMin = (j.linhas?.rebounds?.l ?? 0) / minEsp;
    const grande = ["C", "PF"].includes(j.pos) || rebMin >= 0.24 ? 1 : 0;
    const q = Math.min(3, Math.floor(rel.t / 720));
    const fb = Math.min(3, ff.lim[q].filter((x) => (box?.pf ?? 0) >= x).length);
    for (const k of ["pts", "reb", "ast", "tpm"]) {
      const e = est[k], f = ff.f[k]?.[grande]?.[q]?.[fb];
      if (e?.justa != null && f) e.justa = e.feito + (e.justa - e.feito) * f;
    }
    // faltas pelo TIPO de jogador (21/11/2026, pedido do usuário: "tem jogador que com 2 faltas no Q1 não muda nada e tem
    // jogador que acabou o jogo"; nba_pbp/faltas_justa.py): em problema de faltas (faixa ≥ 2: Q1 2+, Q2 3+, Q3 4+, Q4 5+),
    // faltas por 36 min dele nos 40 jogos anteriores (quem não consegue defender sem fazer falta) × grande × titular → resto
    // de pontos e rebotes × fator, por cima do fator da liga. Fora da amostra melhorou pontos e PRA nos 3 testes; o
    // histórico individual cru em problema de faltas não repetiu (poucos jogos por jogador). Minutos: só no "fim ~X".
    const ft = cal.tab.faltas_tipo;
    if (ft && j.pf36 != null && fb >= (ft.faixa ?? 2) && (box?.pf ?? 0) < 6) {
      const fx = j.pf36 < ft.cortes_pf36[0] ? 0 : j.pf36 < ft.cortes_pf36[1] ? 1 : 2;
      const tf = ft.tipos?.[`${fx}${grande}${box?.starter || minEsp >= 28 ? 1 : 0}`];
      if (tf) {
        for (const k of ["pts", "reb"]) {
          const e = est[k];
          if (e?.justa != null && tf[k]) e.justa = e.feito + (e.justa - e.feito) * tf[k];
        }
        if (tf.min) fMinFaltas = tf.min;
      }
    }
  }
  // formato individual de pontos (11/11, pedido do usuário; nba_pbp/calibrar_individual.py): o que ELE faz do quarto
  // atual até o fim e conforme o placar, além da liga (já com estrelas e faltas); só 80+ jogos, encolhido pelo que
  // repetiu entre metades dos jogos (correlação ~0,2), produto travado em 0,75–1,30. Rebotes/assistências/3PM não ganharam.
  // quem tem a calibração por jogador (minutos) fica sem o formato individual antigo de pontos: os dois mediam o mesmo
  const fi = c && !cal.tab.jogador?.jogadores?.[j.aid] ? cal.tab.individual?.jogadores?.[j.aid]?.pts : null;
  if (fi && est.pts?.justa != null) {
    const q = Math.min(3, Math.floor(rel.t / 720)), a = Math.abs(cal.pm);
    const f = Math.min(1.3, Math.max(0.75, (fi[0]?.[q] ?? 1) * (fi[1]?.[a <= 5.5 ? 0 : a <= 15.5 ? 1 : 2] ?? 1)));
    est.pts.justa = est.pts.feito + (est.pts.justa - est.pts.feito) * f;
  }
  // fim parelho individual (21/11/2026, pedido do usuário: "tem jogador que assume no final parelho e tem jogador que
  // some"; nba_pbp/clutch_justa.py): no Q4 com |placar| ≤ 6, o resto de PONTOS e CESTAS DE 3 × o fator dele, medido por
  // cima de toda a conta (liga, estrelas, faltas, minutos por jogador) e encolhido (k 80). Melhorou fora da amostra nos 3
  // testes (pares→ímpares, ímpares→pares, 2024-26→2026-27); rebotes e assistências não → ficam fora. PRA herda pela soma.
  const fcl = c && !cal.uso && rel.t > 2160 && rel.t < 2880 && Math.abs(cal.mg ?? cal.pm ?? 99) <= (cal.tab.clutch?.par ?? 6) ? cal.tab.clutch?.jogadores?.[j.aid] : null;
  if (fcl) for (const k of ["pts", "tpm"]) {
    const e = est[k];
    if (e?.justa != null && fcl[k]) e.justa = e.feito + (e.justa - e.feito) * fcl[k];
  }
  // começo dele × momento × placar (11/11: o que sobrou dos insights antigos medido contra a justa nova; repete entre
  // metades dos jogos, correlação +0,62) e quente com o time frio/meio/normal (só pontos e cestas de 3)
  if (c && rel.t >= 720 && min >= 4) {
    const co = rel.t < 1440 ? 0 : rel.t < 2160 ? 1 : 2, a = Math.abs(cal.pm), mb = a <= 5.5 ? 0 : a <= 15.5 ? 1 : 2;
    for (const k of ["pts", "reb", "ast", "tpm"]) {
      const e = est[k];
      if (e?.justa == null || !e.deveria || e.justa - e.feito <= 0.05) continue;
      const r = e.feito / e.deveria, fb = r < 0.6 ? 0 : r < 0.85 ? 1 : r < 1.15 ? 2 : r < 1.4 ? 3 : 4;
      let f = cal.tab.comeco?.[k]?.[co]?.[fb]?.[mb] ?? 1;
      if (cal.quente && cal.tab.time?.[k]) f *= cal.tab.time[k][co]?.[cal.quente[0]]?.[cal.quente[1]] ?? 1;
      e.justa = e.feito + (e.justa - e.feito) * f;
    }
  }
  // formato do COMEÇO (23/11/2026, pedido do usuário: "o motor erra no começo, viés Under"; nba_pbp/comeco_formato.py, 44,5
  // mil jogadores-jogo 2024-27): ritmo do resto ÷ ritmo do jogo inteiro pelos minutos que ele já jogou. A justa supõe ritmo
  // igual em todo minuto; quem entra frio (rende menos nos 1os minutos) acelera depois → justa baixa no começo. Liga: pontos
  // +1,1–1,3% com 0,5–6 min jogados; por jogador só PONTOS e 3PM (repetiram entre metades e temporadas, r +0,2 a +0,3; viés
  // por jogador fora da amostra −1,4% a −2,6% em pontos), encolhido k 100. Só no Q1: do fim do Q1 em diante o fator
  // "começo" (feito ÷ deveria) já mede o resto contra a justa.
  const cf = c && rel.t < 720 && min >= 0.5 ? cal.tab.comeco_formato : null;
  if (cf) {
    const fb = cf.mb.filter((x) => min >= x).length;
    for (const k of ["pts", "reb", "ast", "tpm"]) {
      const e = est[k];
      if (e?.justa == null) continue;
      const f = (cf.liga?.[k]?.[fb] ?? 1) * (cf.jogadores?.[j.aid]?.[k]?.[fb] ?? 1);
      e.justa = e.feito + (e.justa - e.feito) * f;
    }
  }
  // nível do resto por quarto (23/11/2026, sessão 3 da calibração ao vivo; nba_pbp/ritmo_vivo.py): na base viva, quem tem linha
  // DK terminava acima da justa em rebotes (+1 a +5%) e assistências (+2 a +4%; o `nivel` era de antes dos minutos novos) →
  // fator por quarto sobre o que falta, só com linha DK (sem linha a fonte é outra: Edgely/média recente). Fora da amostra
  // (pares→ímpares, ímpares→pares, 2024-26→2026-27) melhorou o viés por jogador × situação nos 3 cortes (ast 0,268→0,257,
  // 0,276→0,264, 0,422→0,404; PRA 1,191→1,174, 1,123→1,116, 1,603→1,600). O ritmo do dia por VOLUME (arremessos/LL/3PA de
  // hoje × eficiência normal) não ganhou da conta atual em nenhum corte: não entrou.
  const nq = c ? cal.tab.nivel_q : null;
  if (nq) {
    const qv = Math.min(3, Math.floor(rel.t / 720));
    for (const k of ["pts", "reb", "ast", "tpm"]) {
      const e = est[k], f = nq[k]?.[qv];
      if (e?.justa != null && f && e.fonte === "DK") e.justa = e.feito + (e.justa - e.feito) * f;
    }
  }
  // sem linha DK com a taxa pelo Edgely (23/11/2026, sessão 5; simulador congelado, 125 jogos de 06–22/11 com a análise
  // pré-jogo real): pontos do reserva sem linha terminavam abaixo da justa (resto real ÷ previsto 0,87–0,91) e do titular
  // sem linha acima (1,15–1,17) → fator titular/reserva sobre o que falta (nivel_sem.pts = [0,89 reserva, 1,16 titular]), só
  // pontos (rebotes, assistências e 3PM não ganharam nas duas metades dos jogos); metade × metade por jogo, viés jogador ×
  // situação −2,3%/−11%. Na base viva o "sem linha" é a média recente (sem Edgely): o fator não entra lá.
  // 14/12/2026: corrige o viés do EDGELY; a conta pelo ritmo dele (fonte "ritmo") já sai no nível certo (fator 0,96–1,04 no reserva
  // e muda de lado entre as metades) → não entra.
  const ns = c ? cal.tab.nivel_sem : null;
  if (ns) {
    for (const k of ["pts", "reb", "ast", "tpm"]) {
      const e = est[k], f = ns[k]?.[box?.starter ? 1 : 0];
      if (e?.justa != null && f && e.fonte === "proj" && j.edgely?.[k] != null) e.justa = e.feito + (e.justa - e.feito) * f;
    }
  }
  // começo × fase, LIGA × JOGADOR (29/11/2026, nba_pbp/comeco_jogador.py; pedido do usuário: viés pequeno de jogador também
  // conta, quem começa quente segue/explode): com todas as camadas acima a justa ainda ficava BAIXA para quem começa quente
  // (final − justa pts +0,3 a +0,75, PRA +0,75 a +1,46). Fator sobre o que falta por começo (feito ÷ deveria: frio < 0,7,
  // quente ≥ 1,3) × fase (12/18/24/30/36 min), da liga, e por cima o do jogador encolhido (K pelo teste para frente:
  // aprende 2024-26, testa 2026-27; só nas estatísticas em que ganhou).
  // 04/12/2026: bloco TIRADO da tabela (fora da amostra não acrescentava; log-loss na FD 29/11–03/12 0,6820 → 0,6793 sem
  // ele, com a mistura_fase refeita). O código fica: sem `comeco2` na tabela, c2 = null.
  const c2 = c && rel.t >= 720 && min >= (cal.tab.comeco2?.min ?? 4) ? cal.tab.comeco2 : null;
  if (c2) {
    const fz = c2.fases.filter((x) => rel.t >= x).length;
    for (const k of ["pts", "reb", "ast", "tpm"]) {
      const e = est[k];
      if (e?.justa == null || !e.deveria || e.justa - e.feito <= 0.05) continue;
      const r = e.feito / e.deveria, b = r < c2.cortes[0] ? 0 : r >= c2.cortes[1] ? 2 : 1;
      const f = (c2.liga?.[k]?.[fz]?.[b] ?? 1) * (c2.jogadores?.[j.aid]?.[k]?.[b] ?? 1);
      e.justa = e.feito + (e.justa - e.feito) * f;
    }
  }
  // PRA calibrado = soma das três (foi assim que se mediu)
  if (c && ["pts", "reb", "ast"].every((k) => est[k].justa != null) && est.pra?.pre != null) {
    est.pra.justa = est.pts.justa + est.reb.justa + est.ast.justa;
  }
  return { minEsp, minAgora, minResto: minResto * fMinFaltas * minMostra, minJusta: minResto, espQ, est, rot, agora, calibrada: !!c };
}

// Box score da ESPN → { id: {min, pts, reb, ast, tpm, pra, pf, starter, sigla, nome} }
export function lerBox(s) {
  const out = {};
  for (const t of s?.boxscore?.players || []) {
    const st = t.statistics?.[0];
    if (!st) continue;
    const ix = (n) => st.labels.indexOf(n);
    for (const a of st.athletes || []) {
      const v = a.stats || [];
      if (!v.length) { // sem estatística: DNP, ou (ao vivo) ainda não entrou — este fica com zeros para a linha justa ir caindo
        out[a.athlete.id] = a.didNotPlay === false ? { min: 0, pts: 0, reb: 0, ast: 0, tpm: 0, pra: 0, pf: 0, starter: !!a.starter, sigla: t.team.abbreviation, nome: a.athlete.displayName, naoEntrou: true }
          : { dnp: true, sigla: t.team.abbreviation, nome: a.athlete.displayName };
        continue;
      }
      const n = (lab) => Number(v[ix(lab)]) || 0;
      const tpm = Number(String(v[ix("3PT")] || "0").split("-")[0]) || 0;
      const b = { min: n("MIN"), pts: n("PTS"), reb: n("REB"), ast: n("AST"), tpm, pf: n("PF"), starter: !!a.starter, sigla: t.team.abbreviation, nome: a.athlete.displayName };
      // tentativas (23/11/2026, sessão 3; o volume ainda não entra na justa — fica para o matchup ao vivo): "FG"/"3PT"/"FT" = "certas-tentadas"
      const tent = (lab) => (ix(lab) >= 0 ? Number(String(v[ix(lab)] ?? "").split("-")[1]) : NaN);
      if (Number.isFinite(tent("FG"))) b.fga = tent("FG");
      if (Number.isFinite(tent("3PT"))) b.tpa = tent("3PT");
      if (Number.isFinite(tent("FT"))) b.fta = tent("FT");
      b.pra = b.pts + b.reb + b.ast;
      out[a.athlete.id] = b;
    }
  }
  // 14/11/2026 (DAL @ CLE): a ESPN mandou o box do jogo inteiro zerado ("--" nos minutos) com o lance a lance andando →
  // reconstrói pelo lance a lance (contarAte bate com o box em 310/312; minutos pelas substituições)
  const plays = s?.plays || [];
  const vals = Object.values(out).filter((b) => !b.dnp);
  if (vals.length && vals.every((b) => !b.min && !b.pts && !b.reb && !b.ast) && plays.some((x) => x.scoringPlay)) {
    const c = contarAte(plays, 99);
    const st = s?.header?.competitions?.[0]?.status;
    const txt = String(st?.displayClock || "0:00");
    const resta = txt.includes(":") ? txt.split(":").reduce((m, x) => (Number(m) || 0) * 60 + (Number(x) || 0)) : Number(txt) || 0;
    const agora = st?.type?.state === "post" ? null : { p: st?.period || 1, resta };
    for (const [id, b] of Object.entries(out)) {
      if (b.dnp) continue;
      const x = c[id] || {};
      const min = segundosPorPeriodo(plays, id, agora, b.starter).reduce((a, v) => a + v, 0) / 60;
      Object.assign(b, { min: Math.round(min * 10) / 10, pts: x.pts || 0, reb: x.reb || 0, ast: x.ast || 0, tpm: x.tpm || 0, pf: x.pf || 0, fga: x.fga || 0, tpa: x.tpa || 0, fta: x.fta || 0 });
      b.pra = b.pts + b.reb + b.ast;
      if (min > 0 || x.pts || x.reb || x.ast) delete b.naoEntrou;
    }
    Object.defineProperty(out, "pelaJogada", { value: true, enumerable: false });
  }
  return out;
}

// ---------- chance de blowout/clutch e insights (09/11; nba_pbp/blowout_minuto.py e insights_painel.py) ----------
// Chance agora pela tabela da liga (minuto × placar do time), com o placar projetado pelo handicap do dia
// (placar − peso × handicap do time × minutos que faltam ÷ 48; peso 1 no blowout, 0,75 no clutch). Valores em %.
export function chanceAgora(cm, rel, margem, hTime) {
  if (!cm?.liga) return null;
  const m = Math.min(47, Math.max(1, Math.floor(rel.t / 60)));
  const pega = (peso) => {
    const x = (margem ?? 0) - (hTime == null ? 0 : (peso * hTime * (48 - m)) / 48);
    for (let v = Math.max(-30, Math.min(30, Math.round(x))), i = 0; i < 31; i++, v -= Math.sign(v)) {
      const r = cm.liga[`${m}|${v}`];
      if (r) return r;
      if (v === 0) break;
    }
    return null;
  };
  const b = pega(cm.peso_handicap?.B ?? 1), c = pega(cm.peso_handicap?.C ?? 0.75);
  if (!b || !c) return null;
  const tab = { bmais: b[0], bmenos: b[1], b5mais: b[3], b5menos: b[4], clutch: c[2] };
  // 11/11/2026: antes do jogo e no começo, a tabela minuto × placar não tem placares grandes (no 1º minuto para em +10)
  // e subestimava o favorito grande (SA −15,5: 24% × 50,5% medido pelo handicap). Antes do jogo vale a chance pelo
  // handicap (blowout_minuto.py, por_handicap); ao longo dos primeiros 12 min ela dá lugar à tabela.
  const ph = cm.por_handicap, h = hTime;
  if (!ph || h == null) return tab;
  const a = Math.abs(h), lado = h <= -3 ? "fav" : h >= 3 ? "zebra" : null;
  const f = lado ? ph[`${lado} ${a >= 10 ? "10+" : a >= 6 ? "6-9,5" : "3-5,5"}`] : ph["±2,5"];
  if (!f) return tab;
  const w = rel.t < 60 ? 1 : Math.max(0, 1 - rel.t / 720);
  const mix = (x, y) => Math.round(w * 100 * y + (1 - w) * x);
  return { bmais: mix(tab.bmais, f.bmais), bmenos: mix(tab.bmenos, f.bmenos), b5mais: mix(tab.b5mais, f.bmais5), b5menos: mix(tab.b5menos, f.bmenos5), clutch: mix(tab.clutch, f.clutch6) };
}

const INI = ["muito frio", "frio", "média", "quente", "muito quente"];
export const faixaIni = (r) => (r < 0.6 ? 0 : r < 0.85 ? 1 : r < 1.15 ? 2 : r < 1.4 ? 3 : 4);
const corteDe = (rel) => (rel.fim || rel.p === 0 ? null : rel.t >= 2160 ? 36 : rel.t >= 1440 ? 24 : rel.t >= 720 ? 12 : null);

// Insight validado para a estatística: começo dele × nível da chance de blowout e de clutch (chance da liga, como no teste).
// Os dois de acordo → o de maior efeito; em conflito → nenhum.
export function insightDe(ins, k, e, rel, ch) {
  const corte = corteDe(rel);
  if (!ins?.insights || !corte || !ch || e.deveria == null || e.deveria < 1) return null;
  const ini = INI[faixaIni(e.feito / e.deveria)];
  const nb = (ch.bmais + ch.bmenos) / 100, nc = ch.clutch / 100;
  const nivel = { blowout: nb < 0.2 ? "baixa" : nb < 0.4 ? "média" : "alta", clutch: nc < 0.3 ? "baixa" : nc < 0.5 ? "média" : "alta" };
  const ach = ins.insights.filter((x) => x.k === k && x.corte === corte && x.ini === ini && x.nivel === nivel[x.dim]);
  if (!ach.length || (ach.length > 1 && Math.sign(ach[0].z) !== Math.sign(ach[1].z))) return null;
  return ach.sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
}
const DIMTXT = { blowout: "chance de blowout", clutch: "chance de clutch apertado" };
const CORTETXT = { 12: "fim do Q1", 24: "intervalo", 36: "fim do Q3" };
const insTxt = (x) => `${x.tipo === "time" ? `quente em pontos (${x.faixa}) com o time ${x.est} (${Math.round(100 * x.frac)}% dos companheiros abaixo do ritmo)` : `começo ${x.ini} + ${DIMTXT[x.dim]} ${x.nivel}`} (medido no ${CORTETXT[x.corte]}): termina ${x.u > 0 ? "+" : "−"}${num(Math.abs(x.u))} em relação à linha justa (${x.z > 0 ? "+" : "−"}${num(Math.abs(x.z), 2)} desvio; mesmo sinal em 3 testes, ${x.n + x.nC} casos)`;

// Sinais para a aba Ao vivo (09/11): insight ativo agora × o histórico do jogador nesse tipo de insight
// (nba_pbp/insights_jogador.py). Pontos, PRA e 3PM usam o jogador (separou fora da amostra: quem seguiu na 1ª metade
// dos jogos seguiu na 2ª); rebotes e assistências usam a liga. Efeito dele = efeito do insight × (encolhido dele ÷ liga);
// vira sinal com 0,12+ desvio. Linha alvo = linha justa + efeito dele (comparar com a linha ao vivo da casa).
// Cenário "time frio, 1–2 quentes" (09/11, nba_pbp/cenario_time.py → insights_time.json): quem está quente em pontos
// (≥ 1,15 do esperado; no máximo 2 quentes no time, 4+ jogadores com base) e o estado dos companheiros (frio = 60%+ abaixo
// de 0,85 do esperado em pontos; meio = 40–60%). Devolve por atleta os insights validados e os minutos a mais.
export function cenarioTime(tim, rel, lista) {
  const corte = corteDe(rel);
  const out = {};
  if (!tim?.insights || !corte) return out;
  const q0 = tim.quente?.[0] ?? 1.15, q1 = tim.quente?.[1] ?? 1.4, fr = tim.frio ?? 0.85;
  const porTime = {};
  for (const p of lista) if (p.est?.pts?.deveria >= 1) (porTime[p.time] ||= []).push({ ...p, r: p.est.pts.feito / p.est.pts.deveria });
  for (const com of Object.values(porTime)) {
    const nq = com.filter((p) => p.r >= q0).length;
    if (com.length < 4 || nq === 0 || nq > 2) continue;
    for (const p of com.filter((x) => x.r >= q0)) {
      const outros = com.filter((x) => x.aid !== p.aid);
      const frac = outros.filter((x) => x.r < fr).length / outros.length;
      const est = frac >= 0.6 ? "frio" : frac >= 0.4 ? "meio" : "normal";
      const faixa = p.r >= q1 ? "muito quente" : "quente";
      const ins = {};
      for (const x of tim.insights) if (x.corte === corte && x.faixa === faixa && x.est === est) ins[x.k] = { ...x, tipo: "time", frac };
      const m = (tim.minutos || []).find((x) => x.corte === corte && x.est === est && x.papel === (p.tit ? "titular" : "reserva"));
      out[p.aid] = { est, faixa, frac, ins, min: m?.dif ?? null };
    }
  }
  return out;
}
// dois insights na mesma estatística: de acordo → o mais forte; em conflito → nenhum
const juntar = (a, b) => (!a ? b || null : !b ? a : Math.sign(a.z) !== Math.sign(b.z) ? null : Math.abs(a.z) >= Math.abs(b.z) ? a : b);

export function sinaisJogo(g, s, d) {
  const comp = s?.header?.competitions?.[0];
  const st = comp?.status;
  if (st?.type?.state !== "in" || !d?.ins?.insights) return [];
  const rel = relogio(st);
  const box = lerBox(s);
  const placar = Object.fromEntries((comp.competitors || []).map((c) => [c.team.abbreviation, Number(c.score) || 0]));
  const margemDe = (t) => placar[t] - (Object.entries(placar).find(([k]) => k !== t)?.[1] ?? 0);
  const hTime = (t) => (g.handicap == null ? null : t === g.casa ? g.handicap : -g.handicap);
  const out = [];
  const js = [];
  const quentes = quentesDoJogo(g, box);
  for (const j of g.jogadores) {
    const b = box[j.aid];
    if (!b || b.dnp || b.pf >= 6) continue;
    const minEsp = minEspDe(j);
    const mg = margemDe(j.time);
    js.push({ j, b, mg, x: estimar(j, b, rel, ajusteQ4(minEsp, mg, rel, d.pol?.times?.[j.time]), agoraDe(s.plays || [], j.aid, b, rel, st), { tab: d.cal, pm: placarProj(g, j.time, mg, rel), mg: mg, h: handicapTime(g, j.time), rank: estrelasDe(g)[j.aid], quente: quentes[j.aid], uso: temUso(d.cal, g, j.time) }) });
  }
  aplicarUso(d.cal, g, js, rel, minEspDe, (t) => handicapTime(g, t));
  const cen = cenarioTime(d.tim, rel, js.map(({ j, b, x }) => ({ aid: j.aid, time: j.time, tit: b.starter, est: x.est })));
  for (const { j, b, mg, x } of js) {
    const ch = chanceAgora(d.cm, rel, mg, hTime(j.time));
    for (const [k, nome] of ESTATS) {
      const ins = juntar(insightDe(d.ins, k, x.est[k], rel, ch), cen[j.aid]?.ins?.[k]);
      if (!ins) continue;
      const meta = d.jog?.por_k?.[k];
      const pj = ins.tipo === "time" ? null : d.jog?.jogadores?.[j.aid]?.[k]; // o histórico por jogador foi medido nos insights começo × chance
      const fator = meta?.usa_jogador && pj && meta.liga > 0 ? pj[2] / meta.liga : 1;
      const ef = ins.z * fator, uj = ins.u * fator;
      if (Math.abs(ef) < 0.15 || fator < 0.5 || Math.abs(uj) < MIN_UNID[k]) continue;
      out.push({ j, k, nome, ins, fator, ef, uj, n: pj?.[0] ?? 0, usa: !!(meta?.usa_jogador && pj), justa: x.est[k].justa, feito: x.est[k].feito,
        quadra: emQuadra(s.plays || [], String(j.aid), b.starter).quadra, quando: quandoTxt(st), jogo: `${g.fora} @ ${g.casa}` });
    }
  }
  // jogador com Over numa estatística e Under em outra (pontos/rebotes/assist./PRA se sobrepõem): sem sinal dele
  const lados = {};
  for (const x of out) if (x.k !== "tpm") (lados[x.j.aid] ||= new Set()).add(Math.sign(x.ef));
  return out.filter((x) => x.k === "tpm" || lados[x.j.aid].size === 1);
}
const MIN_UNID = { pts: 1, pra: 1.2, reb: 0.5, ast: 0.5, tpm: 0.3 }; // efeito mínimo na unidade da estatística para virar sinal

export function sinaisHtml(sinais) {
  if (!sinais.length) return `<p class="muted">Nenhum sinal do Painel agora (insight ativo com 0,12+ desvio para o jogador).</p>`;
  sinais.sort((a, b) => Math.abs(b.ef) - Math.abs(a.ef));
  return `<div class="panel" style="border-color:var(--accent);margin-bottom:10px"><h2 style="margin:0 0 6px">Sinais do Painel agora (${sinais.length})</h2><ul class="regras">${sinais.map((x) => {
    const cor = x.ef > 0 ? COR_O : COR_U;
    const alvo = x.justa + x.uj;
    const lado = x.ef > 0 ? `Over se a casa estiver abaixo de ~${num(alvo)}` : `Under se a casa estiver acima de ~${num(alvo)}`;
    const dele = x.usa ? `ele segue esse tipo de insight ${num(x.fator, 1)}× a liga (${x.n} casos)` : x.k === "reb" || x.k === "ast" ? "efeito da liga (em rebotes e assistências o histórico por jogador não separou)" : "sem histórico dele: efeito da liga";
    return `<li style="border-left:4px solid ${cor};padding-left:8px${Math.abs(x.ef) >= 0.2 ? ";font-weight:600" : ""}"><span class="chip" style="color:${cor};border:1px solid ${cor};background:transparent">${x.ef > 0 ? "↑ Over" : "↓ Under"}</span>
      <b>${esc(x.j.nome)}</b> ${x.nome} <small class="muted">(${esc(x.jogo)}, ${esc(x.quando)}${x.quadra == null ? "" : x.quadra ? ", em quadra" : ", no banco"})</small><br>
      tem ${x.feito}; linha justa ${num(x.justa)} → <b>${num(alvo)}</b> com o insight · <b>${lado}</b><br>
      <small>${esc(insTxt(x.ins))}; ${esc(dele)} → ${x.ef > 0 ? "+" : "−"}${num(Math.abs(x.ef), 2)} desvio para ele.</small></li>`;
  }).join("")}</ul><p class="hint" style="margin:6px 0 0">Insight do Painel (começo × chance de blowout/clutch, mesmo sinal em 3 testes) ajustado pelo histórico do jogador nesses insights (pontos, PRA e 3PM: quem seguiu na 1ª metade dos jogos seguiu na 2ª; rebotes e assistências: liga). Só aparece com 0,12+ desvio. Medido contra a linha de antes do jogo, não contra a linha ao vivo das casas.</p></div>`;
}

// ---------- tela ----------
const COR_O = "var(--sig-o)", COR_U = "var(--sig-u)";
let PAINEL = { sel: null, sb: null, sum: null, pol: null, carregando: false };
try { PAINEL.sel = localStorage.getItem("traderpoly.painel") || null; } catch { /* sem armazenamento */ }
try { PAINEL.mup = localStorage.getItem("traderpoly.painel.mup") === "1"; } catch { PAINEL.mup = false; }
// DK/FanDuel ao vivo embaixo da justa (30/11/2026, PropLine pelo Worker); ligado por padrão
try { PAINEL.mkOn = localStorage.getItem("traderpoly.painel.mk") !== "0"; } catch { PAINEL.mkOn = true; }

// ---------- matchup por posição e tipo (21/11/2026, pedido do usuário; nba_pbp/matchup_pos.py) ----------
// Só um INDICADOR, ligado pelo botão "Matchup": quanto se espera que ele faça a mais/a menos que o normal dele por causa
// do que essa defesa cedeu nos últimos 10 jogos à MESMA POSIÇÃO (G/F/C), por tipo (pontos por zona, rebote ofensivo e
// defensivo, assistência para 3 / garrafão / meia). Já calibrado (o real andou ~0,13–0,32 do que a conta crua dá, em 26 mil
// jogadores-jogo de 2025-27): +0,5 = meio ponto a mais esperado. NÃO muda a justa nem a projeção; a linha pré-jogo já
// precifica parte disso. Cor quando passa de 1 desvio do comum (verde = a mais, vermelho = a menos).
const MUP_DESVIO = { pts: 0.23, reb: 0.12, ast: 0.08, tpm: 0.034 };
const sinalN = (v, c) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(v), c)}`;
function mupHtml(j) {
  const m = j.mup;
  if (!PAINEL.mup || !m) return "";
  const it = (k, rot, c) => {
    const v = m[k] ?? 0, z = v / MUP_DESVIO[k];
    const cor = z >= 1 ? "var(--good)" : z <= -1 ? "var(--bad)" : "var(--ink-3)";
    return `<span style="color:${cor}${Math.abs(z) >= 2 ? ";font-weight:600" : ""}">${rot} ${sinalN(v, c)}</span>`;
  };
  const z = m.z || {};
  const tit = `Matchup (posição ${m.pos}; defesa nos últimos 10 jogos contra ${m.pos}, por posse, × liga; calibrado). `
    + `Pontos: garrafão ${sinalN(z.perto ?? 0, 2)}, meia ${sinalN(z.meia ?? 0, 2)}, 3 C&S ${sinalN(z["3cs"] ?? 0, 2)}, 3 criado ${sinalN(z["3pu"] ?? 0, 2)}, LL ${sinalN(z.ll ?? 0, 2)}. `
    + `Rebotes: ofensivo ${sinalN(m.oreb ?? 0, 2)}, defensivo ${sinalN(m.dreb ?? 0, 2)}. `
    + `Assistências: para 3 ${sinalN(m.a3 ?? 0, 2)}, garrafão ${sinalN(m.ap ?? 0, 2)}, meia ${sinalN(m.am ?? 0, 2)}. `
    + `Não muda a justa: é o argumento do matchup em relação ao normal dele.`;
  return `<span class="pj-mu" title="${esc(tit)}">${it("pts", "pts", 1)} ${it("reb", "reb", 1)}<small class="muted">(of ${sinalN(m.oreb ?? 0, 1)}/def ${sinalN(m.dreb ?? 0, 1)})</small> ${it("ast", "ast", 1)}<small class="muted">(3 ${sinalN(m.a3 ?? 0, 1)}/aro ${sinalN(m.ap ?? 0, 1)})</small> ${it("tpm", "3PM", 2)}</span>`;
}
const botaoMup = () => `<button type="button" class="btn-mup${PAINEL.mup ? " on" : ""}" data-mup title="Mostrar embaixo do nome o que o matchup (defesa × posição dele, por tipo) indica a mais/a menos que o normal. Não muda a justa.">Matchup ${PAINEL.mup ? "ligado" : "desligado"}</button>`;
const botaoMk = () => `<button type="button" class="btn-mup${PAINEL.mkOn ? " on" : ""}" data-mk title="Mostrar embaixo da linha justa a linha principal da FanDuel agora (ou da DK, se a FD não tiver) com as odds de Over e Under e o EV real (justa mista contra a odd dela): destaque a partir de 10%, mais forte em 15% e ★ em 20% (verde = Over, vermelho = Under; Under tracejado = não validado no teste). A justa mista continua valendo com o botão desligado.">FD ao vivo ${PAINEL.mkOn ? "ligado" : "desligado"}</button>`;
// EV REAL na odd da FD (30/11/2026, pedido do usuário: "a odd da FD no Painel e destaque só com EV real > 10%, destaques
// diferentes para > 15% e > 20%"): chance pela justa mista (nossa + FD) contra a odd da FD com margem, no lado de maior EV.
// Sem destaque quando a linha não pega (a casa não mudou o preço depois do último lance dele, ou o lance foi há ≤ 30 s:
// a casa segura a aposta). Teste contra a FD (269 jogos, preço 30 s depois): Over com EV ≥ 10% +16% a +28% conforme a
// estatística; Under ≈ 0 (por isso o Under fica tracejado: "não validado").
// faixas do destaque (as mesmas no Painel, Celular, Casa × Painel e nos alertas): 10% / 15% / 20% (★)
export const nivelEV = (ev) => (ev >= 0.20 ? 3 : ev >= 0.15 ? 2 : ev >= 0.10 ? 1 : 0);
export function evFD(e) {
  const m = e?.mk;
  if (!m || m.evO == null) return null;
  const lado = m.evO >= m.evU ? "O" : "U", ev = lado === "O" ? m.evO : m.evU;
  const pega = !m.velha && !(m.ue != null && m.ue <= 30);
  const nivel = !pega ? 0 : nivelEV(ev);
  return { lado, ev, odd: lado === "O" ? m.O : m.U, nivel, pega, casa: m.casa };
}
// REGRAS REFINADAS contra a FD (30/11/2026, pedido do usuário: "implemente para hoje; as regras se sobrepõem — explique;
// ROI acima de 27% = destaque especial, no Painel, na Casa × Painel e no Simulador"). Medidas em nba_pbp/estrategias_refino.py
// + estrategias_selecao.py (2026-27, 269 jogos): aposta realista na FD (preço da hora, pagamento na odd dela 30 s depois,
// linha que pega, crédito dos lances 3 min atrasado), EV misto ≥ 6% no lado de maior EV, 1ª vez por jogador × estatística
// × jogo; cada regra passou nas DUAS metades da temporada (antes/depois de 09/11) com IC 95% por jogo acima de 0.
// s = {t, quadra, tit, feito, L, ritmo (feito ÷ pré × min jogados ÷ previstos, com 6+ min), rpts (o mesmo em pontos), me
// (min previstos), ev, odd}. As regras se SOBREPÕEM (a mesma aposta cumpre várias): os ROIs não se somam; vale a mais forte.
const Q34 = (s) => s.t >= 1440, TQ = (s) => s.quadra && s.tit, TB = (s) => !s.quadra && s.tit;
// 01/12/2026 (pedido do usuário, depois da reprodução da temporada em tempo real, nba_pbp/replay_fd.py regras_replay): ROI
// e metades REALISTAS = código do site no ritmo dele (redesenho 10 s, ESPN a cada 30 s com atraso), odd real da FD 30 s
// depois, regra ACESA 30 s na mesma linha antes de valer (FIRME_S); 180 jogos de 06–30/11, metades antes/depois de 18/11.
// São os mesmos jogos em que as regras foram achadas: ainda otimista. Saíram os Under e o PRA (≈ 0 na reprodução) e a
// "calibração concorda, forte" (não medida na reprodução). Sem esperar os 30 s as mesmas regras davam a metade disso.
// 05/12/2026 (validação para a frente, 24 jogos de 01–04/12, nba_pbp/validar_regras_fd.py; ok do usuário): SAÍRAM as de
// assistências Over (todas ≈ 0 ou negativas: −12% / −3% com a tabela atual / a de 30/11), 3PM Over fora do Q4 (−7% / −16%)
// e R+A Under (+0% / +3%). Combinações Over seguraram (+19% / +22%); rebotes com a calibração concordando +20% / +15%.
export const REGRAS_FD = [
  { k: "reb", lado: "O", nome: "ritmo quente + titular em quadra", roi: 0.21, n: 237, m: [0.34, 0.10], c: (s) => s.ritmo >= 1.3 && TQ(s) },
  { k: "reb", lado: "O", nome: "ritmo quente (≥ 1,3)", roi: 0.13, n: 311, m: [0.22, 0.05], c: (s) => s.ritmo >= 1.3 },
  { k: "reb", lado: "O", nome: "Q3–Q4 + está pontuando", roi: 0.10, n: 512, m: [0.16, 0.04], c: (s) => Q34(s) && s.rpts >= 0.7 },
  // calibração dele (o ±X pp ao lado da justa) concordando com o Over (30/11, estrategias_calibracao.py). Selo de fogo a pedido do usuário.
  { k: "reb", lado: "O", nome: "calibração dele concorda (≥ +3 pp)", roi: 0.15, n: 571, m: [0.23, 0.08], fogo: true, c: (s) => s.cal >= 0.03 },
  { k: "pts", lado: "O", nome: "titular no banco + Q3–Q4", roi: 0.34, n: 178, m: [0.23, 0.44], c: (s) => TB(s) && Q34(s) },
  { k: "pts", lado: "O", nome: "titular no banco", roi: 0.29, n: 323, m: [0.21, 0.37], c: TB },
  // P+R, P+A e R+A (01/12/2026, pedido do usuário; combo_fd.py replay): EV pela justa MISTA da combinação com a linha da FD
  // dela (comboMisto), a mesma reprodução em tempo real (180 jogos, odd da FD 30 s depois, acesa 30 s). Ficaram as que
  // passaram com IC 95% > 0 e as duas metades positivas. A nossa chance de combinação SOZINHA não ganhou em nada (−2% a +4%).
  { k: "pa", lado: "O", nome: "EV ≥ 10%", roi: 0.44, n: 123, m: [0.40, 0.49], c: (s) => s.ev >= 0.10 },
  { k: "pa", lado: "O", nome: "Q3–Q4", roi: 0.32, n: 101, m: [0.15, 0.55], c: Q34 },
  { k: "pa", lado: "O", nome: "jogo parelho (placar ≤ 6)", roi: 0.31, n: 140, m: [0.31, 0.31], c: (s) => Math.abs(s.mg ?? 99) <= 6 },
  { k: "pa", lado: "O", nome: "EV ≥ 6%", roi: 0.22, n: 268, m: [0.11, 0.29], c: () => true },
  { k: "pr", lado: "O", nome: "titular no banco + Q3–Q4", roi: 0.32, n: 102, m: [0.13, 0.56], c: (s) => TB(s) && Q34(s) },
  { k: "pr", lado: "O", nome: "titular no banco", roi: 0.24, n: 233, m: [0.20, 0.27], c: TB },
  { k: "pr", lado: "O", nome: "jogo parelho (placar ≤ 6)", roi: 0.16, n: 218, m: [0.09, 0.21], c: (s) => Math.abs(s.mg ?? 99) <= 6 },
  { k: "pr", lado: "O", nome: "Q1–Q2", roi: 0.15, n: 303, m: [0.08, 0.20], c: (s) => s.t < 1440 },
  { k: "ra", lado: "O", nome: "EV ≥ 10%", roi: 0.32, n: 210, m: [0.22, 0.43], c: (s) => s.ev >= 0.10 },
  { k: "ra", lado: "O", nome: "titular no banco + Q3–Q4", roi: 0.26, n: 119, m: [0.21, 0.30], c: (s) => TB(s) && Q34(s) },
  { k: "ra", lado: "O", nome: "Q3–Q4", roi: 0.235, n: 225, m: [0.22, 0.26], c: Q34 },
  { k: "ra", lado: "O", nome: "falta ≤ 2,5 para a linha", roi: 0.23, n: 227, m: [0.25, 0.22], c: (s) => s.L - s.feito <= 2.5 },
  { k: "ra", lado: "O", nome: "titular no banco", roi: 0.22, n: 242, m: [0.27, 0.18], c: TB },
  { k: "ra", lado: "O", nome: "EV ≥ 6%", roi: 0.185, n: 395, m: [0.19, 0.18], c: () => true },
];
export const ROI_FORTE = 0.27;
// regra só vale depois de ficar acesa FIRME_S segundos seguidos na mesma linha e no mesmo lado (ao vivo; no simulador o
// quadro é parado e vale na hora). Na reprodução, 60% dos gatilhos duravam ≤ 30 s e eram os que perdiam.
export const FIRME_S = 30;
const ACESA = new Map(); // chave (jogador|estatística|casa) → {L, lado, t0, ult}
function firmeza(chave, L, lado, agora) {
  const x = ACESA.get(chave);
  // redesenho a cada 10 s: mais de 16 s sem a regra acesa (aba parada, linha velha, lance recente) recomeça a contagem
  if (!x || x.L !== L || x.lado !== lado || agora - x.ult > 16000) { ACESA.set(chave, { L, lado, t0: agora, ult: agora }); return 0; }
  x.ult = agora;
  return (agora - x.t0) / 1000;
}
// calibração dele agora (o mesmo ±X pp do site: situação + minuto, situação, jogo todo; sem este jogo) → {cal, calForte}
export function calRegra(aid, k, gid, quadra, mg, t) {
  const c = calJog(aid, k, gid, { q: quadra ? 1 : 0, p: sitPlacar(mg), t });
  if (!c || c.over == null) return { cal: null, calForte: false };
  const dif = c.over - c.esp;
  return { cal: dif, calForte: Math.abs(dif) >= 2 * c.ep && Math.abs(dif) >= 0.02 };
}
// alerta (30/11, estrategias_calibracao.py): Over com a calibração dele ≤ −10 pp (a nossa justa costuma ficar ALTA para ele)
// rendeu ~0 em rebotes (+0,3%), +8% em assistências e −1% em PRA, contra +20% a +46% nas outras faixas → sem destaque dourado
const AVISO_CAL = { reb: "+0,3%", ast: "+8%", pra: "−1%" };
// ritmo como no teste: feito ÷ (linha pré-jogo × minutos jogados ÷ previstos), só com 6+ min jogados
export const ritmoRegra = (feito, pre, jog, me) => (jog >= 6 && me > 0 && pre > 0 ? feito / ((pre * jog) / me) : null);
// RITMO × ESPAÇO NA ROTAÇÃO (04/12/2026, tese do usuário: "o ritmo dá minutos a mais a quem tem espaço na rotação — o
// reserva que joga 15 acerta três de 3 e joga 18; o titular que o técnico já usa no máximo joga isso bem ou mal").
// nba_pbp/ritmo_espaco.py: quente × frio = titular < 32 min +2 a +3 min além do normal contra +1; reservas ~+1 a +1,6;
// titular 32+ ≈ 0. ritmo_fd.py (reprodução em tempo real contra a FD, odd 30 s depois, acesa 30 s): Over EV ≥ 6% com
// ritmo ≥ 1 e ESPAÇO (não é titular com 32+ min previstos) × ritmo < 1; 06–30/11 (180 jogos, os das regras = otimista) e
// jogos novos 30/11–03/12 (29). No teto (titular 32+) o ritmo ≥ 1 deu +12% e depois −22%: fora. Sem Jev: conta simples.
const ESP_N = {
  pts: { roi: 0.227, n: 337, m: [0.17, 0.28], frio: 0.002, nv: [0.037, -0.076] },
  reb: { roi: 0.122, n: 351, m: [0.16, 0.08], frio: 0.029, nv: [0.139, 0.136] },
  ast: { roi: 0.137, n: 235, m: [0.07, 0.20], frio: 0.083, nv: [0.30, 0.24], fraco: true },
};
// s = {k, evO, evU, ritmo, tit, me, pega} → {k, ritmo} ou null
export function espacoFD(s) {
  if (!s || !ESP_N[s.k] || s.pega === false || !(s.evO >= 0.06) || (s.evU ?? -9) > s.evO) return null;
  if (!(s.ritmo >= 1) || (s.tit && s.me >= 32)) return null;
  return { k: s.k, ritmo: s.ritmo, tit: !!s.tit, me: s.me };
}
export function espacoBadge(es) {
  if (!es) return "";
  const n = ESP_N[es.k], p = (v) => `${v >= 0 ? "+" : "−"}${Math.round(Math.abs(100 * v))}%`;
  const tip = `Ritmo ${num(es.ritmo, 2)} (≥ 1) e espaço na rotação: ${es.tit ? `titular com ${num(es.me, 0)} min previstos (abaixo de 32)` : "reserva"}. Quem está quente e ainda não joga no teto costuma ganhar minutos além do normal (titular < 32 min: +2 a +3 min contra +1 do frio; reserva: ~+1 a +1,6); titular com 32+ min já joga o máximo, bem ou mal.`
    + `\n\nOver com EV ≥ 6% assim (reprodução em tempo real contra a FD, odd 30 s depois): ${p(n.roi)} em ${n.n} apostas (até 17/11 ${p(n.m[0])}, depois ${p(n.m[1])}) contra ${p(n.frio)} com ritmo < 1; jogos novos 30/11–03/12: ${p(n.nv[0])} × ${p(n.nv[1])}.`
    + (n.fraco ? "\nIndicador FRACO em assistências: o intervalo de confiança cruza o zero." : "")
    + "\n\nJogos em que a tese foi testada (06–30/11) = otimista; os 29 jogos novos ainda são poucos. Conta simples, sem Jev.";
  return `<div class="rit-esp${n.fraco ? " fraco" : ""}" title="${esc(tip)}">⤴ ritmo ${num(es.ritmo, 1)} · espaço${n.fraco ? " (fraco)" : ""}</div>`;
}
// regras que valem para uma linha: s = {k, evO, evU, O, U, t, quadra, tit, feito, L, ritmo, rpts, me, pega, casa}
// s.chave (jogador|estatística|casa) e s.vivo (false no simulador) ligam a espera de FIRME_S s
export function regrasFD(s) {
  if (!s || (s.casa && s.casa !== "fd")) return null; // validadas com a FanDuel (com a DK de reserva, fica sem)
  const lado = (s.evO ?? -9) >= (s.evU ?? -9) ? "O" : "U";
  const ev = lado === "O" ? s.evO : s.evU;
  const apaga = () => { if (s.chave) ACESA.delete(s.chave); return null; };
  if (!(ev >= 0.06) || !(s.t > 0 && s.t < 2880)) return apaga();
  const st = { ...s, lado, ev, odd: lado === "O" ? s.O : s.U };
  const lista = REGRAS_FD.filter((g) => g.k === s.k && g.lado === lado && g.c(st)).sort((a, b) => b.roi - a.roi);
  const aviso = lado === "O" && AVISO_CAL[s.k] && s.cal != null && s.cal <= -0.10 ? s.cal : null;
  if (!lista.length || s.pega === false) apaga();
  if (!lista.length && aviso == null) return null;
  // espera: ao vivo a regra só "pega" depois de FIRME_S s acesa na mesma linha (no simulador vale na hora)
  const seg = lista.length && s.pega !== false && s.vivo !== false && s.chave ? firmeza(s.chave, s.L, lado, s.agora ?? Date.now()) : null;
  const firmando = seg != null && seg < FIRME_S ? Math.floor(seg) : null;
  return { lado, ev, lista, melhor: lista[0] || null, aviso, k: s.k, pega: s.pega !== false && firmando == null, firmando,
    forte: aviso == null && lista.some((g) => g.roi > ROI_FORTE || g.fogo) };
}
// 26,9% aparece com a casa decimal (o corte do destaque especial é "acima de 27%")
const pctR = (v) => { const p = Math.abs(100 * v), um = Math.abs(p - 100 * ROI_FORTE) < 0.5; return `${v >= 0 ? "+" : "−"}${um ? p.toFixed(1).replace(".", ",") : Math.round(p)}%`; };
export function regrasTxt(rg, ondeCasa = "FD") {
  const l = rg.lado === "O" ? "Over" : "Under";
  const av = rg.aviso != null ? `⚠ Calibração dele ${Math.round(100 * rg.aviso)} pp (a nossa justa costuma ficar ALTA para ele): no teste, Over com EV ≥ 6% nesses casos rendeu ${AVISO_CAL[rg.k]}, contra +20% a +46% nas outras faixas — sem destaque especial.` : "";
  if (!rg.lista.length) return av + "\nHistórico, não garantia.";
  return (av ? av + "\n\n" : "") + `Regra${rg.lista.length > 1 ? "s" : ""} contra a FD (reprodução em tempo real com o código do site, 180 jogos de 06–30/11; odd da FD 30 s depois, EV ≥ 6% no lado, regra acesa ${FIRME_S} s na mesma linha antes de apostar; são os jogos em que as regras foram achadas, ainda otimista):\n`
    + rg.lista.map((g) => `• ${l} · ${g.nome}: ROI ${pctR(g.roi)} em ${g.n} apostas (até 17/11 ${pctR(g.m[0])}, depois ${pctR(g.m[1])})`).join("\n")
    + (rg.lista.length > 1 ? `\nAs regras se SOBREPÕEM: boa parte das apostas cumpre mais de uma ao mesmo tempo — os ROIs NÃO se somam; vale o da mais forte (${pctR(rg.melhor.roi)}).` : "")
    + (rg.forte ? (rg.lista.some((g) => g.roi > ROI_FORTE) ? "\nROI acima de 27%: destaque especial." : "\nCalibração concordando: destaque especial (selo de fogo).") : "")
    + (ondeCasa !== "FD" ? `\nAqui com a odd da ${ondeCasa}; o teste foi com a odd da FD.` : "")
    + (rg.firmando != null ? `\nAcesa há ${rg.firmando} s: espere completar ${FIRME_S} s na mesma linha (os gatilhos que acendem e somem em menos de ${FIRME_S} s perderam na reprodução).`
      : !rg.pega ? "\nAgora a linha não pega (lance dele há ≤ 30 s ou a casa ainda não mexeu depois do lance): espere." : "")
    + "\nHistórico, não garantia: confira rotação e notícia.";
}
export function regraBadge(rg, ondeCasa = "FD") {
  if (!rg) return "";
  const av = rg.aviso != null ? `<div class="pc-rg aviso" title="${esc(regrasTxt(rg, ondeCasa))}"><span>⚠ cal ${Math.round(100 * rg.aviso)}pp</span></div>` : "";
  if (!rg.lista.length) return av;
  const extra = rg.lista.length - 1;
  const rot = rg.firmando != null ? `firmando ${rg.firmando}/${FIRME_S} s` : `regra${extra ? ` · +${extra} sobreposta${extra > 1 ? "s" : ""}` : ""}`;
  return av + `<div class="pc-rg${rg.forte && rg.pega ? " forte" : ""}${rg.pega ? "" : " espera"}" title="${esc(regrasTxt(rg, ondeCasa))}"><span>${!rg.pega ? "⏳" : rg.forte ? "🔥" : "📐"} ${pctR(rg.melhor.roi)}</span> <small>${rot}</small></div>`;
}
// linha do mercado embaixo da justa: FD (senão DK) com as duas odds e o EV real; seta quando a nossa justa passa da linha deles
// 01/12/2026: linha que o site não usa agora (velha, lance há ≤ 30 s, parada/suspensa) — no lugar dela, só ⏸
export function esperaTxt(w) {
  const c = CASAS_MERCADO[w.casa] || "casa";
  return w.motivo === "velha" ? `A ${c} ainda não mexeu a linha (${num(w.L)}) depois do último lance dele: é a linha de antes do lance. Sem EV até ela atualizar.`
    : w.motivo === "lance" ? `Lance dele há ${w.ue} s: a casa segura a aposta e a linha ainda vai mexer. Sem EV nos primeiros 30 s.`
      : w.motivo === "suspensa" ? `A ${c} suspendeu esta linha. Sem EV até ela voltar.`
        : `A ${c} não muda esta linha há ${w.idade} s (ao vivo ela mexe a cada ~9 s): provavelmente suspensa. Sem EV até voltar a mexer.`;
}
const esperaCel = (w) => `<div class="pc-mk espera" title="${esc(esperaTxt(w))}">⏸ ${CASAS_MERCADO[w.casa] || ""} ${w.motivo === "velha" || w.motivo === "lance" ? "atualizando" : "suspensa"}</div>`;
function mkCel(aid, k, justa, e = null, rc = null) {
  const pj = PAINEL.mkOn ? PAINEL.mkJ?.j?.[aid] : null;
  if (PAINEL.mkOn && e?.mkEspera && !e.mk) return esperaCel(e.mkEspera);
  const f = PAINEL.mkOn ? evFD(e) : null;
  if (f) {
    const m = e.mk, cor = f.lado === "O" ? "var(--good)" : "var(--bad)";
    const sn = (v) => `${v >= 0 ? "+" : "−"}${Math.round(Math.abs(100 * v))}%`;
    const tit = `${CASAS_MERCADO[m.casa]} ${num(m.L)}: Over ${num(m.O, 2)} · Under ${num(m.U, 2)}. EV real (justa mista ${num(e.justa)} contra a odd da ${CASAS_MERCADO[m.casa]}): Over ${sn(m.evO)} · Under ${sn(m.evU)}.`
      + (!f.pega ? (m.velha ? " Linha velha: a casa não mudou o preço depois do último lance dele — não pega." : ` Lance dele há ${m.ue} s — a casa segura a aposta; espere.`) : "")
      + (f.lado === "U" && f.nivel ? " Under: no teste contra a FD o EV do Under não se confirmou (≈ 0); o Over sim." : "")
      + (f.ev >= 0.30 ? " EV muito alto: confira rotação e notícia." : "");
    const evTxt = `${f.lado === "O" ? "Over" : "Under"} ${sn(f.ev)}`;
    // 30/11 (usuário: o PRA saía da tela): linha e odds quebram em pedaços, para a célula não alargar a tabela
    return `<div class="pc-mk" title="${esc(tit)}"><span>${CASAS_MERCADO[m.casa]} ${num(m.L)}</span> <small><span>O ${num(m.O, 2)}</span> <span>U ${num(m.U, 2)}</span></small></div>`
      + (f.nivel ? `<div class="pc-ev n${f.nivel}${f.lado === "U" ? " nv" : ""}" style="--evc:${cor}" title="${esc(tit)}"><span>${f.nivel === 3 ? "★ " : ""}${evTxt}</span>${f.ev >= 0.30 ? " ⚠" : ""}</div>`
        : !f.pega && f.ev >= 0.10 ? `<div class="pc-ev espera" title="${esc(tit)}">⏳ ${evTxt}</div>` : "")
      + regraBadge(m.rg)
      + (f.pega ? espacoBadge(m.esp) : "")
      // 04/12: momento da rotação para o lado do sinal (só com sinal na célula: EV ≥ 10% ou regra no mesmo lado)
      + (rc && f.pega && (f.nivel || (m.rg?.lista?.length && m.rg.lado === f.lado)) ? rotLado(rc, f.lado, k, rc.tit) : "");
  }
  if (!pj) return "";
  const ls = Object.keys(CASAS_MERCADO).map((c) => [c, semMargemLinha(pj[c]?.[k])]).filter(([, s]) => s);
  if (!ls.length) return "";
  const [c, s] = ls[0];
  const tit = ls.map(([cc, ss]) => `${CASAS_MERCADO[cc]}: ${num(ss.L)} · Over ${Math.round(100 * ss.p)}% sem margem${ss.susp ? " (suspenso)" : ""}${ss.t ? ` · mudou às ${new Date(ss.t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}`).join(" | ");
  const d = justa == null ? 0 : justa - s.L;
  const cor = Math.abs(d) < 0.5 ? "var(--ink-3)" : d > 0 ? COR_O : COR_U;
  return `<div class="pc-mk" title="${esc(tit)}. Seta: a nossa justa acima (azul) ou abaixo (laranja) da linha deles."><span style="color:${cor}">${Math.abs(d) < 0.5 ? "" : d > 0 ? "▲" : "▼"}</span>${CASAS_MERCADO[c]} ${num(s.L)} <small>${Math.round(100 * s.p)}%${s.susp ? " ⏸" : ""}</small></div>`;
}

function quandoTxt(st) {
  const e = st?.type?.state;
  if (e === "pre") return "antes do jogo";
  if (e === "post") return "encerrado";
  if (/HALFTIME/.test(st?.type?.name || "")) return "intervalo";
  const rel = relogio(st);
  const q = rel.p > 4 ? `Pr${rel.p - 4}` : `Q${rel.p}`;
  const s = Math.round(rel.p > 4 ? 300 - rel.resta : rel.t - (rel.p - 1) * 720); // minutos decorridos no quarto
  return /END_PERIOD/.test(st?.type?.name || "") ? `fim do ${q}` : `${q} aos ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Calibração do JOGADOR ao lado da justa (24/11/2026, pedido do usuário: "só a do jogador, não a do time nem a da liga";
// primeiro no Simulador, no mesmo dia também no Painel):
// o nível "jog" da coluna Calibração da Casa × Painel (Over contra a justa, real × esperado pelo modelo, o jogo todo, nesta
// temporada; data/padroes/calibracao/jogadores.json, scripts/calibracao_dados.mjs), com a temporada inteira MENOS o
// jogo do quadro (24/11, usuário: "pode usar a temporada inteira, só não usa o próprio jogo"). Mínimo 4 jogos, como lá.
// semJogo = id do jogo que fica fora (o do quadro; ao vivo o jogo ainda não está na tabela, que é refeita às 13 h)
// sit (29/11/2026, usuário: "com base no momento atual da partida" e "separado pelo minuto"): {q: em quadra 0/1, p: placar
// do time 0 ≤6, 1 7–14, 2 15+, t: segundos de jogo}. Três níveis, do mais específico para o mais geral, cada um com 4+ jogos:
// (1) a situação de agora perto deste minuto (±2 min), (2) a situação em qualquer minuto, (3) o jogo todo. jogadores.json leva
// por jogo, para cada estatística, cada momento da grade codificado: (situação × 2 + Over) × 101 + esperado em %.
export const sitPlacar = (mg) => { const a = Math.abs(mg ?? 0); return a <= 6 ? 0 : a < 15 ? 1 : 2; };
const fecharCal = (N, O, P, gs) => {
  const dif = (O - P) / N;
  let s2 = 0;
  for (const [n, z] of gs) s2 += (z - n * dif) ** 2;
  return { n: gs.length, over: O / N, esp: P / N, ep: Math.sqrt(s2) / N };
};
export function calJog(aid, k, semJogo, sit = null) {
  const ki = PAINEL.cj?.ks?.indexOf(k) ?? -1, L = PAINEL.cj?.j?.[aid];
  if (ki < 0 || !L) return null;
  const id = String(semJogo ?? ""), c0 = 2 + 3 * ki, nc = 2 + 3 * PAINEL.cj.ks.length, grade = PAINEL.cj.grade || [];
  const somar = (ok) => {
    let N = 0, O = 0, P = 0;
    const gs = [];
    for (const r of L) {
      const a = r[0] === id ? null : r[nc]?.[k];
      if (!a) continue;
      let n = 0, o = 0, pe = 0;
      a.forEach((c, m) => {
        if (c < 0 || !ok(Math.floor(c / 202), m)) return;
        n++; o += Math.floor(c / 101) % 2; pe += (c % 101) / 100;
      });
      if (n) { N += n; O += o; P += pe; gs.push([n, o - pe]); }
    }
    return gs.length >= 4 ? fecharCal(N, O, P, gs) : null;
  };
  if (sit) {
    const s0 = sit.q * 3 + sit.p;
    if (sit.t != null && grade.length) {
      const r1 = somar((s, m) => s === s0 && Math.abs(grade[m] - sit.t) <= 120);
      if (r1) return { ...r1, sit, nivel: 1 };
    }
    const r2 = somar((s) => s === s0);
    if (r2) return { ...r2, sit, nivel: 2 };
  }
  let N = 0, O = 0, P = 0;
  const gs = [];
  for (const r of L) {
    if (r[0] === id || !r[c0]) continue;
    const n = r[c0], o = r[c0 + 1], pe = r[c0 + 2] / 100;
    N += n; O += o; P += pe; gs.push([n, o - pe]);
  }
  if (gs.length < 4) return { n: gs.length };
  return { ...fecharCal(N, O, P, gs), sit, nivel: 3 };
}
// rótulo do nível usado (título do +X pp e coluna da Casa × Painel)
export function calJogOnde(c) {
  const sTxt = (x) => `${x.q ? "em quadra" : "no banco"}, placar do time ${["até 6", "de 7 a 14", "15 ou mais"][x.p]}`;
  const minTxt = (x) => `perto do min ${String(Math.round((x.t / 60) * 2) / 2).replace(".", ",")} (±2)`;
  if (!c?.sit) return "jogo todo";
  if (c.nivel === 1) return `${sTxt(c.sit)}, ${minTxt(c.sit)}`;
  if (c.nivel === 2) return `${sTxt(c.sit)}, qualquer minuto${c.sit.t != null ? ` (menos de 4 jogos ${minTxt(c.sit)})` : ""}`;
  return `jogo todo (menos de 4 jogos ${sTxt(c.sit)})`;
}
// "+5pp" discreto (verde = Over ganhou mais que o esperado, a justa dele fica baixa; vermelho = alta; apagado = acaso)
export function calJogHtml(aid, k, semJogo, sit = null) {
  const c = calJog(aid, k, semJogo, sit);
  if (!c || c.over == null) return "";
  const dif = 100 * (c.over - c.esp), forte = Math.abs(c.over - c.esp) >= 2 * c.ep && Math.abs(dif) >= 2;
  const txt = Math.round(Math.abs(dif)) === 0 ? "0" : `${dif > 0 ? "+" : "−"}${Math.abs(dif).toFixed(0)}`;
  const onde = `, ${calJogOnde(c)}`;
  const tip = `Calibração dele em ${ESTATS.find((e) => e[0] === k)?.[1] ?? k} (${c.n} jogos desta temporada, sem este${onde}): Over contra a nossa justa ${Math.round(100 * c.over)}% × ${Math.round(100 * c.esp)}% esperado = ${txt} pp. + = a justa dele costuma ficar baixa; − = alta.${forte ? "" : " Apagado = dentro do acaso (2 erros-padrão)."}`;
  const cls = txt === "0" ? "muted" : dif > 0 ? "cal-over" : "cal-under";
  return `<span class="sim-cal ${cls}${forte ? "" : " cv-cal-fraco"}" title="${esc(tip)}">${txt}pp</span>`;
}

// célula de uma estatística: feito grande, deveria pequeno, barra do ritmo e a linha justa × pré-jogo
// número da justa; mista (com a FD/DK) = sublinhado pontilhado e a conta no título
export function justaB(e) {
  if (!e?.mk) return `<b>${num(e?.justa)}</b>`;
  const m = e.mk;
  const t = `Linha justa mista: nossa ${num(e.nossa)} com a ${CASAS_MERCADO[m.casa]} ${num(m.L)} (Over ${Math.round(100 * m.pc)}% sem margem). Na linha ${num(m.L)}: nossa ${Math.round(100 * m.pn)}%, ${CASAS_MERCADO[m.casa]} ${Math.round(100 * m.pc)}% → mista ${Math.round(100 * m.p)}% (peso da nossa ${num(Math.max(0, m.w), 2)}).`;
  return `<b class="pc-mista" title="${esc(t)}">${num(e.justa)}</b>`;
}
function celula(e, ins, aid, k, sit = null, rc = null) {
  const alvo = `data-aid="${aid}" data-k="${k}" title="clique para registrar uma entrada"`;
  if (e.deveria == null) return `<td class="pc" ${alvo}><b class="pc-feito">${e.feito}</b></td>`;
  const insH = ins ? `<div class="pc-ins" style="color:${ins.z > 0 ? COR_O : COR_U}" title="${esc(insTxt(ins))}">${ins.z > 0 ? "↑" : "↓"} ${ins.u > 0 ? "+" : "−"}${num(Math.abs(ins.u))}${Math.abs(ins.z) >= 0.15 ? " ●" : ""}</div>` : "";
  const r = e.deveria >= 0.5 ? e.feito / e.deveria : null; // começo: pouca base, sem cor
  const cor = r == null ? "var(--ink-3)" : r >= 1.15 ? COR_O : r <= 0.85 ? COR_U : "var(--ink-3)";
  const forte = r != null && (r >= 1.4 || r <= 0.6);
  const larg = Math.min(100, Math.round(((r ?? 0) / 2) * 100));
  const d = e.justa - e.pre;
  const seta = Math.abs(d) < Math.max(0.5, 0.04 * e.pre) ? "" : d > 0 ? `<span style="color:${COR_O}">▲</span>` : `<span style="color:${COR_U}">▼</span>`;
  const evf = PAINEL.mkOn ? evFD(e) : null;
  const rgc = PAINEL.mkOn ? e?.mk?.rg : null; // regra refinada (30/11): ROI > 27% ou calibração concordando = destaque especial (faixa dourada)
  const evCls = (evf?.nivel ? ` ev${evf.nivel}${evf.lado === "U" ? " evu" : ""}` : "") + (rgc?.pega && rgc.lista.length ? ` rg${rgc.forte ? " rg-forte" : ""}` : "");
  return `<td class="pc${forte ? " forte" : ""}${evCls}" style="--cor:${cor}${evf?.nivel ? `;--evc:${evf.lado === "O" ? "var(--good)" : "var(--bad)"}` : ""}" ${alvo}>
    <div class="pc-top"><b class="pc-feito" style="color:${r == null ? "var(--ink)" : cor}">${e.feito}</b><span class="pc-dev">/ ${num(e.deveria)}</span></div>
    <div class="pbar" title="feito ÷ deveria: ${r == null ? "–" : num(r, 2)}"><i style="width:${larg}%;background:${cor}"></i><em></em></div>
    <div class="pc-fim">${seta}${justaB(e)}${calJogHtml(aid, k, PAINEL.gid, sit)} <small title="${e.fonte === "DK" ? "linha da DraftKings antes do jogo" : e.fonte === "ritmo" ? "sem linha: produção por minuto dele nos últimos 15 jogos × minutos previstos (com 20+ min, média com o Edgely)" : "sem linha: projeção do Edgely"}">${e.fonte === "DK" ? "pré" : "proj"} ${num(e.pre)}</small></div>${mkCel(aid, k, e.justa, e, rc)}${insH}</td>`;
}

// minutos de um quarto: real / esperado antes do jogo; quarto encerrado com 2+ min de diferença ganha cor; o atual tem borda
function celQuarto(real, esp, q, rel) {
  const atual = q === rel.p && !rel.fim;
  const futuro = !rel.fim && (rel.p === 0 || q > rel.p);
  if (futuro) return `<td class="pq0"><span class="muted">${num(esp)}</span></td>`;
  const d = (real ?? 0) - (esp ?? 0);
  const cor = atual || esp == null ? "var(--ink)" : d >= 2 ? COR_O : d <= -2 ? COR_U : "var(--ink)";
  return `<td class="pq0${atual ? " atual" : ""}"><b style="color:${cor}">${num(real)}</b><small>/ ${num(esp)}</small></td>`;
}

// chips ao lado do nome (rotação, marcador, double-double, hierarquia): o mesmo no quadro do Painel e na aba Celular
// linha da casa agora para os chips de achados (10/12): a da mistura, a que espera (velha/lance/parada: é justamente
// logo depois do lance dele que a linha estica) ou a crua do Simulador / do mercado ao vivo
function linhaAch(j, x, k) {
  const e = x?.est?.[k];
  if (e?.mk?.L != null) return e.mk.L;
  if (e?.mkEspera?.L != null) return e.mkEspera.L;
  if (PAINEL.mkSim) { const v = (PAINEL.mkSim[j.aid] ?? PAINEL.mkSim[String(j.aid)])?.[k]; return v?.[1] ?? null; }
  const f = PAINEL.mkJ?.j?.[j.aid] ?? PAINEL.mkJ?.j?.[String(j.aid)];
  for (const casa of ["fd", "dk"]) { const sl = semMargemLinha(f?.[casa]?.[k]); if (sl?.L != null) return sl.L; }
  return null;
}
export function chipsJogador({ j, b, x, quadra, mq, rot, rinfo, rv, mg, ch, hv, tm }, rel) {
  return `${rv && !rel.fim ? rotBarra(rv, j.nome) : rotacaoChip(rot)}${matchupChip(j, x, rel, mg, { ch, tit: !!b?.starter || minEspDe(j) >= 28 })}${cacaChip(j, b, rel, null, { quadra, mg, rinfo, jog: mq ? mq.reduce((a, v) => a + v, 0) : null })}${hierChip(hv)}${achadosChips(j, { rel, quadra, b, x, mg, sim: PAINEL.parada === "quadro congelado", linha: (k) => linhaAch(j, x, k), rv, tm, gid: PAINEL.gid })}`;
}

function tabelaTime(sigla, linhas, semBase, rel) {
  const pr = rel.p > 4;
  const corpo = linhas.map((p) => {
    const { j, b, x, quadra, mq, ins, cmin, mg } = p;
    const rc = rel.fim ? null : rotCtx(p.rinfo, p.rot);
    if (rc) rc.tit = !!b?.starter;
    const sit = quadra == null || rel.fim ? null : { q: quadra ? 1 : 0, p: sitPlacar(mg), t: rel.t }; // calibração dele no momento atual
    const notaMin = cmin ? `<small style="color:${COR_O}" title="${esc(`quente em pontos (${cmin.faixa}) com o time ${cmin.est}: o técnico costuma deixar em quadra; ${b?.starter ? "titular" : "reserva"} nessa situação joga em média ${num(cmin.min)} min a mais que os companheiros (mesmo sinal em 3 testes)`)}">+${num(cmin.min)} min (quente, time ${cmin.est})</small>` : "";
    const pf = b?.pf ?? 0;
    const pfCor = pf >= 5 ? "var(--bad)" : pf >= 4 ? "var(--warn)" : "var(--ink-3)";
    const md = b ? b.min - x.minAgora : 0;
    const minCor = !b || x.minAgora < 3 ? "var(--ink)" : md >= 3 ? COR_O : md <= -3 ? COR_U : "var(--ink)";
    const dot = quadra == null ? "" : `<span class="dot${quadra ? " on" : ""}" title="${quadra ? "em quadra" : "no banco"}"></span>`;
    const cm = confMin(j, rel);
    const trc = `${cm?.n === 2 ? "min-incerto" : ""}${rel.fim ? "" : rotClasse(p.rv)}`.trim();
    return `<tr${trc ? ` class="${trc}"` : ""}><td class="pj"><span class="pj-nome">${dot}<b>${esc(j.nome)}</b>${seloMin(j, rel)}${PAINEL.alrModo && !rel.fim ? botaoAlerta(PAINEL.alrModo, PAINEL.gid, j) : ""}</span><span class="pj-sub"><small style="color:${pfCor}">${b ? `${pf} falta${pf === 1 ? "" : "s"}` : "não entrou"}</small>${chipsJogador(p, rel)}</span>${mupHtml(j)}</td>
      <td class="pmin"><b style="color:${minCor}">${b ? b.min : 0}</b><small>de ~${num(x.minAgora, 0)} · fim ~${num((b?.min || 0) + x.minResto, 0)}${cm && !rel.fim ? ` ± ${num(cm.sdResto, 0)}` : ""}</small>${notaMin}</td>
      ${[1, 2, 3, 4].map((q) => celQuarto(mq?.[q - 1], x.espQ[q - 1], q, rel)).join("")}${pr ? `<td class="pq0"><b>${num((mq || []).slice(4).reduce((a, c) => a + c, 0))}</b></td>` : ""}
      ${ESTATS.map(([k]) => celula(x.est[k], ins?.[k], j.aid, k, sit, rc)).join("")}</tr>`;
  }).join("");
  const extra = semBase.length ? `<p class="hint" style="margin:6px 0 0">Sem projeção na análise do dia: ${semBase.map((b) => `${esc(b.nome)} ${b.min} min, ${b.pts} pts, ${b.reb} reb, ${b.ast} ast`).join(" · ")}</p>` : "";
  return `<h3 class="ptime">${esc(sigla)}</h3><div class="tbl-wrap"><table class="painel"><thead><tr><th>Jogador</th><th>Min</th><th>Q1</th><th>Q2</th><th>Q3</th><th>Q4</th>${pr ? "<th>Pr</th>" : ""}${ESTATS.map(([, n]) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${corpo}</tbody></table></div>${extra}`;
}

// ---------- quadro de blowout e clutch (12/11/2026, usuário: "informações cruciais, claras e destacadas"; substitui a aba
// Blowout e clutch): cenário provável do jogo em destaque, medidores por time (blowout a favor/contra, clutch apertado,
// com o fator do técnico), a política do técnico (cenarios.json) e quem perde/ganha minutos no blowout e quem assume
// ou some no clutch. Blowout alto ≥ 40%, clutch alto ≥ 50% (mesmos níveis dos insights).
const nomeCurto = (n) => esc(String(n).split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).slice(-1)[0] || n);
function polChip(p) {
  if (!p) return "";
  const v = p.vs_liga;
  const [t, c] = v < 0.85 ? ["tira cedo", "var(--sig-u)"] : v > 1.15 ? ["mantém", "var(--sig-o)"] : ["padrão", "var(--ink-3)"];
  return `<span class="chip" title="${num(p.min)} min no Q4 dos titulares × ${num(p.normal)} em jogo normal (${p.n} jogos); ${num(v, 2)} × a liga" style="color:${c};border:1px solid ${c};background:transparent">${t}</span>`;
}
function medidor(rot, v, cor, extra = "") {
  return `<div class="bc-linha"><span class="bc-rot">${rot}</span><span class="bc-barra"><span style="width:${Math.min(100, v)}%;background:${cor}"></span></span><b class="bc-val" style="color:${cor}">${v}%</b>${extra ? `<small>${extra}</small>` : ""}</div>`;
}
// cenário provável (blowout ≥ 40% / fim apertado ≥ 50% / em aberto) com o fator do técnico: o quadro do Painel e a aba Celular
const fatTec = (t) => PAINEL.cm?.times?.[t] || { fator: 1, fator_clutch: 1 };
const limPct = (v) => Math.min(95, Math.round(v));
export function cenarioJogo(g, chance, fat = fatTec, lim = limPct) {
  const times = [g.fora, g.casa].filter((t) => chance[t]);
  if (!times.length) return null;
  const v = Object.fromEntries(times.map((t) => { const c = chance[t], f = fat(t); return [t, { mais: lim(c.bmais * f.fator), menos: lim(c.bmenos * f.fator), mais5: lim(c.b5mais * f.fator), menos5: lim(c.b5menos * f.fator), clutch: lim(c.clutch * f.fator_clutch), f }]; }));
  const lider = times.reduce((a, b) => (v[b].mais > v[a].mais ? b : a));
  const bMax = v[lider].mais, cMed = Math.round(times.reduce((s, t) => s + v[t].clutch, 0) / times.length);
  const [cls, titulo, sub] = bMax >= 40 ? ["blow", `⚠ Blowout provável ${bMax}%`, `${esc(lider)} tirar os titulares ganhando (5+ min antes do fim ${v[lider].mais5}%): titulares perdem minutos no Q4, reservas ganham`]
    : cMed >= 50 ? ["clutch", `🔥 Fim apertado provável ${cMed}%`, "titulares até o fim: estrelas rendem mais, assistências caem"]
    : ["aberto", "Jogo em aberto", `blowout ${bMax}% · fim apertado ${cMed}%`];
  return { times, v, lider, bMax, cMed, cls, titulo, sub };
}
function blowoutClutchHtml(g, chance, fat, lim, rel) {
  const C = cenarioJogo(g, chance, fat, lim);
  if (!C) return "";
  const { times, v, cls, titulo, sub } = C;
  const papel = (t) => (g.handicap == null || g.handicap === 0 ? "" : (t === g.casa) === (g.handicap < 0) ? `fav. ${num(Math.abs(g.handicap))}` : "azarão");
  const mini = (rot, val, cor, tip) => `<span class="mini" title="${esc(tip)}"><small>${rot}</small><span class="mini-b"><i style="width:${Math.min(100, val)}%;background:${cor}"></i></span><b style="color:${val >= 40 ? cor : "var(--ink-2)"}">${val}%</b></span>`;
  const linhas = times.map((t) => {
    const x = v[t], T = PAINEL.pol?.times?.[t];
    const pg = T ? polChip(T.ganhando_atual || T.ganhando) : "", pp = T ? polChip(T.perdendo_atual || T.perdendo) : "";
    return `<div class="bc2-t"><b class="bc2-sig">${esc(t)}</b><small class="muted bc2-pap">${papel(t)}</small>${mini("blowout a favor", x.mais, "var(--warn)", `blowout a favor ${x.mais}% (titulares fora com 5+ min: ${x.mais5}%)`)}${mini("contra", x.menos, "var(--warn)", `blowout contra ${x.menos}% (5+ min: ${x.menos5}%)`)}${mini("apertado", x.clutch, "var(--accent)", `fim apertado ${x.clutch}% (titulares até o fim, placar até 6 a 2:00)`)}<small class="muted bc2-tec" title="fator do técnico sobre a liga e política com 16+ de diferença">téc. ×${num(x.f.fator, 2)}${pg ? ` · ganhando ${pg}` : ""}${pp ? ` · perdendo ${pp}` : ""}</small></div>`;
  }).join("");
  const quem = times.map((t) => {
    const T = PAINEL.pol?.times?.[t];
    if (!T) return "";
    const blow = `perdem min: ${(T.perdem || []).slice(0, 3).map((j) => `${nomeCurto(j.nome)} <small>${num(j.normal)}→${num(j.blowout)}</small>`).join(", ") || "–"} · ganham: ${(T.ganham || []).slice(0, 3).map((j) => `${nomeCurto(j.nome)} <small>${num(j.normal)}→${num(j.blowout)}</small>`).join(", ") || "–"}`;
    const assume = (T.clutch || []).filter((j) => j.uso >= 1.12 || j.pts >= 1.1).slice(0, 3), some = (T.clutch || []).filter((j) => j.uso <= 0.88).slice(0, 2);
    const clu = `assumem: ${assume.map((j) => `${nomeCurto(j.nome)} <small>uso ${Math.round(100 * j.parte_antes)}→${Math.round(100 * j.parte)}%</small>`).join(", ") || "–"}${some.length ? ` · somem: ${some.map((j) => nomeCurto(j.nome)).join(", ")}` : ""}`;
    return `<p class="bc-quem"><b>${esc(t)}</b> — <b>no blowout</b> ${blow} · <b>no fim apertado</b> ${clu}</p>`;
  }).join("");
  const quando = rel.p === 0 || rel.t < 60 ? "antes do jogo, pelo handicap do dia" : "agora, pelo placar e o tempo que falta";
  return `<div class="bc2 ${cls}"><div class="bc2-top"><b>${titulo}</b> <span>${sub}</span> <small class="muted">${quando}</small></div>${linhas}${quem ? `<details data-k="bc-quem"${aberto("bc-quem")}><summary class="muted">quem perde/ganha minutos no blowout e quem assume no fim apertado</summary>${quem}</details>` : ""}</div>`;
}

// blocos recolhíveis lembram se ficaram abertos (o Painel é redesenhado a cada 10 s)
let ABERTOS = null;
function aberto(k) {
  if (!ABERTOS) { try { ABERTOS = new Set(JSON.parse(localStorage.getItem("traderpoly.painel.abertos") || "[]")); } catch { ABERTOS = new Set(); } }
  return ABERTOS.has(k) ? " open" : "";
}
function ligarDetalhes(el) {
  aberto("");
  for (const d of el.querySelectorAll("details[data-k]")) d.addEventListener("toggle", () => {
    if (d.open) ABERTOS.add(d.dataset.k); else ABERTOS.delete(d.dataset.k);
    try { localStorage.setItem("traderpoly.painel.abertos", JSON.stringify([...ABERTOS])); } catch { /* sem armazenamento */ }
  });
}

// Bola rolando × parada (12/11/2026, pedido do usuário: vermelho = hora de conferir entradas, rotação e odds): parada =
// fim de quarto/intervalo, último lance tempo técnico/revisão/fim de período, ou relógio igual há 25+ s (entre as
// atualizações). Nos outros jogos (sem lance a lance) só o status e o relógio do placar da ESPN.
const RELOG = {};
function paradaDe(id, st, plays) {
  if (st?.type?.state !== "in") return null;
  const nome = st.type.name || "";
  if (/HALFTIME/.test(nome)) return "intervalo";
  if (/END_PERIOD/.test(nome)) return `fim do Q${st.period}`;
  const ult = plays?.length ? plays[plays.length - 1] : null;
  const tx = `${ult?.type?.text || ""} ${ult?.text || ""}`;
  if (ult && /review|challenge|replay/i.test(tx)) return "revisão/desafio";
  if (ult && /timeout/i.test(tx)) return "tempo técnico";
  if (ult && /end of|end period|end game/i.test(tx)) return `fim do Q${st.period}`;
  const k = `${st.period}|${st.displayClock}`, a = RELOG[id];
  if (!a || a.k !== k) { RELOG[id] = { k, em: Date.now() }; return null; }
  return Date.now() - a.em >= 25e3 ? "relógio parado" : null;
}

// A conta do jogo por jogador (justa, minutos, rotação, quadra/banco, cenário): a MESMA para o quadro do Painel, o
// Simulador e a aba Celular (28/11/2026) — as duas telas mostram sempre o mesmo número
// 30/11/2026 (pedido do usuário; nba_pbp/mistura_mercado.py, mercado.js justaMista): a linha justa passa a ser a MISTA com a
// FanDuel (senão a DK) ao vivo — no Painel, Celular, Casa × Painel e Simulador. Onde a FD acerta mais (regime estável, Q4,
// jogador no banco, ela bem acima de nós) ela pesa mais; logo depois de um lance dele ou com a linha velha (a casa não
// mudou o preço depois do lance) pesa a nossa. Fica só a nossa sem linha da casa, suspensa, já batida, fora do tempo
// normal ou fora do jogo. e.nossa guarda a nossa justa; e.mk o que entrou na mistura (casa, linha, chances, peso).
// fonte = linhas do jogador (mercado ao vivo, {fd, dk}) ou, no Simulador, {k: [casa 0 FD/1 DK, L, chance, velha, recente]}.
const MK_PRE = { pts: "points", reb: "rebounds", ast: "assists", tpm: "threes", pra: "pra" };
export function misturarEst(tab, x, j, b, rel, ag, mg, fonte, ult, agoraMs, sim = false) {
  if (!tab?.mistura_mercado || !fonte || !b || !ag || rel.p < 1 || rel.p > 4) return;
  for (const [k] of ESTATS) {
    const e = x.est[k];
    if (!e || e.justa == null) continue;
    let lm = null;
    if (sim) {
      const v = fonte[k];
      if (v && !(e.feito > v[1]) && !(v[8] != null && v[8] > PARADA_S)) lm = { casa: v[0] ? "dk" : "fd", L: v[1], pc: v[2], velha: !!v[3], recente: !!v[4], O: v[5] ?? null, U: v[6] ?? null, ue: v[7] ?? null, idade: v[8] ?? null };
      else if (v && v[8] != null && v[8] > PARADA_S) e.mkEspera = { casa: v[0] ? "dk" : "fd", L: v[1], motivo: "parada", idade: v[8] };
    } else {
      lm = linhaParaMistura(fonte, k, e.feito, ult?.[String(j.aid)]?.[k], agoraMs);
      if (!lm) { const pz = linhaParada(fonte, k, agoraMs); if (pz) e.mkEspera = { ...pz, motivo: pz.susp ? "suspensa" : "parada" }; }
    }
    if (!lm) continue;
    // 01/12/2026 (usuário, rodada de 30/11: "ele pega um rebote, a ESPN registra e a linha da FD continua a mesma — usar
    // ela agora é absurdo, retira a linha e espera atualizarem"): linha de antes do último lance dele (velha) ou lance há
    // ≤ 30 s (a casa segura a aposta) fica FORA — sem mistura, sem EV, sem regra; a célula mostra ⏸ até a casa atualizar
    // (antes aparecia ⏳ com o EV; na reprodução de 30/11 60% dos gatilhos duravam ≤ 30 s)
    if (lm.velha || (lm.ue != null && lm.ue <= 30)) { e.mkEspera = { casa: lm.casa, L: lm.L, motivo: lm.velha ? "velha" : "lance", ue: lm.ue }; continue; }
    const ctx = { quadra: !!ag.quadra, tit: !!b.starter, mg, pre: j.linhas?.[MK_PRE[k]] ?? null };
    const r = justaMista(tab, j.aid, rel.t, k, e, ctx, lm);
    if (!r) continue;
    // EV REAL (30/11, pedido do usuário): a chance pela justa mista contra a odd da própria casa (com margem), nos dois lados
    if (lm.O > 1 && lm.U > 1) {
      const c = chanceLinha(tab, j.aid, rel.t, [[k, Math.max(r.justa - e.feito, 0)]], e.feito, lm.L, ctx);
      Object.assign(r, { O: lm.O, U: lm.U, evO: c.over * lm.O + c.push - 1, evU: c.under * lm.U + c.push - 1 });
    }
    Object.assign(r, { velha: lm.velha, ue: lm.ue });
    // regras refinadas (30/11): a situação dele agora, com as mesmas definições do teste
    if (r.evO != null) {
      const me = x.minEsp || minEspDe(j), jog = ag.jogou ?? b.min ?? 0;
      const ritmo = ritmoRegra(e.feito, j.linhas?.[MK_PRE[k]]?.l, jog, me), pega = !lm.velha && !(lm.ue != null && lm.ue <= 30);
      r.rg = regrasFD({ k, evO: r.evO, evU: r.evU, O: lm.O, U: lm.U, t: rel.t, quadra: !!ag.quadra, tit: !!b.starter, feito: e.feito, L: lm.L, me,
        ritmo, rpts: ritmoRegra(x.est.pts?.feito ?? 0, j.linhas?.points?.l, jog, me),
        pega, casa: lm.casa, ...calRegra(j.aid, k, PAINEL.gid, !!ag.quadra, mg, rel.t),
        chave: `${j.aid}|${k}|${lm.casa}`, vivo: !sim, agora: agoraMs });
      if (rel.t > 0 && rel.t < 2880) r.esp = espacoFD({ k, evO: r.evO, evU: r.evU, ritmo, tit: !!b.starter, me, pega });
    }
    e.nossa = e.justa; e.justa = r.justa; e.mk = r;
  }
  comboMisto(tab, x, j, b, rel, ag, mg, fonte, ult, agoraMs, sim);
}
// ---------- P+R, P+A e R+A com a FanDuel ao vivo (01/12/2026, pedido do usuário: são os mercados em que as casas ainda o
// deixam apostar com liquidez; nba_pbp/combo_fd.py, 285 jogos) ----------
// A nossa chance da combinação (as duas justas NOSSAS, variâncias somadas) perde da FD sozinha (log-loss +0,013 a +0,014);
// misturada — logit p = logit pFD + w·(logit nossa − logit pFD), w ajustado na temporada (0,35 no 1º tempo, 0,30 no Q3,
// 0,20–0,25 no Q4) — ganha dela. A justa mista = as duas partes escaladas pelo mesmo fator até reproduzir p na linha da
// FD; a chance em qualquer outra linha (a da sua casa) sai dela. Só a FD (os pesos são dela). Linha velha (a FD não mexeu
// depois do último lance dele em qualquer das duas estatísticas) ou lance há ≤ 30 s: fora, como nas simples.
export const COMBOS = { pr: ["pts", "reb"], pa: ["pts", "ast"], ra: ["reb", "ast"] };
const W_COMBO = { pr: [0.35, 0.30, 0.20], pa: [0.35, 0.30, 0.20], ra: [0.35, 0.25, 0.25] };
const lgC = (p) => { p = Math.min(0.995, Math.max(0.005, p)); return Math.log(p / (1 - p)); };
// chance (sem o empate) do Over numa linha L com as partes escaladas por s
function comboChance(tab, aid, t, ks, ms, s, feito, L) {
  const c = chanceLinha(tab, aid, t, [[ks[0], s * ms[0]], [ks[1], s * ms[1]]], feito, L);
  return { ...c, pc: c.push > 0 && c.push < 1 ? c.over / (1 - c.push) : c.over };
}
// devolve x.combo[kc] = {justa, nossa, p, pn, pc, w, L, O, U, evO, evU, evOn, evUn, s, ks, ms, feito, rg} ou {espera}
function comboMisto(tab, x, j, b, rel, ag, mg, fonte, ult, agoraMs, sim) {
  x.combo = {};
  if (!fonte || !ag) return;
  const uA = ult?.[String(j.aid)];
  for (const [kc, ks] of Object.entries(COMBOS)) {
    const e1 = x.est[ks[0]], e2 = x.est[ks[1]];
    if (e1?.justa == null || e2?.justa == null) continue;
    const feito = e1.feito + e2.feito;
    const ms = [Math.max((e1.nossa ?? e1.justa) - e1.feito, 0), Math.max((e2.nossa ?? e2.justa) - e2.feito, 0)];
    if (ms[0] + ms[1] < 0.1) continue;
    let lm = null;
    if (sim) {
      const v = fonte[kc];
      if (v && !v[0] && !(feito > v[1]) && !(v[8] != null && v[8] > PARADA_S)) lm = { casa: "fd", L: v[1], pc: v[2], velha: !!v[3], O: v[5] ?? null, U: v[6] ?? null, ue: v[7] ?? null };
    } else {
      const um = Math.max(uA?.[ks[0]] || 0, uA?.[ks[1]] || 0) || null;
      lm = linhaParaMistura({ fd: fonte.fd }, kc, feito, um, agoraMs);
    }
    if (!lm || !(lm.O > 1 && lm.U > 1)) continue;
    if (lm.velha || (lm.ue != null && lm.ue <= 30)) { x.combo[kc] = { espera: { casa: "fd", L: lm.L, motivo: lm.velha ? "velha" : "lance", ue: lm.ue } }; continue; }
    const t = rel.t, fz = t < 1440 ? 0 : t < 2160 ? 1 : 2, w = W_COMBO[kc][fz];
    const base = comboChance(tab, j.aid, t, ks, ms, 1, feito, lm.L);
    const pn = base.pc, p = 1 / (1 + Math.exp(-(lgC(lm.pc) + w * (lgC(pn) - lgC(lm.pc)))));
    // fator s das duas partes que reproduz p na linha da FD (a chance cresce com s)
    let lo = 0.02, hi = 12;
    for (let it = 0; it < 40; it++) { const mid = (lo + hi) / 2; if (comboChance(tab, j.aid, t, ks, ms, mid, feito, lm.L).pc < p) lo = mid; else hi = mid; }
    const s = (lo + hi) / 2, cm = comboChance(tab, j.aid, t, ks, ms, s, feito, lm.L);
    const r = { justa: feito + s * (ms[0] + ms[1]), nossa: feito + ms[0] + ms[1], p, pn, pc: lm.pc, w, casa: "fd", L: lm.L, O: lm.O, U: lm.U, s, ks, ms, feito, ue: lm.ue,
      evO: cm.over * lm.O + cm.push - 1, evU: cm.under * lm.U + cm.push - 1, evOn: base.over * lm.O + base.push - 1, evUn: base.under * lm.U + base.push - 1 };
    const me = x.minEsp || minEspDe(j), jog = ag.jogou ?? b.min ?? 0;
    const pre = (j.linhas?.[MK_PRE[ks[0]]]?.l ?? NaN) + (j.linhas?.[MK_PRE[ks[1]]]?.l ?? NaN);
    r.rg = regrasFD({ k: kc, evO: r.evO, evU: r.evU, O: lm.O, U: lm.U, t, quadra: !!ag.quadra, tit: !!b.starter, feito, L: lm.L, me, mg,
      ritmo: Number.isFinite(pre) ? ritmoRegra(feito, pre, jog, me) : null, rpts: ritmoRegra(x.est.pts?.feito ?? 0, j.linhas?.points?.l, jog, me),
      pega: true, casa: "fd", chave: `${j.aid}|${kc}|fd`, vivo: !sim, agora: agoraMs });
    x.combo[kc] = r;
  }
}
// a mesma combinação levada à linha L da sua casa (Casa × Painel): {over, under, push, dp} pela justa mista
export function comboNaLinha(tab, aid, t, r, L) {
  return chanceLinha(tab, aid, t, [[r.ks[0], r.s * r.ms[0]], [r.ks[1], r.s * r.ms[1]]], r.feito, L);
}
// Simulador: linhas da casa no momento do quadro (data/padroes/sim/mercado/<data>.enc, decifradas com o login)
export function mercadoSim(m) { PAINEL.mkSim = m || null; }
// Celular e outras telas: busca o mercado ao vivo do jogo para a justa mista (o Painel faz isso em mostrarPainel)
export async function atualizarMercado(g) {
  PAINEL.mkJ = linhasDoJogo(await mercadoVivo().catch(() => null), g);
  return PAINEL.mkJ;
}

export function dadosJogo(g, s) {
  PAINEL.gid = g.id; // calibração do jogador ao lado da justa: sem este jogo
  const comp = s?.header?.competitions?.[0];
  const st = comp?.status || { type: { state: "pre" } };
  const rel = relogio(st);
  const box = lerBox(s);
  const placar = Object.fromEntries((comp?.competitors || []).map((c) => [c.team.abbreviation, Number(c.score) || 0]));
  const plays = s?.plays || [];
  const out = (g.lesoes ? Object.values(g.lesoes).flat() : []).filter((x) => /\(Out\)/.test(x)).map((x) => x.replace(/ \(.*$/, ""));
  const porTime = {};
  const vistos = new Set();
  const hTime = (t) => (g.handicap == null ? null : t === g.casa ? g.handicap : -g.handicap); // handicap do mandante: negativo = favorito
  const margemDe = (t) => (placar[t] != null ? placar[t] - (Object.entries(placar).find(([k]) => k !== t)?.[1] ?? 0) : 0);
  const chance = Object.fromEntries([g.fora, g.casa].map((t) => [t, chanceAgora(PAINEL.cm, rel, margemDe(t), hTime(t))]));
  const lista = [];
  const quentes = quentesDoJogo(g, box);
  const fonteMk = (aid) => (PAINEL.mkSim ? PAINEL.mkSim[aid] ?? PAINEL.mkSim[String(aid)] : PAINEL.mkJ?.j?.[aid]);
  const vivo = st.type?.state === "in" || !!PAINEL.mkSim;
  const ult = vivo && !PAINEL.mkSim && PAINEL.mkJ ? ultimosLances(plays) : null, agoraMs = Date.now();
  // 28/12/2026: a justa em duas passadas — os minutos que faltam de todos e, com eles, a parte de cada um na bola (uso.js)
  const mgDe = (t) => (placar[t] != null ? placar[t] - (Object.entries(placar).find(([k]) => k !== t)?.[1] ?? 0) : null);
  const justas = g.jogadores.map((j) => ({ j, b: box[j.aid], mg: mgDe(j.time), x: estimar(j, box[j.aid], rel, ajusteQ4(minEspDe(j), mgDe(j.time), rel, PAINEL.pol?.times?.[j.time]), agoraDe(plays, j.aid, box[j.aid], rel, st), { tab: PAINEL.cal, pm: placarProj(g, j.time, mgDe(j.time), rel), mg: mgDe(j.time), h: handicapTime(g, j.time), rank: estrelasDe(g)[j.aid], quente: quentes[j.aid], uso: temUso(PAINEL.cal, g, j.time) }) }));
  aplicarUso(PAINEL.cal, g, justas.filter((p) => p.b), rel, minEspDe, (t) => handicapTime(g, t));
  const xDe = new Map(justas.map((p) => [p.j, p.x]));
  for (const j of g.jogadores) {
    const b = box[j.aid];
    vistos.add(String(j.aid));
    // fora do jogo: sem jogar (DNP), ou jogo começado e ele nem aparece no box (inativo), ou Out no relatório
    if (b?.dnp || (!b && (Object.keys(box).length || out.includes(j.nome)) && st.type?.state !== "pre")) continue;
    const margem = placar[j.time] != null ? placar[j.time] - (Object.entries(placar).find(([k]) => k !== j.time)?.[1] ?? 0) : null;
    const minEsp = minEspDe(j);
    const ag = agoraDe(plays, j.aid, b, rel, st);
    const rot = rotacaoAgora(j, rel, ag);
    const rinfo = rotacaoInfo(j, rel, ag);
    const rv = rotVivo(j, rel, ag, plays, b);
    const x = xDe.get(j);
    if (vivo) misturarEst(PAINEL.cal, x, j, b, rel, ag, margem, fonteMk(j.aid), ult, agoraMs, !!PAINEL.mkSim);
    const quadra = st.type?.state === "in" && b ? emQuadra(plays, String(j.aid), b.starter).quadra : null;
    // minutos reais em cada quarto pelas substituições (soma conferida com o box: 161/161 a menos de 1 min, 08/11)
    const mq = b && st.type?.state !== "pre" ? segundosPorPeriodo(plays, String(j.aid), rel.fim ? null : { p: rel.p, resta: rel.p > 4 ? rel.resta : 720 * rel.p - rel.t }, b.starter).map((v) => v / 60) : null;
    const ins = Object.fromEntries(ESTATS.map(([k]) => [k, b ? insightDe(PAINEL.ins, k, x.est[k], rel, chance[j.time]) : null]));
    (porTime[j.time] ||= []).push({ j, b, x, quadra, mq, ins, rot, rinfo, rv, mg: margem, ch: chance[j.time] });
  }
  // cenário do time (quente com os companheiros frios): junta aos insights e marca os minutos a mais
  const cen = cenarioTime(PAINEL.tim, rel, Object.values(porTime).flat().filter((p) => p.b).map(({ j, b, x }) => ({ aid: j.aid, time: j.time, tit: b.starter, est: x.est })));
  for (const p of Object.values(porTime).flat()) {
    const c = cen[p.j.aid];
    if (c) for (const [k] of ESTATS) p.ins[k] = juntar(p.ins[k], c.ins[k]);
    p.cmin = c?.min ? c : null;
    for (const [k, nome] of ESTATS) if (p.ins[k]) lista.push({ j: p.j, nome, x: p.ins[k] });
  }
  // hierarquia ao vivo (18/11): arremessos e pontos de hoje ÷ o normal dele por minuto (últimos 30 jogos)
  const contHoje = contarAte(plays, 99);
  for (const p of Object.values(porTime).flat()) p.hv = hierVivo(p.j, p.b, contHoje[String(p.j.aid)], p.x);
  for (const p of Object.values(porTime).flat()) p.tm = porTime[p.j.time]; // chips de achados: o companheiro (quente, em quadra, fora)
  const semBase = Object.entries(box).filter(([id, b]) => !vistos.has(id) && !b.dnp && b.min > 0).map(([, b]) => b);
  return { comp, st, rel, box, placar, plays, porTime, chance, lista, contHoje, semBase, margemDe };
}

function jogoHtml(g, s) {
  const d = dadosJogo(g, s);
  const { st, rel, box, placar, porTime, chance, lista, contHoje, semBase, margemDe } = d;
  if (PAINEL.alrModo) { try { PAINEL.alrObs = obsAlertas(g, d); } catch (e) { console.error("alertas", e); } }
  // contexto para o registro das entradas (o que o Painel mostrava na hora)
  let sinais = [];
  try { sinais = sinaisJogo(g, s, { cm: PAINEL.cm, ins: PAINEL.ins, jog: PAINEL.jog, pol: PAINEL.pol, tim: PAINEL.tim }); } catch { /* sem sinais */ }
  PAINEL.ctx = {
    data: new Date().toISOString().slice(0, 10), jogo_id: g.id, jogo: `${g.fora} @ ${g.casa}`, quando: quandoTxt(st), t: Math.round(rel.t), chance,
    sinais: Object.fromEntries(sinais.map((x) => [`${x.j.aid}|${x.k}`, x])),
    jogadores: Object.fromEntries(Object.values(porTime).flat().map(({ j, b, x, ins, quadra, hv }) => [j.aid, {
      nome: j.nome, time: j.time, min: b?.min ?? 0, margem: margemDe(j.time), ins,
      // 18/11 (testes de estratégia contra a justa): o que mais o quadro sabia do jogador
      minAgora: +x.minAgora.toFixed(1), minResto: +x.minResto.toFixed(1), minEsp: +(x.minEsp || 0).toFixed(1), pf: b?.pf ?? 0, tit: !!b?.starter,
      quadra, naoEntrou: !!b?.naoEntrou, fga: contHoje[String(j.aid)]?.fga ?? 0, tpa: contHoje[String(j.aid)]?.tpa ?? 0, fta: contHoje[String(j.aid)]?.fta ?? 0,
      rf: hv?.rf ?? null, rp: hv?.rp ?? null, rank: estrelasDe(g)[j.aid] ?? null, conf: j.min_conf ?? null, pos: j.pos ?? null,
      est: Object.fromEntries(ESTATS.map(([k]) => [k, { feito: x.est[k].feito, justa: x.est[k].justa == null ? null : +x.est[k].justa.toFixed(2), pre: x.est[k].pre ?? null, deveria: x.est[k].deveria == null ? null : +x.est[k].deveria.toFixed(2),
        ...(x.est[k].mk ? { nossa: +x.est[k].nossa.toFixed(2), mk: { casa: x.est[k].mk.casa, L: x.est[k].mk.L, pc: +x.est[k].mk.pc.toFixed(3), w: +x.est[k].mk.w.toFixed(2) } } : {}) }])),
    }])),
  };
  const siglas = [g.fora, g.casa];
  for (const t of siglas) (porTime[t] || []).sort((a, c) => (c.b?.starter - a.b?.starter) || (c.x.minEsp - a.x.minEsp));
  const marg = (placar[g.casa] ?? 0) - (placar[g.fora] ?? 0);
  const avisoBox = box.pelaJogada ? `<span class="chip" style="background:var(--warn-bg);color:var(--warn)" title="O box score da ESPN veio zerado neste jogo; pontos, rebotes, assistências, 3 e faltas foram contados no lance a lance e os minutos pelas substituições (pode diferir um pouco do box oficial).">box da ESPN zerado: contando pelo lance a lance</span>` : "";
  const aviso = avisoBox + (rel.p >= 3 && Math.abs(marg) >= 16 ? `<span class="chip" style="background:var(--warn-bg);color:var(--warn)">blowout: minutos do Q4 ajustados</span>`
    : rel.p >= 4 && Math.abs(marg) <= 5 ? `<span class="chip" style="background:var(--accent-soft);color:var(--accent)">parelho: titulares jogam mais o Q4</span>` : "");
  // chance de cada time, com o fator do técnico (tira titulares mais ou menos que a liga com o mesmo placar)
  const fat = (t) => PAINEL.cm?.times?.[t] || { fator: 1, fator_clutch: 1 };
  const lim = (v) => Math.min(95, Math.round(v));
  const chanceH = rel.fim ? "" : blowoutClutchHtml(g, chance, fat, lim, rel);
  // no topo só os de efeito maior (0,12+ desvio); os menores ficam só na célula (quadro limpo)
  const fortes = lista.filter(({ x }) => Math.abs(x.z) >= 0.12).sort((a, c) => Math.abs(c.x.z) - Math.abs(a.x.z));
  const corIns = (x) => (x.z > 0 ? COR_O : COR_U);
  const insH = fortes.length ? `<div class="panel ins-vivo"><h2 style="margin:0 0 6px">Insights agora (${fortes.length})</h2><ul class="regras">${fortes.slice(0, 10).map(({ j, nome, x }) =>
    `<li style="border-left:4px solid ${corIns(x)};padding-left:8px${Math.abs(x.z) >= 0.15 ? ";font-weight:600" : ""}"><span class="chip" style="color:${corIns(x)};border:1px solid ${corIns(x)};background:transparent">${x.z > 0 ? "↑ Over" : "↓ Under"}</span> <b>${esc(j.nome)}</b> ${nome}: ${esc(insTxt(x))}</li>`).join("")}</ul>${fortes.length > 10 ? `<p class="muted">+${fortes.length - 10} nas células</p>` : ""}</div>` : "";
  // 06/12: barra de rotação (rotVivo/rotBarra), quem sai/volta primeiro no topo de cada grupo, momento-chave colorido
  const urg = (rv) => (!rv ? 9e3 : rv.quadra && rv.passou ? -rv.passou : rv.med ?? 9e3);
  const linhaRot = (p) => `<div class="rail-l${p.rv.quadra ? " q" : ""}${rotClasse(p.rv)}"><i></i><span>${nomeCurto(p.j.nome)}${seloMin(p.j, rel)}</span>${rotBarra(p.rv, p.j.nome)}</div>`;
  PAINEL.rail = st.type?.state !== "in" ? `<div class="rail-tit">Rotação</div><p class="muted">${st.type?.state === "post" ? "jogo encerrado" : "aparece com o jogo em andamento"}</p>`
    : `<div class="rail-tit">Rotação <small class="muted">${esc(g.fora)} @ ${esc(g.casa)}</small></div>${siglas.map((tm) => {
      const L = (porTime[tm] || []).filter((p) => p.rv && p.b && !p.b.dnp);
      const q = L.filter((p) => p.rv.quadra).sort((a, c) => urg(a.rv) - urg(c.rv));
      const bn = L.filter((p) => !p.rv.quadra && p.x.minEsp >= 12).sort((a, c) => urg(a.rv) - urg(c.rv));
      return `<div class="rail-time"><b>${esc(tm)}</b> <small class="muted">em quadra</small></div>${q.map(linhaRot).join("") || '<p class="muted">–</p>'}${bn.length ? `<div class="rail-sub muted">banco</div>${bn.map(linhaRot).join("")}` : ""}`;
    }).join("")}<p class="muted rail-nota">${ROT_LEGENDA}</p>`;
  const rotH = "<!--RADAR-->";
  const estado = st.type?.state === "in" ? (PAINEL.parada ? "parado" : "rolando") : st.type?.state === "post" ? "fim" : "pre";
  const estTxt = estado === "parado" ? `■ parado · ${PAINEL.parada}` : estado === "rolando" ? "● bola rolando" : "";
  return `<div class="placar-vivo ${estado}"><span class="pt">${esc(g.fora)} <b>${placar[g.fora] ?? "–"}</b></span><span class="px">×</span><span class="pt"><b>${placar[g.casa] ?? "–"}</b> ${esc(g.casa)}</span>
    <span class="pq">${quandoTxt(st)}</span>${estTxt ? `<span class="pn-estado">${estTxt}</span>` : ""}${aviso}</div>${chanceH}${rotH}${insH}
    ${siglas.map((t) => tabelaTime(t, porTime[t] || [], semBase.filter((b) => b.sigla === t), rel)).join("")}${hierHtml(g, porTime, rel)}`;
}

// ---------- Alertas da FD em todos os jogos (30/11/2026, pedido do usuário: "uns alertas estilo mensagens de WhatsApp na
// coluna do Painel avisando que 1, 2, 3 jogadores ativaram gatilhos na FD; como são muitos jogos eu quero acompanhar
// todos") ----------
// Gatilho = o mesmo destaque do Painel (evFD): EV real ≥ 10% na odd da FD (senão DK) pela justa mista, com a linha
// pegando (não velha, lance dele há > 30 s). Cada jogo ao vivo é refeito a cada atualização com o summary dele (buscado
// em segundo plano) e a MESMA conta do quadro (dadosJogo). Mensagem nova quando um jogador × estatística acende, sobe de
// faixa (10 → 15 → 20%), troca de lado ou volta depois de 3 min apagado; a linha da mensagem mostra o estado de agora
// (aceso com o EV atual, ⏳ esperando a casa liberar, riscado = apagou). Guardado no localStorage do dia.
const AL = { data: null, msgs: [], anunc: {}, ativos: {}, vistos: {}, sums: {}, calc: {}, buscando: new Set(), som: true, soOver: false, ac: null };
try { AL.som = localStorage.getItem("traderpoly.alertas.som") !== "0"; AL.soOver = localStorage.getItem("traderpoly.alertas.over") === "1"; } catch { /* sem armazenamento */ }
const AL_REANUNCIA = 180e3, AL_MAX = 60, AL_LINHAS = 6;
// 04/12/2026 (pedido do usuário: "desliga aqueles alertas de sinais do Painel, não tem funcionado"): coluna e badge fora e
// sem buscar o summary dos outros jogos (menos chamadas à ESPN). O código fica para voltar com ALERTAS_ON = true.
const ALERTAS_ON = false;
const AL_NOME_K = { pts: "PTS", reb: "REB", ast: "AST", tpm: "3PM", pra: "PRA", pr: "P+R", pa: "P+A", ra: "R+A" };
function alCarregar(data) {
  if (AL.data === data) return;
  Object.assign(AL, { data, msgs: [], anunc: {}, ativos: {}, vistos: {}, sums: {}, calc: {} });
  try {
    const x = JSON.parse(localStorage.getItem("traderpoly.alertas") || "null");
    if (x?.data === data) { AL.msgs = x.msgs || []; AL.anunc = x.anunc || {}; }
  } catch { /* sem armazenamento */ }
}
function alSalvar() {
  try { localStorage.setItem("traderpoly.alertas", JSON.stringify({ data: AL.data, msgs: AL.msgs.slice(0, AL_MAX), anunc: AL.anunc })); } catch { /* sem armazenamento */ }
}
// gatilhos de um jogo agora: a conta do quadro (dadosJogo com a FD/DK deste jogo); inclui os ⏳ (EV ≥ 10% sem pegar)
function gatilhosJogo(g, s, mv) {
  const antes = { mkJ: PAINEL.mkJ, gid: PAINEL.gid, mkSim: PAINEL.mkSim };
  try {
    PAINEL.mkSim = null;
    PAINEL.mkJ = linhasDoJogo(mv, g);
    if (!PAINEL.mkJ) return null;
    const d = dadosJogo(g, s);
    if (d.st.type?.state !== "in") return null;
    const itens = {};
    for (const p of Object.values(d.porTime).flat()) {
      for (const [k] of ESTATS) {
        const e = p.x.est[k], f = evFD(e), rg = e?.mk?.rg;
        const forte = !!(rg?.forte && rg.pega && rg.lado === f?.lado); // regra firme com ROI > 27% também avisa abaixo de EV 10%
        if (!f || !(f.nivel || f.ev >= 0.10 || forte)) continue;
        itens[`${g.id}|${p.j.aid}|${k}`] = { g: g.id, aid: p.j.aid, nome: p.j.nome, k, lado: f.lado, ev: f.ev, odd: f.odd, L: e.mk.L, casa: f.casa,
          nivel: f.nivel || (forte && f.pega ? 1 : 0), ue: e.mk.ue, velha: !!e.mk.velha,
          rg: rg && rg.lado === f.lado && (rg.pega || rg.aviso != null) ? { roi: rg.pega ? rg.melhor?.roi ?? null : null, nome: rg.melhor?.nome ?? null, n: rg.lista.length, forte: rg.forte && rg.pega, av: rg.aviso } : null };
      }
      // 01/12/2026: P+R, P+A e R+A pela mista com a linha da FD da própria combinação (comboMisto)
      for (const [kc, r] of Object.entries(p.x.combo || {})) {
        if (r.justa == null) continue;
        const lado = r.evO >= r.evU ? "O" : "U", ev = lado === "O" ? r.evO : r.evU, rg = r.rg;
        const forte = !!(rg?.forte && rg.pega && rg.lado === lado), nivel = nivelEV(ev);
        if (!(nivel || forte)) continue;
        itens[`${g.id}|${p.j.aid}|${kc}`] = { g: g.id, aid: p.j.aid, nome: p.j.nome, k: kc, lado, ev, odd: lado === "O" ? r.O : r.U, L: r.L, casa: "fd",
          nivel: nivel || (forte ? 1 : 0), ue: r.ue, velha: false,
          rg: rg && rg.lado === lado && rg.pega ? { roi: rg.melhor?.roi ?? null, nome: rg.melhor?.nome ?? null, n: rg.lista.length, forte: rg.forte, av: null } : null };
      }
    }
    return { itens, quando: quandoTxt(d.st).replace(" aos ", " ") };
  } catch { return null; } finally { Object.assign(PAINEL, antes); }
}
// compara com o que estava aceso e cria a mensagem do jogo (devolve quantas linhas novas)
function alAtualizarJogo(g, r, agora) {
  const primeira = !AL.vistos[g.id];
  AL.vistos[g.id] = agora;
  const atuais = r?.itens || {};
  for (const [key, a] of Object.entries(AL.ativos)) {
    if (a.g !== g.id || atuais[key]) continue;
    delete AL.ativos[key];
    if (AL.anunc[key] && !AL.anunc[key].off) AL.anunc[key].off = agora;
  }
  const novos = [];
  for (const [key, it] of Object.entries(atuais)) {
    AL.ativos[key] = it;
    if (!it.nivel) continue; // ⏳ não anuncia (a linha ainda não pega)
    const a = AL.anunc[key];
    const novo = !a || a.lado !== it.lado || it.nivel > a.nivel || (a.off && agora - a.off >= AL_REANUNCIA);
    if (!novo) { a.off = null; continue; }
    AL.anunc[key] = { lado: it.lado, nivel: it.nivel, off: null };
    novos.push({ key, nome: it.nome, aid: it.aid, k: it.k, lado: it.lado, ev: it.ev, odd: it.odd, L: it.L, casa: it.casa, nivel: it.nivel, rg: it.rg, subiu: !!a && a.lado === it.lado && it.nivel > a.nivel && !a.off });
  }
  if (!novos.length) return 0;
  novos.sort((x, y) => (x.lado === "O" ? 0 : 1) - (y.lado === "O" ? 0 : 1) || y.ev - x.ev);
  AL.msgs.unshift({ id: `${agora}-${g.id}`, g: g.id, jogo: `${g.fora} @ ${g.casa}`, quando: r.quando, em: agora, itens: novos });
  AL.msgs.length = Math.min(AL.msgs.length, AL_MAX);
  if (!primeira) alSom(novos.some(alVisivel));
  return novos.length;
}
function alSom(tocar) {
  if (!AL.som || !tocar) return;
  try {
    const C = (AL.ac ||= new (window.AudioContext || window.webkitAudioContext)());
    const t = C.currentTime;
    for (const [f, d] of [[880, 0], [1320, 0.13]]) {
      const o = C.createOscillator(), gn = C.createGain();
      o.frequency.value = f;
      gn.gain.setValueAtTime(0.0001, t + d);
      gn.gain.exponentialRampToValueAtTime(0.12, t + d + 0.02);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.2);
      o.connect(gn).connect(C.destination);
      o.start(t + d); o.stop(t + d + 0.22);
    }
  } catch { /* sem áudio */ }
}
// todos os jogos: o aberto com o summary do quadro; os outros com o summary buscado em segundo plano (pinta quando chega)
function alertasTodos(dia, espn, mv, gSel, sumSel) {
  alCarregar(dia.data);
  PAINEL.alCtx = { dia, espn };
  const ev = Object.fromEntries((PAINEL.sb?.events || []).map((e) => [e.id, e]));
  const agora = Date.now();
  let mudou = false;
  for (const g of dia.jogos) {
    const est = g.id === gSel?.id && sumSel ? sumSel.header?.competitions?.[0]?.status?.type?.state : ev[g.id]?.competitions?.[0]?.status?.type?.state;
    if (est !== "in") {
      if (Object.values(AL.ativos).some((a) => a.g === g.id)) { alAtualizarJogo(g, null, agora); mudou = true; }
      continue;
    }
    if (!mv || !PAINEL.cal?.mistura_mercado) continue;
    if (g.id === gSel?.id) {
      if (sumSel) { AL.sums[g.id] = { s: sumSel, em: agora }; AL.calc[g.id] = agora; alAtualizarJogo(g, gatilhosJogo(g, sumSel, mv), agora); mudou = true; }
      continue;
    }
    if (AL.buscando.has(g.id) || (AL.sums[g.id] && agora - AL.sums[g.id].em < 20e3)) continue;
    AL.buscando.add(g.id);
    espn(`/summary?event=${g.id}`).then((s) => { AL.sums[g.id] = { s, em: Date.now() }; }).catch(() => null).finally(() => {
      AL.buscando.delete(g.id);
      if (!AL.buscando.size) alDepois();
    });
  }
  if (mudou) alSalvar();
}
// chegaram os summaries dos outros jogos: refaz esses jogos e pinta a coluna (sem refazer o quadro do jogo aberto)
async function alDepois() {
  const c = PAINEL.alCtx;
  if (!c) return;
  const mv = await mercadoVivo().catch(() => null);
  if (!mv) return;
  for (const g of c.dia.jogos) {
    const x = AL.sums[g.id];
    if (!x || g.id === PAINEL.sel || (AL.calc[g.id] || 0) >= x.em) continue;
    AL.calc[g.id] = x.em;
    alAtualizarJogo(g, gatilhosJogo(g, x.s, mv), Date.now());
    alPintar();
    await new Promise((r) => setTimeout(r, 0)); // ~50 ms por jogo: um de cada vez, sem travar a tela
  }
  alSalvar();
}
function alVisivel(it) { return !AL.soOver || it.lado === "O"; }
// jogadores com gatilho aceso no jogo (o número no botão do jogo)
function alBadge(gid) {
  if (!ALERTAS_ON) return "";
  const at = Object.values(AL.ativos).filter((a) => a.g === gid && a.nivel && alVisivel(a));
  const n = new Set(at.map((a) => a.aid)).size;
  if (!n) return `<span class="al-n" data-alg="${gid}"></span>`;
  const over = at.some((a) => a.lado === "O"), top = at.some((a) => a.nivel === 3);
  const tit = at.map((a) => `${a.nome} ${AL_NOME_K[a.k]} ${a.lado === "O" ? "Over" : "Under"} ${num(a.L)} +${Math.round(100 * a.ev)}%`).join(" · ");
  return `<span class="al-n on${over ? "" : " u"}" data-alg="${gid}" title="${esc(`${n} jogador${n > 1 ? "es" : ""} com gatilho na FD agora: ${tit}`)}">${top ? "★" : ""}${n}</span>`;
}
function alLinha(it, atual, msg) {
  const a = atual ? AL.ativos[it.key] : null;
  const visto = AL.vistos[msg.g] != null;
  const est = !atual ? "velho" : !visto ? "" : !a ? "off" : a.nivel ? "on" : "esp";
  const v = est === "on" || est === "esp" ? a : it; // aceso: números de agora; senão os da mensagem
  const cor = v.lado === "O" ? "var(--good)" : "var(--bad)";
  const tit = `${it.nome} · ${AL_NOME_K[it.k]} ${v.lado === "O" ? "Over" : "Under"} ${num(v.L)} na ${CASAS_MERCADO[v.casa] || "FD"} @${num(v.odd, 2)} · EV real ${Math.round(100 * v.ev)}%`
    + (est === "on" ? " (aceso agora)" : est === "esp" ? (a.velha ? " — linha velha: a casa ainda não mexeu depois do lance dele" : ` — lance dele há ${a.ue ?? "?"} s: a casa segura a aposta, espere`) : est === "off" ? " — apagou (EV caiu abaixo de 10% ou a linha mudou)" : est === "velho" ? " — atualizado numa mensagem mais nova" : "")
    + (v.lado === "U" ? ". Under: não se confirmou no teste contra a FD (o Over sim)." : "")
    + (v.ev >= 0.30 ? ". EV muito alto: confira rotação e notícia." : "")
    + (v.rg?.roi != null ? `. Regra refinada: ${v.rg.nome} (ROI ${Math.round(100 * v.rg.roi)}% no teste)${v.rg.n > 1 ? ` e mais ${v.rg.n - 1} — as regras se sobrepõem, os ROIs não se somam` : ""}.` : "")
    + (v.rg?.av != null ? `. ⚠ Calibração dele ${Math.round(100 * v.rg.av)} pp: Over nesses casos rendeu ~0 no teste.` : "");
  const marca = est === "esp" ? "⏳ " : v.nivel === 3 && est !== "off" && est !== "velho" ? "★ " : "";
  return `<div class="al-l ${est}${v.lado === "U" ? " u" : ""}" style="--evc:${cor}" title="${esc(tit)}">${marca}<b>${nomeCurto(it.nome)}</b> ${AL_NOME_K[it.k]} ${v.lado === "O" ? "O" : "U"} ${num(v.L)} <span class="al-odd">@${num(v.odd, 2)}</span> <b class="al-ev">+${Math.round(100 * v.ev)}%</b>${v.ev >= 0.30 && (est === "on" || est === "") ? " ⚠" : ""}${it.subiu && atual ? " ↑" : ""}${v.rg?.roi != null ? ` <span class="al-rg${v.rg.forte ? " forte" : ""}">${v.rg.forte ? "🔥" : "📐"} regra +${Math.round(100 * v.rg.roi)}%</span>` : ""}${v.rg?.av != null ? ` <span class="al-rg aviso">⚠ cal ${Math.round(100 * v.rg.av)}pp</span>` : ""}</div>`;
}
function alFeedHtml() {
  const agora = Date.now();
  const atualDe = {}; // a linha vale só na mensagem mais nova de cada jogador × estatística
  for (const m of AL.msgs) for (const it of m.itens) atualDe[it.key] ??= m.id;
  const msgs = AL.msgs.map((m) => ({ m, its: m.itens.filter(alVisivel) })).filter((x) => x.its.length).slice(0, 30);
  const aceso = new Set(Object.values(AL.ativos).filter((a) => a.nivel && alVisivel(a)).map((a) => `${a.g}|${a.aid}`)).size;
  const cab = `<div class="al-cab0"><span class="rail-tit">Alertas FD</span> <small class="muted">${aceso ? `${aceso} aceso${aceso > 1 ? "s" : ""} agora` : "EV real ≥ 10%"}</small>`
    + `<span class="al-bts"><button type="button" data-al="over" class="${AL.soOver ? "on" : ""}" title="Mostrar só o Over (o Under não se confirmou no teste contra a FD)">só Over</button>`
    + `<button type="button" data-al="som" title="Som a cada mensagem nova">${AL.som ? "🔔" : "🔕"}</button></span></div>`;
  if (!msgs.length) {
    const ao = (PAINEL.sb?.events || []).some((e) => e.competitions?.[0]?.status?.type?.state === "in");
    return `${cab}<p class="muted al-vazio">${ao ? "Nenhum gatilho por enquanto. Quando um jogador de qualquer jogo passar de EV real 10% na FD, a mensagem aparece aqui." : "Os alertas aparecem com os jogos em andamento (todos os jogos do dia, não só o aberto)."}</p>`;
  }
  return cab + msgs.map(({ m, its }) => {
    const n = new Set(its.map((x) => x.aid)).size;
    const tit = its.length === 1 && its[0].subiu && atualDe[its[0].key] === m.id ? "subiu de faixa" : `${n} jogador${n > 1 ? "es" : ""} ${n > 1 ? "ativaram" : "ativou"} gatilho`;
    const hora = new Date(m.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    return `<div class="al-msg${agora - m.em < 120e3 ? " nova" : ""}" data-al="jogo" data-alv="${m.g}" title="Abrir ${esc(m.jogo)} no Painel"><div class="al-top"><b>${esc(m.jogo)}</b><small>${esc(m.quando || "")}</small></div><div class="al-tit">${tit}</div>${its.slice(0, AL_LINHAS).map((it) => alLinha(it, atualDe[it.key] === m.id, m)).join("")}${its.length > AL_LINHAS ? `<div class="al-mais">+${its.length - AL_LINHAS} no quadro do jogo</div>` : ""}<div class="al-pe">${hora} <span class="al-ck">✓✓</span></div></div>`;
  }).join("");
}
function alPintar() {
  if (typeof document === "undefined") return;
  for (const w of document.querySelectorAll(".al-wrap")) w.innerHTML = alFeedHtml();
  for (const b of document.querySelectorAll(".al-n[data-alg]")) b.outerHTML = alBadge(b.dataset.alg);
}
function alClique(tipo, v) {
  if (tipo === "som") {
    AL.som = !AL.som;
    try { localStorage.setItem("traderpoly.alertas.som", AL.som ? "1" : "0"); } catch { /* sem armazenamento */ }
    if (AL.som) alSom(true);
  } else if (tipo === "over") {
    AL.soOver = !AL.soOver;
    try { localStorage.setItem("traderpoly.alertas.over", AL.soOver ? "1" : "0"); } catch { /* sem armazenamento */ }
  } else if (tipo === "jogo" && v && PAINEL.args) {
    PAINEL.sel = v;
    try { localStorage.setItem("traderpoly.painel", v); } catch { /* sem armazenamento */ }
    PAINEL.carregando = false;
    mostrarPainel(PAINEL.args.el, PAINEL.args.dia, PAINEL.args.espn, true);
    return;
  }
  alPintar();
}
// para testes (scratchpad): estado e conta sem o DOM
export const _alertas = { AL, gatilhosJogo, alAtualizarJogo, alFeedHtml, alBadge, alertasTodos };

function seletor(dia) {
  const ev = Object.fromEntries((PAINEL.sb?.events || []).map((e) => [e.id, e]));
  return `<div class="chips painel-jogos">${dia.jogos.map((g) => {
    const e = ev[g.id]?.competitions?.[0];
    const st = e?.status, est = st?.type?.state;
    const sc = e ? Object.fromEntries(e.competitors.map((c) => [c.team.abbreviation, c.score])) : {};
    const par = g.id === PAINEL.sel ? PAINEL.parada : paradaDe(g.id, st, null);
    const cls = est === "in" ? (par ? "parado" : "rolando") : est === "post" ? "fim" : "pre";
    const hora = est === "pre" && e?.date ? new Date(e.date).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
    const q = est === "in" ? quandoTxt(st).replace(" aos ", " ") : est === "post" ? "final" : hora;
    const txt = est && est !== "pre" ? `${esc(g.fora)} <b>${sc[g.fora] ?? ""}</b>–<b>${sc[g.casa] ?? ""}</b> ${esc(g.casa)}` : `${esc(g.fora)} @ ${esc(g.casa)}`;
    return `<button type="button" data-jogo="${g.id}" aria-pressed="${g.id === PAINEL.sel}" class="${cls}" title="${par ? `parado: ${par}` : est === "in" ? "bola rolando" : ""}"><i class="pt-dot"></i>${txt} <small>${q}</small>${alBadge(g.id)}</button>`;
  }).join("")}</div>`;
}

// ---------- matchup e hierarquia (18/11/2026, ideia do usuário; nba_pbp/hierarquia.py) ----------
// Por zona de arremesso (garrafão, meia, 3 catch-and-shoot, 3 criado) a defesa adversária nos últimos 10 jogos: volume
// cedido por posse ÷ liga (para onde ela empurra os arremessos) e aproveitamento cedido ÷ liga. MATCHUP = aproveitamento
// pesado pelos pontos dele em cada zona (ranking 1–30, 1 = a defesa mais fácil para ele); HIERARQUIA = volume pesado pelos
// arremessos dele (positivo = deve arremessar mais que o normal); pontos = os dois juntos + LL. Medido em 22,9 mil
// jogadores-jogo (2025-27, por minuto): a defesa muda de fato onde se arremessa (inclinação 0,43–0,47 nas zonas) e o
// aproveitamento (0,46 nos pontos), mas a linha da DK já precifica (Over igual em todas as faixas). Ao vivo, "rei da noite"
// (arremessos E pontos ≥ 1,4× o normal por minuto, testado no fim do 1º tempo em 30,6 mil jogadores-jogo 2024-27): no 2º
// tempo arremessa 1,06×, pontua 1,08× por minuto e joga 1,11× os minutos; 2º tempo ≥ 1,5× o normal em 32% × 22% de quem
// está no ritmo. Quente SEM arremessar mais volta ao normal (1,00): o que segue é o volume (a hierarquia), não a mão quente.
const HZ = [["perto", "garrafão"], ["meia", "meia"], ["3cs", "3 C&S"], ["3pu", "3 criado"]];
const pctS = (v, c = 0) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(100 * v), c)}%`;
const corRk = (rk) => (rk <= 10 ? "var(--good)" : rk >= 21 ? "var(--bad)" : "var(--ink-2)");
const corDv = (v, lim = 0.03) => (v >= lim ? "var(--good)" : v <= -lim ? "var(--bad)" : "var(--ink-2)");
function hierVivo(j, b, c, x) {
  const h = j.hier;
  if (!h || !b || b.dnp || b.naoEntrou || !(b.min > 0)) return null;
  const fga = c?.fga ?? 0;
  const rf = h.fga_min > 0 ? fga / (h.fga_min * b.min) : null, rp = h.pts_min > 0 ? b.pts / (h.pts_min * b.min) : null;
  const base = b.min >= 8 && fga >= 5;
  return {
    fga, rf, rp,
    rei: base && rf >= 1.4 && rp >= 1.4,
    volume: base && rf >= 1.4 && rp < 1.4,
    banco: !b.starter && b.min >= 6 && x?.minAgora > 0 && b.min >= 1.25 * x.minAgora && rp >= 1.2,
  };
}
function hierChip(hv) {
  if (!hv) return "";
  const t = `arremessos ${num(hv.rf, 2)}× e pontos ${num(hv.rp, 2)}× o normal dele por minuto`;
  if (hv.rei) return ` <span class="chip" style="color:var(--good);border:1px solid var(--good);background:transparent" title="👑 rei da noite: ${t}. No 2º tempo, quem está assim no intervalo arremessa 1,06×, pontua 1,08× por minuto e joga 1,11× os minutos (explode em 32% × 22%).">👑</span>`;
  if (hv.banco) return ` <span class="chip" style="color:var(--good);border:1px solid var(--good);background:transparent" title="reserva tomando minutos: já jogou 25%+ acima do esperado até aqui e está produzindo (${t}). Reservas assim no intervalo jogam 1,13× os minutos no 2º tempo.">⇧ banco</span>`;
  return "";
}
// 28/12/2026 (nba_pbp/usage/): parte das finalizações do time (chute ou lance livre) que é dele em quadra. Conferido posse a posse (prova_hierarquia.py)
function finalizaTd(p) {
  const d = p.j.uso_dia, u = p.x?.uso;
  if (!d) return `<td class="muted">–</td>`;
  const hoje = u && p.x.minResto >= 1 ? 100 * u.hoje : d.hoje, cl = (p.j.uso?.[3] ?? 0) >= 0.35 ? (u ? 100 * u.clutch : d.clutch) : null, dv = hoje - d.normal;
  return `<td><b style="color:${corDv(dv, 1.5)}">${num(hoje, 0)}%</b><small>normal ${num(d.normal, 0)}%${cl == null ? "" : ` · fim apertado <span style="color:${corDv(cl - hoje, 2)}">${num(cl, 0)}%</span>`}</small></td>`;
}
function hierHtml(g, porTime, rel) {
  const times = [g.fora, g.casa];
  const todos = times.flatMap((t) => (porTime[t] || []).filter((p) => p.j.hier));
  if (!todos.length) return "";
  const comecou = rel.p > 0;
  const zonasDef = (lista) => {
    const h = lista.find((p) => p.j.hier)?.j.hier;
    if (!h) return "";
    const it = HZ.map(([z, n]) => [n, h.zonas[z][1], h.zonas[z][2]]);
    const vol = it.filter(([, v]) => Math.abs(v - 1) >= 0.08).sort((a, b) => Math.abs(b[1] - 1) - Math.abs(a[1] - 1)).map(([n, v]) => `<span style="color:${corDv(v - 1)}">${n} ${pctS(v - 1)}</span>`);
    const ef = it.filter(([, , e]) => Math.abs(e - 1) >= 0.08).sort((a, b) => Math.abs(b[2] - 1) - Math.abs(a[2] - 1)).map(([n, , e]) => `<span style="color:${corDv(e - 1)}">${n} ${pctS(e - 1)}</span>`);
    return `${vol.length ? `volume: ${vol.join(" · ")}` : "volume parecido com a liga"}${ef.length ? ` &nbsp;|&nbsp; aproveitamento: ${ef.join(" · ")}` : ""}`;
  };
  const tabela = (t) => {
    const ps = (porTime[t] || []).filter((p) => p.j.hier).sort((a, b) => b.j.hier.fga_j - a.j.hier.fga_j);
    if (!ps.length) return "";
    const adv = t === g.fora ? g.casa : g.fora;
    const linhas = ps.map((p, i) => {
      const h = p.j.hier, hv = p.hv;
      const zs = HZ.filter(([z]) => h.zonas[z][0] >= 0.15).map(([z, n]) => `${n} ${Math.round(100 * h.zonas[z][0])}%`).join(" · ");
      const hoje = !comecou ? `<span class="muted">–</span>` : !hv ? `<span class="muted">${p.b?.naoEntrou ? "não entrou" : "–"}</span>`
        : `<b style="color:${corDv((hv.rf ?? 1) - 1, 0.15)}">${hv.fga}</b> arr. <small>${hv.rf == null ? "" : `${num(hv.rf, 2)}× · pts ${num(hv.rp, 2)}×`}</small>${hv.rei ? " 👑" : hv.banco ? " ⇧ banco" : hv.volume ? ` <small style="color:var(--good)">volume</small>` : ""}`;
      return `<tr><td><b>${esc(p.j.nome)}</b><small>${i + 1}º do time em arremessos · ${num(h.fga_j)} por jogo · ${zs}</small></td>${finalizaTd(p)}
        <td style="color:${corRk(h.rk_mat)}"><b>${h.rk_mat}º</b><small>aproveitamento ${pctS(h.mat, 1)}</small></td>
        <td style="color:${corDv(h.hier)}"><b>${pctS(h.hier, 1)}</b><small>${h.rk_hier}º em volume</small></td>
        <td style="color:${corDv(0.46 * h.efe, 0.02)}"><b>${pctS(0.46 * h.efe, 1)}</b><small>índice ${pctS(h.efe, 1)} · ${h.rk_efe}º</small></td>
        <td>${hoje}</td></tr>`;
    }).join("");
    return `<div class="hq-time"><p class="hq-def"><b>${esc(t)}</b> <small class="muted">ataca contra ${esc(adv)} — ${esc(adv)} nos últimos 10 jogos:</small> ${zonasDef(ps)}</p>
      <div class="tbl-wrap"><table class="hq-tab"><thead><tr><th>Jogador <small>(ordem = quem mais arremessa)</small></th><th>Finaliza<small>com quem ainda joga hoje</small></th><th>Matchup<small>1º = defesa mais fácil p/ ele</small></th><th>Hierarquia<small>arremessos vs normal</small></th><th>Pontos<small>esperado (medido)</small></th><th>Hoje<small>arremessos · × normal/min</small></th></tr></thead><tbody>${linhas}</tbody></table></div></div>`;
  };
  return `<details class="def-box hq-box" data-k="hier"${aberto("hier")}><summary class="muted">Matchup e hierarquia: quem a defesa favorece e quem está assumindo hoje</summary>
    ${times.map(tabela).join("")}
    <p class="hint"><b>Matchup</b> = quão bem a defesa adversária defende as zonas de onde ELE pontua (aproveitamento cedido por zona nos últimos 10 jogos ÷ liga, pesado pelos pontos dele em cada zona nos últimos 30); posição entre as 30 defesas, 1º = a mais fácil para ele (<span style="color:var(--good)">1º–10º</span> / <span style="color:var(--bad)">21º–30º</span>). <b>Hierarquia</b> = para onde a defesa empurra os arremessos (volume cedido por zona ÷ liga, pesado pelos arremessos dele): positivo = ele deve arremessar mais que o normal mesmo que o matchup seja ruim. <b>Pontos</b> = os dois juntos + lances livres, já encolhido pelo que se mediu (só 46% do índice aparece no jogo). Medido em 22,9 mil jogadores-jogo 2025-27: a defesa muda mesmo onde se arremessa e o aproveitamento, mas a linha da DK já precifica isso antes do jogo — serve para ler o jogo, não como vantagem pré-jogo. <b>Hoje</b>: arremessos e pontos por minuto ÷ o normal dele. 👑 <b>rei da noite</b> = arremessos E pontos ≥ 1,4× (8+ min, 5+ arremessos): no intervalo, quem está assim arremessa 1,06×, pontua 1,08× por minuto e joga 1,11× os minutos no 2º tempo, e explode (2º tempo ≥ 1,5× o normal) em 32% × 22% de quem está no ritmo; quente sem arremessar mais volta ao normal. ⇧ <b>banco</b> = reserva jogando 25%+ acima do esperado e produzindo (no 2º tempo joga 1,13× os minutos). A linha justa já usa o começo dele em pontos; o volume de arremessos não entra nela.</p></details>`;
}

// 14/11/2026 (pedido do usuário): quadro de consulta embaixo do Painel — o que cada defesa cede nos últimos 10 jogos
// (lance a lance/box da ESPN, defesa_times.py) + notas dos prints (pick-and-roll, marcação individual…). 1º = cede mais.
const DEF_LINHAS = [
  ["pts", "Pontos cedidos"], ["pts_perto", "Pontos perto da cesta"], ["tpm", "Cestas de 3"], ["tpa", "Tentativas de 3"],
  ["canto3", "3 do canto"], ["cs", "Catch-and-shoot"], ["pullup", "Pull-up"], ["meia", "Meia distância"], ["fta", "Lances livres"],
  ["reb", "Rebotes do adversário"], ["oreb_pct", "Rebote ofensivo cedido", 1], ["dreb_pct", "Rebote defensivo cedido", 1],
  ["ast", "Assistências"], ["ast_pct", "Cestas assistidas", 1], ["ast3", "Assistências para o 3"], ["astp", "Assistências perto da cesta"],
  ["tov", "Perdas de bola do adversário", 0, 1], ["poss", "Ritmo (posses)", 0, 1],
];
const DEF_MUITO = 10, DEF_POUCO = 21, DEF_RES = 5;  // cor: 1º–10º verde (Over), 21º–30º vermelho (Under); resumo só os 5 das pontas
function defesaHtml(g) {
  const D = g.defesa || {};
  const [a, b] = [g.fora, g.casa];
  if (!D[a] && !D[b]) return "";
  const N = (g.notas_defesa || {});
  const cel = (d, k, pct) => {
    const v = d?.[k];
    if (!v) return `<td class="muted">–</td>`;
    const [val, rel, pos] = v;
    const cls = pos <= DEF_MUITO ? " def-muito" : pos >= DEF_POUCO ? " def-pouco" : "";
    const r = Math.round(100 * rel);
    return `<td class="num${cls}">${pct ? `${(100 * val).toFixed(1).replace(".", ",")}%` : String(val).replace(".", ",")} <small>${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}% · ${pos}º</small></td>`;
  };
  // resumo: quem ataca contra quem, o que a defesa cede muito / pouco (sem o ritmo, que é dos dois)
  const resumo = (def, atq) => {
    const d = D[def];
    if (!d) return "";
    const it = DEF_LINHAS.filter(([k, , , neutro]) => !neutro && d[k]);
    const muito = it.filter(([k]) => d[k][2] <= DEF_RES).sort((x, y) => d[x[0]][2] - d[y[0]][2]).map(([k, r]) => `${r.toLowerCase()} (${d[k][2]}º)`);
    const pouco = it.filter(([k]) => d[k][2] >= 31 - DEF_RES).sort((x, y) => d[y[0]][2] - d[x[0]][2]).map(([k, r]) => `${r.toLowerCase()} (${d[k][2]}º)`);
    const notas = (N[def] || []).map((t) => `<li class="muted">${esc(t)}</li>`).join("");
    return `<div class="def-res"><b>${esc(atq)}</b> <small class="muted">ataca contra ${esc(def)}</small>
      ${muito.length ? `<div><span style="color:var(--good)">▲ ${esc(def)} cede muito:</span> ${esc(muito.join(" · "))}</div>` : ""}
      ${pouco.length ? `<div><span style="color:var(--bad)">▼ ${esc(def)} cede pouco:</span> ${esc(pouco.join(" · "))}</div>` : ""}
      ${notas ? `<ul class="def-notas">${notas}</ul>` : ""}</div>`;
  };
  const nj = (t) => (D[t]?.jogos ? ` <small class="muted">(${D[t].jogos} j)</small>` : "");
  return `<details class="def-box" data-k="defesa"${aberto("defesa")}><summary class="muted">Matchup das defesas: o que cada time cede (últimos 10 jogos)</summary>
    <div class="def-resumos">${resumo(b, a)}${resumo(a, b)}</div>
    <div class="def-wrap"><table class="def-tab"><thead><tr><th></th><th>${esc(b)} cede a ${esc(a)}${nj(b)}</th><th>${esc(a)} cede a ${esc(b)}${nj(a)}</th></tr></thead><tbody>
    ${DEF_LINHAS.map(([k, r, pct]) => `<tr><td>${r}</td>${cel(D[b], k, pct)}${cel(D[a], k, pct)}</tr>`).join("")}</tbody></table></div>
    <p class="hint">Por jogo (ou %), quanto acima/abaixo da média da liga e posição entre os 30 (1º = o que mais cede). Cor sempre no sentido da estatística: <span style="color:var(--good)">verde</span> = 1º a 10º (a favor do Over), <span style="color:var(--bad)">vermelho</span> = 21º a 30º (a favor do Under); o resumo de cima lista só os 5 das pontas (fora as perdas e o ritmo). Perdas de bola do adversário em verde = Over em perdas dele; ritmo em verde = mais posses, Over em tudo. Lance a lance da ESPN: catch-and-shoot ≈ arremesso "Jump Shot", pull-up = "Pullup/Step Back", perto da cesta = menos de 10 pés. Rebote ofensivo cedido = % dos erros do adversário que ele pega de volta; rebote defensivo cedido = % dos erros deste time que o adversário pega. As notas em cinza vêm dos prints (pick-and-roll, marcação individual, transição: o lance a lance não mede). Consulta: não entra na linha justa.</p></details>`;
}

const LEGENDA = () => `<details class="como-ler" data-k="como-ler"${aberto("como-ler")}><summary class="muted">Como ler o Painel</summary><p class="hint">Em cada estatística: <b>feito</b> / <b>deveria</b> (ritmo normal dele × minutos que já jogou) e a barra do ritmo (meio = no ritmo; <span style="color:var(--sig-o)">azul</span> = 15%+ acima, <span style="color:var(--sig-u)">laranja</span> = 15%+ abaixo; borda = 40%+). Embaixo: <b>linha justa</b> estimada para o fim × linha da DraftKings antes do jogo (<i>proj</i> = sem linha: até 20 min previstos, o ritmo por minuto dele; senão a projeção do Edgely, em pontos a média dos dois). Linha justa = feito + ritmo × minutos que faltam; ritmo = normal dele (linha da DK ÷ minutos esperados) misturado com o de hoje (peso de hoje = min ÷ (min + K), K 100 em pontos e 60 no resto); minutos que faltam = pela rotação dele: nos 10 jogos anteriores em que, neste mesmo momento, ele estava no mesmo lugar (em quadra, ou no banco há pelo menos o mesmo tempo), quanto jogou depois; enquanto ele não volta do banco a linha vai caindo, se volta antes do normal sobe (sem jogos parecidos: o esperado dos quartos que faltam, com ajuste por ter jogado a mais ou a menos até aqui), e, por cima, fatores calibrados em ~1.400 jogos para minutos e ritmo conforme o momento, o placar projetado do time (placar + handicap pelo tempo que falta) e o papel dele: titular pesado perdendo/ganhando por 21+ no Q4 joga ~0,4–0,6 do previsto, parelho no fim ~1,3; assistências e cestas de 3 rendem menos que a linha, e o PRA é a soma das três. Minutos: jogou / esperado até agora · fim previsto; Q1–Q4 = minutos reais no quarto / esperados antes do jogo (total da nossa projeção de minutos — últimos jogos no time, quem está fora hoje, 240 min por time — repartido pela rotação dele nos últimos 10 jogos; quarto encerrado com 2+ min de diferença em cor; o quarto em andamento tem borda; os que faltam mostram só o esperado). Os minutos que faltam usam esses quartos. <b>Rotação agora</b> (Q1–Q3, só rotação regular — saídas nos jogos parecidos variando até 3 min; medido em 420 mil momentos de 2025-27): <i>⏱ sai em ~X</i> = saída típica em até 2 min (senta nos 2,5 min seguintes em 67–81%, contra 33% em qualquer momento); <i>⚠ +X além do normal</i> = passou 1–4 min da saída típica (67–78%); <i>🪑 sentou há X · volta ~Y</i> = acabou de sentar. A linha da casa costuma cair em salto quando ele senta (e mais ainda se o placar abre junto). <b>Selo ao lado do nome</b> (min ✓ / ~ / ?): confiança nos minutos previstos (σ dos minutos ÷ previsto, medido em ~49 mil jogadores-jogo: variação dele nos últimos 10, fontes que discordam, sem linha na DK, reserva); passe o mouse para ver o motivo e o risco; "fim ~X ± Y" = minutos no fim com a incerteza do que falta. Compare a linha justa com a linha ao vivo da casa. <b>FD ao vivo</b> (30/11): embaixo da justa, a linha da FanDuel (senão a DK) com as odds de Over e Under; a justa sublinhada é a <i>mista</i> (nossa + FD). O fundo da célula é o <b>EV real</b> (chance pela justa mista contra a odd da FD, com margem): claro = 10%+, médio = 15%+, forte com ★ = 20%+ (verde = Over; vermelho tracejado = Under, que não se confirmou no teste contra a FD); ⏳ = o lance dele foi há 30 s ou menos ou a FD não mudou o preço depois dele — a casa segura a aposta, espere. <b>Regras refinadas</b> (30/11): <i>📐 regra +X%</i> = a situação cumpre uma regra que ganhou da FD nas duas metades da temporada (2026-27, 269 jogos, aposta na odd da FD 30 s depois, EV ≥ 6%); <i>🔥</i> e faixa dourada = ROI acima de 27% ou rebotes Over com a <b>calibração dele concordando</b> (o ±X pp ao lado da justa ≥ +3 pp: +20% no teste, +26% quando forte); <i>⚠ cal −Xpp</i> = Over de rebotes, assistências ou PRA com a calibração dele em −10 pp ou menos (a nossa justa costuma ficar alta para ele: no teste esses Over renderam ~0) — fica sem destaque especial. As regras <b>se sobrepõem</b> (a mesma aposta costuma cumprir várias, ex.: "Q3–Q4 + titular em quadra" e "só no Q4"): os ROIs não se somam — vale o da mais forte; "+1 sobreposta" avisa quando há outra. Passe o mouse para ver cada regra com o ROI, o número de apostas e as duas metades. <b>±X pp ao lado da justa</b> (24/11): calibração dele nesta temporada nessa estatística = Over real × Over esperado pelo modelo contra a nossa justa, no jogo todo (4+ jogos; verde = a justa dele costuma ficar baixa, vermelho = alta, apagado = dentro do acaso); só informa, não muda a justa. <b>Rotação</b> (só na célula com sinal): Over → 🔄 volta ~X (no banco, perto da volta típica) / ⏳ volta ~X (esperar) / 🔄 acabou de voltar / ⚠ perto de sentar (se o substituto for à mesa, não entre); Under → 🔻 fim do trecho / ⚠ vai voltar (evitar). Passe o mouse para os números do teste. Estimativa simples, não calibrada contra linhas ao vivo. Atualiza a cada 10 s com a aba aberta (abas escondidas não buscam; as odds da FD/DK são divididas entre as abas abertas).</p>
<p class="hint"><b>Chance agora</b> (blowout = o time tira os titulares com 1:30+ faltando; clutch apertado = titulares até o fim e placar até 6 a 2:00): tabela da liga por minuto × placar em 2.448 jogos, com o placar projetado pelo handicap do dia e o fator do técnico (2025-26 + 2026-27, encolhido). <b>Linha justa calibrada</b> (11/11): além da rotação e do placar, entram fatores medidos em ~1.400 jogos com linha e conferidos fora da amostra: estrela nº 1/nº 2 conforme o placar (no parelho rende mais desde o Q3), faltas (por grande/outro, quarto e nº de faltas), formato individual de pontos (232 jogadores com 80+ jogos), começo dele (feito ÷ deveria) × momento × placar e, em pontos e cestas de 3, quente com o time frio. Os antigos insights ↑/↓ e os sinais com alvo foram desligados: o que deles se sustentou já está dentro da linha justa. Compare a justa com a linha ao vivo da casa (aba Casa × Painel).</p></details>`;

// a análise do dia mudou no site (padroes.js confere a cada 2 min): baixa as tabelas de novo junto
export function recarregarTabelas() { PAINEL.pol = PAINEL.cm = PAINEL.cal = null; }
// "análise das HH:MM" (as duas abas mostram, para ver que estão com a mesma versão)
export const horaAnalise = (dia) => (dia?.gerado_em ? new Date(dia.gerado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "?");
// tabelas do Painel (política dos técnicos, chance de blowout/clutch, calibração da linha justa), baixadas uma vez
// 01/12/2026 (usuário: o Painel ficou em "carregando…"): as tabelas eram baixadas uma depois da outra e o Painel só
// desenhava depois da calibração dos jogadores (3,7 MB, ~13 s logo depois de uma publicação). Agora vão em paralelo e,
// com esperarCj = false (Painel, Celular, Casa × Painel, que se redesenham a cada 10 s), a calibração dos jogadores chega
// em segundo plano: o "±pp" aparece no redesenho seguinte. O Simulador (desenho único) continua esperando.
export async function tabelasPainel(esperarCj = true) {
  const pegar = (u, so200 = false) => fetch(u, { cache: "no-cache" }).then((r) => (so200 && !r.ok ? {} : r.json())).catch(() => ({}));
  // calibração do jogador ao lado da justa (24/11; refeita todo dia às 13 h pela rotina da calibração)
  if (!PAINEL.cj && !PAINEL.cjP) {
    PAINEL.cjP = pegar("data/padroes/calibracao/jogadores.json", true).then((d) => { PAINEL.cj = d; }).finally(() => { PAINEL.cjP = null; });
  }
  // insights antigos (insights_painel/jogador/time) DESLIGADOS em 11/11: foram medidos contra a justa antiga e contavam
  // duas vezes o que a justa calibrada já tem; o que ainda se sustentou (começo × momento × placar, quente com o time)
  // virou fator da própria justa (calibra_justa.json). Setas, alvos e sinais ficam vazios.
  PAINEL.ins = PAINEL.ins || {}; PAINEL.jog = PAINEL.jog || {}; PAINEL.tim = PAINEL.tim || {};
  const [pol, cm, cal] = await Promise.all([
    PAINEL.pol || pegar("data/padroes/cenarios.json"),
    PAINEL.cm || pegar("data/padroes/chance_minuto.json"),
    PAINEL.cal || pegar("data/padroes/calibra_justa.json"),
  ]);
  Object.assign(PAINEL, { pol, cm, cal });
  // achados dos estudos por time (10/12/2026; cifrado): espera só com o login feito (antes, decifrar aguardaria a senha)
  const ach = ACHADOS_NA_TELA ? carregarAchados() : null; // 21/12/2026: chips fora do site (achados.js)
  if (ach && globalThis.TP_ACESSO?.token?.()) await ach;
  if (esperarCj && PAINEL.cjP) await PAINEL.cjP;
}

// Simulador (18/11/2026, pedido do usuário): o MESMO quadro do Painel com um summary congelado num momento do jogo
// (js/simulador.js monta o summary). Devolve o HTML, a lateral da rotação e o contexto (feito/justa/pré por jogador).
export function painelCongelado(g, s, alr = null) {
  const antes = { parada: PAINEL.parada, rail: PAINEL.rail, ctx: PAINEL.ctx, gid: PAINEL.gid, mkJ: PAINEL.mkJ, alrModo: PAINEL.alrModo, alrObs: PAINEL.alrObs };
  PAINEL.alrModo = alr; // "sim" no replay (11/12: alertas); o quadro sorteado não tem
  PAINEL.alrObs = null;
  PAINEL.parada = "quadro congelado";
  PAINEL.mkJ = null; // o simulador não mostra o mercado de agora
  PAINEL.rail = "";
  try {
    const html = jogoHtml(g, s) + defesaHtml(g);
    return { html, rail: PAINEL.rail, ctx: PAINEL.ctx, alr: PAINEL.alrObs };
  } finally { Object.assign(PAINEL, antes); }
}
export { ligarDetalhes, paradaDe, quandoTxt as quandoPainel, radarRotacao };

export async function mostrarPainel(el, dia, espn, forcar = false) {
  if (!dia || PAINEL.carregando || document.hidden) return;
  PAINEL.carregando = true;
  try {
    await tabelasPainel(false);
    // duas áreas: a do jogo (refeita a cada 10 s) e a do registro (o formulário não é apagado enquanto se digita)
    if (!el.querySelector("#pn-vivo")) {
      el.innerHTML = `<div id="pn-vivo"><p class="muted">buscando o jogo…</p></div><div id="pn-reg"></div>`;
      el.querySelector("#pn-vivo").addEventListener("click", (ev) => {
        const al = ev.target.closest("[data-al]"); // alertas da FD (coluna da esquerda): abrir o jogo, só Over, som
        if (al) { ev.preventDefault(); alClique(al.dataset.al, al.dataset.alv); return; }
        const lj = ev.target.closest("[data-loot-jogo]"); // Loot: achado aceso em outro jogo → abre o jogo
        if (lj) {
          PAINEL.sel = lj.dataset.lootJogo;
          try { localStorage.setItem("traderpoly.painel", PAINEL.sel); } catch { /* sem armazenamento */ }
          PAINEL.carregando = false;
          mostrarPainel(PAINEL.args.el, PAINEL.args.dia, PAINEL.args.espn, true);
          return;
        }
        const td = ev.target.closest("td[data-aid]");
        if (td) preencher(el.querySelector("#pn-reg"), td.dataset.aid, td.dataset.k);
      });
    }
    const vivo = el.querySelector("#pn-vivo"), reg = el.querySelector("#pn-reg");
    PAINEL.args = { el, dia, espn };
    try { PAINEL.sb = await espn(`/scoreboard?dates=${dia.data.replaceAll("-", "")}`); } catch { /* fica com o anterior */ }
    const ids = dia.jogos.map((g) => g.id);
    if (!ids.includes(PAINEL.sel)) {
      const st = (id) => PAINEL.sb?.events?.find((e) => e.id === id)?.competitions?.[0]?.status?.type?.state;
      PAINEL.sel = ids.find((id) => st(id) === "in") || ids.find((id) => st(id) === "pre") || ids[0];
    }
    const g = dia.jogos.find((x) => x.id === PAINEL.sel);
    if (forcar || PAINEL.sum?.header?.id !== g.id || !PAINEL.sum?.header?.competitions?.[0]?.status?.type?.completed) {
      try { PAINEL.sum = await espn(`/summary?event=${g.id}`); } catch { if (PAINEL.sum?.header?.id !== g.id) PAINEL.sum = null; }
    }
    const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const sumG = PAINEL.sum?.header?.id === g.id ? PAINEL.sum : null;
    PAINEL.parada = paradaDe(g.id, sumG?.header?.competitions?.[0]?.status, sumG?.plays);
    PAINEL.rail = "";
    const mv = await mercadoVivo().catch(() => null);
    PAINEL.mkJ = linhasDoJogo(mv, g); // sempre: a justa mista usa (o botão só mostra a linha)
    if (ALERTAS_ON) alertasTodos(dia, espn, mv, g, sumG); // alertas da FD de todos os jogos (desligados em 04/12)
    let rr = { rail: "", faixa: "" };
    try { rr = radarRotacao(dia, espn, g, sumG); } catch (e) { console.error("radar da rotação", e); } // nunca derruba o Painel
    lootTodos(dia, espn, g); // Loot: os outros jogos ao vivo (o aberto entra pelo quadro logo abaixo)
    PAINEL.alrModo = "vivo"; // 11/12: sino dos alertas ao lado do nome e o estado de cada jogador para eles
    let corpo, alrSel = null;
    try { corpo = jogoHtml(g, sumG).replace("<!--RADAR-->", rr.faixa); alrSel = PAINEL.alrObs; } finally { PAINEL.alrModo = null; PAINEL.alrObs = null; }
    const rolagem = vivo.querySelector(".pn-esq")?.scrollTop || 0; // a coluna é refeita a cada 10 s: mantém onde estava
    vivo.innerHTML = `<aside class="pn-rail pn-esq"><div class="rail-tit">Jogos do dia</div>${seletor(dia)}<small class="muted">atualizado às ${hora} · análise das ${horaAnalise(dia)}</small>${rr.rail}${ALERTAS_ON ? `<div class="al-wrap">${alFeedHtml()}</div>` : ""}${botaoMup()}${botaoMk()}</aside><aside class="pn-rail pn-dir">${lootCaixa("vivo", "loot-rail", g.id)}${PAINEL.rail || ""}</aside><div class="painel-topo">${seletor(dia)}<small class="muted pn-hora">atualizado às ${hora} · análise das ${horaAnalise(dia)}</small>${botaoMup()}${botaoMk()}${lootCaixa("vivo", "loot-topo", g.id)}${ALERTAS_ON ? `<details class="al-topo" data-k="alertas"${aberto("alertas")}><summary>Alertas FD de todos os jogos</summary><div class="al-wrap">${alFeedHtml()}</div></details>` : ""}</div>${faixaVazia("vivo")}${corpo}${defesaHtml(g)}${LEGENDA()}`;
    const esq = vivo.querySelector(".pn-esq");
    if (esq) esq.scrollTop = rolagem;
    ligarDetalhes(vivo);
    ligarAlertas();
    vigiarAlertasVivo(dia, espn, alrSel).catch((e) => console.error("alertas", e)); // nunca derruba o Painel
    const bar = document.querySelector(".bar"); // a barra de jogos gruda logo abaixo do cabeçalho fixo do site
    if (bar) document.documentElement.style.setProperty("--bar-h", `${bar.offsetHeight}px`);
    for (const b of vivo.querySelectorAll("[data-mup]")) b.onclick = () => {
      PAINEL.mup = !PAINEL.mup;
      try { localStorage.setItem("traderpoly.painel.mup", PAINEL.mup ? "1" : "0"); } catch { /* sem armazenamento */ }
      PAINEL.carregando = false;
      mostrarPainel(el, dia, espn, false);
    };
    for (const b of vivo.querySelectorAll("[data-mk]")) b.onclick = () => {
      PAINEL.mkOn = !PAINEL.mkOn;
      try { localStorage.setItem("traderpoly.painel.mk", PAINEL.mkOn ? "1" : "0"); } catch { /* sem armazenamento */ }
      PAINEL.carregando = false;
      mostrarPainel(el, dia, espn, false);
    };
    for (const b of vivo.querySelectorAll("[data-jogo]")) b.onclick = () => {
      PAINEL.sel = b.dataset.jogo;
      try { localStorage.setItem("traderpoly.painel", PAINEL.sel); } catch { /* sem armazenamento */ }
      PAINEL.carregando = false;
      vivo.querySelector(".placar-vivo")?.insertAdjacentHTML("afterend", `<p class="muted">carregando…</p>`);
      mostrarPainel(el, dia, espn, true);
    };
    if (PAINEL.ctx) PAINEL.ctx.data = dia.data; // data do jogo (dia da análise), não a do registro
    try { await resolverPendentes(espn, PAINEL.sum); } catch { /* tenta na próxima */ }
    atualizarRegistro(reg, PAINEL.ctx);
  } finally { PAINEL.carregando = false; }
}
