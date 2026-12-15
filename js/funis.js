// Funis (funis.html, 08/12/2026, pedido do usuário): lê data/funis/<dia>.enc (CIFRADO: sai do dado do PropLine), gerado no
// PC por nba_pbp/funil/site_funis.py na rotina do dia. FORMATO POR TIME (08/12): cada funil é um par defesa × grupo de
// jogadores na mesma estatística, com o registro do par NAQUELE time; apostas = só os pares que já passaram no time.
// Aba Cenário (14/12): o que um time muda no outro, em cenario.js (data/cenarios/<dia>.enc).
// Aba Detalhado: um jogo por vez, por lado: funis do lado, pontos (dieta), rebotes e assistências (o porquê, depois).
import { $, esc, pct } from "./formato.js";
import { cenarioJogo, trocarOrdemDif } from "./cenario.js";

async function json(u) {
  const r = await fetch(u, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${u}: ${r.status}`);
  return r.json();
}

const MERC = { pontos: "pontos", assistencias: "assistências", rebotes: "rebotes", "3pm": "cestas de 3" };
const num = (x) => (x == null ? "–" : String(x).replace(".", ","));
const lado = (l) => `<span class="fun-${l}">${l === "o" ? "Over" : "Under"}</span>`;
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");
const dm = (d) => (d ? d.split("-").reverse().slice(0, 2).join("/") : "");
// situação do par defesa × grupo NAQUELE time (funis_time.py): passou = ≥ 5 apostas e ROI > 0
const ST = { passou: ["fun-validado", "passou no time"], poucas: ["fun-validando", "poucas apostas"], falhou: ["fun-fraco", "falhou no time"] };
const stTag = (s) => `<span class="fun-tag ${ST[s][0]}">${ST[s][1]}</span>`;

function registro(f) {
  if (!f.n) return `<span class="muted">sem apostas ainda</span>`;
  return `<b class="${f.roi >= 0 ? "fun-o" : "fun-u"}">${pct(f.roi, 0)}</b> <span class="muted">${f.g} de ${f.n}${f.desde ? ` · desde ${dm(f.desde)}` : ""}</span>`;
}

function porque(f) {
  const verbo = f.lado === "o" ? "cede a" : "trava";
  return `<b>${esc(f.defesa)}</b> ${verbo} ${esc(f.grupo)} <span class="muted">(${pct(f.ratio, 0)} do normal · ${f.jogos} jogos, ${f.times} times)</span>`;
}

function apostas(D) {
  if (!D.apostas.length) return `<p class="muted">Nenhum jogador de hoje dentro de um funil que já passou no time.</p>`;
  const linhas = D.apostas.map((a) => `<tr>
      <td><b>${esc(a.jogador)}</b><br><span class="muted">${esc(a.time)} × ${esc(a.adv)} · ${hora(a.inicio)}</span></td>
      <td class="fun-aposta">${lado(a.lado)} ${a.linha == null ? `<span class="muted">sem linha</span>` : num(a.linha)} <span class="muted">${MERC[a.mercado]}</span></td>
      <td>${porque(a.funil)}${a.outros ? ` <span class="muted">+${a.outros} grupo${a.outros > 1 ? "s" : ""}</span>` : ""}</td>
      <td>${registro(a.funil)}</td><td>${metTag(D, a)}</td></tr>`).join("");
  return `<div class="tbl-wrap"><table class="fun-tab"><thead><tr><th>Jogador</th><th>Aposta</th><th>Funil</th>
    <th>Esse funil contra esse time</th><th>O método</th></tr></thead><tbody>${linhas}</tbody></table></div>`;
}

function evidencia(f) {
  if (!f.ult?.length) return "";
  const rs = f.ult.map((v) => `<tr><td>${dm(v.data)}</td><td>${esc(v.nome)} <span class="muted">${esc(v.time)}</span></td>
    <td class="num">${num(v.y)}</td><td class="num">${num(v.linha)}</td><td class="${v.v > 0 ? "fun-o" : "fun-u"}">${v.v > 0 ? "✓" : "✗"}</td></tr>`).join("");
  return `<details><summary>apostas anteriores contra ${esc(f.defesa)}</summary><table class="estreita"><thead><tr><th>dia</th><th>jogador</th>
    <th>fez</th><th>linha</th><th>${f.lado === "o" ? "Over" : "Under"}</th></tr></thead><tbody>${rs}</tbody></table></details>`;
}

function item(f) {
  return `<div class="fun-item fun-b${f.lado}">
    <div>${lado(f.lado)} <b>${MERC[f.mercado]}</b> · ${porque(f)}</div>
    <div class="muted">contra esse time ${registro(f)} · ${stTag(f.status)}</div>
    <div>${esc(f.ataque)} hoje: ${f.deste.map((p) => `<b>${esc(p.nome)}</b> ${p.linha == null ? "" : num(p.linha)}`).join(" · ")}</div>
    ${evidencia(f)}</div>`;
}

function jogos(D) {
  return D.jogos.map((g) => {
    const fs = g.lados.flatMap((l) => l.funis);
    const bons = fs.filter((f) => f.status === "passou"), resto = fs.filter((f) => f.status !== "passou");
    const corpo = (bons.length ? bons.map(item).join("") : `<p class="muted">Nenhum funil que já passou no time.</p>`)
      + (resto.length ? `<details class="fun-resto"><summary>${resto.length} funi${resto.length > 1 ? "s" : "l"} ativo${resto.length > 1 ? "s" : ""} sem registro bom no time (poucas apostas ou falhou)</summary>${resto.map(item).join("")}</details>` : "");
    return `<div class="fun-jogo"><h3>${esc(g.titulo)} <span class="muted">${hora(g.inicio)}</span></h3>${corpo}</div>`;
  }).join("");
}

const m = (x) => (x?.n ? `<b class="${x.roi >= 0 ? "fun-o" : "fun-u"}">${pct(x.roi, 0)}</b> <span class="muted">${x.g} de ${x.n}</span>` : `<span class="muted">–</span>`);

// o juiz é a aposta CEGA do mesmo lado (sem funil), que já paga a margem da casa (~−7%): −1% contra −8% = a margem está
// toda do outro lado (correção do usuário, 08/12). Pior que o cego = a casa pesa a mão nesse lado.
const vant = (x) => (x.regra.n && x.controle.n ? x.regra.roi - x.controle.roi : null);
const pp = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(100 * v))} pp`;
const estado = (x) => {
  const v = vant(x);
  if (v == null || x.regra.n < 30) return ["fun-validando", "poucas apostas"];
  if (v >= 0.05) return ["fun-validado", "valida"];
  if (v >= 0) return ["fun-validando", "em validação"];
  return ["fun-fraco", "casa pesa a mão"];
};

function metTag(D, a) {
  const x = (D.metodo || []).find((y) => y.mercado === a.mercado && y.lado === a.lado);
  if (!x) return "";
  const st = estado(x);
  const v = vant(x);
  return `<span class="fun-tag ${st[0]}">${st[1]}</span>${v == null ? "" : ` <span class="muted">${pp(v)} sobre o cego · ${pct(x.regra.roi, 0)} em ${x.regra.n}</span>`}`;
}

function metodo(D) {
  if (!D.metodo?.length) return "";
  const rs = D.metodo.map((x) => {
    const st = estado(x);
    const v = vant(x);
    return `<tr><td>${lado(x.lado)} ${MERC[x.mercado]}</td><td>${m(x.regra)}</td><td>${m(x.controle)}</td>
      <td>${v == null ? "–" : `<b class="${v >= 0 ? "fun-o" : "fun-u"}">${pp(v)}</b>`}</td><td>${m(x.regra_temp)}</td><td>${m(x.funil)}</td>
      <td>${m(x.frente)}</td><td><span class="fun-tag ${st[0]}">${st[1]}</span></td></tr>`;
  }).join("");
  return `<div class="tbl-wrap"><table class="fun-tab"><thead><tr><th>Aposta</th><th>Só funil que já passou no time <span class="muted">(2 temporadas)</span></th>
    <th>Cego <span class="muted">(sem funil)</span></th><th>Sobre o cego</th><th>Esta temporada</th><th>Todo funil</th><th>Desde ${esc(D.frente_desde || "08/12")}</th><th>Situação</th></tr></thead><tbody>${rs}</tbody></table></div>`;
}

// ---------------------------------------------------------------- versão detalhada
// rank 1 = o ataque usa mais / a defesa cede mais; verde 1–10, vermelho 21–30 (regra do site)
const rk = (r) => (r == null ? `<span class="fd-rk">–</span>` : `<span class="fd-rk ${r <= 10 ? "v" : r >= 21 ? "r" : ""}">#${r}</span>`);
const p0 = (x) => (x == null ? "–" : `${Math.round(100 * x)}%`);
const pv = (x) => (x == null ? "–" : Math.abs(x) < 0.005 ? "0%" : pct(x, 0));  // variação sem "−0%"
const n1 = (x) => (x == null ? "–" : num(Number(x).toFixed(1)));
const seta = (a, b) => `<span class="fd-seta">${n1(a)} → <b>${n1(b)}</b></span>`;
// barra divergente da força do funil (±40% enche a metade)
const barra = (r) => {
  const w = Math.min(50, (Math.abs(r) / 0.4) * 50);
  return `<span class="fd-div"><i class="${r >= 0 ? "o" : "u"}" style="width:${w.toFixed(0)}%"></i></span>`;
};
// dieta de arremesso do jogador: C&S · outros (aro, garrafão, meia) · pull-up
const dieta = (j) => {
  const out = Math.max(0, 1 - j.cs - j.pu);
  const seg = (w, c, t) => (w > 0.02 ? `<i class="${c}" style="width:${(100 * w).toFixed(0)}%" title="${t} ${p0(w)}"></i>` : "");
  return `<span class="fd-dieta">${seg(j.cs, "fd-cs", "C&S")}${seg(out, "fd-ou", "aro/garrafão/meia")}${seg(j.pu, "fd-pu", "pull-up")}</span>`;
};
const tags = (ts) => (ts?.length ? ts.map((t) => `<span class="fd-tag">${esc(t)}</span>`).join("") : "");
function blocoGrupos(L) {
  if (!L.grupos.length) return `<p class="muted">Nenhum funil ativo do ${esc(L.defesa)} com jogador do ${esc(L.ataque)} no grupo.</p>`;
  return `<div class="fd-grupos">${L.grupos.map((g) => `<div class="fd-g">
      <div class="fd-g1">${barra(g.ratio)} <b class="${g.ratio >= 0 ? "fun-o" : "fun-u"}">${pct(g.ratio, 0)}</b>
        <span>${esc(g.grupo)}</span> <span class="muted">${MERC[g.mercado]} · ${g.jogos} jogos, ${g.times} times</span> ${stTag(g.status)}</div>
      <div class="muted fd-g2">${lado(g.lado)} contra o ${esc(L.defesa)}: ${registro(g)} ·
        ${esc(L.ataque)} hoje: ${g.deste.map((p) => esc(p.nome)).join(", ")}</div></div>`).join("")}</div>`;
}

function blocoPontos(L) {
  const tipos = L.tipos.map((t) => `<tr><td>${esc(t.nome)}</td><td>${rk(t.at)}</td><td>${rk(t.df)}</td>
    <td>${t.f == null ? "" : `<span class="${t.f >= 0 ? "fun-o" : "fun-u"}" title="força ${num(t.f.toFixed(1))} (z do ataque + z da defesa)">${t.f >= 0 ? "funil" : "fechado"}</span>`}</td></tr>`).join("");
  const jog = L.jog.map((j) => `<tr><td><b>${esc(j.nome)}</b>${j.grupo ? `<br><span class="muted">${esc(j.grupo)}</span>` : ""}</td>
    <td class="num">${j.min == null ? "–" : Math.round(j.min)}</td><td>${seta(j.pts0, j.pts1)}</td>
    <td class="num ${j.vag >= 0.06 ? "fun-o" : ""}">${pv(j.vag)}</td><td>${seta(j.t0, j.t1)}</td>
    <td class="num">${num(j.linha)}</td><td>${dieta(j)}</td></tr>`).join("");
  const det = L.jog.slice(0, 9).map((j) => `<details class="fd-sub"><summary>${esc(j.nome)} <span class="muted">${esc(j.perfil.join(" / "))}</span></summary>
    <table class="estreita fd-t"><thead><tr><th>tipo</th><th>parte</th><th>acerto</th><th>% dos pontos</th><th>arremessos</th><th>defesa cede</th></tr></thead><tbody>
    ${j.tipos.map((t) => `<tr><td>${esc(t.nome)}</td><td>${p0(t.parte)}</td><td>${p0(t.pct)}</td><td>${p0(t.pts)}</td><td>${seta(t.a0, t.a1)}</td><td>${rk(t.rk)}</td></tr>`).join("")}
    </tbody></table></details>`).join("");
  return `<div class="fd-duas"><div><h5>Onde o ataque vai</h5><table class="estreita fd-t"><thead><tr><th>tipo de arremesso</th><th>${esc(L.ataque)} usa</th>
      <th>${esc(L.defesa)} cede</th><th></th></tr></thead><tbody>${tipos}</tbody></table></div>
    <div><h5>Jogadores</h5><div class="tbl-wrap"><table class="fd-t fd-jog"><thead><tr><th>jogador</th><th>min</th><th>pontos (base → funil)</th><th>vagas</th>
      <th>3PA</th><th>linha</th><th>dieta <span class="fd-leg"><i class="fd-cs"></i>C&S <i class="fd-ou"></i>aro/meia <i class="fd-pu"></i>pull-up</span></th></tr></thead>
      <tbody>${jog}</tbody></table></div></div></div>
    <h5>Dieta de cada jogador</h5>${det}`;
}

function blocoRebotes(L) {
  const R = L.reb;
  if (!R) return `<p class="muted">Sem dados de rebote.</p>`;
  const a = R.amb;
  const amb = a ? `<div class="fd-chips">
      <span>${esc(L.defesa)} erra ${rk(a.erra)}</span><span>${esc(L.ataque)} força erro ${rk(a.forca)}</span><span>erros longos ${rk(a.longo)}</span>
      <span>${esc(L.defesa)} pega pouco OF ${rk(a.oreb)} <small>${p0(a.oreb_adv)}</small></span><span>pega pouco DEF ${rk(a.dreb)} <small>${p0(a.dreb_adv)}</small></span>
      <span>cede a guardas ${rk(a.pos.G)}</span><span>a alas ${rk(a.pos.W)}</span><span>a grandes ${rk(a.pos.B)}</span></div>` : "";
  const fn = [...R.funil.map(([v, n]) => `<span class="fun-o">${esc(n)} ${pct(v, 0)}</span>`), ...R.fecha.map(([v, n]) => `<span class="fun-u">${esc(n)} ${pct(v, 0)}</span>`)];
  const jog = R.jog.map((j) => `<tr><td><b>${esc(j.nome)}</b><br>${tags(j.tags)}</td><td>${seta(j.b0, j.b1)}</td><td class="num">${pv(j.vag)}</td>
    <td class="num">${n1(j.ch)}</td><td class="num">${p0(j.conv)}</td><td class="num">${p0(j.cont)}</td><td class="num">${p0(j.longo)}</td><td class="num">${num(j.linha)}</td></tr>`).join("");
  const det = R.jog.slice(0, 6).map((j) => `<details class="fd-sub"><summary>${esc(j.nome)} · por tipo de erro</summary><table class="estreita fd-t">
    <thead><tr><th>erro</th><th>captura DEF</th><th>DEF</th><th>captura OF</th><th>OF</th></tr></thead><tbody>
    ${j.erros.map((e) => `<tr><td>${esc(e.nome)}</td><td>${p0(e.dc)}</td><td>${seta(e.d0, e.d1)}</td><td>${p0(e.oc)}</td><td>${seta(e.o0, e.o1)}</td></tr>`).join("")}
    </tbody></table></details>`).join("");
  return `${amb}${fn.length ? `<p class="fd-fn"><span class="muted">Confronto (já está no preço):</span> ${fn.join(" · ")}</p>` : ""}
    ${L.aus.length ? `<p class="muted">Vagas de rebote dos ausentes ≈ ${n1(R.vagas)} por jogo</p>` : ""}
    <div class="tbl-wrap"><table class="fd-t fd-jog"><thead><tr><th>jogador · perfil</th><th>rebotes (base → funil)</th><th>vagas</th><th>chances/36</th>
    <th>conversão</th><th>contestado</th><th>longo</th><th>linha</th></tr></thead><tbody>${jog}</tbody></table></div>${det}`;
}

function blocoAssist(L) {
  const A = L.ast;
  if (!A) return `<p class="muted">Sem dados de assistência.</p>`;
  const a = A.amb;
  const amb = a ? `<div class="fd-chips">
      <span>${esc(L.defesa)} cede assistências ${rk(a.rk_ced)} <small>${n1(a.ced)}/100</small></span>
      <span>cestas assistidas cedidas ${rk(a.rk_pct)} <small>${p0(a.pct)}</small></span>
      <span>potenciais cedidas ${rk(a.rk_pot)}</span><span>contesta pouco ${rk(a.rk_contesta)}</span>
      <span>${esc(L.ataque)}: assistidas ${rk(a.rk_at_pct)} <small>${p0(a.at_pct)} · condutor ${p0(a.cond)}</small></span>
      <span>jogada prevista ${p0(A.jogada.p1)} assistida <small>(base ${p0(A.jogada.p0)})</small></span></div>
    <div class="fd-chips fd-mini">${a.tipos.map((t) => `<span>${esc(t.nome)} ${rk(t.rk)}</span>`).join("")}</div>` : "";
  const fn = [...A.funil.map(([v, n]) => `<span class="fun-o">${esc(n)} ${pct(v, 0)}</span>`), ...A.fecha.map(([v, n]) => `<span class="fun-u">${esc(n)} ${pct(v, 0)}</span>`)];
  const jog = A.jog.map((j) => `<tr><td><b>${esc(j.nome)}</b><br>${tags(j.tags)}</td>
    <td>${seta(j.b0, j.b1)}</td><td class="num">${pv(j.vag)}</td><td class="num">${p0(j.cond)}</td><td class="num">${n1(j.pot)}</td>
    <td class="num">${p0(j.conv)}</td><td class="num">${p0(j.cont)}</td><td class="num">${p0(j.drive)}</td><td class="num">${num(j.linha)}</td></tr>`).join("");
  const det = A.jog.slice(0, 5).map((j) => `<details class="fd-sub"><summary>${esc(j.nome)} · por tipo de assistência</summary><table class="estreita fd-t">
    <thead><tr><th>tipo</th><th>mix</th><th>parte do quinteto</th><th>base → funil</th><th>${esc(L.defesa)} cede</th></tr></thead><tbody>
    ${j.tipos.map((t) => `<tr><td>${esc(t.nome)}</td><td>${p0(t.mix)}</td><td>${p0(t.parte)}</td><td>${seta(t.a0, t.a1)}</td><td>${rk(t.rk)}</td></tr>`).join("")}
    </tbody></table><p class="muted">${n1(j.posse)} min com a bola/36 · ${p0(j.passa)} dos toques viram passe · secundárias ${n1(j.sec)}/36 · transição ${p0(j.fb)}</p></details>`).join("");
  return `${amb}${fn.length ? `<p class="fd-fn"><span class="muted">Confronto (já está no preço):</span> ${fn.join(" · ")}</p>` : ""}
    ${L.aus.length ? `<p class="muted">Vagas de assistência dos ausentes ≈ ${n1(A.vagas)} por jogo</p>` : ""}
    <div class="tbl-wrap"><table class="fd-t fd-jog"><thead><tr><th>jogador · perfil</th><th>assistências (base → funil)</th><th>vagas</th><th>condutor</th>
    <th>potenciais/36</th><th>conversão</th><th>contestado</th><th>infiltra e passa</th><th>linha</th></tr></thead><tbody>${jog}</tbody></table></div>${det}`;
}

function ladoDet(L) {
  if (!L) return "";
  const nv = L.grupos.filter((g) => g.status === "passou").length;
  return `<section class="fd-lado"><h4>${esc(L.ataque)} no ataque <span class="muted">contra a defesa do ${esc(L.defesa)}</span></h4>
    ${L.aus.length ? `<p class="muted">Ausentes do núcleo: ${esc(L.aus.join(", "))} · ≈ ${n1(L.vagas_fga)} arremessos vagos</p>` : ""}
    <details class="fd-bloco" open><summary>Funis do lado <span class="muted">${L.grupos.length} ativo${L.grupos.length === 1 ? "" : "s"}${nv ? ` · ${nv} passou no time` : ""}</span></summary>${blocoGrupos(L)}</details>
    <details class="fd-bloco" open><summary>Pontos <span class="muted">onde o ataque vai e quem arremessa</span></summary>${blocoPontos(L)}</details>
    <details class="fd-bloco"><summary>Rebotes <span class="muted">ambiente, perfil e chances</span></summary>${blocoRebotes(L)}</details>
    <details class="fd-bloco"><summary>Assistências <span class="muted">quem cria, o que a defesa cede</span></summary>${blocoAssist(L)}</details></section>`;
}

const COMO_LER = `<details class="fd-ler"><summary>Como ler (e o que já foi testado)</summary><ul>
  <li><b>Rank</b>: 1 = o ataque usa mais / a defesa cede mais. Verde 1–10, vermelho 21–30.</li>
  <li><b>Base → funil</b>: projeção só pelo jogo recente → com as vagas do quinteto (ausentes) e a defesa de hoje.</li>
  <li><b>Funil</b>: um grupo de jogadores rende acima (Over) ou abaixo (Under) do normal contra ESTE time, na mesma estatística (t ≥ 2, 6+ jogos de 3+ times). Não olha o rank geral do time.</li>
  <li><b>Passou no time</b>: apostando o funil contra esse time desde que ele apareceu, 5+ apostas e ROI positivo.</li>
  <li><b>Confronto e rank da defesa</b>: já estão no preço; servem para explicar o funil depois, não para apostar.</li>
  <li><b>Perfil</b>: posição (guarda, ala, ala-pivô, pivô) e estilo (pega tudo, box-out, condutor, passe extra…); o jogador pode ter vários.</li></ul></details>`;

let DADOS = null, ABA = location.hash === "#cenario" ? "cen" : "resumo", JOGO = 0, CEN = null, CJOGO = 0, DIA = null;

// 15/12/2026 (pedido do usuário): ausência nova marcada aqui → o PC dele recalcula (nba_pbp/funil/cenario_auto.py servidor,
// só em 127.0.0.1). Só tenta o PC depois de "Conectar ao meu PC" neste aparelho (no celular não pede acesso à rede local à toa).
const PC = "http://127.0.0.1:8767", PC_CH = "traderpoly.pc";
let PCX = { ligado: false, ocupado: false, msg: "", log: [], fora: new Set(), joga: new Set() };
const pcFetch = (p, o = {}) => fetch(PC + p, { ...o, targetAddressSpace: "loopback", cache: "no-store",
  headers: { ...(o.headers || {}), "X-Acesso": globalThis.TP_ACESSO?.token?.() || "" } });
const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");

async function pcLigar(dia) {
  try {
    const r = await fetch(PC + "/api/ping", { signal: AbortSignal.timeout(2000), targetAddressSpace: "loopback", cache: "no-store" });
    const e = r.ok ? await r.json() : null;
    PCX.ligado = !!e?.ok;
    PCX.ocupado = !!e?.ocupado;
  } catch { PCX.ligado = false; }
  if (!PCX.ligado) { PCX.msg = "o PC não respondeu: o servidor está aberto?"; return; }
  PCX.msg = "";
  try { localStorage.setItem(PC_CH, "1"); } catch { /* sem localStorage */ }
  await pcCenarios(dia);
  if (PCX.ocupado) acompanhar();
}

async function pcCenarios(dia) {
  try {
    const r = await pcFetch(`/api/cenarios/${dia}`);
    const D = r.ok ? await r.json() : null;
    if (D?.jogos?.length && dia === DIA) {
      const t = CEN?.jogos[CJOGO]?.titulo;
      CEN = D;
      PCX.doPC = true;
      CJOGO = Math.max(0, CEN.jogos.findIndex((g) => g.titulo === t));
    }
  } catch { /* fica o do site */ }
}

async function recalcularPC() {
  PCX.msg = "enviando ao PC…";
  desenhar();
  try {
    const r = await pcFetch("/api/recalcular", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: DIA, fora: [...PCX.fora], joga: [...PCX.joga] }) });
    const j = await r.json();
    if (j.erro) { PCX.msg = `Erro: ${j.erro}`; desenhar(); return; }
    PCX.ocupado = true; PCX.msg = `recalculando no PC desde ${hm(j.inicio)}…`; PCX.log = [];
    PCX.fora.clear(); PCX.joga.clear();
    desenhar();
    acompanhar();
  } catch (e) { PCX.msg = `o PC não respondeu (${e.message})`; desenhar(); }
}

