// Roteiros ao vivo do dia (18/12/2026, pedido do usuário: "cria roteiros e coloca no site, numa aba que vai funcionar só
// para as partidas de hoje"). Lê data/roteiros/<dia>.enc (CIFRADO: números das linhas da FD/DK do PropLine), gerado por
// nba_pbp/roteiros_dia.py. O dia é o de Nova York com a virada às 6h (igual ao resto do site); sem roteiro do dia, avisa.
import { $, esc } from "./formato.js";

const FASES = [["antes", "Antes do jogo"], ["q1", "1º quarto · observar"], ["q2", "2º quarto"], ["int", "Intervalo"], ["q3", "3º quarto"], ["q4", "4º quarto"]];
const TIPO = { conf: "conferir", gat: "gatilho", ent: "entrada", chip: "chip", evit: "evitar", obs: "observar", risco: "risco" };
const S = { d: null, i: 0 };

const hojeNY = () => new Date(Date.now() - 6 * 3600e3).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const dataBR = (s) => s.split("-").reverse().join("/");
const lado = (l) => (l === "O" ? `<b class="rt-o">Over</b>` : l === "U" ? `<b class="rt-u">Under</b>` : "");
const cl = (l) => (l === "O" ? "o" : l === "U" ? "u" : "");
const num = (v) => (v == null ? "–" : String(v).replace(".", ","));

function manual(d) {
  const m = d.manual || {};
  const regras = (m.regras || []).map((r) => `<tr class="${cl(r.lado)}"><td>${esc(r.t)}<div class="muted">${esc(r.quando || "")}</div></td><td data-l="Lado">${lado(r.lado)}</td>
    <td class="num" data-l="FD">${esc(r.fd || "–")}</td><td class="num" data-l="DK">${esc(r.dk || "–")}</td><td data-l="Situação">${esc(r.status || "")}</td></tr>`).join("");
  const testes = (d.testes || []).map((r) => `<tr class="${cl(r.lado)}"><td>${esc(r.nome)}<div class="muted">${esc(r.det || "")}</div></td><td data-l="Lado">${lado(r.lado)}</td>
    <td class="num" data-l="FD">${esc(r.fd || "–")}</td><td class="num" data-l="DK">${esc(r.dk || "–")}</td><td class="num" data-l="À frente">${esc(r.frente || "–")}</td><td><span class="rt-st rt-st-${esc(r.st || "obs")}">${esc(r.veredito || "")}</span></td></tr>`).join("");
  const ev = (d.evitar || []).map((x) => `<li>${esc(x)}</li>`).join("");
  $("#rt-manual").innerHTML = `
    ${m.resumo ? `<p class="rt-resumo">${esc(m.resumo)}</p>` : ""}
    <details class="rt-bloco" open><summary><h2>Regras que valem ao vivo</h2><span class="muted">o que já se sustentou contra a FD/DK</span></summary>
      ${regras ? `<div class="rt-tab"><table><thead><tr><th>Momento</th><th>Lado</th><th>FD</th><th>DK</th><th>Situação</th></tr></thead><tbody>${regras}</tbody></table></div>` : ""}
      ${ev ? `<h3>Evitar</h3><ul class="rt-evitar">${ev}</ul>` : ""}
    </details>
    ${testes ? `<details class="rt-bloco"><summary><h2>Baterias de hoje</h2><span class="muted">testes novos para estes jogos (ROI por aposta, odd real 30 s depois)</span></summary>
      <div class="rt-tab"><table><thead><tr><th>Teste</th><th>Lado</th><th>FD</th><th>DK</th><th>À frente</th><th>Veredito</th></tr></thead><tbody>${testes}</tbody></table></div>
      ${m.nota_testes ? `<p class="muted">${esc(m.nota_testes)}</p>` : ""}</details>` : ""}`;
}

function nav() {
  $("#rt-jogos").innerHTML = S.d.jogos.map((g, i) => `<button class="rt-jb${i === S.i ? " on" : ""}" data-i="${i}">
    <b>${esc(g.fora)} @ ${esc(g.casa)}</b><span>${esc(g.hora)}${g.handicap != null ? ` · ${esc(g.fav)} −${num(Math.abs(g.handicap))}` : ""}</span></button>`).join("");
  for (const b of document.querySelectorAll(".rt-jb")) b.onclick = () => { S.i = +b.dataset.i; location.hash = `${S.d.jogos[S.i].fora}-${S.d.jogos[S.i].casa}`; nav(); jogo(); };
}

function item(it) {
  return `<li class="rt-it ${cl(it.lado)} t-${esc(it.tipo)}"><span class="rt-tag">${esc(TIPO[it.tipo] || it.tipo)}${it.f ? ` · ${esc(it.f)}` : ""}</span>
    <span class="rt-tx">${lado(it.lado) && !/\b(Over|Under)\b/.test(it.t) ? lado(it.lado) + " · " : ""}${esc(it.t)}</span>${it.base ? `<span class="rt-base">${esc(it.base)}</span>` : ""}</li>`;
}

