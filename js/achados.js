// Achados dos estudos por time (10/12/2026, pedido do usuário): os 🟢/🟡 dos <TIME>_notas.md (nba_pbp/padroes/estudo_time,
// só os times já estudados) viram chips no estilo item do World of Warcraft no Painel, no Celular e no Simulador.
// Raridade: comum (branco) = em observação; raro (azul); épico (roxo); lendário (laranja) — critério em
// nba_pbp/padroes/estudo_time/achados_chips.py, que gera data/padroes/achados_times.enc (CIFRADO: os números vêm das linhas
// da FD/DK do PropLine). Passar o mouse (ou tocar) abre o quadro do item. O chip ACENDE quando a janela do achado vale agora
// (quarto e relógio, quadra/banco, contagem, minutos, placar, linha ao vivo, ritmo, faltas); o que o site não lê
// (companheiro quente, trecho longo) fica só no texto e o chip não acende. Só informa: não entra na linha justa.
import { esc } from "./formato.js";

const A = { d: null, p: null, aid: new Map(), id: new Map(), erro: 0, ult: new Map() };
const RAR = {
  C: ["comum", "Comum", "em observação (uma casa só, janela estreita ou amostra pequena)."],
  R: ["raro", "Raro", "verde do estudo, sem as duas casas firmes (DK fraca ou não medida, amostra mínima)."],
  E: ["epico", "Épico", "bate o cego na FD e na DK, com faixa firme."],
  L: ["lendario", "Lendário", "FD e DK ≥ +40%, 25+ pp sobre o cego nas duas, faixas e metades firmes."],
};
const ORDEM = { L: 0, E: 1, R: 2, C: 3 };
const NOME_K = { pts: ["PTS", "Pontos", "pts"], reb: ["REB", "Rebotes", "reb"], ast: ["AST", "Assistências", "ast"], tpm: ["3PM", "Bolas de 3", "bolas de 3"], pra: ["PRA", "P+R+A", "PRA"] };
const vg = (v) => String(v).replace(".", ",");
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// carrega uma vez (depois do login); falhou → tenta de novo em 1 min
export function carregarAchados() {
  if (A.d || A.p || !globalThis.TP_ACESSO || Date.now() - A.erro < 60000) return A.p;
  A.p = globalThis.TP_ACESSO.decifrar("data/padroes/achados_times.enc").then((d) => {
    for (const c of d?.chips || []) {
      const k = String(c.aid);
      if (!A.aid.has(k)) A.aid.set(k, []);
      A.aid.get(k).push(c);
      A.id.set(c.id, c);
    }
    for (const l of A.aid.values()) l.sort((a, b) => ORDEM[a.r] - ORDEM[b.r]);
    A.d = d;
  }).catch(() => { A.erro = Date.now(); }).finally(() => { A.p = null; });
  return A.p;
}