let ACOMP = false;
async function acompanhar() {
  if (ACOMP) return;
  ACOMP = true;
  try {
    for (;;) {
      await new Promise((ok) => setTimeout(ok, 4000));
      let e;
      try { e = await (await pcFetch("/api/estado")).json(); } catch { continue; }
      PCX.log = e.log || [];
      if (!e.ocupado) {
        PCX.ocupado = false;
        PCX.msg = e.sucesso ? `Pronto às ${hm(e.fim)}. No site público entra em 10 a 15 min.` : `Falhou às ${hm(e.fim)}: veja o registro abaixo.`;
        await pcCenarios(DIA);
        desenhar();
        return;
      }
      const pre = document.querySelector(".cen-log");
      if (pre) pre.textContent = PCX.log.join("\n"); else if (ABA === "cen") desenhar();
    }
  } finally { ACOMP = false; }
}

function detalhado(D) {
  const sel = D.jogos.map((g, i) => `<button type="button" class="fd-jbtn" aria-pressed="${i === JOGO}" data-j="${i}">${esc(g.titulo)} <span class="muted">${hora(g.inicio)}</span></button>`).join("");
  const g = D.jogos[JOGO];
  return `${COMO_LER}<div class="fd-sel">${sel}</div>${g ? `<div class="fd-lados">${g.lados.map((l) => ladoDet(l.det)).join("")}</div>` : ""}`;
}

