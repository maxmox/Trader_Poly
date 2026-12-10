// Tomo dos Times (times.html, 10/12/2026, pedido do usuário): o resumo de cada time estudado, no tema do World of Warcraft
// (diário de encontros: visão geral, rotação, saque, saberes, crônicas). Lê data/padroes/resumos_times.enc (gerado por
// nba_pbp/padroes/estudo_time/resumos_site.py: seções dos <TIME>_notas.md + tabela de rotação do <TIME>.md) e
// data/padroes/achados_times.enc (os chips = o Saque). Os dois CIFRADOS: os números vêm das linhas da FD/DK do PropLine.
// Qualidade como no jogo: cinza = o preço já embute; comum = em observação; raro/épico/lendário = chips (achados_chips.py).
import { $, esc } from "./formato.js";

const RAR = {
  L: ["lendario", "Lendário", "Lendários", "FD e DK ≥ +40%, 25+ pp sobre o cego nas duas, faixas e metades firmes."],
  E: ["epico", "Épico", "Épicos", "bate o cego na FD e na DK, com faixa firme."],
  R: ["raro", "Raro", "Raros", "verde do estudo sem as duas casas firmes (DK fraca ou não medida, amostra mínima)."],
  C: ["comum", "Comum", "Comuns", "em observação: uma casa só, janela estreita, amostra pequena ou viés da temporada."],
};
const ORDEM = ["L", "E", "R", "C"];
const NOME_K = { pts: "Pontos", reb: "Rebotes", ast: "Assistências", tpm: "Bolas de 3", pra: "P+R+A" };
const ABAS = [["geral", "Visão geral"], ["rot", "Rotação"], ["saque", "Saque"], ["saber", "Saberes"], ["cron", "Crônicas"]];
const CRON = { clutch: "⏳", marcos: "🎯", ritmo: "🔥", reservas: "🪑", fracoes: "◔", vies: "⚖", extra: "📜" };
const FASE_ALT = /^(Se o|Sem o|O que muda|Quando algu)/;
const S = { d: null, chips: [], t: null, aba: "geral", jog: "" };

// markdown das notas → html (negrito, código; Over verde e Under vermelho, como no resto do site)
const md = (s) => esc(s || "")
  .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:]|$)/g, "$1<i>$2</i>")
  .replace(/\bOver\b/g, '<span class="o">Over</span>')
  .replace(/\bUnder\b/g, '<span class="u">Under</span>');
const vg = (v) => String(v).replace(".", ",");
const semDois = (t) => String(t || "").replace(/:\s*$/, "");
const gema = (q) => `<i class="tm-gema q-${q}"></i>`;
const secs = (T, k) => T.sec.filter((s) => s.k === k);
const itensDe = (T, k) => secs(T, k).flatMap((s) => s.i);
const chipsDe = (t) => S.chips.filter((c) => c.time === t);
const conta = (t) => Object.fromEntries(ORDEM.map((r) => [r, chipsDe(t).filter((c) => c.r === r).length]));

// texto longo: a 1ª frase fica à vista, o resto abre no clique
function corta(x) {
  x = x || "";
  if (x.length <= 230) return [x, ""];
  const m = x.match(/^([\s\S]{40,230}?[.;:])\s+([\s\S]+)$/);
  if (m) return [m[1], m[2]];
  const i = x.lastIndexOf(" ", 200);
  return [x.slice(0, i) + " …", x.slice(i + 1)];
}
const subs = (s) => (s?.length ? `<ul>${s.map((x) => `<li>${md(x)}</li>`).join("")}</ul>` : "");

