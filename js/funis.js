// Funis (funis.html, 08/12/2026, pedido do usuário): lê data/funis/<dia>.enc (CIFRADO: sai do dado do PropLine), gerado no
// PC por nba_pbp/funil/site_funis.py na rotina do dia. Três blocos: as apostas de hoje (jogadores dentro de um funil de tipo
// validado), os funis de cada jogo e o desempenho de cada tipo (teste em 2 temporadas e o registro para a frente).
// Aba Detalhado (08/12, pedido do usuário): a versão completa da página local, um jogo por vez, por lado: funis por grupo,
// pontos (onde o ataque vai, jogadores, dieta), rebotes e assistências (ambiente, perfil, por tipo).
import { $, esc, pct } from "./formato.js";

async function json(u) {
  const r = await fetch(u, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${u}: ${r.status}`);
  return r.json();
}

const MERC = { pontos: "pontos", assistencias: "assistências", rebotes: "rebotes", "3pm": "cestas de 3" };
const num = (x) => (x == null ? "–" : String(x).replace(".", ","));
const lado = (l) => `<span class="fun-${l}">${l === "o" ? "Over" : "Under"}</span>`;
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");
const STATUS = { validado: "validado", validando: "em validação", fraco: "não validou" };

function rendeu(f) {
  if (!f.n_roi) return `<span class="muted">sem linhas</span>`;
  return `<b class="${f.roi >= 0 ? "fun-o" : "fun-u"}">${pct(f.roi, 0)}</b> <span class="muted">${f.g_roi} de ${f.n_roi} linhas</span>`;
}

function porque(f) {
  const amostra = `${f.jogos} jogos, ${f.times} times`;
  if (f.tipo === "ast_under_cond") {
    return `<b>${esc(f.defesa)}</b> trava os condutores <span class="muted">(pontos deles ${pct(f.ratio, 0)} do normal · ${amostra})</span>: a assistência cai junto`;
  }
  const verbo = f.lado === "o" ? "cede a" : "trava";
  return `<b>${esc(f.defesa)}</b> ${verbo} ${esc(f.grupo)} <span class="muted">(${pct(f.ratio, 0)} do normal · ${amostra})</span>`;
}

function tipoTxt(T, id) {
  const t = T[id];
  if (!t) return "";
  return `<span class="fun-tag fun-${t.status}">${STATUS[t.status]}</span> <span class="muted">${pct(t.hist.roi, 0)} em ${t.hist.n}</span>`;
}

function apostas(D, T) {
  if (!D.apostas.length) return `<p class="muted">Nenhum jogador de hoje dentro de um funil validado.</p>`;
  const linhas = D.apostas.map((a) => `<tr>
      <td><b>${esc(a.jogador)}</b><br><span class="muted">${esc(a.time)} × ${esc(a.adv)} · ${hora(a.inicio)}</span></td>
      <td class="fun-aposta">${lado(a.lado)} ${num(a.linha)} <span class="muted">${MERC[a.mercado]}</span></td>
      <td>${porque({ ...a.funil, tipo: a.tipo })}</td>
      <td>${rendeu(a.funil)}</td>
      <td>${tipoTxt(T, a.tipo)}</td></tr>`).join("");
  return `<div class="tbl-wrap"><table class="fun-tab"><thead><tr><th>Jogador</th><th>Aposta</th><th>Por quê</th>
    <th>Esse funil até aqui</th><th>Tipo de funil</th></tr></thead><tbody>${linhas}</tbody></table></div>`;
}

function evidencia(f) {
  if (!f.ev?.length) return "";
  const rs = f.ev.map((v) => `<tr><td>${v.data.split("-").reverse().slice(0, 2).join("/")}</td><td>${esc(v.nome)} <span class="muted">${esc(v.time)}</span></td>
    <td class="num">${num(v.y)}</td><td class="num">${num(v.esp)}</td><td class="num">${num(v.linha)}</td></tr>`).join("");
  return `<details><summary>últimos jogos contra ${esc(f.defesa)}</summary><table class="estreita"><thead><tr><th>dia</th><th>jogador</th>
    <th>fez</th><th>normal dele</th><th>linha</th></tr></thead><tbody>${rs}</tbody></table></details>`;
}

function jogos(D, T) {
  return D.jogos.map((g) => {
    const fs = g.lados.flatMap((l) => l.funis);
    const corpo = fs.length ? fs.map((f) => `<div class="fun-item fun-b${f.lado}">
        <div>${lado(f.lado)} <b>${MERC[f.mercado]}</b> · ${porque(f)}</div>
        <div class="muted">rendeu ${rendeu(f)} · ${tipoTxt(T, f.tipo)}</div>
        <div>${f.deste.length ? `${esc(f.ataque)} hoje: ` + f.deste.map((p) => `<b>${esc(p.nome)}</b> ${num(p.linha)}`).join(" · ") : `<span class="muted">ninguém do ${esc(f.ataque)} nesse grupo hoje</span>`}</div>
        ${evidencia(f)}</div>`).join("") : `<p class="muted">Nenhum funil neste jogo.</p>`;
    return `<div class="fun-jogo"><h3>${esc(g.titulo)} <span class="muted">${hora(g.inicio)}</span></h3>${corpo}</div>`;
  }).join("");
}

function tipos(D) {
  const rs = D.tipos.map((t) => `<tr><td><b>${esc(t.nome)}</b><br><span class="muted">${esc(t.regra)}</span></td>
    <td>${lado(t.lado)} ${MERC[t.mercado]}</td>
    <td><b>${pct(t.hist.roi, 0)}</b> <span class="muted">em ${t.hist.n} apostas · ${esc(t.hist.nota || "")}</span></td>
    <td>${t.frente.n ? `<b>${pct(t.frente.roi, 0)}</b> <span class="muted">${t.frente.g} de ${t.frente.n}</span>` : `<span class="muted">sem jogos ainda</span>`}</td>
    <td><span class="fun-tag fun-${t.status}">${STATUS[t.status]}</span></td></tr>`).join("");
  return `<div class="tbl-wrap"><table class="fun-tab"><thead><tr><th>Tipo de funil</th><th>Aposta</th><th>Teste (2 temporadas, melhor linha)</th>
    <th>Para a frente (desde ${esc(D.frente_desde || "08/12")})</th><th>Situação</th></tr></thead><tbody>${rs}</tbody></table></div>`;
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
const MERC_G = { pontos: "Over pontos", assistencias: "Over assistências" };

function blocoGrupos(L) {
  if (!L.grupos.length) return `<p class="muted">Nenhum grupo com força contra ${esc(L.defesa)} (t ≥ 2).</p>`;
  return `<div class="fd-grupos">${L.grupos.map((g) => `<div class="fd-g">
      <div class="fd-g1">${barra(g.ratio)} <b class="${g.ratio >= 0 ? "fun-o" : "fun-u"}">${pct(g.ratio, 0)}</b>
        <span>${esc(g.grupo)}</span> <span class="muted">${g.mercado === "pontos" ? "pontos" : "assistências"} · ${g.jogos} jogos, ${g.times} times</span>
        ${g.valido ? `<span class="fun-tag fun-validado">funil validado · ${MERC_G[g.mercado]}</span>` : ""}</div>
      <div class="muted fd-g2">${g.n_roi ? `Over nos jogos anteriores: ${pct(g.roi, 0)} em ${g.n_roi}` : "sem linhas"} ·
        ${g.deste.length ? `${esc(L.ataque)} hoje: ${g.deste.map(esc).join(", ")}` : `ninguém do ${esc(L.ataque)} no grupo`}</div></div>`).join("")}</div>`;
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
  const jog = A.jog.map((j) => `<tr><td><b>${esc(j.nome)}</b>${j.travado ? ` <span class="fun-tag fun-fraco">condutor travado → Under</span>` : ""}${j.esp ? ` <span class="fun-tag fun-validado">funil específico → Over</span>` : ""}<br>${tags(j.tags)}</td>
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
  const nv = L.grupos.filter((g) => g.valido).length;
  return `<section class="fd-lado"><h4>${esc(L.ataque)} no ataque <span class="muted">contra a defesa do ${esc(L.defesa)}</span></h4>
    ${L.aus.length ? `<p class="muted">Ausentes do núcleo: ${esc(L.aus.join(", "))} · ≈ ${n1(L.vagas_fga)} arremessos vagos</p>` : ""}
    <details class="fd-bloco" open><summary>Funis por grupo <span class="muted">${L.grupos.length} com força${nv ? ` · ${nv} validado${nv > 1 ? "s" : ""}` : ""}</span></summary>${blocoGrupos(L)}</details>
    <details class="fd-bloco" open><summary>Pontos <span class="muted">onde o ataque vai e quem arremessa</span></summary>${blocoPontos(L)}</details>
    <details class="fd-bloco"><summary>Rebotes <span class="muted">ambiente, perfil e chances</span></summary>${blocoRebotes(L)}</details>
    <details class="fd-bloco"><summary>Assistências <span class="muted">quem cria, o que a defesa cede</span></summary>${blocoAssist(L)}</details></section>`;
}

const COMO_LER = `<details class="fd-ler"><summary>Como ler (e o que já foi testado)</summary><ul>
  <li><b>Rank</b>: 1 = o ataque usa mais / a defesa cede mais. Verde 1–10, vermelho 21–30.</li>
  <li><b>Base → funil</b>: projeção só pelo jogo recente → com as vagas do quinteto (ausentes) e a defesa de hoje.</li>
  <li><b>Funciona no teste</b>: funis por grupo validados (pontos Over +14%; assistências específico +38%), condutor travado (Under assistências +9%), vagas de pontos ≥ +6% (Over +8–23%, amostra pequena: em verde).</li>
  <li><b>Não funciona sozinho</b>: ranking da defesa / confronto (já está no preço: Over perde ~15%), confronto de rebote e assistência, Under de funil fechado. Servem para entender o jogo, não para apostar.</li>
  <li><b>Perfil</b>: posição (guarda, ala, ala-pivô, pivô) e estilo (pega tudo, box-out, condutor, passe extra…); o jogador pode ter vários.</li></ul></details>`;

let DADOS = null, ABA = "resumo", JOGO = 0;

function detalhado(D) {
  const sel = D.jogos.map((g, i) => `<button type="button" class="fd-jbtn" aria-pressed="${i === JOGO}" data-j="${i}">${esc(g.titulo)} <span class="muted">${hora(g.inicio)}</span></button>`).join("");
  const g = D.jogos[JOGO];
  return `${COMO_LER}<div class="fd-sel">${sel}</div>${g ? `<div class="fd-lados">${g.lados.map((l) => ladoDet(l.det)).join("")}</div>` : ""}`;
}

function desenhar() {
  const D = DADOS, el = $("#funis");
  if (!D) return;
  const T = Object.fromEntries(D.tipos.map((t) => [t.id, t]));
  const abas = `<div class="tabs" role="tablist" aria-label="Visão">
    <button type="button" role="tab" data-aba="resumo" aria-selected="${ABA === "resumo"}">Resumo</button>
    <button type="button" role="tab" data-aba="det" aria-selected="${ABA === "det"}">Detalhado</button></div>`;
  el.innerHTML = abas + (ABA === "resumo" ? `<h2 class="fun-h">Apostas de hoje</h2>${apostas(D, T)}
    <h2 class="fun-h">Funis por jogo</h2>${jogos(D, T)}
    <h2 class="fun-h">Tipos de funil: funcionam?</h2>${tipos(D)}
    <p class="muted fun-nota">Normal = o que o jogador fez por minuto nos 15 jogos antes × os minutos do jogo. "Esse funil até aqui" = apostar o lado em
    todos os jogos anteriores contra o time (temporada). Teste = o funil calculado só com o passado, apostado no jogo seguinte, na melhor linha
    (DK fechamento → FD/DK 30 min antes → ESPN BET). Rótulos dos grupos: posição (guarda/ala/ala-pivô/pivô) e estilo.</p>` : detalhado(D));
  el.querySelectorAll("[data-aba]").forEach((b) => (b.onclick = () => { ABA = b.dataset.aba; desenhar(); }));
  el.querySelectorAll("[data-j]").forEach((b) => (b.onclick = () => { JOGO = Number(b.dataset.j); desenhar(); }));
}

async function mostrar(dia) {
  const el = $("#funis");
  el.innerHTML = `<p class="muted">carregando…</p>`;
  try { DADOS = await globalThis.TP_ACESSO.decifrar(`data/funis/${dia}.enc`); } catch (e) {
    DADOS = null;
    el.innerHTML = `<p class="muted">Não foi possível abrir os funis de ${esc(dia)} (${esc(e.message)}).</p>`;
    return;
  }
  JOGO = 0;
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