// condições de uma janela: [texto, ok] (ok null = o site não sabe agora: linha ou ritmo indisponível)
function condicoes(w, c, cx) {
  const { rel, quadra, b, x, mg } = cx;
  const p = rel?.p || 0, resta = p >= 1 && p <= 4 ? 720 * p - rel.t : null;
  const out = [];
  if (w.int) out.push(["intervalo (até Q3 10:30)", (p === 2 && resta === 0) || (p === 3 && resta >= 630)]);
  if (w.q != null) {
    const qs = [].concat(w.q);
    const rel0 = w.de != null ? ` ${mmss(w.de)}–${mmss(w.ate ?? 0)}` : "";
    out.push([`${qs.map((q) => `Q${q}`).join("/")}${rel0}`, qs.includes(p) && (w.de == null || (resta != null && resta <= w.de && resta >= (w.ate ?? 0)))]);
  }
  if (w.onde) out.push([w.onde === "q" ? "em quadra" : "no banco", quadra == null ? null : quadra === (w.onde === "q")]);
  if (w.f) {
    const k = w.fk || c.k, v = b?.[k] ?? 0;
    const [lo, hi] = w.f;
    out.push([`${hi >= 99 ? `${lo}+` : lo === hi ? `${lo}` : `${lo}–${hi}`} ${NOME_K[k]?.[2] || k}`, v >= lo && v <= hi]);
  }
  if (w.min) out.push([`${w.min}+ min jogados`, (b?.min ?? 0) >= w.min]);
  if (w.pa) {
    const [lo, hi] = w.pa;
    out.push([lo === 0 ? `placar ≤ ${hi}` : hi >= 99 ? `placar ${lo}+` : `placar ${lo}–${hi}`, mg == null ? null : Math.abs(mg) >= lo && Math.abs(mg) <= hi]);
  }
  if (w.pm) {
    const [lo, hi] = w.pm;
    out.push([hi < 0 ? `perdendo por ${-hi}+` : `vencendo por ${lo}+`, mg == null ? null : mg >= lo && mg <= hi]);
  }
  const e = x?.est?.[c.k], linha = cx.linha ? cx.linha(c.k) : e?.mk?.L ?? null;
  if (w.L != null) out.push([`linha ao vivo ≥ ${vg(w.L)}`, linha == null ? null : linha >= w.L]);
  if (w.dL != null) out.push([`linha ≥ pré + ${vg(w.dL)}`, linha == null || e?.pre == null ? null : linha >= e.pre + w.dL]);
  if (w.rmax != null || w.rmin != null) {
    const r = e && e.deveria >= 0.5 ? e.feito / e.deveria : null;
    if (w.rmax != null) out.push([`ritmo < ${vg(w.rmax)}`, r == null ? null : r < w.rmax]);
    if (w.rmin != null) out.push([`ritmo ≥ ${vg(w.rmin)}`, r == null ? null : r >= w.rmin]);
  }
  if (w.pf) out.push([`${w.pf}+ faltas`, (b?.pf ?? 0) >= w.pf]);
  // companheiro (10/12): o time dele no mesmo quadro (cx.tm = jogadores do time que jogam hoje; fora do jogo = ausente)
  if (w.cq || w.cc || w.cb || w.sem || w.cj) {
    const tm = (aid) => (cx.tm ? cx.tm.find((q) => String(q.j.aid) === String(aid)) ?? false : null);
    if (w.cq) {
      const [aid, r, nome] = w.cq, q = tm(aid), e2 = q ? q.x?.est?.pts : null;
      const rr = e2 && e2.deveria >= 0.5 ? e2.feito / e2.deveria : null;
      out.push([`${nome} quente (ritmo ≥ ${vg(r)})`, q === null ? null : !q ? false : rr == null ? null : rr >= r]);
    }
    if (w.cc) { const [aid, nome] = w.cc, q = tm(aid); out.push([`${nome} em quadra`, q === null ? null : !q ? false : q.quadra == null ? null : q.quadra === true]); }
    if (w.cb) { const [aid, nome] = w.cb, q = tm(aid); out.push([`${nome} no banco`, q === null ? null : !q ? false : q.quadra == null ? null : q.quadra === false]); }
    if (w.sem) { const [aid, nome] = w.sem, q = tm(aid); out.push([`sem o ${nome}`, q === null ? null : !q]); }
    if (w.cj) { const [aid, nome] = w.cj, q = tm(aid); out.push([`com o ${nome} jogando`, q === null ? null : !!q]); }
  }
  if (w.tr) {
    const [lo, hi] = w.tr, rv = cx.rv;
    out.push([`em quadra há ${hi >= 99 ? `${lo}+` : `${lo}–${hi}`} min seguidos`, !rv ? null : rv.quadra && rv.dur >= lo * 60 && rv.dur < (hi + 1) * 60]);
  }
  return out;
}

