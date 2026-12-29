// Aba "Casa × Painel" de padroes.html (11/11/2026, pedido do usuário): as odds AO VIVO que o coletor (js/campeon.user.js)
// capturou na CampeonBet (e nas outras casas do coletor) comparadas com a linha justa do Painel naquele momento.
// A coleta chega pelo endereço (#campeon=…, botão "Abrir a comparação" do coletor v1.19) ou pela aba Casas × DK de
// props.html (mesmo localStorage "casas-coleta"; esta aba percebe a gravação na hora pelo evento "storage").
// Mostra só a linha justa do Painel (feito + ritmo × minutos que faltam, `estimar`) − a linha da casa (usuário, 11/11: "é só
// isso"; a 1ª versão com chance/EV/desvio era informação demais). Combos P+A/P+R/R+A = soma das justas. NÃO calibrado.
import { aplicarUso, temUso } from "./uso.js";
import { esc } from "./formato.js";
import { nomeChave } from "./core.js";
import { CASAS, STATS, OUTRO, PARCIAL, palavras, temNome, porSobrenome } from "./campeon.js";
import { NOMES, mercadoVivo, linhasDoJogo, semMargemLinha, chanceNaLinha, erroMercado, CASAS_MERCADO, ultimosLances } from "./mercado.js";
import { coletasAuto, abasAuto, casaAutoInstalada, ligarCasaAuto, mudancas, desenhou, medida, SEM_SINAL_MS, AUTO, pausado, temPausa, alternarPausa, lerSo, lerTodos } from "./casaauto.js";
import { ESTATS, relogio, lerBox, estimar, ajusteQ4, minEspDe, sinaisJogo, agoraDe, placarProj, estrelasDe, quentesDoJogo, chanceLinha, chanceLinhaPre, confMin, seloMin, matchupChip, cacaChip, horaAnalise, rotacaoInfo, rotacaoAgora, rotCtx, rotLado, rotVivo, rotBarra, rotClasse, tabelasPainel, calJog, calJogOnde, handicapTime, misturarEst, comboNaLinha, nivelEV, regrasFD, regraBadge, ritmoRegra, calRegra, espacoFD, espacoBadge, FIRME_S } from "./painel.js";

const DE_TIPO = { points: ["pts"], rebounds: ["reb"], assists: ["ast"], threes: ["tpm"], pra: ["pra"], pa: ["pts", "ast"], pr: ["pts", "reb"], ra: ["reb", "ast"] };
const NOME_K = { pts: "Pontos", reb: "Rebotes", ast: "Assistências", tpm: "Cestas de 3", pra: "PRA", pa: "P+A", pr: "P+R", ra: "R+A" };
const VELHA_MIN = 3;
const ST = { resumos: new Map(), buscado: new Map(), dados: null, mv: null, carregando: false, partes: new Map(), html: new Map(), multi: "" };
// ordem da tabela (12/11/2026, usuário: "ordenar por EV, as de maior EV no topo"): ev (padrão) | dif | nome
// 03/12/2026 (usuário): todos os jogos numa tabela só, ordenada por EV (ev = o nosso, evm = pelo mercado)
let ORDEM = (() => { try { const o = localStorage.getItem("traderpoly.casa.ordem"); return o === "evm" || o === "cen" ? o : "ev"; } catch { return "ev"; } })();
// 03/12/2026 (usuário): mostrar só Over ou só Under pela justa (j), pelo mercado (m) ou pelos dois juntos; null = todos
let FILTRO = (() => { const l = (v) => (v === "O" || v === "U" ? v : null); try { const f = JSON.parse(localStorage.getItem("traderpoly.casa.filtro") || "{}"); return { j: l(f?.j), m: l(f?.m) }; } catch { return { j: null, m: null }; } })();
const ladoPos = (evO, evU) => (evO > 0 ? "O" : evU > 0 ? "U" : null); // lado com EV positivo
const passaFiltro = (it) => (!FILTRO.j || it.fj === FILTRO.j) && (!FILTRO.m || it.fm === FILTRO.m);
const EV_SUSPEITO = 0.3;
const evMax = (w) => (w.segura ? -Infinity : Math.max(w.evO ?? -Infinity, w.evU ?? -Infinity)); // em espera (⏸) não disputa o topo
const evMerc = (w) => (w.segura ? -Infinity : Math.max(w.mk?.evO ?? -Infinity, w.mk?.evU ?? -Infinity));
const num = (v, c = 1) => (v == null || !Number.isFinite(v) ? "–" : Number(v).toFixed(c).replace(".", ","));
const hhmm = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

// 16/12/2026 (usuário): antes do jogo, a projeção do NOSSO CENÁRIO (aba Cenário dos Funis: média → hoje pelo elenco, minutos
// e defesa) ao lado da linha da casa. data/cenarios/<dia>.enc (cifrado; as rodadas agendadas refazem). Só pontos, rebotes,
// assistências e as somas: o cenário mede tentativas de 3, não cestas (acerto de 3 é sorte).
const CEN = { dia: null, em: 0, mapa: null, pend: null };
function carregarCenario(data) {
  if (!data || !window.TP_ACESSO) return Promise.resolve(null);
  if (CEN.dia === data && Date.now() - CEN.em < 5 * 60e3) return Promise.resolve(CEN.mapa);
  return (CEN.pend ||= window.TP_ACESSO.decifrar(`data/cenarios/${data}.enc`).then((o) => {
    const m = new Map();
    for (const g of o.jogos || []) for (const L of g.lados || []) for (const j of L.jog || []) m.set(nomeChave(j.nome), j);
    return m;
  }).catch(() => null).then((m) => { Object.assign(CEN, { dia: data, em: Date.now(), mapa: m, pend: null }); return m; }));
}
// projeção do cenário na estatística da linha (somas: pontos + rebotes + …). z = (cenário − linha) ÷ o ± da linha justa
// (a variação normal dele ali; sem ele, √projeção): a ordem "cenário". Em % da linha, 0,4 rebote numa linha de 2,5 passava
// na frente de 2 pontos numa de 20.
function cenarioVal(c, r, dp) {
  const ks = r.k === "pra" ? ["pts", "reb", "ast"] : r.ks;
  if (!c || ks.some((k) => !Array.isArray(c[k]))) return null;
  const hoje = ks.reduce((t, k) => t + c[k][1], 0), med = ks.reduce((t, k) => t + c[k][0], 0), dif = hoje - r.L;
  return { ks, hoje, med, dif, z: dif / (dp > 0 ? dp : Math.sqrt(Math.max(hoje, 1))) };
}
function cenarioHtml(c, r, v) {
  if (!c) return `<span class="muted" title="Sem projeção do cenário para ele (menos de 12 min na conta, fora da conta ou o cenário do dia ainda não saiu).">—</span>`;
  if (!v) return `<span class="muted" title="O cenário projeta só pontos, rebotes, assistências e as somas. Cestas de 3: ele mede tentativas, e o acerto é sorte.">—</span>`;
  const { ks, hoje, med, dif, z } = v;
  const cf = ks.length === 1 && c[ks[0]][2] ? ` · confronto ${c[ks[0]][2] > 0 ? "+" : "−"}${Math.abs(c[ks[0]][2])}%` : "";
  const tip = `Projeção do cenário do jogo (aba Cenário da página Funis): média da temporada ${num(med)} → hoje ${num(hoje)}, com ${num(c.min, 0)} min (normal dele ${num(c.min0, 0)})${cf}. Serve para entender o jogo; pré-jogo a linha da DK/FD costuma saber mais que qualquer projeção.`;
  const d = Math.abs(dif) < 0.05 ? `<span class="muted">= casa</span>` : `<b style="color:${dif > 0 ? "var(--sig-o)" : "var(--sig-u)"}">${dif > 0 ? "▲ +" : "▼ −"}${num(Math.abs(dif))}</b> <span class="muted" title="diferença ÷ o ± da linha justa (a variação normal dele nesta estatística): é por ela que a ordem &quot;cenário × casa&quot; organiza">vs casa · ${num(Math.abs(z), 2)} ±</span>`;
  return `<span title="${esc(tip)}"><b>${num(hoje)}</b> <span class="muted">· média ${num(med)}</span></span><small class="cv-dif">${d}</small>`;
}

function lerColetas() {
  try { return JSON.parse(localStorage.getItem("casas-coleta") || "null") || {}; } catch { return {}; }
}

