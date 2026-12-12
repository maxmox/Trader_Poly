// ==UserScript==
// @name         Trader Poly — pontos da partida (Stake)
// @namespace    https://maxmox.github.io/Trader_Poly/pontos
// @version      1.0
// @downloadURL  https://maxmox.github.io/Trader_Poly/js/pontos.user.js
// @updateURL    https://maxmox.github.io/Trader_Poly/js/pontos.user.js
// @description  Lê o total do jogo, dos tempos e dos quartos que JÁ ESTÃO NA TELA da Stake e leva para a página Pontos da partida.
// @match        *://*.stake.com/*
// @match        *://*.stake.bet.br/*
// @match        *://*.stake.ac/*
// @match        *://*.stake.games/*
// @match        *://*.stake.bet/*
// @match        *://*.stake.pet/*
// @match        *://*.stake.mba/*
// @match        *://*.stake.jp/*
// @match        *://*.stake.bz/*
// @match        *://*.stake.ceo/*
// @match        *://*.stake.krd/*
// @match        https://maxmox.github.io/Trader_Poly/pontos.html*
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @run-at       document-idle
// ==/UserScript==
// 12/12/2026, pedido do usuário. Separado do coletor de props (campeon.user.js), que não muda.
// LÊ A TELA: não clica, não navega, não aposta, não chama a API da casa e não altera a página. Só lê enquanto a página Pontos da
// partida estiver aberta (ela avisa a cada 5 s). As linhas passam pelo armazenamento do Tampermonkey, neste PC; nenhum servidor.
// Duas telas servem: a do jogo (abas Todos, Half, Quarters, Points) e a lista com vários jogos (Eventos Ativos, NBA).
(() => {
  const VERSAO = "1.0";
  if (typeof GM_setValue !== "function" || typeof GM_addValueChangeListener !== "function") return;

  // ---------- na página Pontos da partida: ponte ----------
  if (location.hostname === "maxmox.github.io") {
    const manda = (o) => window.postMessage({ tp: "pontos-casa", ...o }, location.origin);
    const ola = () => manda({ tipo: "ola", versao: VERSAO, ligada: GM_getValue("pt_ligada", true) });
    GM_addValueChangeListener("pt_msg", (_n, _v, novo, remoto) => { if (remoto && novo) manda({ tipo: "msg", msg: String(novo) }); });
    GM_addValueChangeListener("pt_ligada", ola);
    addEventListener("message", (e) => {
      if (e.origin !== location.origin) return;
      if (e.data?.tp === "pontos-oi") ola();
      if (e.data?.tp === "pontos-ping") GM_setValue("pt_ping", JSON.stringify({ t: Date.now(), r: Math.random() }));
      if (e.data?.tp === "pontos-liga") { GM_setValue("pt_ligada", !!e.data.v); ola(); }
    });
    ola();
    return;
  }
  if (window.__traderPolyPontos) return;
  window.__traderPolyPontos = true;

  // ---------- leitura da tela ----------
  const raiz = (el) => el.shadowRoot;
  const folhas = (el) => { const out = []; const anda = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) { const t = c.nodeValue.replace(/\s+/g, " ").trim(); if (t) out.push(t); } else if (c.nodeType === 1 && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(c.tagName)) { anda(c); const s = raiz(c); if (s) anda(s); } } }; anda(el); return out; };
  const NBA = /^(?:[a-z ]+ )?(hawks|celtics|nets|hornets|bulls|cavaliers|mavericks|nuggets|pistons|warriors|rockets|pacers|clippers|lakers|grizzlies|heat|bucks|timberwolves|pelicans|knicks|thunder|magic|76ers|suns|blazers|kings|spurs|raptors|jazz|wizards)$/i;
  const num = (t) => parseFloat(t.replace(",", "."));
  const ehLinha = (t) => /^\d{2,3}(?:[.,](?:5|0|25|75))?$/.test(t), ehOdd = (t) => /^\d{1,3}[.,]\d{1,3}$/.test(t);
  const FECHADO = /^(suspens[oa]|suspended|fechad[oa]|closed|[-–—])$/i;
  const MAIS = /^(mais de|acima de|acima|over|mais)$/i, MENOS = /^(menos de|abaixo de|abaixo|under|menos)$/i;
  const ENFEITE = /^(tabela|todos|table|all|[▸›•·▾▴▼▲↑↓]+)$/i;

  // título → q1…q4, h1, h2, jogo (null = não é total de pontos dos dois times)
  const ORD = { 1: "1(?:st|º|ª|°|o|a)?|primeir[oa]|first", 2: "2(?:nd|º|ª|°|o|a)?|segund[oa]|second", 3: "3(?:rd|º|ª|°|o|a)?|terceir[oa]|third", 4: "4(?:th|º|ª|°|o|a)?|quart[oa]|fourth" };
  const PER = [];
  for (const k of [1, 2, 3, 4]) PER.push([`q${k}`, `(?:${ORD[k]})\\s*(?:quarto|quarter)`]);
  for (const k of [1, 2]) PER.push([`h${k}`, `(?:${ORD[k]})\\s*(?:tempo|metade|half|parte)`]);
  const TOTAL = "total(?: de pontos| points| pontos)?|pontos totais|total de pontos";
  const REGRAS = PER.map(([mk, p]) => [mk, new RegExp(`^(?:${p})\\s*[-–—:|]?\\s*(?:${TOTAL})$|^(?:${TOTAL})\\s*(?:[-–—:|]|d[oa]|no|na)?\\s*(?:${p})$`, "i")]);
  REGRAS.push(["jogo", new RegExp(`^(?:${TOTAL})$`, "i")]);
  function mercado(t) {
    if (t.length > 70 || !/total|pontos/i.test(t)) return null;
    const par = t.match(/\(([^)]*)\)\s*$/);
    if (par && !/incl|prorrog|prolong|overtime|\bot\b/i.test(par[1])) return null; // "Total (mais-exatos-menos)" é outro mercado
    const s = t.replace(/\s*\([^)]*\)\s*$/, "").trim();
    return REGRAS.find(([, r]) => r.test(s))?.[0] || null;
  }

  // "mais de 151.5" vira "mais de" + "151.5"
  const abrir = (S) => S.flatMap((t) => { const m = t.match(/^(mais de|acima de|acima|over|mais|menos de|abaixo de|abaixo|under|menos)\s+(\d{2,3}(?:[.,]\d{1,2})?)$/i); return m ? [m[1], m[2]] : [t]; });

  // linhas a partir do 1º "mais de"; aceita linha a linha (mais, menos, 115.5 1,68 115.5 2,15 …) e coluna a coluna (mais, 115.5 1,68 … menos, 115.5 2,15 …)
  function linhasDe(T, i) {
    const L = new Map(), poe = (l, lado, o) => { const x = L.get(l) || L.set(l, { O: null, U: null, lados: "" }).get(l); x[lado] = o; x.lados += lado; };
    let cab = [], vez = 0, novo = true, ult = i;
    for (; i < T.length; i++) {
      const t = T[i];
      if (MAIS.test(t) || MENOS.test(t)) { if (novo) cab = []; novo = false; cab.push(MAIS.test(t) ? "O" : "U"); vez = 0; continue; }
      if (ENFEITE.test(t)) continue;
      if (!cab.length || !ehLinha(t)) break;
      const p = T[i + 1], lado = cab[vez % cab.length];
      if (p != null && ehOdd(p) && num(p) > 1) { poe(num(t), lado, num(p)); i++; } else if (p != null && FECHADO.test(p)) { poe(num(t), lado, null); i++; } else if (p != null && (ehLinha(p) || MENOS.test(p))) poe(num(t), lado, null); else break;
      vez++; novo = true; ult = i;
    }
    // só vale a linha vista dos dois lados
    return { linhas: [...L].filter(([, x]) => x.lados.includes("O") && x.lados.includes("U")).map(([l, x]) => [l, x.O, x.U]).sort((a, b) => a[0] - b[0]), fim: ult };
  }

  // placar: depois dos nomes dos times vêm os pontos por período e o total (por coluna) ou cada time com os seus (por linha)
  const inteiro = (t) => /^\d{1,3}$/.test(t);
  function placarDe(T, a, b) {
    const corre = (i) => { const v = []; for (; i < T.length && v.length < 16 && (inteiro(T[i]) || /^(\d(st|nd|rd|th|º)|ot|pr|t)$/i.test(T[i])); i++) if (inteiro(T[i])) v.push(+T[i]); return v; };
    const va = corre(a + 1), vb = corre(b + 1);
    if (va.length && va.length === vb.length) return [va.at(-1), vb.at(-1)];
    if (!va.length && vb.length >= 2 && vb.length % 2 === 0) return vb.slice(-2);
    return null;
  }

  function ler() {
    const T = abrir(folhas(document.body || document.documentElement));
    const naPagina = location.pathname.split("/").map((x) => x.match(/^(\d{5,})-([a-z0-9-]+)$/i)).find(Boolean);
    const J = new Map(), pega = (times, slug) => { const k = times ? times.join("|") : slug; return J.get(k) || J.set(k, { times, slug, pl: null, mk: {} }).get(k); };
    if (naPagina) {
      const g = pega(null, naPagina[2].toLowerCase());
      const n = T.map((t, i) => (NBA.test(t) ? i : -1)).filter((i) => i >= 0 && g.slug.split("-").includes(T[i].toLowerCase().split(" ").pop()));
      for (let k = 0; k + 1 < n.length && !g.pl; k++) if (T[n[k]] !== T[n[k + 1]] && n[k + 1] - n[k] <= 14) { const p = placarDe(T, n[k], n[k + 1]); if (p) g.pl = { [T[n[k]]]: p[0], [T[n[k + 1]]]: p[1] }; }
      for (let i = 0; i < T.length; i++) {
        const mk = mercado(T[i]);
        if (!mk) continue;
        let j = i + 1;
        while (j < T.length && ENFEITE.test(T[j])) j++;
        if (!MAIS.test(T[j] || "")) continue;
        const r = linhasDe(T, j);
        if (r.linhas.length && !g.mk[mk]) g.mk[mk] = r.linhas;
        i = Math.max(i, r.fim);
      }
    } else {
      // lista: cada "mais de" pertence aos dois últimos times da NBA e ao último título de mercado desde o jogo anterior
      let ini = 0;
      for (let i = 0; i < T.length; i++) {
        if (!MAIS.test(T[i])) continue;
        const r = linhasDe(T, i);
        if (!r.linhas.length) continue;
        const de = Math.max(ini, i - 24), n = [];
        let mk = null, outro = false;
        for (let k = i - 1; k >= de; k--) {
          if (NBA.test(T[k]) && n.length < 2 && !n.some((x) => T[x] === T[k])) n.unshift(k);
          if (!mk && !outro) { mk = mercado(T[k]); if (!mk && /total|handicap|ganhador|vencedor|\(incl/i.test(T[k])) outro = true; }
        }
        if (n.length === 2 && mk) { const g = pega([T[n[0]], T[n[1]]], null), p = placarDe(T, n[0], n[1]); if (p) g.pl = { [T[n[0]]]: p[0], [T[n[1]]]: p[1] }; g.mk[mk] ||= r.linhas; }
        i = Math.max(i, r.fim); ini = i + 1;
      }
    }
    // títulos de quarto/tempo com "total" que não entraram, para ajustar o leitor (sem os totais de um time só)
    const naoLi = naPagina ? [...new Set(T.filter((t) => t.length < 70 && /quarto|quarter|tempo|metade|half/i.test(t) && /total/i.test(t) && !mercado(t) && !t.split(/[\s-]+/).some((x) => NBA.test(x))))].slice(0, 12) : [];
    return { jogos: [...J.values()], naoLi, lista: !naPagina };
  }
  // a linha principal: a de odds mais parelhas com os dois lados abertos; toda fechada = a do meio, suspensa
  const principal = (l) => { const a = l.filter((x) => x[1] && x[2]); return a.length ? a.reduce((m, x) => (Math.abs(1 / x[1] - 1 / x[2]) < Math.abs(1 / m[1] - 1 / m[2]) ? x : m)) : l[l.length >> 1]; };
  window.__traderPolyPontosLer = ler; // só para o teste local

  // ---------- envio ----------
  const id = Math.random().toString(36).slice(2, 10), DORME_MS = 20e3;
  let seq = 0, obs = null, timer = null, ultPing = 0, ultLeitura = 0, espaco = 500, ant = new Map(), ultTxt = "";
  const ligada = () => GM_getValue("pt_ligada", true);
  function leitura(forca) {
    clearTimeout(timer); timer = null;
    const t0 = performance.now(), agora = Date.now();
    ultLeitura = agora;
    const r = ler(), novo = new Map();
    const jogos = r.jogos.map((g) => ({ times: g.times, slug: g.slug, pl: g.pl, mk: Object.fromEntries(Object.entries(g.mk).map(([mk, l]) => {
      const [L, O, U] = principal(l), k = `${g.slug || g.times.join("|")}|${mk}`, a = ant.get(k), igual = a && a.L === L && a.O === O && a.U === U;
      const v = { L, O, U, mudou: igual ? a.mudou : agora, pri: igual ? a.pri : !a, todas: l.length > 1 ? l : undefined };
      novo.set(k, v);
      return [mk, v];
    })) }));
    ant = novo;
    espaco = Math.max(500, 25 * (performance.now() - t0)); // a leitura nunca passa de ~4% do tempo da aba
    const txt = JSON.stringify([jogos, r.naoLi]);
    if (!forca && txt === ultTxt) return;
    ultTxt = txt;
    GM_setValue("pt_msg", JSON.stringify({ a: id, s: ++seq, t: agora, casa: "stake", oc: document.hidden, lista: r.lista, jogos, naoLi: r.naoLi }));
  }
  function mudou() {
    if (!ligada() || Date.now() - ultPing > DORME_MS) return; // ninguém ouvindo: não lê
    const falta = espaco - (Date.now() - ultLeitura);
    if (falta <= 0) leitura(false); else if (!timer) timer = setTimeout(() => leitura(false), falta);
  }
  GM_addValueChangeListener("pt_ping", () => {
    if (!ligada()) return;
    if (Date.now() - ultPing > DORME_MS) ant = new Map(); // estava dormindo: a hora das mudanças antigas não é conhecida
    ultPing = Date.now();
    if (!obs && document.body) { obs = new MutationObserver(mudou); obs.observe(document.body, { childList: true, characterData: true, subtree: true }); }
    leitura(true);
  });
  addEventListener("pagehide", () => { if (seq) GM_setValue("pt_msg", JSON.stringify({ a: id, s: ++seq, t: Date.now(), casa: "stake", fim: true, jogos: [] })); });

  if (typeof GM_registerMenuCommand === "function") {
    GM_registerMenuCommand("Ver o que estou lendo nesta tela", () => {
      const r = ler(), N = { q1: "1º quarto", q2: "2º quarto", q3: "3º quarto", q4: "4º quarto", h1: "1º tempo", h2: "2º tempo", jogo: "Jogo" };
      const L = r.jogos.filter((g) => Object.keys(g.mk).length).map((g) => `${g.times ? g.times.join(" × ") : g.slug}${g.pl ? ` (${Object.values(g.pl).join("–")})` : ""}\n` + Object.entries(g.mk).map(([m, l]) => { const p = principal(l); return `   ${N[m]}: ${p[0]}  mais ${p[1] ?? "suspenso"} · menos ${p[2] ?? "suspenso"}`; }).join("\n"));
      alert(`Trader Poly · pontos da partida ${VERSAO}\n\n${L.join("\n") || "Nenhum total de jogo, tempo ou quarto nesta tela."}${r.naoLi.length ? `\n\nNão li: ${r.naoLi.join(" | ")}` : ""}`);
    });
    // textos da área de mercados, sem o cabeçalho do site (saldo e conta)
    GM_registerMenuCommand("Baixar diagnóstico desta tela", () => {
      const S = folhas(document.querySelector("main") || document.body).filter((t) => !/^\d+[.,]\d{5,}$/.test(t)), a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ versao: VERSAO, caminho: location.pathname, lido: ler(), textos: S.slice(0, 4000) }, null, 1)], { type: "application/json" }));
      a.download = `stake-pontos-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
      a.click();
    });
  }
})();
