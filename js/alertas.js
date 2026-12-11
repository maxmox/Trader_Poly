// Alertas do usuário (11/12/2026, pedido: "coloque uma opção no painel e no simulador de replay para adicionar um alerta
// quando o jogador voltar pra quadra, sentar, ou 30 s para sentar ou 30 s para entrar; e uma opção de alerta de linha, tipo
// linha de pontos chegou no Over 10,5 pts com odd 1,8 ou melhor; simples de colocar e fácil de usar").
// 🔔 ao lado do nome (Painel e replay do Simulador) → janelinha com os 4 avisos de rotação (liga/desliga na hora) e o
// alerta de linha (estatística, Over/Under, linha, odd mínima). Disparou = aviso grande no topo da tela (fica até clicar),
// título da aba piscando se a janela não está em foco e, no replay, o replay pausa.
// - Rotação: avisa TODA vez. Entrou/sentou = troca no lance a lance. "30 s" = ~30 s de JOGO para a saída/volta típica
//   (rotVivo: jogos anteriores dele no mesmo instante e no mesmo estado) — previsão, não a troca na mesa; uma vez por trecho.
// - Linha: Over na linha pedida ou MENOR (Under: ou maior) com odd ≥ a pedida, numa linha LIMPA (FD/DK: não suspensa, não
//   parada há 45 s, não velha, lance dele há > 30 s; Stake/Shuffle/Overtime só pela leitura automática com sinal e o
//   "Atual" da casa igual ao nosso). Avisa uma vez; clicar no chip disparado arma de novo.
// Ao vivo: os alertas valem para o jogo do alerta mesmo com outro jogo aberto e em qualquer aba (a página precisa estar
// visível: aba escondida não atualiza). Guardado neste navegador; alerta ao vivo some quando o jogo acaba.
import { esc } from "./formato.js";

const CH = "traderpoly.alertas.meus", CH_CFG = "traderpoly.alertas.cfg";
export const ROT_EV = [
  ["entrou", "▶ entrou", "quando ele voltar para a quadra"],
  ["sentou", "⏸ sentou", "quando ele for para o banco"],
  ["entra30", "⏱ 30 s p/ entrar", "~30 s de jogo antes da volta típica dele: previsão pelos jogos anteriores, não a troca na mesa. Medido em 3 jogos (10/12, 148 voltas): avisou em ~metade das voltas (quem volta antes do normal fica sem aviso) e, quando avisa, ele entra em geral 0–3 min depois (mediana ~2 min). Para a hora exata, use '▶ entrou'."],
  ["sai30", "⏱ 30 s p/ sentar", "~30 s de jogo antes da saída típica dele: previsão pelos jogos anteriores, não a troca na mesa. Medido em 3 jogos (10/12, 145 saídas): avisou em ~6 de 10 saídas e, quando avisa, ele sai em geral 0–3 min depois (mediana ~1,5 min). Para a hora exata, use '⏸ sentou'."],
];
const EV_CURTO = { entrou: "entrou", sentou: "sentou", entra30: "30 s↑", sai30: "30 s↓" };
const KS = [["pts", "PTS"], ["reb", "REB"], ["ast", "AST"], ["tpm", "3PM"], ["pra", "PRA"], ["pr", "P+R"], ["pa", "P+A"], ["ra", "R+A"]];
const NK = Object.fromEntries(KS);
const SEG_30 = 30;
const MAX_TOAST = 5;

const A = { lista: [], cfg: { som: false, odd: 1.8, pausa: true }, obs: {}, est: {}, simGid: null, casas: null, pop: null, flash: null, ac: null, ligado: false };