function cenarios() {
  if (!CEN?.jogos.length) return `<p class="muted">Nenhum cenário publicado para este dia.</p>`;
  const sel = CEN.jogos.length < 2 ? `<h2 class="fun-h">${esc(CEN.jogos[0].titulo)} <span class="muted">${hora(CEN.jogos[0].inicio)}</span></h2>`
    : `<div class="fd-sel">${CEN.jogos.map((g, i) => `<button type="button" class="fd-jbtn" aria-pressed="${i === CJOGO}" data-c="${i}">${esc(g.titulo)} <span class="muted">${hora(g.inicio)}</span></button>`).join("")}</div>`;
  return sel + cenarioJogo(CEN.jogos[CJOGO], PCX);
}

function desenhar() {
  const D = DADOS, el = $("#funis");
  if (!D) return;
  const abas = `<div class="tabs" role="tablist" aria-label="Visão">
    <button type="button" role="tab" data-aba="resumo" aria-selected="${ABA === "resumo"}">Resumo</button>
    <button type="button" role="tab" data-aba="det" aria-selected="${ABA === "det"}">Detalhado</button>
    <button type="button" role="tab" data-aba="cen" aria-selected="${ABA === "cen"}">Cenário</button></div>`;
  if (D.formato !== "time") { el.innerHTML = `<p class="muted">Funis deste dia no formato antigo (retirado em 08/12). Escolha outra data.</p>`; return; }
  el.innerHTML = abas + (ABA === "cen" ? cenarios() : ABA === "resumo" ? `<h2 class="fun-h">Apostas de hoje <span class="muted">funis que já passaram no time</span></h2>${apostas(D)}
    <h2 class="fun-h">Funis por jogo</h2>${jogos(D)}
    <h2 class="fun-h">O método funciona?</h2>${metodo(D)}
    <p class="muted fun-nota">Funil = grupo de jogadores parecidos (posição + estilo) acima ou abaixo do normal contra um time específico,
    na mesma estatística. Normal = o que o jogador fez por minuto nos 15 jogos antes × os minutos do jogo. Cada par time × grupo tem o
    seu registro: apostar o lado em todos os jogadores do grupo contra esse time desde que o funil apareceu (só com o passado),
    na melhor linha (DK fechamento → FD/DK 30 min antes → ESPN BET). "Só funil que já passou no time" = apostar só quando o par já
    tinha 5+ apostas e ROI positivo antes daquele dia. Cego = apostar o mesmo lado nos pares sem funil: já paga a margem da casa;
    ficar acima dele (5 pp ou mais = valida) quer dizer que a margem está do outro lado. Abaixo do cego = a casa pesa a mão nesse lado.</p>` : detalhado(D));
  el.querySelectorAll("[data-aba]").forEach((b) => (b.onclick = () => { ABA = b.dataset.aba; desenhar(); }));
  el.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => { CJOGO = Number(b.dataset.c); desenhar(); }));
  el.querySelectorAll("[data-ordif]").forEach((b) => (b.onclick = () => { trocarOrdemDif(); desenhar(); }));
  el.querySelectorAll("[data-j]").forEach((b) => (b.onclick = () => { JOGO = Number(b.dataset.j); desenhar(); }));
  el.querySelectorAll("[data-pcm]").forEach((b) => (b.onclick = () => {
    const s = PCX[b.dataset.pcm], n = b.dataset.n;
    if (s.has(n)) s.delete(n); else s.add(n);
    desenhar();
  }));
  const on = el.querySelector("[data-pcon]");
  if (on) on.onclick = async () => { PCX.msg = "procurando o PC…"; desenhar(); await pcLigar(DIA); desenhar(); };
  const add = el.querySelector("[data-pcadd]"), nome = el.querySelector("[data-pcnome]");
  if (add) add.onclick = () => { const n = nome.value.trim(); if (n) { PCX.fora.add(n); desenhar(); } };
  if (nome) nome.onkeydown = (ev) => { if (ev.key === "Enter") add.click(); };
  const go = el.querySelector("[data-pcgo]");
  if (go) go.onclick = recalcularPC;
}