// cx = { rel, quadra, b (box), x (estimar: est[k].feito/deveria/pre/mk.L), mg (placar do time dele), sim, linha(k), rv (rotVivo: dur do trecho), tm (o time dele) }
// 21/12/2026: o usuário tirou os chips de achados do site ("pode tirar chip"; nos jogos depois dos estudos deram −3%, contra
// +32% dentro deles). O motor continua (chips_replay, auditoria_chips e a leitura ao vivo leem achadosEstado); só não
// desenha o chip no quadro nem o Loot. Voltar = true.
export const ACHADOS_NA_TELA = false;

export function achadosChips(j, cx) {
  const l = A.aid.get(String(j?.aid));
  if (!l?.length) return "";
  const vivo = !!cx.rel && !cx.rel.fim && cx.rel.p >= 1;
  const html = l.map((c) => {
    const js = (c.j || []).map((w) => condicoes(w, c, cx));
    const on = vivo && js.some((cs) => cs.length && cs.every(([, ok]) => ok === true));
    A.ult.set(`${j.aid}|${c.id}`, { js, on, vivo, sim: !!cx.sim });
    lootMarca(j, c, on, cx);
    const [cls] = RAR[c.r];
    const rot = c.r !== "C" || on ? ` · ${esc(c.rot)}` : "";
    return ` <span class="wow-chip q-${cls}${on ? " on" : ""}" data-ach="${esc(c.id)}" data-ach-aid="${esc(String(j.aid))}" tabindex="0"><i class="${c.lado === "O" ? "o" : "u"}">${c.lado === "O" ? "▲" : "▼"}</i>${NOME_K[c.k]?.[0] || c.k}${rot}</span>`;
  }).join("");
  return ACHADOS_NA_TELA ? html : "";
}

// estado do último desenho de cada chip (auditoria/testes: janelas, condições e se acendeu)
export const achadosEstado = () => A.ult;