// jogador do Painel citado no mercado (nome inteiro colado no texto ou as palavras do nome em qualquer ordem)
function acharJogEstrito(jogadores, texto) {
  const chave = nomeChave(texto), ws = new Set(palavras(texto));
  return jogadores.find((j) => { const k = nomeChave(j.nome); return k.length >= 6 && chave.includes(k); })
    || jogadores.find((j) => temNome(ws, palavras(j.nome)));
}
// 16/12/2026 (Stake, SAS × TOR): "Harrison Barnes" (fora da análise do dia) caía no Scottie Barnes pelo sobrenome e a
// linha dele (PRA 9,5) virava a do Scottie. O sobrenome (apelido × nome de registro) não vale se o candidato já foi
// achado pelo nome completo em outro mercado do mesmo jogo (tomados) ou se o texto traz o nome completo de OUTRO jogador
// conhecido do dia (cenário: elenco com 12+ min; lesões da análise).
function acharJog(jogadores, texto, tomados = new Set(), conhecidos = []) {
  const j = acharJogEstrito(jogadores, texto);
  if (j) return j;
  const s = porSobrenome(jogadores.map((x) => [x, palavras(x.nome)]), new Set(palavras(texto)));
  if (!s || tomados.has(s.aid)) return undefined;
  const chave = nomeChave(texto), ks = nomeChave(s.nome);
  return conhecidos.some((k) => k !== ks && chave.includes(k)) ? undefined : s;
}
function conhecidosDo(dia) {
  const v = new Set(CEN.dia === dia.data && CEN.mapa ? CEN.mapa.keys() : []);
  for (const g of dia.jogos || []) for (const l of Object.values(g.lesoes || {}).flat()) v.add(nomeChave(String(l).replace(/\s*\(.*$/, ""))); // "Nome (Out)"
  return [...v].filter((k) => k.length >= 6);
}

// linhas da coleta → [{casa, g, j, k, L, O, U, em, mercado}]; o jogo é o da análise do dia com mais jogadores citados
function linhasDaColeta(coletas, dia) {
  const out = [], sem = [], lendo = new Set();
  let conhec = null;
  // leitura automática primeiro: o jogo que ela está lendo não usa a captura manual da mesma casa
  const fila = [...Object.entries(coletasAuto()), ...Object.entries(coletas)].flatMap(([casa, co]) => (co?.eventos || []).map((ev) => [casa, co, ev]));
  for (const [casa, co, ev] of fila) {
    const textos = (ev.mercados || []).map((m) => m.nome + " " + (m.opcoes || []).map((o) => o.nome).join(" "));
    // captura velha (> 8 h) não entra: jogo de ontem pode cair no de hoje pelo sobrenome (13/11: Overtime das 00:08,
    // "Bridges" de CHA virou Mikal Bridges do NY com EV +42%)
    if (Date.now() - (ev.em || co.em || 0) > 8 * 3600e3) { sem.push(`${CASAS[casa] || casa}: ${ev.nome} (captura antiga, capture de novo)`); continue; }
    // o jogo é escolhido só por nome completo (sem o sobrenome) e precisa de 2+ jogadores dele
    const estrito = (js, t) => { const ch = nomeChave(t), ws = new Set(palavras(t)); return js.some((j) => { const k = nomeChave(j.nome); return (k.length >= 6 && ch.includes(k)) || temNome(ws, palavras(j.nome)); }); };
    let g = null, max = 0;
    for (const x of dia.jogos) {
      const n = textos.filter((t) => estrito(x.jogadores, t)).length;
      if (n > max) { max = n; g = x; }
    }
    if (max < 2) g = null;
    if (!g) { if ((ev.mercados || []).length) sem.push(`${CASAS[casa] || casa}: ${ev.nome} (nenhum jogador da análise do dia)`); continue; }
    if (ev.auto) lendo.add(`${casa}|${g.id}`);
    else if (lendo.has(`${casa}|${g.id}`)) continue;
    const tomados = new Set(textos.map((t) => acharJogEstrito(g.jogadores, t)?.aid).filter((a) => a != null));
    conhec ||= conhecidosDo(dia);
    ev.mercados.forEach((m, i) => {
      const nm = m.nome.toLowerCase();
      if (PARCIAL.test(nm) || OUTRO.test(nm)) return;
      const tipo = STATS.find(([, ok]) => ok(nm))?.[0];
      const ks = DE_TIPO[tipo];
      const j = ks && acharJog(g.jogadores, textos[i], tomados, conhec);
      if (!j) { sem.push(`${CASAS[casa] || casa}: ${m.nome}`); return; }
      for (const p of [...(m.pares || []), ...(m.soMais || []), ...(m.susp || [])]) out.push({ casa, g, j, k: ks.length === 1 ? ks[0] : tipo, ks, L: p.L, O: p.O, U: p.U, em: m.em || ev.em || co.em, mercado: m.nome.split(" | ")[0], x: p.x || null, ev: ev.nome });
    });
  }
  // escada (várias linhas do mesmo jogador × estatística na mesma casa): fica a linha principal da casa, a de odds mais
  // equilibradas — nunca a de maior EV escolhida a dedo (garimparia o erro do modelo)
  const grupos = new Map();
  for (const r of out) { const k = `${r.casa}|${r.g.id}|${r.j.aid}|${r.k}`; (grupos.get(k) || grupos.set(k, []).get(k)).push(r); }
  const linhas = [...grupos.values()].map((gr) => {
    // marco (só o Mais, Betcoin "8+") só entra se não houver linha com os dois lados; entre marcos, o de odd mais perto de 2
    const eq = (x) => (!x.O && !x.U ? 99 : x.O && x.U ? Math.abs(1 / x.O - 1 / x.U) : 9 + Math.abs(1 / (x.O || x.U) - 0.5));
    const r = gr.reduce((a, b) => (eq(b) < eq(a) ? b : a));
    return { ...r, escada: gr.length };
  });
  return { linhas, sem: [...new Set(sem)], todas: out };
}
// alertas de linha (11/12/2026, js/alertas.js): TODAS as linhas da leitura automática (a escada inteira, não só a principal),
// fresca = a janela da casa respondeu há ≤ SEM_SINAL_MS; at = o "Atual" que a casa mostra (só Stake)
export function linhasCasaAuto(dia) {
  if (!dia?.jogos) return [];
  const agora = Date.now();
  return linhasDaColeta({}, dia).todas.filter((r) => r.x && (r.O || r.U)).map((r) => ({ casa: CASAS[r.casa] || r.casa, gid: r.g.id, aid: r.j.aid, k: r.k, L: r.L, O: r.O, U: r.U, fresca: agora - r.x.vivo <= SEM_SINAL_MS, at: r.x.at ?? null }));
}

// leitura automática: por que a linha não vale agora (texto curto, explicação) ou null. "Atual" é o feito que a PRÓPRIA casa
// mostra na linha (só ao vivo): diferente do nosso, um dos dois está atrasado e o EV é falso
function esperaAuto(r, feito, vivoJ, st, uMs, agora) {
  const x = r.x;
  if (!x) return null;
  const s = Math.round((agora - x.vivo) / 1000);
  if (agora - x.vivo > SEM_SINAL_MS) return ["sem leitura", `A janela da casa não responde há ${s} s (fechada, minimizada ou dormindo). Sem EV até voltar.`];
  if (!r.O && !r.U) return ["suspensa", "A casa suspendeu os dois lados desta linha."];
  if (!vivoJ) return null;
  if (x.at != null && x.at > feito) return ["Painel atrasado", `A casa já conta ${x.at} e a ESPN ainda ${feito}: a linha justa não viu o último lance. Sem EV até a ESPN chegar.`];
  if (x.at != null && x.at < feito) return ["casa atrasada", `A casa ainda conta ${x.at} e a ESPN já ${feito}: linha de antes do lance, a casa deve mexer ou suspender.`];
  // Shuffle e Overtime não mostram o "Atual": linha que acabou de pular pode ser lance que a ESPN ainda não tem
  if (x.at == null && x.pulo && agora - x.pulo < PULO_MS) return ["linha pulou", `A casa trocou a linha há ${Math.round((agora - x.pulo) / 1000)} s: pode ser lance dele que a ESPN ainda não mostrou. Sem EV por ${PULO_MS / 1000} s.`];
  // a hora que vale é a da última MUDANÇA da linha (a da leitura é sempre agora); com o "Atual" já igual, folga de 8 s (sem ele, 4 s), porque
  // a casa pode mexer antes da hora oficial do lance
  if (uMs && x.mudou < uMs - (x.at != null ? 8000 : 4000)) return ["antes do lance", `Esta linha não muda desde ${hhmmss(x.mudou)}, antes do último lance dele nesta estatística (${hhmmss(uMs)}).`];
  const parado = /HALFTIME|END_PERIOD|END_OF/i.test(st?.type?.name || "");
  if (x.oc && !parado && agora - x.um > 60e3) return ["aba parada", `A janela da casa está escondida e a página não muda há ${Math.round((agora - x.um) / 1000)} s: pode ter parado de atualizar. Deixe uma faixa dela visível.`];
  return null;
}
const PULO_MS = 25e3;
const hhmmss = (ms) => new Date(ms).toLocaleTimeString("pt-BR");
// 03/12/2026 (usuário): uma cor só quando a linha justa e o mercado concordam no lado com EV positivo; fraca até ficar acesa
// FIRME_S segundos na mesma linha e lado, cheia depois (mesma espera das regras; mais de 16 s sem acender recomeça)
const CONC = new Map();
function concorda(chave, L, lado, agora) {
  if (!lado) { CONC.delete(chave); return null; }
  const c = CONC.get(chave);
  if (!c || c.L !== L || c.lado !== lado || agora - c.ult > 16000) { CONC.set(chave, { L, lado, t0: agora, ult: agora }); return agora; }
  c.ult = agora;
  return c.t0;
}
export const ladoConcorda = (evO, evU, mk) => (evO > 0 && mk?.evO > 0 ? "O" : evU > 0 && mk?.evU > 0 ? "U" : null);
const contTxt = (seg) => (seg < FIRME_S ? `${Math.floor(seg)}/${FIRME_S} s` : seg < 100 ? `${Math.floor(seg)} s` : `${Math.floor(seg / 60)} min`);
setInterval(() => {
  if (document.hidden) return;
  for (const e of document.querySelectorAll(".cv-cont[data-t0]")) {
    const seg = (Date.now() - e.dataset.t0) / 1000;
    e.textContent = contTxt(seg);
    e.closest("tr")?.classList.toggle("cv-firme", seg >= FIRME_S);
  }
}, 1000);

export function limparDadosCasa() { ST.dados = null; }

async function carregarDados() {
  if (ST.dados) return ST.dados;
  const ler = (u) => (u.includes("/-.json") ? Promise.resolve({}) : fetch(u, { cache: "no-cache" }).then((r) => r.json()).catch(() => ({}))); // insights antigos desligados (11/11)
  const [cm, ins, jog, pol, tim, cal, celulas] = await Promise.all(["chance_minuto", "-", "-", "cenarios", "-", "calibra_justa", "calibracao/celulas"].map((n) => ler(`data/padroes/${n}.json`)));
  await tabelasPainel(false).catch(() => null); // calibração do jogador por jogo (o mesmo +X pp do Painel)
  return (ST.dados = { cm, ins, jog, pol, tim, cal, celulas });
}

function placarHtml(g, s) {
  const comp = s?.header?.competitions?.[0];
  if (!comp) return `<b>${esc(g.fora)} @ ${esc(g.casa)}</b> <span class="muted">(sem placar da ESPN agora)</span>`;
  const sc = Object.fromEntries(comp.competitors.map((c) => [c.team.abbreviation, c.score]));
  return `<b>${esc(g.fora)} ${sc[g.fora] ?? ""} × ${sc[g.casa] ?? ""} ${esc(g.casa)}</b> <span class="muted">${esc(comp.status?.type?.shortDetail || "")}</span>`;
}

// lado de maior valor esperado: chance de acerto (ao vivo: dispersão dele; antes do jogo: odd da DK) e EV com a odd da casa
function chanceHtml(ch, evO, evU) {
  if (ch.semDK) return `<span class="muted" title="antes do jogo a chance vem da DraftKings; sem linha dela não há como estimar vantagem">sem DK</span>`;
  const over = (evO ?? -9) >= (evU ?? -9);
  const p = over ? ch.over : ch.under, ev = over ? evO : evU;
  if (ev == null) return "–";
  const cor = over ? "var(--sig-o)" : "var(--sig-u)";
  return `<span style="color:${cor}">${over ? "Mais" : "Menos"} ${Math.round(100 * p)}%</span> · <b style="color:${ev > 0 ? cor : "var(--ink-3)"}">EV ${ev > 0 ? "+" : "−"}${Math.round(Math.abs(100 * ev))}%</b>${ch.dk ? ` <span class="muted" title="antes do jogo a chance vem da odd sem margem da DraftKings">DK</span>` : ""}${ch.pl ? ` <span class="muted" title="antes do jogo, sem a linha da DK da análise (P+R, P+A, R+A ou jogador sem linha na ESPN): chance pelo mercado do PropLine (${ch.pl} sem margem, levada à linha da casa)">${ch.pl}</span>` : ""}`;
}

// Calibração da situação (23/11/2026, pedido do usuário): o jogador classificado agora — titular/reserva, com/sem linha DK,
// em quadra/banco, placar do time (até 6 / 7–14 / 15+) — e, nesta temporada, nessa mesma situação e minuto (±2 min), o
// Over contra a linha justa: real × esperado pelo modelo e a diferença (aba Calibração; celulas.json). Só informa: não
// mexe na justa nem no EV. Positivo = nessa situação a justa costuma ficar baixa (Over ganha mais que o modelo espera).
function calibSituacao(cel, k, tit, dk, quadra, mg, t, aid, time) {
  if (!cel?.c || t == null) return null;
  const am = Math.abs(mg ?? 0), pl = am <= 6 ? 0 : am < 15 ? 1 : 2;
  const arr = cel.c[`${k}|${tit ? 1 : 0}|${dk ? 1 : 0}|${quadra ? 1 : 0}|${pl}`];
  let m = 0;
  cel.grade.forEach((tc, i) => { if (Math.abs(tc - t) < Math.abs(cel.grade[m] - t)) m = i; });
  const v = arr?.[m];
  const de = (x, rot) => (x ? { n: x[0], over: x[1] / 1000, esp: x[2] / 1000, ep: x[3] / 1000, jogos: x[4], rot } : null);
  // time (23/11, usuário: "é para olhar o time e o jogador"): mesmo time, estatística e linha DK, jogo todo; no placar de agora
  // se houver 5+ jogos nessa faixa, senão qualquer placar
  const tPl = cel.time?.[`${time}|${k}|${dk ? 1 : 0}|${pl}`];
  const tTudo = cel.time?.[`${time}|${k}|${dk ? 1 : 0}|*`];
  const tm = tPl && tPl[4] >= 5 ? de(tPl, `${time}, ${dk ? "com" : "sem"} linha DK, placar ${["até 6", "7–14", "15+"][pl]}`) : de(tTudo, `${time}, ${dk ? "com" : "sem"} linha DK, qualquer placar`);
  return {
    liga: { n: v?.[0] ?? 0, over: (v?.[1] ?? 0) / 1000, esp: (v?.[2] ?? 0) / 1000, ep: (v?.[3] ?? 0) / 1000 },
    // 29/11/2026 (usuário: o pp do jogador pela situação e pelo minuto): o mesmo do Painel (calJog) — situação de agora perto
    // deste minuto, senão a situação em qualquer minuto, senão o jogo todo (4+ jogos em cada nível)
    jog: (() => {
      const c = calJog(aid, k, null, { q: quadra ? 1 : 0, p: pl, t });
      return c && c.over != null ? { n: c.n, over: c.over, esp: c.esp, ep: c.ep, jogos: c.n, rot: `ele, nesta estatística, ${calJogOnde(c)}` } : null;
    })(),
    time: tm,
    tit, dk, quadra, pl, min: cel.grade[m] / 60,
  };
}
// um nível (jogador, time ou liga na situação): diferença em pp, verde/vermelho, apagado se dentro de 2 erros-padrão
function nivelHtml(rotulo, c, minN) {
  if (!c || c.n < minN) return `<span class="muted">${rotulo} –</span>`;
  const dif = 100 * (c.over - c.esp), forte = Math.abs(c.over - c.esp) >= 2 * c.ep && Math.abs(dif) >= 2;
  return `<span class="muted">${rotulo}</span> <span class="${dif > 0 ? "cal-over" : "cal-under"}${forte ? "" : " cv-cal-fraco"}">${Math.round(Math.abs(dif)) === 0 ? "0" : `${dif > 0 ? "+" : "−"}${Math.abs(dif).toFixed(0)}`}</span>`;
}
function nivelTxt(nome, c, minN) {
  if (!c || c.n < minN) return `${nome}: pouca amostra.`;
  const dif = 100 * (c.over - c.esp), forte = Math.abs(c.over - c.esp) >= 2 * c.ep && Math.abs(dif) >= 2;
  return `${nome}${c.rot ? ` (${c.rot})` : ""}: Over ${Math.round(100 * c.over)}% × ${Math.round(100 * c.esp)}% esperado = ${dif > 0 ? "+" : "−"}${Math.abs(dif).toFixed(0)} pp (${c.n} jogadores-jogo${c.jogos ? `, ${c.jogos} jogos` : ""})${forte ? "" : ", dentro do acaso"}.`;
}
function calibHtml(c) {
  if (!c) return `<span class="muted" title="Só ao vivo e numa estatística (pontos, rebotes, assistências, cestas de 3 ou PRA).">—</span>`;
  const sit = `${c.tit ? "tit" : "res"} · ${c.dk ? "DK" : "sem DK"} · ${c.quadra ? "quadra" : "banco"} · ${["≤6", "7–14", "15+"][c.pl]}`;
  const sitLonga = `${c.tit ? "titular" : "reserva"}, ${c.dk ? "com" : "sem"} linha DK, ${c.quadra ? "em quadra" : "no banco"}, placar do time ${["até 6", "de 7 a 14", "15 ou mais"][c.pl]}, perto do min ${String(c.min).replace(".", ",")}`;
  const tip = `Over contra a linha justa nesta temporada, real × esperado pelo modelo (pp = diferença; + = a justa costuma ficar baixa, Over ganha mais que o esperado; − = alta). `
    + `${nivelTxt("Jogador", c.jog, 4)} ${nivelTxt("Time", c.time, 10)} ${nivelTxt(`Liga na situação agora (${sitLonga}, ±2 min)`, c.liga, 30)} Apagado = dentro de 2 erros-padrão. Só informa: não muda a justa nem o EV.`;
  return `<span title="${esc(tip)}">${nivelHtml("jog", c.jog, 4)} · ${nivelHtml("time", c.time, 10)} · ${nivelHtml("liga", c.liga, 30)}</span><small class="cv-sub">pp · ${sit}</small>`;
}

// coluna "Mercado ao vivo": DK e FanDuel (linha · Over sem margem) e o EV da odd da casa pela chance delas
function mercadoHtml(mk, r) {
  if (!mk) return `<span class="muted">–</span>`;
  const lin = mk.livros.map(({ c, sm }) => `<small class="muted" title="${CASAS_MERCADO[c]}: linha ${num(sm.L)}, Over ${Math.round(100 * sm.p)}% sem margem${sm.susp ? " (mercado suspenso agora)" : ""}${sm.t ? ` · mudou às ${hhmm(sm.t)}` : ""}">${CASAS_MERCADO[c]} ${num(sm.L)} · ${Math.round(100 * sm.p)}%${sm.susp ? " ⏸" : ""}</small>`).join("<br>");
  if (mk.over == null) return lin;
  const over = (mk.evO ?? -9) >= (mk.evU ?? -9);
  const ev = over ? mk.evO : mk.evU, p = over ? mk.over : mk.under;
  if (ev == null) return lin;
  const cor = over ? "var(--sig-o)" : "var(--sig-u)";
  return `${lin}<br><span title="chance da DK/FD levada à linha ${num(r.L)} da sua casa">${over ? "Mais" : "Menos"} ${Math.round(100 * p)}%</span> · <b style="color:${ev >= 0.05 ? "var(--good)" : ev > 0 ? cor : "var(--ink-3)"}">EV ${ev > 0 ? "+" : "−"}${Math.round(Math.abs(100 * ev))}%</b>`;
}

// justa (mista com a FD/DK quando houve mistura: sublinhado pontilhado e a conta no título; combos = soma)
function justaTxt(r, x, justa, cbm = null) {
  if (cbm) return `<b class="pc-mista" title="${esc(`Linha justa mista da combinação: nossa ${num(cbm.nossa)} com a FD ${num(cbm.L)} (Over ${Math.round(100 * cbm.pc)}% sem margem); na linha deles nossa ${Math.round(100 * cbm.pn)}% → mista ${Math.round(100 * cbm.p)}% (peso da nossa ${String(cbm.w).replace(".", ",")}). Sozinha a nossa conta de combinação perde da FD; misturada ganha (285 jogos).`)}">${num(justa)}</b>`;
  const ms = r.ks.map((k) => x?.est?.[k]).filter((e) => e?.mk);
  const e1 = r.ks.length === 1 || r.k === "pra" ? x?.est?.[r.k] : null;
  if (!ms.length && !e1?.mk) return `<b>${num(justa)}</b>`;
  const m = e1?.mk;
  const t = m ? `Linha justa mista: nossa ${num(e1.nossa)} com a ${CASAS_MERCADO[m.casa]} ${num(m.L)} (Over ${Math.round(100 * m.pc)}% sem margem); na linha deles nossa ${Math.round(100 * m.pn)}% → mista ${Math.round(100 * m.p)}%.`
    : `Soma das justas mistas (${ms.map((e) => `${CASAS_MERCADO[e.mk.casa]} ${num(e.mk.L)}`).join(", ")}); nossa sozinha ${num(r.ks.reduce((s2, k) => s2 + (x.est[k].nossa ?? x.est[k].justa), 0))}.`;
  return `<b class="pc-mista" title="${esc(t)}">${num(justa)}</b>`;
}

function parteJogo(g, s, linhas, d, multiJogo, multiCasa) {
  const c0 = s?.header?.competitions?.[0], vv = c0?.status?.type?.state === "in";
  const rotulo = multiJogo ? `${esc(g.fora)} @ ${esc(g.casa)}${vv ? ` · ${esc(c0.status.type.shortDetail || "")}` : ""}` : "";
  const mkJ = d.mv ? linhasDoJogo(d.mv, g) : null; // DK/FanDuel ao vivo (PropLine pelo Worker)
  const comp = s?.header?.competitions?.[0];
  const st = comp?.status;
  const rel = relogio(st);
  const box = lerBox(s);
  const placar = Object.fromEntries((comp?.competitors || []).map((c) => [c.team.abbreviation, Number(c.score) || 0]));
  const margem = (t) => (comp ? placar[t] - (Object.entries(placar).find(([x]) => x !== t)?.[1] ?? 0) : null);
  const est = new Map();
  const quentes = quentesDoJogo(g, box);
  // 30/11/2026: linha justa MISTA com a FD/DK ao vivo (painel.js misturarEst), a mesma do Painel; o EV sai dela
  const vivoJ = st?.type?.state === "in";
  const ult = vivoJ ? ultimosLances(s?.plays || []) : null, agoraMs = Date.now(); // também para o "lance dele há ≤ 30 s" do destaque
  // 28/12/2026: duas passadas, como no Painel (uso.js): minutos que faltam de todos → parte de cada um na bola
  const justas = g.jogadores.map((j) => {
    const b = box[j.aid], ag = agoraDe(s?.plays || [], j.aid, b, rel, st), mg = margem(j.time);
    return { j, b, ag, mg, x: estimar(j, b, rel, ajusteQ4(minEspDe(j), mg, rel, d.pol?.times?.[j.time]), ag, { tab: d.cal, pm: placarProj(g, j.time, mg, rel), mg, h: handicapTime(g, j.time), rank: estrelasDe(g)[j.aid], quente: quentes[j.aid], uso: temUso(d.cal, g, j.time) }) };
  });
  aplicarUso(d.cal, g, justas.filter((p) => p.b), rel, minEspDe, (t) => handicapTime(g, t));
  for (const { j, b, ag, x } of justas) {
    if (vivoJ) misturarEst(d.cal, x, j, b, rel, ag, margem(j.time), mkJ?.j?.[j.aid], ult, agoraMs);
    est.set(j.aid, { b, ag, x, rv: vivoJ ? rotVivo(j, rel, ag, s?.plays || [], b) : null });
  }
  let sinais = [];
  try { sinais = sinaisJogo(g, s, d); } catch { /* sem sinais */ }
  const sinalDe = (aid, k) => sinais.find((x) => x.j.aid === aid && x.k === k);
  const rows = linhas.map((r) => {
    const { b, ag, x } = est.get(r.j.aid);
    if (b?.dnp) return { r, fora: "não está jogando" };
    if ((b?.pf ?? 0) >= 6) return { r, fora: "eliminado (6 faltas)" };
    const partes = r.ks.map((k) => x.est[k]);
    if (partes.some((e) => e?.justa == null)) return { r, fora: "sem linha pré-jogo para a base" };
    const feito = partes.reduce((t, e) => t + e.feito, 0);
    let justa = partes.reduce((t, e) => t + e.justa, 0);
    const sn = r.ks.length === 1 ? sinalDe(r.j.aid, r.k) : null;
    // chance de acerto pela dispersão (dele e da liga) em volta da linha justa; PRA usa a dispersão própria do PRA
    const ks = r.k === "pra" ? ["pra"] : r.ks;
    const mus = r.k === "pra" ? [["pra", justa - feito]] : r.ks.map((k) => [k, x.est[k].justa - x.est[k].feito]);
    // antes do jogo: chance pela odd sem margem da DK (a dispersão sozinha perde da DK pré-jogo); ao vivo: dispersão
    const MK = { pts: "points", reb: "rebounds", ast: "assists", tpm: "threes", pra: "pra" };
    const dk = r.ks.length === 1 || r.k === "pra" ? r.j.linhas?.[MK[r.k]] : null;
    const antes = st?.type?.state !== "in" && st?.type?.state !== "post";
    const pre = antes && dk ? chanceLinhaPre(d.cal, r.j.aid, r.k, dk.l, dk.over, r.L) : null;
    // antes do jogo sem linha da DK não há como estimar vantagem (a dispersão sozinha perdeu da DK): sem chance
    let ch = antes ? pre || { semDK: true, dp: chanceLinha(d.cal, r.j.aid, 0, mus, feito, r.L).dp } : chanceLinha(d.cal, r.j.aid, rel.t, mus, feito, r.L, ag ? { quadra: ag.quadra, tit: !!b?.starter, mg: margem(r.j.time), pre: dk } : null);
    // 01/12/2026: P+R, P+A e R+A misturadas com a linha da FD da PRÓPRIA combinação (painel.js comboMisto; combo_fd.py);
    // sem ela (suspensa, velha, lance recente) fica a soma das justas de cada estatística, como antes
    const cbm = vivoJ && r.ks.length === 2 && r.k !== "pra" ? x.combo?.[r.k] : null;
    if (cbm?.justa != null && feito === cbm.feito) { justa = cbm.justa; ch = comboNaLinha(d.cal, r.j.aid, rel.t, cbm, r.L); }
    let evO = r.O && !ch.semDK ? ch.over * r.O + ch.push - 1 : null, evU = r.U && !ch.semDK ? ch.under * r.U + ch.push - 1 : null;
    const cb = !antes && ag && (r.ks.length === 1 || r.k === "pra") ? calibSituacao(d.celulas, r.k, !!b?.starter, !!dk, ag.quadra, margem(r.j.time), rel.t, r.j.aid, r.j.time) : null;
    // mercado ao vivo (30/11): chance da DK e da FanDuel levada à linha da casa, com o que ele já fez e a dispersão dele;
    // combinações (P+R, P+A, R+A) com a dispersão da nossa conta (φ = variância ÷ média do que falta)
    let mk = null;
    const pj = mkJ?.j?.[r.j.aid];
    if (pj) {
      const kk = r.ks.length === 1 || r.k === "pra" ? r.k : null;
      const restoNosso = Math.max(justa - feito, 0.05);
      const phiFix = kk ? null : (ch.dp ** 2) / restoNosso;
      const livros = Object.keys(CASAS_MERCADO).map((c) => {
        const sm = semMargemLinha(pj[c]?.[r.k]);
        if (!sm || sm.susp) return sm ? { c, sm, cn: null } : null;
        return { c, sm, cn: chanceNaLinha(d.cal, r.j.aid, kk || "pts", antes ? 0 : rel.t, antes ? 0 : feito, sm.L, sm.p, r.L, phiFix) };
      }).filter(Boolean);
      const ok = livros.filter((x) => x.cn);
      if (livros.length) {
        const m = (f) => (ok.length ? ok.reduce((s2, x) => s2 + x.cn[f], 0) / ok.length : null);
        const over = m("over"), under = m("under"), push = m("push");
        mk = { livros, over, under, evO: r.O && over != null ? over * r.O + push - 1 : null, evU: r.U && under != null ? under * r.U + push - 1 : null };
      }
    }
    // 04/12/2026 (usuário): antes do jogo, sem a linha da DK da análise (a ESPN não tem P+R, P+A, R+A), a chance vem do
    // mercado do PropLine (DK e FD sem margem levadas à linha da casa: a mesma conta da coluna do mercado)
    if (antes && ch.semDK && mk?.over != null) {
      ch = { over: mk.over, under: mk.under, push: (mk.livros.filter((x) => x.cn).reduce((s2, x) => s2 + x.cn.push, 0) / mk.livros.filter((x) => x.cn).length) || 0,
        dp: ch.dp, pl: mk.livros.filter((x) => x.cn).map((x) => CASAS_MERCADO[x.c]).join("+") };
      evO = mk.evO; evU = mk.evU;
    }
    const uMs = vivoJ ? Math.max(0, ...(r.k === "pra" ? ["pra"] : r.ks).map((k) => ult?.[String(r.j.aid)]?.[k] || 0)) : 0;
    // 01/12/2026 (usuário, rodada de 30/11): linha da casa capturada ANTES do último lance dele nesta estatística = linha de
    // antes do lance (a casa já mexeu ou suspendeu) → sem EV nem regra até capturar de novo; lance há ≤ 30 s idem
    const ue = uMs ? Math.round((agoraMs - uMs) / 1000) : null, antesLance = !r.x && !!(vivoJ && uMs && r.em && r.em < uMs);
    const hold = esperaAuto(r, feito, vivoJ, st, uMs, agoraMs);
    const segura = (ue != null && ue <= 30) || antesLance || !!hold;
    return { r, feito, justa, sn, ch, evO, evU, ks, cb, mk, uMs, ue, antesLance, hold, segura, antes, cbm:cbm?.justa != null && feito === cbm.feito ? cbm : null };
  });
  const ok = rows.filter((w) => !w.fora).map((w) => ({ ...w, dif: w.justa - w.r.L }));
  let temRegra = false;
  const fora = rows.filter((w) => w.fora);
  const itens = ok.map((w) => {
    const { r, feito, justa, dif, sn, ch, evO, evU, cb, mk, cbm, uMs, ue, antesLance, hold, segura } = w;
    const { b, ag, rv } = est.get(r.j.aid);
    const dot = ag ? `<span class="dot${ag.quadra ? " on" : ""}" title="${ag.quadra ? "em quadra" : "no banco"}"></span>` : "";
    const naoEntrou = b && !b.min && !ag?.quadra;
    const sub = b ? `<small class="cv-sub">tem <b>${num(feito, 0)}</b>${naoEntrou && !rv?.chave ? " · ainda não entrou" : ""}</small>${rv && !(naoEntrou && !rv.chave) ? `<small class="cv-sub cv-rv">${rotBarra(rv, r.j.nome)}</small>` : ""}` : "";
    const cor = dif > 0 ? "var(--sig-o)" : "var(--sig-u)";
    const sinal = sn ? ` <span title="sinal do Painel: alvo ${num(justa + sn.uj)}" style="color:${sn.ef > 0 ? "var(--sig-o)" : "var(--sig-u)"}">${sn.ef > 0 ? "↑" : "↓"} alvo ${num(justa + sn.uj)}</span>` : "";
    // minutos incertos (12/11, feedback do usuário: Jarace Walker): sem fundo verde, e o aviso fica na linha
    const cm = confMin(r.j, rel);
    // EV ≥ 30% ao vivo = quase sempre informação que falta ao modelo (12/11, bilhetes de 10–11/11: com EV a favor o Painel
    // dava 70% de chance em média e acertou 37%; Jarace/Quenton Jackson +57–61% com minutos incertos): sem verde, com aviso
    const evm = Math.max(evO ?? -9, evU ?? -9);
    const suspeito = evm >= EV_SUSPEITO;
    // 30/11/2026 (pedido do usuário: "quando a linha estiver nos critérios das estratégias acenda o highlight igual ao
    // Painel"): EV real (justa mista) com a odd da casa ≥ 10% / 15% / 20% (★), verde = Over, vermelho = Under (tracejado:
    // o Under não se confirmou no teste contra a FD). Lance dele há ≤ 30 s nesta estatística = a casa segura a aposta:
    // sem destaque, ⏳ (como no Painel). Substitui o fundo verde antigo de EV ≥ 5%.
    const ladoO = (evO ?? -9) >= (evU ?? -9);
    const nivel = !vivoJ || segura ? 0 : nivelEV(evm);
    // regras refinadas (30/11): a mesma situação do Painel, com a odd DESTA casa (o teste foi com a da FD)
    const xx = est.get(r.j.aid)?.x;
    const me = xx?.minEsp || minEspDe(r.j), jog = ag?.jogou ?? b?.min ?? 0;
    // combinações: regras só com a mista da própria combinação (cbm); ritmo contra a soma das duas linhas pré-jogo
    const MKL = { pts: "points", reb: "rebounds", ast: "assists", tpm: "threes", pra: "pra" };
    const preK = r.ks.length === 1 || r.k === "pra" ? r.j.linhas?.[MKL[r.k]]?.l : (r.j.linhas?.[MKL[r.ks[0]]]?.l ?? NaN) + (r.j.linhas?.[MKL[r.ks[1]]]?.l ?? NaN);
    const rg = vivoJ && !segura && ag && (r.ks.length === 1 || r.k === "pra" || cbm) && r.O && r.U ? regrasFD({ k: r.k, evO, evU, O: r.O, U: r.U, t: rel.t, quadra: !!ag.quadra, tit: !!b?.starter, feito, L: r.L, me, mg: margem(r.j.time),
      ritmo: Number.isFinite(preK) ? ritmoRegra(feito, preK, jog, me) : null, rpts: ritmoRegra(xx?.est?.pts?.feito ?? 0, r.j.linhas?.points?.l, jog, me), pega: !segura, ...calRegra(r.j.aid, r.k, g.id, !!ag.quadra, margem(r.j.time), rel.t),
      chave: `${r.j.aid}|${r.k}|casa:${r.casa}`, vivo: true }) : null;
    if (rg?.lista.length) temRegra = true;
    // 04/12 (tese do usuário): ritmo ≥ 1 com espaço na rotação, Over com EV ≥ 6% na odd desta casa (pontos, rebotes; assistências fraco)
    const espH = vivoJ && !segura && ag && r.ks.length === 1 && r.O && r.U && rel.t > 0 && rel.t < 2880 && Number.isFinite(preK)
      ? espacoBadge(espacoFD({ k: r.k, evO, evU, ritmo: ritmoRegra(feito, preK, jog, me), tit: !!b?.starter, me })) : "";
    // mercado que conta para concordar: ao menos uma casa que já mexeu depois do último lance dele
    const mkVale = mk?.livros?.some((l) => l.cn && (!vivoJ || !uMs || !l.sm.t || l.sm.t >= uMs)) ? mk : null;
    const lc = segura ? null : ladoConcorda(evO, evU, mkVale);
    const t0c = concorda(`${r.j.aid}|${r.k}|${r.casa}`, r.L, lc, agoraMs), segC = t0c ? (agoraMs - t0c) / 1000 : 0;
    const concTxt = lc ? `<small class="cv-conc-t" title="A linha justa e o mercado (DK/FD) dão EV positivo no mesmo lado há este tempo, na mesma linha. A cor fica cheia depois de ${FIRME_S} s: gatilho que dura menos costuma perder.">${lc === "O" ? "Over" : "Under"}: justa + mercado · <b class="cv-cont" data-t0="${t0c}">${contTxt(segC)}</b></small>` : "";
    const cls = [lc ? `cv-conc${lc === "U" ? " cv-conc-u" : ""}${segC >= FIRME_S ? " cv-firme" : ""}` : "", hold ? "cv-hold" : "", cm?.n === 2 ? "min-incerto" : "", rotClasse(rv).trim()].filter(Boolean).join(" ");
    const evTxt = `${ladoO ? "Over" : "Under"} ${evm >= 0 ? "+" : "−"}${Math.round(Math.abs(100 * evm))}%`;
    const corEv = ladoO ? "var(--good)" : "var(--bad)";
    const evBadge = nivel ? `<div class="pc-ev n${nivel}${ladoO ? "" : " nv"}" style="--evc:${corEv}" title="${ladoO ? "" : "Under: no teste contra a FD o EV do Under não se confirmou (≈ 0); o Over sim. "}EV real pela justa mista com a odd desta casa.">${nivel === 3 ? "★ " : ""}${evTxt}</div>`
      : hold ? `<div class="pc-ev espera" title="${esc(hold[1])}">⏸ ${hold[0]}</div>`
      : vivoJ && segura ? `<div class="pc-ev espera" title="${antesLance ? `Esta linha da casa foi capturada às ${hhmm(r.em)}, antes do último lance dele nesta estatística: é a linha de antes do lance (a casa já mexeu ou suspendeu). Sem EV: capture de novo (D).` : `Lance dele há ${ue} s nesta estatística: a casa segura a aposta e a linha ainda vai mexer. Sem EV nos primeiros 30 s.`}">⏸ ${antesLance ? "captura antes do lance" : "espere"}</div>` : "";
    // 04/12 (pedido do usuário): momento da rotação para o lado do sinal (EV ≥ 10% com a odd desta casa ou regra), como no Painel
    const ladoS = rg?.lista?.length ? rg.lado : nivel ? (ladoO ? "O" : "U") : null;
    const rotH = vivoJ && !segura && ag && ladoS ? rotLado(rotCtx(rotacaoInfo(r.j, rel, ag), rotacaoAgora(r.j, rel, ag)), ladoS, r.k, !!b?.starter) : "";
    const ch1 = `${r.j.aid}|${r.k}|${r.casa}`;
    const jg = rotulo || multiCasa ? `<small class="cv-sub">${[rotulo, multiCasa ? esc(CASAS[r.casa] || r.casa) : ""].filter(Boolean).join(" · ")}</small>` : "";
    const cenJ = w.antes ? d.cen?.get(nomeChave(r.j.nome)) : null, cenV = cenarioVal(cenJ, r, ch?.dp);
    const cenH = w.antes ? cenarioHtml(cenJ, r, cenV) : "";
    return { k: ch1, w, pre: w.antes, cen: cenV ? Math.abs(cenV.z) : null, fj: segura ? null : ladoPos(evO, evU), fm: segura ? null : ladoPos(mkVale?.evO, mkVale?.evU), html: `<tr data-k="${ch1}"${cls ? ` class="${cls}"` : ""}><td>${dot}<b>${esc(r.j.nome)}</b>${seloMin(r.j, rel)}${matchupChip(r.j)}${r.k === "ast" || r.k === "reb" ? cacaChip(r.j, b, rel, r.k, { quadra: ag ? ag.quadra : null, mg: margem(r.j.time), rinfo: ag ? rotacaoInfo(r.j, rel, ag) : null, jog: ag?.jogou }) : ""} <span class="muted">${NOME_K[r.k]}</span>${jg}${sub}</td>
      <td class="n">${!r.O && !r.U ? `${num(r.L)} <span class="muted">· suspensa</span>` : r.O && r.U ? `${num(r.L)} <span class="muted">· ${num(r.O, 2)} / ${num(r.U, 2)}</span>`
        : /marco/i.test(r.mercado || "") ? `<span title="marco: a casa só oferece o Mais (${num(r.L + 0.5, 0)} ou mais = Mais de ${num(r.L)})">${num(r.L + 0.5, 0)}+</span> <span class="muted">· só Mais ${num(r.O, 2)}</span>`
        : `${num(r.L)} <span class="muted" title="o outro lado está suspenso na casa">· ${r.O ? `só Mais ${num(r.O, 2)}` : `só Menos ${num(r.U, 2)}`}</span>`}</td>
      <td class="n">${justaTxt(r, est.get(r.j.aid)?.x, justa, cbm)} <span class="muted">± ${num(ch.dp)}</span>${sinal}<small class="cv-dif" title="linha justa − linha da casa"><b style="color:${cor}">${dif > 0 ? "▲ +" : "▼ −"}${num(Math.abs(dif))}</b> <span class="muted">vs casa</span></small></td>
      <td class="n cv-cen">${cenH}</td>
      <td class="n cv-ch">${segura ? "" : chanceHtml(ch, evO, evU)}${concTxt}${evBadge}${regraBadge(rg, CASAS[r.casa] || "casa")}${espH}${rotH}${suspeito && !segura ? `<small class="cv-aviso" title="Com a linha ao vivo da casa, EV tão alto quase sempre é algo que o modelo não sabe (rotação, lesão, papel). Nas apostas de 10–11/11 o Painel dava 70% de chance em média e acertou 37%.">⚠ EV alto: confira rotação/notícia</small>` : ""}</td>
      <td class="n cv-mk">${mercadoHtml(segura && mk ? { ...mk, over: null } : mk, r)}<div class="cv-cal">${calibHtml(cb)}</div></td></tr>` };
  });
  return { itens, temRegra, fora };
}

// linha de estado da leitura automática: ligar/desligar, jogos lidos e a medida (mudança na casa → na tela)
function topoAuto() {
  const o = casaAutoInstalada();
  if (!o) return `<span class="muted">Leitura automática: coletor 2.2 não encontrado — <a href="js/campeon.user.js" target="_blank" rel="noopener">instalar/atualizar</a> e recarregar esta página.</span>`;
  const m = medida(), ab = abasAuto(), s1 = (v) => num(v, 1);
  const velho = parseFloat(o.versao) < 2.2, botao = (c) => `<button type="button" class="chip" data-auto="${c}" aria-pressed="${o.ligadas[c]}"${o.ligadas[c] ? ` style="background:var(--accent);color:var(--panel);border-color:var(--accent)"` : ""}>${CASAS[c]}: ${o.ligadas[c] ? "ligada" : "desligada"}</button>`;
  return `Leitura automática ${(velho ? ["stake"] : AUTO).map(botao).join(" ")}${velho ? ` <span style="color:var(--warn)">coletor ${esc(o.versao)}: <a href="js/campeon.user.js" target="_blank" rel="noopener">atualize para o 2.2</a> (Shuffle e Overtime)</span>` : ""}${o.ligada ? ` <span class="muted">${ab.length ? `${ab.length} janela(s)` : "nenhuma janela de jogo respondeu ainda"}${m ? ` · <span title="Da mudança na página da casa até a linha redesenhada aqui; ${m.n} mudanças. Leitura da página: ${Math.round(m.ms)} ms.">mudança → tela ${s1(m.ult)} s (mediana ${s1(m.med)}, p90 ${s1(m.p90)})</span>` : ""}</span>` : ""}`;
}

const CABECA = `<thead><tr><th>Jogador</th><th class="n">Casa<small>linha · Mais / Menos</small></th><th class="n">Linha justa<small>Painel, agora · − casa</small></th><th class="n cv-cen" title="Só antes do jogo: a projeção do nosso cenário do jogo (aba Cenário da página Funis), pela média dele, os minutos de hoje, quem está fora e a defesa do adversário. Pontos, rebotes, assistências e as somas. Some quando o jogo começa.">Cenário<small>projeção pré-jogo · − casa</small></th><th class="n">Chance · valor<small>lado de maior EV com a odd da casa</small></th><th class="n" title="Linha principal da DraftKings (DK) e da FanDuel (FD) agora, pelo PropLine: linha · chance do Over sem margem. Embaixo, a chance dessas casas levada à linha da SUA casa (com o que ele já fez e a dispersão dele) e o EV da sua odd por essa chance: verde = EV ≥ 5%. Se a sua casa está atrasada em relação à DK/FD, aparece aqui. Embaixo, a calibração: Over real contra a linha justa × esperado pelo modelo, nesta temporada, em pp: do jogador (nesta estatística, jogo todo), do time dele (mesma estatística, linha DK e placar) e da liga na situação de agora (papel, linha DK, quadra/banco, placar, minuto). Verde = a justa costuma ficar baixa (Over); vermelho = alta (Under); apagado = dentro do acaso. Passe o mouse na célula para os números.">Mercado ao vivo · calibração<small>DK / FD · EV pelo mercado · jog/time/liga (pp)</small></th></tr></thead>`;
const REGRAS_TXT = `<p class="hint cv-regras">📐 <b>regra +X%</b> = a linha cumpre uma regra refinada que ganhou da FD nas duas metades da temporada (2026-27, 269 jogos; EV ≥ 6% no lado); 🔥 = ROI acima de 27% ou rebotes Over com a calibração dele concordando (+20% no teste, +26% quando forte); ⚠ cal = Over de rebotes, assistências ou PRA com a calibração dele em −10 pp ou menos (no teste rendeu ~0). <b>As regras se sobrepõem</b>: a mesma aposta costuma cumprir mais de uma (ex.: "Q3–Q4 + titular em quadra" e "só no Q4") — os ROIs não se somam, vale o da mais forte. Aqui o EV é com a odd desta casa; o teste foi com a da FD. Passe o mouse no selo para ver cada regra.</p>`;
const COMO_LER = `<p class="muted">Linha da casa (capturada pelo coletor) × <b>linha justa do Painel agora</b> (o que ele já fez + ritmo × minutos que faltam — o mesmo número da aba Painel). <b>Justa − linha</b>: ▲ azul = justa acima da linha da casa, ▼ laranja = abaixo. Todos os jogos numa tabela só, maior EV no topo. <b>Só Over/Under</b>: mostra apenas as linhas com EV positivo naquele lado pela justa, pelo mercado (DK/FD) ou pelos dois; linhas em espera (⏸) ficam de fora enquanto o filtro está ligado. <b>± desvio</b> e <b>chance</b>: ao vivo, o que falta é tratado como contagem com a dispersão própria do jogador (concentrado × tudo-ou-nada, medida nos jogos de 2024-27) — com a mesma projeção, quem é concentrado acerta mais linhas baixas. <b>Antes do jogo</b> a chance vem da odd sem margem da DraftKings (marca "DK"): no teste de 11/11 a nossa dispersão com a linha como média perdeu da DK antes do jogo. EV = chance × odd − 1. Na casa: capture (D) e clique em <b>"Abrir a comparação"</b> (coletor 1.19).</p>
      <p class="muted"><b>Selo dos minutos</b> ao lado do nome (passe o mouse para ver o motivo): <span class="selo-min" style="color:var(--good);border-color:var(--good)">min ✓</span> confiável, <span class="selo-min" style="color:var(--warn);border-color:var(--warn)">min ~</span> atenção, <span class="selo-min n2" style="color:var(--bad);border-color:var(--bad)">min ?</span> incerto (em casos assim ~1 em 5 joga 70% ou menos do previsto): a linha justa depende dos minutos — confira a rotação antes. Linha com minutos incertos não ganha o fundo verde. <b>EV de 30%+</b> também não: ao vivo, contra a linha da casa, quase sempre é informação que falta ao modelo (nas apostas de 10–11/11, com EV a favor o Painel dava 70% de chance em média e acertou 37%) — o Painel não está calibrado contra linhas ao vivo; use para confirmar a sua leitura.</p>`;
const APELIDO = /[a-z0-9]+$/i;
// jogo da análise do dia pelo nome que a casa usa no endereço (apelidos dos dois times); pausado não tem linhas para casar
function jogoDoNome(nome, dia) {
  const n = ` ${String(nome).toLowerCase()} `;
  return dia.jogos.find((g) => [g.casa, g.fora].every((t) => NOMES[t] && n.includes(` ${NOMES[t].match(APELIDO)[0].toLowerCase()} `))) || null;
}
const JOGO_DE = new Map(); // nome na casa → jogo já achado pelos jogadores (para o botão da janela pausada)
// um botão por jogo: placar e estado; clicar pausa ou volta a ler aquela janela da casa; "só este" deixa só ela
function jogosTxt(dia, linhas) {
  const o = casaAutoInstalada(), agora = Date.now(), nomes = new Map();
  for (const t of abasAuto()) { const a = nomes.get(t.nome); if (!a || t.vivo > a.vivo) nomes.set(t.nome, t); }
  const casas = new Set([...nomes.values()].map((t) => t.casa));
  const autos = o?.ligada ? [...nomes.values()].map((t) => {
    const lido = linhas.find((r) => r.ev === t.nome)?.g;
    if (lido) JOGO_DE.set(t.nome, lido.id);
    const g = lido || dia.jogos.find((x) => x.id === JOGO_DE.get(t.nome)) || jogoDoNome(t.nome, dia);
    const pz = pausado(t.nome), mudo = agora - t.vivo > SEM_SINAL_MS;
    const est = pz ? "pausado" : mudo ? `sem leitura há ${Math.round((agora - t.vivo) / 1000)} s` : t.oc ? "lendo (escondida)" : "lendo";
    return `<span class="cv-jg${pz ? " off" : mudo ? " mudo" : ""}"><button type="button" data-pausa="${esc(t.nome)}" aria-pressed="${!pz}" title="${pz ? "Voltar a ler esta janela da casa" : "Parar de ler esta janela da casa"}">${pz ? "○" : "●"} ${g ? (pz ? `<b>${esc(g.fora)} @ ${esc(g.casa)}</b>` : placarHtml(g, ST.resumos.get(g.id))) : esc(t.nome.replace(/ · (\d+|Shuffle|Overtime)$/, ""))} <span class="muted">· ${casas.size > 1 ? `${CASAS[t.casa]} · ` : ""}${est}</span></button>${nomes.size > 1 ? `<button type="button" class="cv-so" data-so="${esc(t.nome)}" title="Ler só esta janela (as outras ficam pausadas)">só este</button>` : ""}</span>`;
  }) : [];
  // capturas manuais (casa sem a automática)
  const man = dia.jogos.map((g) => [g, linhas.filter((r) => r.g.id === g.id && !r.x)]).filter(([, l]) => l.length).map(([g, l]) => {
    const em = Math.min(...l.map((r) => r.em || agora)), min = Math.round((agora - em) / 60e3);
    const velha = min > VELHA_MIN && ST.resumos.get(g.id)?.header?.competitions?.[0]?.status?.type?.state === "in";
    return `<span class="cv-jg">${placarHtml(g, ST.resumos.get(g.id))} <span class="muted">· ${esc([...new Set(l.map((r) => CASAS[r.casa] || r.casa))].join(", "))}</span> <span${velha ? ` style="color:var(--warn)" title="O jogo andou desde então: capture de novo."` : ` class="muted"`}>odds das ${hhmm(em)}${velha ? ` (há ${min} min)` : ""}</span></span>`;
  });
  return [...autos, ...man, temPausa() && autos.length ? `<button type="button" class="chip" data-todos>ler todos</button>` : ""].join(" ");
}
// "cen" (16/12/2026, usuário): maior diferença do cenário para a linha da casa, em % da linha; sem cenário (jogo começado,
// cestas de 3) vai para o fim, por EV
const cmpOrdem = (a, b) => (ORDEM === "evm" ? evMerc(b.w) - evMerc(a.w) : ORDEM === "cen" ? (b.cen ?? -1) - (a.cen ?? -1) : 0) || evMax(b.w) - evMax(a.w) || Math.abs(b.w.dif) - Math.abs(a.w.dif) || a.k.localeCompare(b.k);
// tabela única: troca só as linhas que mudaram; a ordem por EV é refeita na hora, menos com o mouse em cima (não foge do dedo)
function pintar(el, dia, linhas) {
  const todos = [...ST.partes.values()].flatMap((p) => p.itens);
  const tb = el.querySelector("#cv-corpo"), velhas = new Map([...tb.children].map((x) => [x.dataset.k, x]));
  const parada = tb.matches(":hover"), tp = document.createElement("template");
  // com o mouse em cima, a linha que deixou de passar no filtro só sai quando o mouse sair
  const itens = todos.filter((it) => passaFiltro(it) || (parada && velhas.has(it.k))).sort(cmpOrdem);
  const novas = new Map();
  for (const it of itens) {
    let tr = velhas.get(it.k);
    velhas.delete(it.k);
    if (!tr || ST.html.get(it.k) !== it.html) {
      tp.innerHTML = it.html;
      const n = tp.content.firstElementChild;
      if (tr) tr.replaceWith(n); else tb.appendChild(n);
      tr = n;
    }
    novas.set(it.k, it.html);
  }
  for (const x of velhas.values()) x.remove();
  ST.html = novas;
  if (!parada) {
    const por = new Map([...tb.children].map((x) => [x.dataset.k, x]));
    itens.forEach((it, i) => { const tr = por.get(it.k); if (tb.children[i] !== tr) tb.insertBefore(tr, tb.children[i] || null); });
  }
  const poe = (id, h) => { const e = el.querySelector(id); if (e && e._h !== h) { e.innerHTML = h; e._h = h; } };
  el.querySelector("#cv-tab").hidden = !itens.length;
  el.querySelector("#cv-tab table")?.classList.toggle("cv-sem-cen", !itens.some((it) => it.pre)); // coluna do cenário só com jogo antes de começar
  poe("#cv-jogos", jogosTxt(dia, linhas));
  poe("#cv-topo", topoAuto());
  poe("#cv-regra", [...ST.partes.values()].some((p) => p.temRegra) ? REGRAS_TXT : "");
  const fora = [...ST.partes.values()].flatMap((p) => p.fora);
  poe("#cv-fora", fora.length ? `Sem conta: ${fora.map((w) => `${esc(w.r.j.nome)} ${NOME_K[w.r.k]} (${w.fora})`).join(" · ")}` : "");
  // "cenário" só aparece com jogo antes de começar; sem ele a ordem "cen" cai no EV (o botão do EV fica marcado)
  const temPre = todos.some((it) => it.pre), oVis = ORDEM === "cen" && !temPre ? "ev" : ORDEM;
  const ords = [["ev", "maior EV"], ["evm", "maior EV pelo mercado"], ...(temPre ? [["cen", "cenário × casa", "Maior diferença entre a projeção do cenário e a linha da casa, medida no ± da linha justa (a variação normal dele na estatística; Over e Under juntos). Só antes do jogo; o resto vai para o fim, por EV."]] : [])];
  poe("#cv-ordem", `Ordenar por: ${ords.map(([k, t, tip]) => `<button type="button" class="chip" data-ordem="${k}" aria-pressed="${oVis === k}"${tip ? ` title="${tip}"` : ""} style="${oVis === k ? "background:var(--accent);color:var(--panel);border-color:var(--accent)" : ""}">${t}</button>`).join(" ")}`);
  poe("#cv-filtro", `Só: ${[["j", "justa", "EV positivo pela linha justa neste lado"], ["m", "mercado", "EV positivo pela DK/FD neste lado (linha que já mexeu depois do último lance dele)"]].map(([q, t, tip]) => [["O", "Over", "--good"], ["U", "Under", "--bad"]].map(([l, n, cor]) => `<button type="button" class="chip" data-filtro="${q}${l}" aria-pressed="${FILTRO[q] === l}" title="${tip}. Clique de novo para tirar; justa e mercado juntos = as duas condições." style="${FILTRO[q] === l ? `background:var(${cor});color:var(--panel);border-color:var(${cor})` : ""}">${n} ${t}</button>`).join(" ")).join(" · ")}`);
  const nf = FILTRO.j || FILTRO.m ? `${itens.length || "nenhuma"} de ${todos.length} linhas` : "";
  if (el.querySelector("#cv-n").textContent !== nf) el.querySelector("#cv-n").textContent = nf;
  desenhou();
}
const multiDe = (linhas) => `${new Set(linhas.map((r) => r.g.id)).size > 1 ? "j" : ""}${new Set(linhas.map((r) => r.casa)).size > 1 ? "c" : ""}`;
// refaz as contas dos jogos pedidos (todos = null) com o que está na memória
function refazer(dia, linhas, ids) {
  const m = multiDe(linhas);
  if (m !== ST.multi) { ST.multi = m; ids = null; }
  const vivos = new Set(linhas.map((r) => r.g.id));
  for (const id of [...ST.partes.keys()]) if (!vivos.has(id)) ST.partes.delete(id);
  for (const g of dia.jogos) if (vivos.has(g.id) && (!ids || ids.has(g.id) || !ST.partes.has(g.id)))
    ST.partes.set(g.id, parteJogo(g, ST.resumos.get(g.id), linhas.filter((r) => r.g.id === g.id), ST.dados, m.includes("j"), m.includes("c")));
}
// leitura automática: só a casa mudou → refaz os jogos que mudaram SEM consultar ESPN nem PropLine. false = precisa do completo
function redesenharCasa(el, dia) {
  if (!ST.dados || !el.querySelector("#cv-corpo") || ST.dia !== dia) return false;
  const mud = mudancas();
  const { linhas } = linhasDaColeta(lerColetas(), dia);
  if (linhas.some((r) => !ST.resumos.has(r.g.id))) return false; // jogo novo: busca o placar
  refazer(dia, linhas, mud.has("*") ? null : new Set(linhas.filter((r) => mud.has(r.ev)).map((r) => r.g.id)));
  pintar(el, dia, linhas);
  return true;
}

export async function mostrarCasaVivo(el, dia, espn, soCasa = false) {
  if (!dia || document.hidden) return;
  if (soCasa && redesenharCasa(el, dia)) return; // não espera a ESPN de um desenho completo em andamento
  if (ST.carregando) return;
  ST.carregando = true;
  try {
    const coletas = lerColetas();
    let { linhas, sem } = linhasDaColeta(coletas, dia);
    const d = await carregarDados();
    d.mv = await mercadoVivo().catch(() => null);
    carregarCenario(dia.data); // em paralelo (decifrar espera o login): a coluna preenche no próximo desenho (10 s)
    d.cen = CEN.dia === dia.data ? CEN.mapa : null;
    const jogos = dia.jogos.filter((g) => linhas.some((r) => r.g.id === g.id));
    await Promise.all(jogos.map(async (g) => {
      if (ST.resumos.get(g.id)?.header?.competitions?.[0]?.status?.type?.completed) return;
      // antes do jogo a ESPN não muda: uma vez a cada 30 s basta (vários jogos abertos)
      if (ST.resumos.get(g.id)?.header?.competitions?.[0]?.status?.type?.state === "pre" && Date.now() - (ST.buscado.get(g.id) || 0) < 30e3) return;
      ST.buscado.set(g.id, Date.now());
      try { ST.resumos.set(g.id, await espn(`/summary?event=${g.id}`)); } catch { /* fica com o anterior */ }
    }));
    mudancas(); // o desenho completo já leva tudo, inclusive o que a casa mudou enquanto a ESPN respondia
    ({ linhas, sem } = linhasDaColeta(lerColetas(), dia));
    const casas = Object.entries(coletas).filter(([, co]) => co?.eventos?.length);
    const resumo = casas.map(([c, co]) => `<b>${esc(CASAS[c] || c)}</b>: captura das ${hhmm(co.em)} · ${co.eventos.length} jogo(s) · ${linhas.filter((r) => r.casa === c).length} linhas casadas com o Painel`).join(" · ");
    const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const mvTxt = d.mv?.em ? `DK/FanDuel ao vivo das ${new Date(d.mv.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}${erroMercado() ? ` <span style="color:var(--warn)">(${esc(erroMercado())})</span>` : ""}` : `<span style="color:var(--warn)">DK/FanDuel ao vivo indisponível${erroMercado() ? `: ${esc(erroMercado())}` : ""}</span>`;
    if (!el.querySelector("#cv-corpo") || ST.dia !== dia) {
      if (ST.dia !== dia) { ST.partes.clear(); ST.dia = dia; }
      ST.html = new Map();
      el.innerHTML = `<section class="panel"><h2>Casa × Painel</h2>
      <p id="cv-topo"></p><div id="cv-jogos" class="chips"></div><div id="cv-info"></div><div id="cv-ordem" class="chips" role="group" aria-label="Ordem"></div>
      <div class="chips"><span id="cv-filtro" role="group" aria-label="Filtro de lado"></span><span id="cv-n" class="muted"></span></div>
      <div class="tbl-wrap" id="cv-tab"><table class="props-tab campeon-tab">${CABECA}<tbody id="cv-corpo"></tbody></table></div>
      <div id="cv-regra"></div><p class="muted" id="cv-fora"></p>
      <details><summary class="muted">Como ler</summary>${COMO_LER}</details>
      <details id="cv-sem" hidden><summary class="muted"></summary><p class="muted"></p></details></section>`;
      el.onclick = (e) => {
        const b = e.target.closest?.("button, a");
        if (!b) return;
        if (b.dataset.auto) ligarCasaAuto(b.dataset.auto, !casaAutoInstalada()?.ligadas[b.dataset.auto]);
        else if (b.dataset.pausa) alternarPausa(b.dataset.pausa);
        else if (b.dataset.so) lerSo(b.dataset.so);
        else if (b.dataset.todos != null) lerTodos();
        else if (b.dataset.ordem) {
          ORDEM = b.dataset.ordem;
          try { localStorage.setItem("traderpoly.casa.ordem", ORDEM); } catch { /* sem armazenamento */ }
          pintar(el, ST.dia, linhasDaColeta(lerColetas(), ST.dia).linhas);
        } else if (b.dataset.filtro) {
          const [q, l] = b.dataset.filtro;
          FILTRO[q] = FILTRO[q] === l ? null : l;
          try { localStorage.setItem("traderpoly.casa.filtro", JSON.stringify(FILTRO)); } catch { /* sem armazenamento */ }
          pintar(el, ST.dia, linhasDaColeta(lerColetas(), ST.dia).linhas);
        } else if (b.id === "cv-limpar") {
          e.preventDefault();
          try { localStorage.removeItem("casas-coleta"); } catch { /* sem armazenamento */ }
          mostrarCasaVivo(el, ST.dia, espn);
        }
      };
    }
    el.querySelector("#cv-info").innerHTML = casas.length || jogos.length || abasAuto().length ? `<p class="muted">${resumo}${resumo ? " · " : ""}atualizado às ${hora} · análise das ${horaAnalise(dia)} (a mesma do Painel se o horário bater) · ${mvTxt}${casas.length ? ` · <a href="#" id="cv-limpar">limpar as capturas manuais</a>` : ""}</p>` : `<div class="vazio"><b>Nenhuma leitura ainda.</b><span>Ligue a leitura automática da casa ou capture na casa com o coletor (D).</span></div>`;
    const ds = el.querySelector("#cv-sem");
    ds.hidden = !sem.length;
    ds.querySelector("summary").textContent = `${sem.length} mercados sem par (jogador fora da análise do dia, estatística sem projeção ou mercado parcial)`;
    ds.querySelector("p").textContent = sem.slice(0, 150).join(" · ");
    refazer(dia, linhas, null);
    pintar(el, dia, linhas);
  } finally { ST.carregando = false; }
}