async function mostrar(dia) {
  const el = $("#funis");
  el.innerHTML = `<p class="muted">carregando…</p>`;
  try { DADOS = await globalThis.TP_ACESSO.decifrar(`data/funis/${dia}.enc`); } catch (e) {
    DADOS = null;
    el.innerHTML = `<p class="muted">Não foi possível abrir os funis de ${esc(dia)} (${esc(e.message)}).</p>`;
    return;
  }
  JOGO = CJOGO = 0;
  CEN = null;
  DIA = dia;
  PCX = { ligado: false, ocupado: false, msg: "", log: [], fora: new Set(), joga: new Set() };
  try { // só busca o dia que existe no índice (sem 404 no console)
    if ((await json("data/cenarios/indice.json")).datas.includes(dia)) CEN = await globalThis.TP_ACESSO.decifrar(`data/cenarios/${dia}.enc`);
  } catch { /* sem cenário: a aba avisa */ }
  let lembra = null;
  try { lembra = localStorage.getItem(PC_CH); } catch { /* sem localStorage */ }
  if (lembra === "1") await pcLigar(dia);
  $("#gerado").textContent = DADOS.gerado ? `atualizado ${new Date(DADOS.gerado).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "";
  desenhar();
}

(async () => {
  await globalThis.TP_ACESSO?.pronto;
  let datas = [];
  try { datas = (await json("data/funis/indice.json")).datas; } catch { /* sem índice ainda */ }
  const sel = $("#data");
  sel.innerHTML = datas.map((d) => `<option value="${d}">${d.split("-").reverse().join("/")}</option>`).join("");
  sel.onchange = () => mostrar(sel.value);
  // rodada da NBA vira às 6 h de Nova York (mesma regra da página de padrões)
  const rodada = new Date(Date.now() - 6 * 3600e3).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const padrao = datas.find((d) => d <= rodada) ?? datas[datas.length - 1];
  if (padrao) { sel.value = padrao; mostrar(padrao); } else $("#funis").innerHTML = `<p class="muted">Ainda não há funis publicados.</p>`;
})();
