// Padrões por jogador (padroes.html): lê data/padroes/<dia>.json, gerado no PC por nba_pbp/analise_dia.py.
// 28/11/2026 (usuário): a aba "Jogadores" saiu (não era funcional para ele); a página abre no Painel (no celular,
// na aba Celular). O código dela volta pelo git (commit anterior a este).
import { $, esc } from "./formato.js";
import { mostrarPainel, recarregarTabelas, vigiarAlertasVivo } from "./painel.js";
import { mostrarCasaVivo, limparDadosCasa, linhasCasaAuto } from "./casavivo.js";
import { definirCasas, ligarAlertas, temAlertaLinha } from "./alertas.js";
import { iniciarCasaAuto } from "./casaauto.js";
import { mostrarSimulador } from "./simulador.js";
import { mostrarCelular } from "./celular.js";
import { ouvirCampeon } from "./campeon.js";
import { consertarResumo } from "./jogada.js";
import { fundirPropLine } from "./plvivo.js";

async function json(u) {
  const r = await fetch(u, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${u}: ${r.status}`);
  return r.json();
}

// ---------- ESPN (relay; se ele falhar, direto) ----------
const ESPN_NBA = "/apis/site/v2/sports/basketball/nba";
const ESPN_DIRETO = "https://site.api.espn.com";
let DIA = null, aba = "painel", RELAY = null;

async function espn(caminho) {
  if (RELAY == null) {
    const cfg = await fetch(`data/config.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    let relay = cfg.relay || "";
    try { relay = JSON.parse(localStorage.getItem("traderpoly.cfg") || "{}").relay || relay; } catch { /* padrão */ }
    RELAY = relay.replace(/\/$/, "");
  }
  // 04/12/2026: sem cair direto na ESPN quando o relay falha (a ida direta sai pelo IP de casa, o mesmo das rotinas do PC,
  // e desde 02/12 a ESPN bloqueia esse IP à noite); tenta o relay de novo e, se falhar, fica com o anterior
  const urls = RELAY ? [`${RELAY}/espn${ESPN_NBA}${caminho}`, `${RELAY}/espn${ESPN_NBA}${caminho}${caminho.includes("?") ? "&" : "?"}r=1`] : [`${ESPN_DIRETO}${ESPN_NBA}${caminho}`];
  for (const [i, u] of urls.entries()) {
    if (i) await new Promise((ok) => setTimeout(ok, 800));
    const r = await fetch(u, { cache: "no-store" }).catch(() => null);
    if (r?.ok) {
      const d = await r.json();
      // 07/12/2026: lances do PropLine mais novos que os da ESPN (~15 s antes) por cima do resumo (js/plvivo.js)
      return caminho.startsWith("/summary") ? fundirPropLine(consertarResumo(d), RELAY) : d;
    }
  }
  throw new Error("ESPN sem resposta");
}


// 21/11/2026 (usuário: a justa da Casa × Painel não batia com a do Painel): a análise do dia era lida UMA vez, ao abrir a
// página. Com as atualizações automáticas antes de cada jogo (linhas DK e minutos novos), a janela aberta antes ficava com
// a versão velha e a janela nova (aberta pelo coletor) com a nova: mesma conta, dados diferentes (até ~1,5 na justa).
// Agora a página confere a versão publicada (ETag) a cada 2 min e ao voltar para a aba, e recarrega se mudou.
let DIA_ARQ = null, DIA_TAG = null;
const tagDe = (r) => r?.headers?.get("etag") || r?.headers?.get("last-modified") || null;
async function conferirVersao() {
  if (!DIA_ARQ || document.hidden) return;
  const r = await fetch(`data/padroes/${DIA_ARQ}.json`, { method: "HEAD", cache: "no-store" }).catch(() => null);
  const t = r?.ok ? tagDe(r) : null;
  if (t && DIA_TAG && t !== DIA_TAG) {
    recarregarTabelas();
    limparDadosCasa();
    mostrar(DIA_ARQ);
  }
}

