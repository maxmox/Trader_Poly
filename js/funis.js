// Funis (funis.html, 08/12/2026, pedido do usuário): lê data/funis/<dia>.enc (CIFRADO: sai do dado do PropLine), gerado no
// PC por nba_pbp/funil/site_funis.py na rotina do dia. Três blocos: as apostas de hoje (jogadores dentro de um funil de tipo
// validado), os funis de cada jogo e o desempenho de cada tipo (teste em 2 temporadas e o registro para a frente).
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

async function mostrar(dia) {
  const el = $("#funis");
  el.innerHTML = `<p class="muted">carregando…</p>`;
  let D;
  try { D = await globalThis.TP_ACESSO.decifrar(`data/funis/${dia}.enc`); } catch (e) {
    el.innerHTML = `<p class="muted">Não foi possível abrir os funis de ${esc(dia)} (${esc(e.message)}).</p>`;
    return;
  }
  const T = Object.fromEntries(D.tipos.map((t) => [t.id, t]));
  $("#gerado").textContent = D.gerado ? `atualizado ${new Date(D.gerado).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "";
  el.innerHTML = `<h2 class="fun-h">Apostas de hoje</h2>${apostas(D, T)}
    <h2 class="fun-h">Funis por jogo</h2>${jogos(D, T)}
    <h2 class="fun-h">Tipos de funil: funcionam?</h2>${tipos(D)}
    <p class="muted fun-nota">Normal = o que o jogador fez por minuto nos 15 jogos antes × os minutos do jogo. "Esse funil até aqui" = apostar o lado em
    todos os jogos anteriores contra o time (temporada). Teste = o funil calculado só com o passado, apostado no jogo seguinte, na melhor linha
    (DK fechamento → FD/DK 30 min antes → ESPN BET). Rótulos dos grupos: posição (guarda/ala/ala-pivô/pivô) e estilo.</p>`;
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