// ---------- Loot (10/12/2026, pedido do usuário: "uma caixa chamada loot: sempre que alguma estratégia aparecer ela
// aparece lá; se apagar, some 15 s depois") ----------
// Registro dos chips ACESOS. "vivo" = todos os jogos ao vivo (Painel e Celular): o jogo aberto entra pelo próprio quadro
// (chipsJogador → achadosChips com cx.gid) e os outros pelo summary do radar da rotação (painel.js lootTodos). "sim" = o
// jogo do Simulador. Apagou: fica 15 s esmaecido, com a contagem, e some. Jogo sem atualização há 75 s conta como apagado.
const LOOT = { vivo: new Map(), sim: new Map(), simG: null };
const LOOT_FICA = 15e3, LOOT_VELHO = 75e3, LOOT_NOVO = 5e3;
const relTxt = (rel) => {
  const p = rel?.p || 0;
  return p >= 1 && p <= 4 ? `Q${p} ${mmss(Math.max(0, Math.round(720 * p - rel.t)))}` : p > 4 ? "prorrogação" : "";
};
function lootMarca(j, c, on, cx) {
  const gid = String(cx.gid ?? "");
  if (cx.sim && LOOT.simG !== gid) { LOOT.sim.clear(); LOOT.simG = gid; }
  const reg = cx.sim ? LOOT.sim : LOOT.vivo, key = `${gid}|${j.aid}|${c.id}`, e = reg.get(key), agora = Date.now();
  if (on) {
    if (!e || e.apagou) reg.set(key, { c, aid: String(j.aid), nome: j.nome, time: j.time || c.time, gid, desde: agora, quando: relTxt(cx.rel), visto: agora, apagou: null });
    else e.visto = agora;
  } else if (e && !e.apagou) e.apagou = agora;
}
// jogo que saiu do ar (acabou): tudo dele começa a apagar
export function lootFimJogo(gid) {
  const agora = Date.now();
  for (const e of LOOT.vivo.values()) if (e.gid === String(gid) && !e.apagou) e.apagou = agora;
}
function lootLista(tipo) {
  const reg = LOOT[tipo], agora = Date.now(), out = [];
  for (const [k, e] of reg) {
    if (!e.apagou && tipo === "vivo" && agora - e.visto > LOOT_VELHO) e.apagou = agora;
    if (e.apagou && agora - e.apagou >= LOOT_FICA) { reg.delete(k); continue; }
    out.push(e);
  }
  return out.sort((a, b) => (!!a.apagou - !!b.apagou) || ORDEM[a.c.r] - ORDEM[b.c.r] || b.desde - a.desde);
}
function lootHtml(tipo, selG) {
  const l = lootLista(tipo), agora = Date.now(), n = l.filter((e) => !e.apagou).length;
  const it = (e) => {
    const [cls] = RAR[e.c.r], over = e.c.lado === "O";
    const outro = tipo === "vivo" && selG && e.gid !== selG;
    const fim = e.apagou ? `<span class="loot-t">apaga em ${Math.max(1, Math.ceil((LOOT_FICA - (agora - e.apagou)) / 1000))} s</span>`
      : outro ? `<button type="button" class="loot-abrir" data-loot-jogo="${esc(e.gid)}" title="abrir o jogo">abrir</button>` : "";
    return `<li class="loot-it q-${cls}${e.apagou ? " apagando" : agora - e.desde < LOOT_NOVO ? " novo" : ""}" data-ach="${esc(e.c.id)}" data-ach-aid="${esc(e.aid)}" tabindex="0">
      <span class="loot-ic"><i class="${over ? "o" : "u"}">${over ? "▲" : "▼"}</i>${NOME_K[e.c.k]?.[0] || esc(e.c.k)}</span>
      <span class="loot-tx"><b>${esc(e.c.titulo)}</b><small>${esc(e.nome)} · ${esc(e.time)}${e.quando ? ` · desde ${esc(e.quando)}` : ""}</small></span>${fim}</li>`;
  };
  return `<div class="loot-cab"><span>Loot</span><small>${n ? `${n} aceso${n > 1 ? "s" : ""}` : "nada aceso"}</small></div>${l.length
    ? `<ul class="loot-l">${l.map(it).join("")}</ul>`
    : `<p class="loot-vazio">${tipo === "sim" ? "Nenhum achado aceso neste momento do jogo." : "Nenhum achado aceso agora. Quando a janela de um chip abrir em qualquer jogo ao vivo, ele cai aqui."}</p>`}`;
}
// a caixa (Painel: coluna da direita e topo; Celular; Simulador); selG = o jogo aberto (os outros ganham "abrir")
export const lootCaixa = (tipo, cls = "", selG = "") => !ACHADOS_NA_TELA ? "" :
  `<div class="loot ${cls}" data-loot="${tipo}"${selG ? ` data-loot-sel="${esc(String(selG))}"` : ""}>${lootHtml(tipo, selG ? String(selG) : "")}</div>`;
const LOOT_HTML = new WeakMap();
// repinta as caixas na tela (a contagem de 15 s anda a cada segundo; só troca o HTML quando muda)
export function lootPintar() {
  if (typeof document === "undefined") return;
  for (const el of document.querySelectorAll("[data-loot]")) {
    const h = lootHtml(el.dataset.loot, el.dataset.lootSel || "");
    if (LOOT_HTML.get(el) !== h) { el.innerHTML = h; LOOT_HTML.set(el, h); }
  }
}
if (typeof document !== "undefined") setInterval(lootPintar, 1000);