function tabela(rows) {
  const [cab, ...corpo] = rows;
  return `<div class="tm-rolar"><table class="tm-tab"><thead><tr>${cab.map((c) => `<th>${md(c)}</th>`).join("")}</tr></thead>
    <tbody>${corpo.map((r) => `<tr>${r.map((c) => `<td>${md(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

// lista genérica (crônicas): itens com negrito na frente, parágrafos e tabelas
function lista(itens) {
  let h = "", ul = [];
  const fecha = () => { if (ul.length) h += `<ul>${ul.join("")}</ul>`; ul = []; };
  for (const it of itens) {
    if (it.p) { fecha(); h += `<p class="tm-p">${md(it.p)}</p>`; continue; }
    if (it.tab) { fecha(); h += tabela(it.tab); continue; }
    ul.push(`<li>${it.t ? `<b>${md(it.t)}</b> ` : ""}${md(it.x)}${subs(it.s)}</li>`);
  }
  fecha();
  return h;
}

// um "saber" (observar / preço embute / mito), com a cor da qualidade
function saber(it, q) {
  if (it.p) return `<p class="tm-p">${md(it.p)}</p>`;
  if (it.tab) return tabela(it.tab);
  const [curto, resto] = corta(it.x);
  const cab = `${it.t ? `<b>${md(semDois(it.t))}</b> ` : ""}${md(curto)}`;
  return resto || it.s?.length
    ? `<details class="tm-it q-${q}"><summary>${cab}</summary><div class="tm-mais">${md(resto)}${subs(it.s)}</div></details>`
    : `<div class="tm-it q-${q}">${cab}</div>`;
}

function icone(t) {
  if (/^(Quinteto|Titular|Elenco)/i.test(t)) return "🛡";
  if (/^Fecha/i.test(t)) return "👑";
  if (/blowout/i.test(t)) return "💀";
  if (/^Faltas/i.test(t)) return "⚠";
  if (/prorroga/i.test(t)) return "⏳";
  return "✦";
}
function habilidade(ic, nome, x, s) {
  return `<div class="tm-hab"><span class="tm-icone" aria-hidden="true">${ic}</span><div><b class="tm-nome">${md(semDois(nome))}</b>
    <p>${md(x)}</p>${subs(s)}</div></div>`;
}

function cartao(c) {
  const [cls, nomeR] = RAR[c.r] || RAR.C;
  const over = c.lado === "O";
  const lin = (r, v) => (v ? `<div class="ti-lin"><b>${r}</b> ${md(v)}</div>` : "");
  return `<div class="tm-item q-${cls}">
    <div class="ti-nome">${esc(c.titulo)}</div>
    <div class="ti-sub"><span>${esc(c.nome)}</span><span class="ti-rar">${nomeR}</span></div>
    <div class="ti-sub"><span>${NOME_K[c.k] || esc(c.k)}${c.rot ? ` · ${esc(c.rot)}` : ""}</span><span class="${over ? "o" : "u"}">${over ? "▲ Over" : "▼ Under"}</span></div>
    ${lin("Quando:", c.quando)}${lin("FD:", c.fd)}${lin("DK:", c.dk)}${lin("Liga:", c.liga)}
    ${c.pq ? `<div class="ti-fl">“${md(c.pq)}”</div>` : ""}
    ${c.cuid ? `<div class="ti-cuid">Cuidado: ${md(c.cuid)}</div>` : ""}
  </div>`;
}

// ── abas ────────────────────────────────────────────────────────────────────────────────────────────────────────
function abaGeral(t, T) {
  const mapa = itensDe(T, "mapa").filter((it) => it.t && !/^(Q[1-4]|Volta|Começo|In[ií]cio)/i.test(it.t));
  const alt = secs(T, "extra").filter((s) => FASE_ALT.test(s.h));
  const top = chipsDe(t).filter((c) => c.r === "L" || c.r === "E").sort((a, b) => ORDEM.indexOf(a.r) - ORDEM.indexOf(b.r)).slice(0, 4);
  const n = conta(t), nObs = itensDe(T, "amarelo").filter((i) => i.t || i.x).length;
  const nCinza = itensDe(T, "cinza").filter((i) => i.t || i.x).length, nMito = itensDe(T, "mito").filter((i) => i.t || i.x).length;
  const atalho = (aba, q, txt) => `<button class="tm-atalho q-${q}" data-aba="${aba}">${gema(q)}${txt}</button>`;
  return `<h3>Mecânicas do técnico</h3>
    <p class="tm-dica">Quem começa, quem fecha o jogo apertado, quando ele desiste do jogo e o que faz com faltas.</p>
    <div class="tm-habs">${mapa.map((it) => habilidade(icone(it.t), it.t, it.x, it.s)).join("") || '<p class="muted">sem mapa nas notas.</p>'}</div>
    ${alt.length ? `<h3>Fases alternativas</h3><p class="tm-dica">O que muda se alguém volta ou sai do elenco.</p>
      <div class="tm-habs">${alt.map((s) => habilidade("⟳", s.h, "", s.i.map((i) => (i.p ? i.p : `${i.t ? `**${i.t}** ` : ""}${i.x || ""}`)))).join("")}</div>` : ""}
    <h3>Melhor saque</h3>
    <p class="tm-dica">Os achados mais firmes do time. O saque completo, com os raros e os comuns, fica na aba Saque.</p>
    ${top.length ? `<div class="tm-saque">${top.map(cartao).join("")}</div>` : '<p class="muted">Nenhum épico ou lendário: veja os raros e comuns na aba Saque.</p>'}
    <h3>Neste tomo</h3>
    <div class="tm-atalhos">
      ${ORDEM.filter((r) => n[r]).map((r) => atalho("saque", RAR[r][0], `${n[r]} ${(n[r] === 1 ? RAR[r][1] : RAR[r][2]).toLowerCase()}`)).join("")}
      ${atalho("saber", "comum", `${nObs} em observação`)}${atalho("saber", "cinza", `${nCinza} o preço já embute`)}${atalho("saber", "mito", `${nMito} mitos desmentidos`)}
    </div>`;
}

function abaRot(t, T) {
  const R = T.rot;
  let tab = '<p class="muted">Sem a tabela de rotação no estudo.</p>';
  if (R) {
    const ix = (p) => R.cab.findIndex((c) => (p === "j" ? c.toLowerCase() === "j" : c.toLowerCase().startsWith(p)));
    const [iJ, iT, iM, iS, iV, iQ3, iF] = ["j", "tit", "min", "1ª saída", "1ª entrada", "saída q3", "fecha"].map(ix);
    const iQ = [1, 2, 3, 4].map((q) => ix(`q${q}`));
    const num = (v) => parseFloat(String(v).replace(",", "."));
    const qcel = (v) => {
      const x = num(v);
      return Number.isFinite(x)
        ? `<td class="q"><div class="tm-qc"><span class="tm-qv"><span class="tm-barra" style="width:${Math.min(100, (x / 12) * 100).toFixed(0)}%"></span></span><em>${vg(v)}</em></div></td>`
        : `<td class="q">–</td>`;
    };
    const fecha = (v) => {
      const m = String(v || "").match(/(\d+)\s*\/\s*(\d+)/);
      if (!m || +m[2] === 0) return `<td>${esc(v || "–")}</td>`;
      const f = +m[1] / +m[2];
      return `<td class="tm-fec${f >= 0.7 && +m[2] >= 3 ? " rei" : ""}"><span class="tm-mini"><span style="width:${(f * 100).toFixed(0)}%"></span></span>${m[1]}/${m[2]}</td>`;
    };
    const linhas = R.rows.map((r) => {
      const tit = num(r[iT]) / Math.max(1, num(r[iJ])) >= 0.5;
      return `<tr${tit ? ' class="tit"' : ""}><td class="nm">${tit ? "◆ " : ""}${esc(r[0])}</td><td>${esc(r[iJ])}<span class="muted">/${esc(r[iT])}</span></td>
        <td>${vg(r[iM])}</td>${iQ.map((i) => qcel(r[i])).join("")}<td>${esc(r[iS] || "–")}</td><td>${esc(r[iV] || "–")}</td>
        <td>${esc(r[iQ3] || "–")}</td>${fecha(r[iF])}</tr>`;
    }).join("");
    tab = `<div class="tm-rolar"><table class="tm-rot"><thead><tr><th>Jogador</th><th>J/tit</th><th>Min</th><th>Q1</th><th>Q2</th><th>Q3</th><th>Q4</th>
      <th>1ª saída</th><th>Entra/volta</th><th>Sai no Q3</th><th>Fecha parelho</th></tr></thead><tbody>${linhas}</tbody></table></div>
      <p class="tm-dica">◆ titular na maioria dos jogos · barra = minutos no quarto (cheia = 12) · horários = mediana do relógio do quarto ·
      fecha parelho = jogos em quadra no fim apertado, em dourado se for 70%+.</p>`;
  }
  const fases = { 1: [], 2: [], 3: [], 4: [] };
  for (const it of itensDe(T, "mapa")) {
    const m = it.t && it.t.match(/^(?:Q([1-4])|Volta no Q([1-4]))/i);
    if (m) fases[m[1] || m[2]].push(it);
  }
  const temFase = Object.values(fases).some((f) => f.length);
  return `<h3>Mapa da rotação</h3><p class="tm-dica">Mediana dos jogos de 2026-27: quanto cada um joga por quarto e em que minuto sai e volta.</p>${tab}
    ${temFase ? `<h3>Linha do tempo do técnico</h3><div class="tm-fases">${[1, 2, 3, 4].map((q) => `<div class="tm-fase"><h4>Q${q}</h4>
      ${fases[q].map((it) => `<p>${/^Volta/i.test(it.t) ? `<b>${md(semDois(it.t))}:</b> ` : ""}${md(it.x)}</p>${subs(it.s)}`).join("") || '<p class="muted">–</p>'}</div>`).join("")}</div>` : ""}`;
}

function abaSaque(t) {
  const cs = chipsDe(t);
  if (!cs.length) return '<p class="muted">Nenhum chip para este time.</p>';
  const jogs = [...new Set(cs.map((c) => c.nome))].sort((a, b) => cs.filter((c) => c.nome === b).length - cs.filter((c) => c.nome === a).length);
  if (S.jog && !jogs.includes(S.jog)) S.jog = "";
  const vis = cs.filter((c) => !S.jog || c.nome === S.jog);
  const filtro = `<div class="tm-filtro"><button data-jog="" aria-pressed="${!S.jog}">Todos <span>${cs.length}</span></button>${jogs.map((j) =>
    `<button data-jog="${esc(j)}" aria-pressed="${S.jog === j}">${esc(j)} <span>${cs.filter((c) => c.nome === j).length}</span></button>`).join("")}</div>`;
  return `<h3>Saque do encontro</h3>
    <p class="tm-dica">Cada item é um achado que acende no Painel, no Celular e no Simulador quando a janela vale. FD e DK = ROI do estado × o cego do mesmo jogador.</p>
    ${filtro}${ORDEM.map((r) => {
      const g = vis.filter((c) => c.r === r);
      return g.length ? `<h4 class="tm-grupo q-${RAR[r][0]}">${gema(RAR[r][0])}${RAR[r][2]} · ${g.length}<small>${RAR[r][3]}</small></h4>
        <div class="tm-saque">${g.map(cartao).join("")}</div>` : "";
    }).join("")}`;
}

function abaSaber(T) {
  const bloco = (k, q, titulo, dica) => {
    const its = itensDe(T, k);
    return `<h3 class="q-${q}">${gema(q)}${titulo}</h3><p class="tm-dica">${dica}</p>
      <div class="tm-lista">${its.map((it) => saber(it, q)).join("") || '<p class="muted">nada anotado.</p>'}</div>`;
  };
  return bloco("amarelo", "comum", "Em observação", "Comum: apareceu numa casa só, numa janela estreita ou com amostra pequena. Vale vigiar, não vale confiar.")
    + bloco("cinza", "cinza", "O preço já embute", "Item cinza: o padrão é real, mas a casa já cobra por ele. Aposta neles empata com o cego.")
    + bloco("mito", "mito", "Mitos desmentidos", "Hipóteses que não se confirmaram, e o que acontece de verdade.");
}

function abaCron(T) {
  const ordem = ["clutch", "marcos", "ritmo", "reservas", "fracoes", "vies", "extra"];
  const ss = ordem.flatMap((k) => secs(T, k).filter((s) => k !== "extra" || !FASE_ALT.test(s.h)));
  if (!ss.length) return '<p class="muted">Sem crônicas.</p>';
  return `<h3>Crônicas do estudo</h3><p class="tm-dica">As outras seções das notas, completas: fim de jogo apertado, ritmo × volume, reservas, viés de linha.</p>
    ${ss.map((s, i) => `<details class="tm-cron"${i === 0 ? " open" : ""}><summary><span aria-hidden="true">${CRON[s.k] || "📜"}</span> ${md(s.h)}</summary>
      <div>${lista(s.i)}</div></details>`).join("")}`;
}

// ── página ──────────────────────────────────────────────────────────────────────────────────────────────────────
function portais() {
  const ts = Object.keys(S.d.times).sort();
  $("#tm-portais").innerHTML = ts.map((t) => {
    const n = conta(t), T = S.d.times[t];
    return `<button class="tm-portal" data-t="${t}" aria-pressed="${t === S.t}"><b>${t}</b><small>${esc(T.nome.split(" ").slice(-1)[0])}</small>
      <span class="tm-gemas">${ORDEM.filter((r) => n[r]).map((r) => `<span class="q-${RAR[r][0]}">${gema(RAR[r][0])}${n[r]}</span>`).join("")}</span></button>`;
  }).join("");
}

function render() {
  const t = S.t, T = S.d.times[t];
  if (!T) return;
  document.querySelectorAll(".tm-portal").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === t)));
  const n = conta(t);
  const corpo = { geral: () => abaGeral(t, T), rot: () => abaRot(t, T), saque: () => abaSaque(t), saber: () => abaSaber(T), cron: () => abaCron(T) }[S.aba]();
  $("#tm-time").innerHTML = `<header class="tm-banner"><div class="tm-brasao" aria-hidden="true">${t}</div><div>
      <h2>${esc(T.nome)}</h2>
      <p class="tm-base">Estudo de ${esc(T.data || "–")} · ${md(T.base)}</p>
      <div class="tm-resumo">${ORDEM.filter((r) => n[r]).map((r) => `<span class="q-${RAR[r][0]}">${gema(RAR[r][0])}${n[r]} ${(n[r] === 1 ? RAR[r][1] : RAR[r][2]).toLowerCase()}</span>`).join("")}</div>
    </div></header>
    <div class="tm-abas" role="tablist">${ABAS.map(([k, nome]) => `<button class="tm-aba" role="tab" data-aba="${k}" aria-selected="${k === S.aba}">${nome}${k === "saque" ? ` <span>${chipsDe(t).length}</span>` : ""}</button>`).join("")}</div>
    <div class="tm-pag" role="tabpanel">${corpo}</div>`;
}

function legenda() {
  const q = (cls, nome, txt) => `<span class="q-${cls}">${gema(cls)}<b>${nome}</b> <em>${txt}</em></span>`;
  $("#tm-legenda").innerHTML = q("lendario", "Lendário", "FD e DK fortes e firmes") + q("epico", "Épico", "bate o cego nas duas casas")
    + q("raro", "Raro", "verde sem as duas casas firmes") + q("comum", "Comum", "em observação") + q("cinza", "Cinza", "o preço já embute")
    + q("mito", "Mito", "não se confirmou") + '<span><b class="o">▲ Over</b>&nbsp;<b class="u">▼ Under</b></span>';
}

function ir(t, aba) {
  if (!S.d.times[t]) return;
  S.t = t;
  if (aba) S.aba = aba;
  try { localStorage.setItem("tm-time", t); } catch (e) { /* aba privada */ }
  const h = S.aba === "geral" ? t : `${t}/${S.aba}`;
  if (location.hash.slice(1) !== h) history.replaceState(null, "", `#${h}`);
  render();
}

document.addEventListener("click", (ev) => {
  const p = ev.target.closest(".tm-portal");
  if (p) { S.jog = ""; ir(p.dataset.t); $("#tm-time").scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  const a = ev.target.closest("[data-aba]");
  if (a) { ir(S.t, a.dataset.aba); return; }
  const j = ev.target.closest("[data-jog]");
  if (j) { S.jog = j.dataset.jog; render(); }
});
// endereço: times.html#OKC ou #OKC/rot (aba)
const doHash = () => { const [t, a] = location.hash.slice(1).split("/"); return [String(t || "").toUpperCase(), ABAS.some(([k]) => k === a) ? a : "geral"]; };
window.addEventListener("hashchange", () => { const [t, a] = doHash(); ir(t, a); });

(async () => {
  legenda();
  try {
    const [d, a] = await Promise.all([
      globalThis.TP_ACESSO.decifrar("data/padroes/resumos_times.enc"),
      globalThis.TP_ACESSO.decifrar("data/padroes/achados_times.enc").catch(() => ({ chips: [] })),
    ]);
    S.d = d;
    S.chips = a?.chips || [];
  } catch (e) {
    $("#tm-portais").innerHTML = `<p class="muted">Não deu para abrir o tomo (${esc(e.message)}).</p>`;
    return;
  }
  let [ini, aba] = doHash();
  S.aba = aba;
  if (!S.d.times[ini]) { try { ini = localStorage.getItem("tm-time"); } catch (e) { ini = ""; } }
  S.t = S.d.times[ini] ? ini : Object.keys(S.d.times).sort()[0];
  portais();
  ir(S.t);
})();