async function mostrar(dia) {
  try {
    DIA_ARQ = dia;
    const r = await fetch(`data/padroes/${dia}.json`, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${dia}.json: ${r.status}`);
    const d = await r.json();
    DIA_TAG = tagDe(r);
    $("#gerado").textContent = `gerado em ${new Date(d.gerado_em).toLocaleString("pt-BR")}`;
    DIA = d;
    if (aba === "painel") mostrarPainel($("#painel"), DIA, espn, true);
    if (aba === "cel") mostrarCelular($("#cel"), DIA, espn, true);
    if (aba === "casa") mostrarCasaVivo($("#casa"), DIA, espn);
  } catch (e) {
    $(aba === "cel" || aba === "casa" ? `#${aba}` : "#painel").innerHTML = `<p class="erro">Não consegui ler a análise de ${esc(dia)} (${esc(e.message)}).</p>`;
  }
}

function trocarAba(nova) {
  aba = nova;
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.aba === nova));
  $("#painel").hidden = nova !== "painel";
  $("#cel").hidden = nova !== "cel";
  document.body.classList.toggle("aba-cel", nova === "cel");
  document.body.classList.toggle("aba-casa", nova === "casa"); // 01/12: a Casa × Painel usa mais largura em tela larga
  document.body.classList.toggle("aba-sim", nova === "sim"); // 09/12: o Simulador ganha largura para a caixa de aposta ao lado
  $("#casa").hidden = nova !== "casa";
  $("#sim").hidden = nova !== "sim";
  $("#cal").hidden = nova !== "cal";
  // 23/11/2026: calibração da justa minuto a minuto (carregada só ao abrir; erro nela não derruba as outras abas)
  if (nova === "cal") import("./calibracao.js").then((m) => m.mostrarCalibracao($("#cal"))).catch((e) => { $("#cal").innerHTML = `<p class="erro">Não consegui abrir a calibração (${esc(e.message)}).</p>`; });
  if (nova === "sim") mostrarSimulador($("#sim"), espn); // 18/11/2026: Painel congelado em jogos encerrados
  if (nova === "casa") { $("#casa").innerHTML ||= `<p class="muted">buscando os jogos…</p>`; mostrarCasaVivo($("#casa"), DIA, espn); }
  if (nova === "painel") { $("#painel").innerHTML ||= `<p class="muted">buscando o jogo…</p>`; mostrarPainel($("#painel"), DIA, espn); }
  if (nova === "cel") { $("#cel").innerHTML ||= `<p class="muted">buscando o jogo…</p>`; mostrarCelular($("#cel"), DIA, espn); }
  try { localStorage.setItem("traderpoly.padroes.aba", nova); } catch { /* sem armazenamento */ }
}

(async () => {
  for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => trocarAba(b.dataset.aba);
  // 30/11/2026: a cada 10 s (antes 30 s; usuário quer as odds da FD frescas). Aba escondida não busca nada.
  setInterval(() => { if (aba === "painel") mostrarPainel($("#painel"), DIA, espn); }, 10e3);
  setInterval(() => { if (aba === "cel") mostrarCelular($("#cel"), DIA, espn); }, 10e3);
  setInterval(() => { if (aba === "casa") mostrarCasaVivo($("#casa"), DIA, espn); }, 10e3);
  setInterval(conferirVersao, 120e3);
  // 11/12/2026: alertas do usuário (js/alertas.js) valem em qualquer aba; na do Painel ele mesmo vigia a cada atualização
  ligarAlertas();
  definirCasas(() => linhasCasaAuto(DIA)); // alerta de linha também na Stake/Shuffle/Overtime (leitura automática)
  setInterval(() => { if (aba !== "painel" && DIA && !document.hidden) vigiarAlertasVivo(DIA, espn).catch(() => null); }, 10e3);
  // aba Casa × Painel: captura chegando pelo endereço (#campeon=…, coletor "Abrir a comparação") ou gravada pela página
  // de props em outra janela (evento storage) → mostra na hora
  ouvirCampeon(() => trocarAba("casa"));
  iniciarCasaAuto(() => { if (aba === "casa") mostrarCasaVivo($("#casa"), DIA, espn, true); }, () => (aba === "casa" || temAlertaLinha("vivo")) && !document.hidden); // com alerta de linha armado a leitura segue em qualquer aba
  addEventListener("storage", (e) => { if (e.key === "casas-coleta" && aba === "casa") mostrarCasaVivo($("#casa"), DIA, espn); });
  // 28/11/2026: no celular abre direto na aba Celular (o Painel de tabela larga não cabe); se ele trocar de aba, a escolha
  // fica guardada para a próxima vez
  const ABAS = ["painel", "cel", "casa", "sim", "cal"];
  let pedida = new URLSearchParams(location.search).get("aba");
  if (!pedida && matchMedia("(max-width: 760px)").matches) {
    let s = null;
    try { s = localStorage.getItem("traderpoly.padroes.aba"); } catch { /* sem armazenamento */ }
    pedida = ABAS.includes(s) ? s : "cel"; // "jog" guardado de antes também cai na Celular
  }
  if (ABAS.includes(pedida)) trocarAba(pedida);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    conferirVersao();
    if (aba === "painel") mostrarPainel($("#painel"), DIA, espn);
    if (aba === "cel") mostrarCelular($("#cel"), DIA, espn);
    if (aba === "casa") mostrarCasaVivo($("#casa"), DIA, espn);
  });
  let datas = [];
  try { datas = (await json("data/padroes/indice.json")).datas; } catch { /* sem índice ainda */ }
  const sel = $("#data");
  sel.innerHTML = datas.map((d) => `<option value="${d}">${d.split("-").reverse().join("/")}</option>`).join("");
  sel.onchange = () => mostrar(sel.value);
  // Rodada da NBA = data nos EUA, virando só às 6 h de Nova York (jogos da costa oeste terminam depois da meia-noite):
  // a análise do dia seguinte publicada de madrugada não pode tirar da tela a rodada que ainda está rolando.
  const rodada = new Date(Date.now() - 6 * 3600e3).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const padrao = datas.find((d) => d <= rodada) ?? datas[datas.length - 1];
  if (padrao) sel.value = padrao;
  if (datas.length) mostrar(padrao);
  else $("#painel").innerHTML = `<p class="muted">Ainda não há análise publicada.</p>`;
})();