const num = (v, c = 1) => (v == null || !isFinite(v) ? "–" : Number(v).toFixed(c).replace(".", ","));
const mmss = (s) => { const x = Math.max(0, Math.round(s)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")}`; };
const curto = (n) => String(n || "").split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).slice(-1)[0] || n;
const lerNum = (v) => { const x = parseFloat(String(v ?? "").trim().replace(",", ".")); return isFinite(x) ? x : null; };
const COR = { O: "var(--good)", U: "var(--bad)" };

// ---------- armazenamento ----------
function carregar() {
  try {
    const x = JSON.parse(localStorage.getItem(CH) || "null");
    const agora = Date.now();
    // ao vivo: some depois de 20 h (o jogo já acabou); replay: fica (é do jogo, vale para o próximo replay dele)
    A.lista = (x?.lista || []).filter((a) => a && (a.modo === "sim" || agora - (a.em || 0) < 20 * 3600e3));
  } catch { A.lista = []; }
  try { Object.assign(A.cfg, JSON.parse(localStorage.getItem(CH_CFG) || "{}")); } catch { /* padrão */ }
}
function salvar() {
  try { localStorage.setItem(CH, JSON.stringify({ lista: A.lista })); } catch { /* sem armazenamento */ }
}
function salvarCfg() {
  try { localStorage.setItem(CH_CFG, JSON.stringify(A.cfg)); } catch { /* sem armazenamento */ }
}
carregar();
if (typeof addEventListener === "function") addEventListener("storage", (e) => { if (e.key === CH) { carregar(); pintarAlertas(); } });

// ---------- consultas ----------
const doJog = (modo, gid, aid) => A.lista.filter((a) => a.modo === modo && a.gid === String(gid) && a.aid === String(aid));
export const temAlertas = (modo, gid = null) => A.lista.some((a) => a.modo === modo && (gid == null || a.gid === String(gid)));
export const temAlertaLinha = (modo) => A.lista.some((a) => a.modo === modo && a.tipo === "linha" && !a.disp);
export const jogosComAlerta = (modo) => [...new Set(A.lista.filter((a) => a.modo === modo).map((a) => a.gid))];
export const pausarNoAlerta = () => A.cfg.pausa !== false;
// linhas da Stake/Shuffle/Overtime pela leitura automática (padroes.js liga: casavivo.linhasCasaAuto)
export function definirCasas(fn) { A.casas = fn; }

// replay novo do jogo gid: os alertas dele valem de novo do começo (linha rearma, rotação esquece o estado)
export function alertasSimJogo(gid, novo) {
  A.simGid = String(gid);
  if (!novo) return;
  for (const a of A.lista) if (a.modo === "sim" && a.gid === A.simGid) { a.disp = null; a.ult = null; }
  for (const k of Object.keys(A.est)) if (k.startsWith(`sim|${A.simGid}|`)) delete A.est[k];
  salvar();
}

// ---------- sino (ao lado do nome) ----------
export function botaoAlerta(modo, gid, j) {
  const n = doJog(modo, gid, j.aid).length;
  return `<button type="button" class="alr-b${n ? " on" : ""}" data-alr-m="${modo}" data-alr-g="${esc(gid)}" data-alr-aid="${esc(j.aid)}" data-alr-nome="${esc(j.nome)}" data-alr-time="${esc(j.time || "")}" title="${n ? `${n} alerta${n > 1 ? "s" : ""} — clique para ver/mudar` : "Criar alerta: rotação (entrou, sentou, 30 s) ou linha (ex.: Over 10,5 com odd 1,80 ou melhor)"}" aria-label="alertas de ${esc(j.nome)}">🔔</button>`;
}

// ---------- avaliação (cada atualização do Painel / cada quadro do replay) ----------
// obs = {gid, jogo, t, estado, quando, jog: {aid: {nome, time, quadra, rv: {quadra, dur, med, passou} | null, feito: {k},
// justa: {k}, linhas: {k: [{casa, L, O, U, limpa}]}}}}
export function alertasRodar(modo, lista, opts = {}) {
  const novos = [];
  const querCasas = modo === "vivo" && A.casas && (temAlertaLinha("vivo") || A.pop?.modo === "vivo");
  const casas = querCasas ? (() => { try { return A.casas() || []; } catch { return []; } })() : [];
  for (const o of lista) {
    if (!o?.gid) continue;
    const gid = String(o.gid);
    if (casas.length) juntarCasas(o, casas.filter((r) => String(r.gid) === gid));
    A.obs[`${modo}|${gid}`] = o;
    if (modo === "sim") A.simGid = gid;
    if (modo === "vivo" && o.estado === "post") { // jogo acabou: os alertas dele saem
      const n = A.lista.length;
      A.lista = A.lista.filter((a) => !(a.modo === "vivo" && a.gid === gid));
      if (A.lista.length !== n) salvar();
      continue;
    }
    for (const a of A.lista) {
      if (a.modo !== modo || a.gid !== gid) continue;
      const p = o.jog?.[a.aid];
      if (!p) continue;
      if (a.tipo === "rot") novos.push(...rotEventos(modo, o, a, p));
      else if (!a.disp) {
        const b = linhaBate(a, p);
        if (b) {
          a.disp = { em: Date.now(), casa: b.casa, L: b.L, odd: b.odd, quando: o.quando };
          novos.push({ a, cor: COR[a.lado], tit: `🎯 ${curto(a.nome)} ${NK[a.k]} ${a.lado === "O" ? "Over" : "Under"} ${num(b.L)} @${num(b.odd, 2)} na ${b.casa}`,
            sub: `alvo ${a.lado === "O" ? "Over" : "Under"} ${num(a.L)} @${num(a.odd, 2)} ou melhor · ${o.jogo} · ${o.quando}` });
        }
      }
    }
  }
  if (novos.length) {
    salvar();
    for (const n of novos) toast(n);
    if (A.cfg.som) bipe();
    piscarTitulo(novos[0].tit);
    try { opts.aoDisparar?.(novos); } catch { /* quem chamou */ }
  }
  pintarAlertas();
  return novos;
}

// linhas da leitura automática das casas no formato do obs (limpa = janela da casa respondendo e o "Atual" dela igual ao nosso)
function juntarCasas(o, rs) {
  for (const r of rs) {
    const p = o.jog?.[r.aid];
    if (!p || !(r.L != null)) continue;
    const feito = p.feito?.[r.k];
    const limpa = !!r.fresca && (r.at == null || feito == null || r.at === feito);
    ((p.linhas ||= {})[r.k] ||= []).push({ casa: r.casa, L: r.L, O: r.O || null, U: r.U || null, limpa });
  }
}

function rotEventos(modo, o, a, p) {
  const out = [];
  if (o.estado !== "in" || p.quadra == null) return out;
  const ch = `${modo}|${o.gid}|${a.aid}`;
  let e = A.est[ch];
  if (!e || o.t < e.t - 1) e = A.est[ch] = { quadra: p.quadra, stint: 0, f30: -1, t: o.t }; // 1ª vez (ou o replay voltou): só a base
  else if (e.quadra !== p.quadra) {
    e.quadra = p.quadra; e.stint++;
    const ev = p.quadra ? "entrou" : "sentou";
    if (a.ev.includes(ev)) out.push(rotMsg(a, ev, o, p));
  }
  e.t = o.t;
  const rv = p.rv, falta = faltaRot(rv);
  if (rv && rv.quadra === p.quadra && falta != null && falta <= SEG_30 && e.f30 !== e.stint) {
    e.f30 = e.stint;
    const ev = p.quadra ? "sai30" : "entra30";
    if (a.ev.includes(ev)) out.push(rotMsg(a, ev, o, p));
  }
  if (out.length) a.ult = { ev: out[out.length - 1].ev, em: Date.now(), quando: o.quando };
  return out;
}
// segundos de jogo até a troca prevista. Volta: a janela do rotVivo (jogos em que ele estava no banco agora, há tempo
// parecido). Saída: o que vier primeiro entre a janela (jogos em que ele estava em quadra agora) e a duração típica dos
// trechos que começaram neste horário — a janela sozinha quase nunca chega a 30 s (quem continua em quadra empurra a
// mediana para a frente). Medido em 3 jogos de 10/12 (145 saídas): a janela avisou 21% (quase todas 0–60 s antes); com a
// duração típica, 57% (mediana ~100 s antes). Volta (148): janela 16% (~40 s antes); com a duração típica das idas ao
// banco que começaram no mesmo horário (painel.js tipicoBanco), 51% (mediana ~115 s antes). O técnico varia ±2 min.
function faltaRot(rv) {
  if (!rv) return null;
  const v = [rv.med, rv.tipico != null ? Math.max(0, rv.tipico - rv.dur) : null].filter((x) => x != null);
  return v.length ? Math.min(...v) : null;
}
function rotMsg(a, ev, o, p) {
  const nm = curto(a.nome), rv = { ...p.rv, med: faltaRot(p.rv) };
  const tit = ev === "entrou" ? `▶ ${nm} ENTROU`
    : ev === "sentou" ? `⏸ ${nm} SENTOU`
    : ev === "entra30" ? (rv.med > 0 ? `⏱ ${nm}: volta típica em ~${mmss(rv.med)}` : `⏱ ${nm}: no horário típico de voltar`)
    : rv.med > 0 ? `⏱ ${nm}: saída típica em ~${mmss(rv.med)}` : `⏱ ${nm}: no horário típico de sair${rv.passou ? ` (+${mmss(rv.passou)} do normal)` : ""}`;
  const cor = ev === "entrou" || ev === "entra30" ? COR.O : COR.U;
  return { a, ev, cor, tit, sub: `${o.jogo} · ${o.quando}${ev === "entra30" || ev === "sai30" ? " · previsão pelos jogos anteriores" : ""}` };
}

// a melhor linha limpa que cumpre o alerta: Over L' ≤ L (Under L' ≥ L) com odd ≥ a pedida e a linha ainda em aberto
function linhaBate(a, p) {
  const feito = p.feito?.[a.k] ?? 0;
  let best = null;
  for (const l of p.linhas?.[a.k] || []) {
    const odd = a.lado === "O" ? l.O : l.U;
    if (!l.limpa || !(odd >= a.odd - 1e-9) || feito > l.L) continue;
    if (a.lado === "O" ? l.L > a.L + 1e-9 : l.L < a.L - 1e-9) continue;
    if (!best || odd > best.odd) best = { casa: l.casa, L: l.L, odd };
  }
  return best;
}

// ---------- aviso na tela ----------
function caixaToasts() {
  let c = document.querySelector(".alr-toasts");
  if (!c) {
    c = document.createElement("div");
    c.className = "alr-toasts";
    c.setAttribute("role", "status");
    c.setAttribute("aria-live", "polite");
    document.body.appendChild(c);
  }
  return c;
}
function toast(n) {
  if (typeof document === "undefined") return;
  const c = caixaToasts();
  const d = document.createElement("div");
  d.className = "alr-toast";
  d.style.setProperty("--c", n.cor);
  d.title = "clique para fechar";
  d.innerHTML = `<b>${esc(n.tit)}</b><small>${esc(n.sub)}</small><span class="alr-hora">${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>`;
  d.onclick = () => d.remove();
  c.prepend(d);
  while (c.children.length > MAX_TOAST) c.lastElementChild.remove();
}
function piscarTitulo(txt) {
  if (typeof document === "undefined" || document.hasFocus?.()) return;
  if (A.flash) clearInterval(A.flash.id);
  const orig = A.flash?.orig ?? document.title;
  let on = false;
  const id = setInterval(() => { on = !on; document.title = on ? `🔔 ${txt}` : orig; }, 900);
  A.flash = { id, orig };
  const parar = () => { clearInterval(id); document.title = orig; A.flash = null; removeEventListener("focus", parar); };
  addEventListener("focus", parar);
}
function bipe() {
  try {
    const C = (A.ac ||= new (window.AudioContext || window.webkitAudioContext)());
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

// ---------- faixa com os alertas armados (topo do Painel; coluna do replay) ----------
function estadoRot(p) {
  if (!p || p.quadra == null) return "";
  const rv = p.rv;
  if (!rv) return p.quadra ? "▶ em quadra" : "⏸ banco";
  const jan = rv.med == null ? "" : ` · ${rv.quadra ? "sai" : "volta"} ~${mmss(rv.med)}`;
  return `${rv.quadra ? "▶" : "⏸"} ${mmss(rv.dur)}${jan}`;
}
function melhorAgora(a, p) {
  const ls = (p?.linhas?.[a.k] || []).filter((l) => (a.lado === "O" ? l.O : l.U));
  if (!ls.length) return "sem linha";
  const l = ls.find((x) => x.limpa) || ls[0];
  return `${l.casa} ${num(l.L)} @${num(a.lado === "O" ? l.O : l.U, 2)}${l.limpa ? "" : " ⏸"}`;
}
export function faixaAlertas(modo) {
  const L = A.lista.filter((a) => a.modo === modo && (modo !== "sim" || a.gid === A.simGid));
  if (!L.length) return "";
  const chip = (a) => {
    const o = A.obs[`${modo}|${a.gid}`], p = o?.jog?.[a.aid];
    const outro = modo === "vivo" && Object.keys(A.obs).length && o && L.some((b) => b.gid !== a.gid) ? `<small>${esc(o.jogo)}</small>` : "";
    if (a.tipo === "rot") {
      const rec = a.ult && Date.now() - a.ult.em < 60e3;
      const cor = rec ? (a.ult.ev === "entrou" || a.ult.ev === "entra30" ? COR.O : COR.U) : "var(--accent)";
      return `<span class="alr-c${rec ? " disp" : ""}" style="--c:${cor}" title="${esc(`Rotação de ${a.nome}: avisa ${a.ev.map((e) => ROT_EV.find((x) => x[0] === e)?.[2]).join("; ")}.${a.ult ? ` Último aviso: ${EV_CURTO[a.ult.ev]} (${a.ult.quando}).` : ""}`)}">`
        + `<b data-alr-abre="${esc(a.aid)}" data-alr-m="${modo}" data-alr-g="${esc(a.gid)}" data-alr-nome="${esc(a.nome)}" data-alr-time="${esc(a.time || "")}">🔔 ${esc(curto(a.nome))}</b>${outro}<span>${a.ev.map((e) => EV_CURTO[e]).join(" · ")}</span><small>${esc(estadoRot(p))}</small>`
        + `<button type="button" data-alr-rm="${esc(a.id)}" title="apagar este alerta">✕</button></span>`;
    }
    const alvo = `${NK[a.k]} ${a.lado === "O" ? "O" : "U"} ${num(a.L)} @${num(a.odd, 2)}+`;
    if (a.disp) {
      return `<span class="alr-c disp" style="--c:${COR[a.lado]}" title="${esc(`Disparou (${a.disp.quando}): ${a.disp.casa} ${a.lado === "O" ? "Over" : "Under"} ${num(a.disp.L)} @${num(a.disp.odd, 2)}. Clique para armar de novo.`)}">`
        + `<b data-alr-rearma="${esc(a.id)}">✓ ${esc(curto(a.nome))}</b>${outro}<span>${alvo}</span><small>${esc(`${a.disp.casa} ${num(a.disp.L)} @${num(a.disp.odd, 2)}`)}</small>`
        + `<button type="button" data-alr-rm="${esc(a.id)}" title="apagar este alerta">✕</button></span>`;
    }
    return `<span class="alr-c" style="--c:${COR[a.lado]}" title="${esc(`Avisa quando ${a.nome} tiver ${a.lado === "O" ? `Over ${num(a.L)} ou menor` : `Under ${num(a.L)} ou maior`} com odd ${num(a.odd, 2)} ou melhor numa linha limpa. Agora: ${melhorAgora(a, p)} (⏸ = linha que não vale agora: velha, parada ou lance dele há ≤ 30 s).`)}">`
      + `<b data-alr-abre="${esc(a.aid)}" data-alr-m="${modo}" data-alr-g="${esc(a.gid)}" data-alr-nome="${esc(a.nome)}" data-alr-time="${esc(a.time || "")}">🔔 ${esc(curto(a.nome))}</b>${outro}<span>${alvo}</span><small>${esc(melhorAgora(a, p))}</small>`
      + `<button type="button" data-alr-rm="${esc(a.id)}" title="apagar este alerta">✕</button></span>`;
  };
  const ord = [...L].sort((x, y) => (x.disp ? 0 : 1) - (y.disp ? 0 : 1) || (x.gid > y.gid ? 1 : x.gid < y.gid ? -1 : 0));
  const pausa = modo === "sim" ? `<button type="button" class="alr-op${A.cfg.pausa !== false ? " on" : ""}" data-alr-cfg="pausa" title="Pausar o replay quando um alerta disparar">⏯ pausa no alerta</button>` : "";
  return `<span class="alr-tit">Alertas</span>${ord.map(chip).join("")}<button type="button" class="alr-op${A.cfg.som ? " on" : ""}" data-alr-cfg="som" title="${A.cfg.som ? "Som ligado: clique para desligar" : "Sem som (só o aviso na tela): clique para ligar um bipe"}">${A.cfg.som ? "🔔 som" : "🔕 som"}</button>${pausa}`;
}
export function pintarAlertas() {
  if (typeof document === "undefined") return;
  for (const f of document.querySelectorAll("[data-alr-faixa]")) f.innerHTML = faixaAlertas(f.dataset.alrFaixa);
  for (const b of document.querySelectorAll(".alr-b[data-alr-aid]")) b.classList.toggle("on", doJog(b.dataset.alrM, b.dataset.alrG, b.dataset.alrAid).length > 0);
  if (A.pop) desenharPop();
}
export const faixaVazia = (modo) => `<div class="alr-faixa" data-alr-faixa="${modo}">${faixaAlertas(modo)}</div>`;

// ---------- janelinha de criar/mudar (presa ao body: o quadro é refeito a cada 10 s e não a apaga) ----------
function abrirPop(el) {
  fecharPop();
  const d = el.dataset;
  A.pop = { modo: d.alrM, gid: String(d.alrG), aid: String(d.alrAid), nome: d.alrNome, time: d.alrTime, k: "pts", lado: "O", L: null, odd: A.cfg.odd ?? 1.8 };
  const box = document.createElement("div");
  box.className = "alr-pop";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", `alertas de ${d.alrNome}`);
  document.body.appendChild(box);
  A.pop.el = box;
  prefill();
  montarPop();
  desenharPop();
  const r = el.getBoundingClientRect(), w = Math.min(392, innerWidth - 16);
  box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left)) + scrollX}px`;
  box.style.top = `${r.bottom + scrollY + 6}px`;
  box.querySelector("input[name=L]")?.focus({ preventScroll: true });
}
function fecharPop() {
  A.pop?.el?.remove();
  A.pop = null;
}
const jogPop = () => A.obs[`${A.pop.modo}|${A.pop.gid}`]?.jog?.[A.pop.aid];
// linha sugerida: a da casa (limpa primeiro) na estatística; sem casa, a justa arredondada para x,5
function prefill() {
  const P = A.pop, p = jogPop();
  const ls = p?.linhas?.[P.k] || [];
  const l = ls.find((x) => x.limpa) || ls[0];
  const j = p?.justa?.[P.k];
  P.L = l ? l.L : j != null ? Math.floor(j) + 0.5 : null;
}
function agoraTxt() {
  const p = jogPop(), ls = p?.linhas?.[A.pop.k] || [];
  const f = p?.feito?.[A.pop.k];
  const tem = ls.length ? ls.map((l) => `${l.casa} ${num(l.L)} O ${num(l.O, 2)} / U ${num(l.U, 2)}${l.limpa ? "" : " ⏸"}`).join(" · ") : "sem linha das casas agora";
  return `${f != null && p?.quadra != null ? `tem ${num(f, 0)} · ` : ""}${tem}`;
}
// montada uma vez ao abrir; as atualizações (a cada 10 s / quadro do replay) mexem só no estado, não no que ele digita
function montarPop() {
  const P = A.pop;
  P.el.innerHTML = `<div class="alr-pop-cab"><b>🔔 ${esc(P.nome)}</b><small class="alr-est"></small><button type="button" data-alr-fecha title="fechar (Esc)">✕</button></div>
    <div class="alr-sec">Rotação <small>clique para ligar/desligar · avisa toda vez</small></div>
    <div class="alr-rot">${ROT_EV.map(([k, txt, tip]) => `<button type="button" data-alr-ev="${k}" aria-pressed="false" title="${esc(tip)}">${txt}</button>`).join("")}</div>
    <div class="alr-sec">Linha <small>avisa uma vez · Enter cria</small></div>
    <form class="alr-linha" autocomplete="off">
      <select name="k" aria-label="estatística">${KS.map(([k, n]) => `<option value="${k}"${k === P.k ? " selected" : ""}>${n}</option>`).join("")}</select>
      <span class="alr-lado"><button type="button" data-alr-lado="O" aria-pressed="true">Over</button><button type="button" data-alr-lado="U" aria-pressed="false">Under</button></span>
      <input name="L" inputmode="decimal" aria-label="linha" placeholder="10,5" value="${P.L != null ? num(P.L) : ""}">
      <span class="muted">@</span><input name="odd" inputmode="decimal" aria-label="odd mínima" placeholder="1,80" value="${num(P.odd, 2)}">
      <button type="submit" class="alr-criar">Criar</button>
    </form>
    <small class="alr-dica"></small>
    <div class="alr-dele"></div>`;
}
function desenharPop() {
  const P = A.pop;
  if (!P?.el) return;
  const meus = doJog(P.modo, P.gid, P.aid), rot = meus.find((a) => a.tipo === "rot"), linhas = meus.filter((a) => a.tipo === "linha");
  const p = jogPop();
  P.el.querySelector(".alr-est").textContent = `${P.time || ""}${p ? ` · ${estadoRot(p)}` : ""}`;
  for (const b of P.el.querySelectorAll("[data-alr-ev]")) b.setAttribute("aria-pressed", String(!!rot?.ev.includes(b.dataset.alrEv)));
  for (const b of P.el.querySelectorAll("[data-alr-lado]")) b.setAttribute("aria-pressed", String(b.dataset.alrLado === P.lado));
  P.el.querySelector(".alr-dica").textContent = `${P.lado === "O" ? "Over nessa linha ou menor" : "Under nessa linha ou maior"}, odd igual ou melhor · agora: ${agoraTxt()}`;
  P.el.querySelector(".alr-dele").innerHTML = linhas.map((a) => `<span class="alr-c${a.disp ? " disp" : ""}" style="--c:${COR[a.lado]}"><span>${NK[a.k]} ${a.lado === "O" ? "Over" : "Under"} ${num(a.L)} @${num(a.odd, 2)}+${a.disp ? ` ✓ ${esc(a.disp.casa)}` : ""}</span><button type="button" data-alr-rm="${esc(a.id)}" title="apagar">✕</button></span>`).join("");
}
function alternarRot(ev) {
  const P = A.pop;
  let rot = doJog(P.modo, P.gid, P.aid).find((a) => a.tipo === "rot");
  if (!rot) {
    rot = { id: `r${Date.now()}${Math.random().toString(36).slice(2, 6)}`, modo: P.modo, gid: P.gid, aid: P.aid, nome: P.nome, time: P.time, tipo: "rot", ev: [], em: Date.now() };
    A.lista.push(rot);
  }
  rot.ev = rot.ev.includes(ev) ? rot.ev.filter((x) => x !== ev) : [...rot.ev, ev].sort((a, b) => ROT_EV.findIndex((x) => x[0] === a) - ROT_EV.findIndex((x) => x[0] === b));
  if (!rot.ev.length) A.lista = A.lista.filter((a) => a !== rot);
  salvar();
  pintarAlertas();
}
function criarLinha(form) {
  const P = A.pop, campo = (n) => form.querySelector(`[name=${n}]`);
  const L = lerNum(campo("L").value), odd = lerNum(campo("odd").value);
  campo("L").classList.toggle("erro", !(L >= 0));
  campo("odd").classList.toggle("erro", !(odd > 1));
  if (!(L >= 0) || !(odd > 1)) return;
  A.lista.push({ id: `l${Date.now()}${Math.random().toString(36).slice(2, 6)}`, modo: P.modo, gid: P.gid, aid: P.aid, nome: P.nome, time: P.time, tipo: "linha", k: campo("k").value, lado: P.lado, L, odd, em: Date.now(), disp: null });
  A.cfg.odd = odd;
  salvarCfg();
  salvar();
  fecharPop();
  pintarAlertas();
  // confere na hora com a última leitura (sem esperar a próxima atualização)
  const o = A.obs[`${P.modo}|${P.gid}`];
  if (o) alertasRodar(P.modo, [o]);
}

// um ouvinte só, no documento (o Painel e o replay redesenham o quadro e a faixa o tempo todo)
export function ligarAlertas() {
  if (A.ligado || typeof document === "undefined") return;
  A.ligado = true;
  document.addEventListener("click", (ev) => {
    const t = ev.target;
    if (!(t instanceof Element)) return;
    const abre = t.closest(".alr-b[data-alr-aid], [data-alr-abre]");
    if (abre) { ev.preventDefault(); ev.stopPropagation(); if (A.pop?.aid === (abre.dataset.alrAid || abre.dataset.alrAbre) && A.pop.gid === abre.dataset.alrG) fecharPop(); else { if (!abre.dataset.alrAid) abre.dataset.alrAid = abre.dataset.alrAbre; abrirPop(abre); } return; }
    const rm = t.closest("[data-alr-rm]");
    if (rm) { ev.preventDefault(); A.lista = A.lista.filter((a) => a.id !== rm.dataset.alrRm); salvar(); pintarAlertas(); return; }
    const re = t.closest("[data-alr-rearma]");
    if (re) {
      ev.preventDefault();
      const a = A.lista.find((x) => x.id === re.dataset.alrRearma);
      if (a) { a.disp = null; salvar(); pintarAlertas(); }
      return;
    }
    const cfg = t.closest("[data-alr-cfg]");
    if (cfg) {
      ev.preventDefault();
      const k = cfg.dataset.alrCfg;
      A.cfg[k] = k === "pausa" ? A.cfg.pausa === false : !A.cfg[k];
      salvarCfg();
      if (k === "som" && A.cfg.som) bipe();
      pintarAlertas();
      return;
    }
    if (!A.pop) return;
    if (!A.pop.el.contains(t)) { fecharPop(); return; }
    if (t.closest("[data-alr-fecha]")) { fecharPop(); return; }
    const evr = t.closest("[data-alr-ev]");
    if (evr) { alternarRot(evr.dataset.alrEv); return; }
    const lado = t.closest("[data-alr-lado]");
    if (lado) {
      A.pop.lado = lado.dataset.alrLado;
      desenharPop();
    }
  });
  document.addEventListener("change", (ev) => {
    if (!A.pop || !A.pop.el.contains(ev.target) || ev.target.name !== "k") return;
    A.pop.k = ev.target.value;
    prefill(); // trocou a estatística: a linha sugerida passa a ser a dela
    A.pop.el.querySelector("input[name=L]").value = A.pop.L != null ? num(A.pop.L) : "";
    desenharPop();
  });
  document.addEventListener("submit", (ev) => {
    if (!A.pop || !A.pop.el.contains(ev.target)) return;
    ev.preventDefault();
    criarLinha(ev.target);
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && A.pop) fecharPop(); });
}

// para testes (scratchpad)
export const _alr = { A, alertasRodar, linhaBate, rotEventos };