// ---------- o quadro do item (tooltip estilo WoW) ----------
export function htmlTip(c, st) {
  const [cls, nomeR, def] = RAR[c.r];
  const over = c.lado === "O";
  const reqs = !c.j?.length
    ? `<div class="wt-req wt-cinza">Gatilho fora do site: ver "Quando". Este chip não acende.</div>`
    : `<div class="wt-req">Requer: ${(st?.js || c.j.map(() => [])).map((cs) => cs.map(([t, ok]) =>
      `<span class="${!st?.vivo || ok == null ? "" : ok ? "ok" : "no"}">${esc(t)}</span>`).join(", ")).join(' <span class="wt-cinza">ou</span> ')}</div>`;
  const lin = (rot, v, k = "wt-st") => (v ? `<div class="${k}"><b>${rot}</b> ${esc(v)}</div>` : "");
  return `<div class="wt-nome">${esc(c.titulo)}</div>
    <div class="wt-sub"><span>${esc(c.nome)} · ${esc(c.time)}</span><span class="wt-rar">${nomeR}</span></div>
    <div class="wt-dup"><span>${NOME_K[c.k]?.[1] || c.k}</span><span class="${over ? "o" : "u"}">${over ? "Over" : "Under"}</span></div>
    ${reqs}
    ${lin("Quando:", c.quando, "wt-uso")}
    ${lin("FD", c.fd)}${lin("DK", c.dk)}${lin("Liga:", c.liga, "wt-st wt-cinza")}
    ${c.pq ? `<div class="wt-fl">"${esc(c.pq)}"</div>` : ""}
    ${lin("Cuidado:", c.cuid, "wt-cuid")}
    ${st?.on ? '<div class="wt-agora">● Na janela agora</div>' : ""}
    <div class="wt-fonte">${nomeR}: ${def}<br>Estudo do ${esc(c.time)} (${esc(A.d?.datas?.[c.time] || "09/12/2026")}); ROI contra o cego do mesmo jogador, 1 entrada por jogo, linha limpa.${st?.sim ? "<br>No Simulador o jogo é de 2026-27: está dentro da amostra do estudo." : ""}</div>`;
}

const T = { el: null, chave: null };
function tipEl() {
  if (!T.el) {
    T.el = document.createElement("div");
    T.el.className = "wow-tip";
    T.el.hidden = true;
    document.body.appendChild(T.el);
  }
  return T.el;
}
function posicionar(x, y) {
  const el = T.el, r = el.getBoundingClientRect();
  let L = x + 16, Tp = y + 18;
  if (L + r.width > innerWidth - 8) L = Math.max(8, x - r.width - 16);
  if (Tp + r.height > innerHeight - 8) Tp = Math.max(8, y - r.height - 12);
  el.style.left = `${L}px`;
  el.style.top = `${Tp}px`;
}
function mostrar(chip, x, y) {
  const c = A.id.get(chip.dataset.ach);
  if (!c) return esconder();
  const chave = `${chip.dataset.achAid}|${c.id}`, st = A.ult.get(chave);
  const el = tipEl(), sig = `${chave}|${st?.on}|${JSON.stringify(st?.js || "")}`;
  if (T.chave !== sig) {
    el.className = `wow-tip q-${RAR[c.r][0]}`;
    el.innerHTML = htmlTip(c, st);
    T.chave = sig;
  }
  el.hidden = false;
  posicionar(x, y);
}
function esconder() {
  if (T.el && !T.el.hidden) { T.el.hidden = true; T.chave = null; }
}
if (typeof document !== "undefined") {
  // o Painel refaz o quadro a cada 10 s: o chip sob o mouse é outro elemento, mas o mesmo achado (data-ach)
  document.addEventListener("mousemove", (ev) => {
    const chip = ev.target?.closest?.(".wow-chip, .loot-it");
    if (chip) mostrar(chip, ev.clientX, ev.clientY); else esconder();
  }, { passive: true });
  // toque (celular): abre embaixo do chip; tocar fora fecha
  document.addEventListener("click", (ev) => {
    const chip = ev.target?.closest?.(".wow-chip, .loot-it");
    if (!chip || ev.target.closest(".loot-abrir")) return esconder();
    const r = chip.getBoundingClientRect();
    mostrar(chip, r.left, r.bottom);
  });
  document.addEventListener("focusin", (ev) => {
    const chip = ev.target?.closest?.(".wow-chip, .loot-it");
    if (chip) { const r = chip.getBoundingClientRect(); mostrar(chip, r.left, r.bottom); }
  });
  document.addEventListener("focusout", (ev) => { if (ev.target?.closest?.(".wow-chip, .loot-it")) esconder(); });
  addEventListener("scroll", esconder, { passive: true, capture: true });
}