function jogadores(g) {
  const linhas = (j) => Object.entries(j.linhas || {}).map(([k, v]) => `${esc(k)} ${num(v)}`).join(" · ");
  const voltas = (j) => (j.voltas || []).filter((v) => v.volta !== "início" && v.q > 1)
    .map((v) => `<span class="${v.banco != null && v.banco < 5 ? "rt-vc" : ""}" title="faixa ${esc((v.faixa || []).join("–"))}; banco típico ${num(v.banco)} min; ${v.jogos} jogos">Q${v.q} ~${esc(v.volta)}</span>`).join(" ");
  const rows = g.jogadores.map((j) => `<tr>
    <td><b>${esc(j.nome)}</b> <span class="muted">${esc(j.time)}${j.tit ? "" : " · reserva"}${j.duv ? ` · ${esc(j.duv)}` : ""}</span>
      ${j.conf ? `<div class="rt-warn">⚠ ${esc(j.conf)}</div>` : ""}
      ${j.ganha ? `<div class="rt-g">ganha: ${esc(j.ganha)}</div>` : ""}${j.perde ? `<div class="rt-p">perde: ${esc(j.perde)}</div>` : ""}</td>
    <td class="num" data-l="Min">${num(j.min)} <span class="muted">${esc(j.selo)}</span></td>
    <td class="num rt-lin" data-l="Linhas">${linhas(j) || "–"}</td>
    <td class="num rt-volt" data-l="Volta">${voltas(j) || "–"}</td></tr>`).join("");
  return `<div class="rt-tab"><table class="rt-jog"><thead><tr><th>Jogador</th><th>Min</th><th>Linhas DK</th><th>Volta do banco (decorrido)</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted">Volta em negrito = banco típico < 5 min (a volta na mesa que paga). Selo dos minutos: ✓ firme, ~ médio, ? incerto.</p>`;
}

function jogo() {
  const g = S.d.jogos[S.i];
  if (!g) return;
  const r = g.risco || {};
  const fora = Object.entries(g.fora_hoje || {}).map(([t, v]) => `<b>${esc(t)}</b> ${esc(v.join(", "))}`).join(" · ");
  const fases = FASES.map(([k, nome]) => {
    const its = g.fases[k] || [];
    const mais = (g.mais || {})[k] || [];
    if (!its.length && !mais.length) return "";
    return `<section class="rt-fase"><h3>${esc(nome)}</h3><ul>${its.map(item).join("")}</ul>
      ${mais.length ? `<details class="rt-mais"><summary>mais ${mais.length} gatilhos (mais fracos)</summary><ul>${mais.map(item).join("")}</ul></details>` : ""}</section>`;
  }).join("");
  $("#rt-jogo").innerHTML = `
    <header class="rt-cab">
      <h2>${esc(g.nomes[0])} @ ${esc(g.nomes[1])}</h2>
      <p class="muted">${esc(g.hora)} (Brasília) · handicap ${g.handicap != null ? `${esc(g.fav)} −${num(Math.abs(g.handicap))}` : "–"} · total ${num(g.total)}
        ${r.bl != null ? ` · blowout (15+ no fim do Q3) em ${r.bl}% dos jogos dessa faixa` : ""}</p>
      ${fora ? `<p class="rt-fora">Fora: ${fora}</p>` : ""}
      ${g.nota ? `<p class="rt-nota">${esc(g.nota)}</p>` : ""}
    </header>
    ${g.frase ? `<details class="rt-bloco"><summary><h3>Leitura do jogo (cenário)</h3></summary><p>${esc(g.frase)}</p>
      ${(g.hip || []).length ? `<ul class="rt-hip">${g.hip.map((h) => `<li><b>${esc(h.texto)}</b> <span class="muted">${esc(h.porque)}</span></li>`).join("")}</ul>` : ""}
      ${(g.olhar || []).length ? `<h4>Olhar ao vivo</h4><ul>${g.olhar.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</details>` : ""}
    <div class="rt-fases">${fases}</div>
    <details class="rt-bloco" open><summary><h3>Jogadores-chave</h3></summary>${jogadores(g)}</details>`;
}

(async () => {
  const forcado = (location.search.match(/data=(\d{4}-\d{2}-\d{2})/) || [])[1];
  const dia = forcado || hojeNY();
  let idx = { datas: [] };
  try { idx = await fetch("data/roteiros/indice.json", { cache: "no-store" }).then((r) => r.json()); } catch (e) { /* sem índice */ }
  if (!idx.datas.includes(dia)) {
    $("#rt-titulo").textContent = `Roteiros ao vivo · ${dataBR(dia)}`;
    $("#rt-jogos").innerHTML = `<p class="muted">Sem roteiro para os jogos de hoje.${idx.datas[0] ? ` O último foi o de ${esc(dataBR(idx.datas[0]))}.` : ""}</p>`;
    return;
  }
  try {
    S.d = await globalThis.TP_ACESSO.decifrar(`data/roteiros/${dia}.enc`);
  } catch (e) {
    $("#rt-jogos").innerHTML = `<p class="muted">Não deu para abrir o roteiro (${esc(e.message)}).</p>`;
    return;
  }
  $("#rt-titulo").textContent = `Roteiros ao vivo · ${dataBR(S.d.data)}`;
  const h = location.hash.slice(1).split("-");
  const k = S.d.jogos.findIndex((g) => g.fora === h[0] && g.casa === h[1]);
  S.i = k >= 0 ? k : 0;
  manual(S.d);
  nav();
  jogo();
})();
