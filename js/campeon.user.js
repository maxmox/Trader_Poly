// ==UserScript==
// @name         Trader Poly — coletor de casas (Stake, Shuffle, Overtime)
// @namespace    https://maxmox.github.io/Trader_Poly
// @version      2.2
// @downloadURL  https://maxmox.github.io/Trader_Poly/js/campeon.user.js
// @updateURL    https://maxmox.github.io/Trader_Poly/js/campeon.user.js
// @description  Lê as props que JÁ ESTÃO NA TELA da Stake, Shuffle e Overtime e leva para a aba Casa × Painel. Leitura automática por casa (liga/desliga na aba).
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
// @match        *://*.shuffle.com/*
// @match        *://*.overtimemarkets.xyz/*
// @match        *://*.overtime.io/*
// @match        https://maxmox.github.io/Trader_Poly/padroes.html*
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM_openInTab
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @run-at       document-idle
// ==/UserScript==
// v2.0 (03/12/2026, pedido do usuário): só Stake, Shuffle e Overtime (as outras casas saíram; leitores antigos no git, v1.29).
// LÊ A TELA: não clica, não navega, não aposta, não chama a API da casa e não altera funções da página.
// - Manual (as três): tecla D / "Capturar esta tela" → "Abrir a comparação". As capturas se somam, mas a linha lida agora
//   SUBSTITUI a anterior do mesmo jogador (antes a 4,5 velha ficava junto da 5,5 nova) e cada linha guarda a sua hora.
// - Automática (v2.2: as três, cada uma com o seu liga/desliga, desligadas por padrão): lê quando a página muda e manda SÓ o que mudou, pelo armazenamento do
//   Tampermonkey (fica neste PC, nenhum servidor), para a aba Casa × Painel aberta. Só lê enquanto a aba estiver ouvindo
//   (ping a cada 5 s). Ligada, não há caixa na página da casa. v2.1: a aba pode pausar um jogo (a janela dele não é lida).
(() => {
  const SITE = "https://maxmox.github.io/Trader_Poly", VERSAO = "2.2", CASAS_AUTO = ["stake", "shuffle", "overtime"];
  const gm = typeof GM_setValue === "function" && typeof GM_getValue === "function" && typeof GM_addValueChangeListener === "function";

  // ---------- na aba Casa × Painel: ponte entre o armazenamento do Tampermonkey e a página ----------
  if (location.hostname === "maxmox.github.io") {
    if (!gm) return;
    const manda = (o) => window.postMessage({ tp: "casa-auto", ...o }, location.origin);
    const ola = () => {
      const ligadas = Object.fromEntries(CASAS_AUTO.map((c) => [c, !!GM_getValue(`auto_${c}`, false)]));
      manda({ tipo: "ola", versao: VERSAO, ligadas, ligada: Object.values(ligadas).some(Boolean) });
    };
    GM_addValueChangeListener("tp_msg", (_n, _velho, novo, remoto) => { if (remoto && novo) manda({ tipo: "msg", msg: String(novo) }); });
    for (const c of CASAS_AUTO) GM_addValueChangeListener(`auto_${c}`, ola);
    addEventListener("message", (e) => {
      if (e.origin !== location.origin || typeof e.data?.tp !== "string") return;
      if (e.data.tp === "casa-auto-oi") ola();
      if (e.data.tp === "casa-auto-ping") GM_setValue("tp_ping", JSON.stringify({ t: Date.now(), r: Math.random(), quer: Array.isArray(e.data.quer) ? e.data.quer.slice(0, 40) : "nada", pausa: e.data.pausa || null }));
      if (e.data.tp === "casa-auto-liga") { const c = e.data.casa || "stake"; if (CASAS_AUTO.includes(c)) { GM_setValue(`auto_${c}`, !!e.data.v); ola(); } }
    });
    ola();
    return;
  }

  const casaDe = (s) => (/(^|\.)overtimemarkets\.[a-z]+|(^|\.)overtime\.io$/i.test(s) ? "overtime" : /(^|\.)shuffle\.[a-z]+$/i.test(s) ? "shuffle" : /(^|\.)stake\.(com|bet\.br|ac|games|bet|pet|mba|jp|bz|ceo|krd)$/i.test(s) ? "stake" : null);
  const CASA = casaDe(location.hostname);
  if (!CASA || window.__traderPolyCampeon) return;
  window.__traderPolyCampeon = true;

  // capturas manuais: no armazenamento do Tampermonkey (nada na casa); sem ele (favorito), no localStorage do site, como antes
  const CHAVE = "traderpoly_capturas";
  if (gm) try { localStorage.removeItem(CHAVE); } catch { /* sem armazenamento */ }
  const ler = () => { try { return JSON.parse((gm ? GM_getValue(`cap_${CASA}`, "{}") : localStorage.getItem(CHAVE)) || "{}"); } catch { return {}; } };
  const grava = (o) => { try { if (gm) GM_setValue(`cap_${CASA}`, JSON.stringify(o)); else localStorage.setItem(CHAVE, JSON.stringify(o)); return true; } catch { return false; } };
  const raiz = (el) => el.shadowRoot; // só shadow DOM aberto
  const PRECO = /^\d{1,3}[.,]\d{1,3}$/, NOME = /^[^\d]{3,}$/;
  // todos os elementos, entrando nos shadow roots
  const todos = (r0) => { const out = []; const anda = (r) => { for (const el of r.querySelectorAll("*")) { out.push(el); const s = raiz(el); if (s) anda(s); } }; anda(r0); return out; };
  // textos das folhas (nós de texto não vazios), em ordem, entrando nos shadow roots
  const folhas = (el) => { const out = []; const anda = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) { const t = c.nodeValue.trim(); if (t) out.push(t); } else if (c.nodeType === 1) { if (c.tagName === "OPTION" && !c.selected) continue; anda(c); const s = raiz(c); if (s) anda(s); } } }; anda(el); return out; }; // seletor nativo: só a opção escolhida (marcos "8+" da Betcoin)
  const num = (t) => parseFloat(t.replace(",", "."));
  const fora = (el) => el.closest?.("#trader-poly-caixa");


  // v2.2: título "forte" = seguido do cabeçalho "Mais de | Menos de" do quadro; havendo um, só eles contam (as apostas recentes que a
  // página mostra também têm "Pontos + Ressaltos"); suspensa dos dois lados sai com O e U nulos
  // Overtime v1.23: sequência de textos. Título = texto curto com o nome da estatística (PONTOS, RESSALTOS, ASSISTÊNCIAS,
  // TRIPLOS, combinações; vale o último antes das linhas); jogador + L + Mais + L + Menos; lado suspenso ("-") = linha fora
  const STAT_OT = /pontos|points|ressaltos|rebotes|rebounds|assist|triplos|threes|3 pontos|roubos|steals|bloqueios|blocks|desarmes/i;
  let ultOT = null; // textos da última leitura e onde começam as linhas (nome do jogo)
  function capturarOvertime() {
    const S = folhas(document.body || document.documentElement);
    const L1 = (x) => /^\d{1,3}[.,]\d$/.test(x || ""), P2 = (x) => /^\d{1,3}[.,]\d{2,3}$/.test(x || "");
    const tituloOT = (x) => x.length <= 60 && STAT_OT.test(x) && !/\d[.,]\d/.test(x) && !/^(mais|menos)\b/i.test(x);
    const nomeOT = (x) => NOME.test(x) && x.length <= 40 && !/^(mais|menos|over|under)\b/i.test(x) && !STAT_OT.test(x) && !/\s-\s/.test(x);
    const forte = (i) => /^(mais|menos)( de)?$|^(over|under)$/i.test(S[i + 1] || ""), soForte = S.some((x, i) => tituloOT(x) && forte(i));
    const pares = [];
    let tit = "", i0 = -1;
    for (let i = 0; i < S.length; i++) {
      const x = S[i];
      if (tituloOT(x)) { if (!soForte || forte(i)) tit = x; continue; }
      if (!tit || !nomeOT(x)) continue;
      const [a, b, c, d] = S.slice(i + 1, i + 5);
      // v1.26 (Diagnóstico de 14/11): lado suspenso "-" (Matković 4,5 só Mais 1,46) não derruba a linha: guarda o lado aberto
      const ok = (z) => P2(z) || z === "-";
      if (L1(a) && a === c && ok(b) && ok(d)) { if (i0 < 0) i0 = i; pares.push([tit, x, num(a), P2(b) ? num(b) : null, P2(d) ? num(d) : null]); i += 4; }
    }
    ultOT = { S, i0 };
    return pares;
  }
  // nome do jogo na Overtime: o "Time A - Time B" da NBA mais perto ANTES da primeira linha (a página também mostra apostas
  // recentes, de outros jogos e esportes); sem nenhum da NBA, o mais perto antes dela. Vale para a última leitura
  const NBA = /(hawks|celtics|nets|hornets|bulls|cavaliers|mavericks|nuggets|pistons|warriors|rockets|pacers|clippers|lakers|grizzlies|heat|bucks|timberwolves|pelicans|knicks|thunder|magic|76ers|suns|blazers|kings|spurs|raptors|jazz|wizards)$/i;
  const jogoOvertime = () => {
    if (!ultOT) capturarOvertime();
    const c = (ultOT.i0 < 0 ? ultOT.S : ultOT.S.slice(0, ultOT.i0)).filter((x) => /^[A-Z][\w .'&]+ - [A-Z][\w .'&]+$/.test(x) && x.split(" ").length >= 4 && x.length <= 70);
    return c.filter((x) => x.split(" - ").every((t) => NBA.test(t.trim()))).pop() || c.pop() || "";
  };

  // Shuffle v1.27 (18/11/2026, pelo print do usuário; shuffle.com/pt/sports/basketball/15-usa/132-nba/<id>-<a>-vs-<b>?tab=PLAYER_MARKETS):
  // um quadro por jogador × estatística, com o jogador no TÍTULO ("Bane, Desmond Total Ressaltos (Incluindo Prolongamento)",
  // "Pontos + Ressaltos Totais De Bane, Desmond (Incluindo Prolongamento)") e os botões "Over 2.5" 1.55 | "Under 2.5" 2.20
  // ("Over" e a linha podem vir em textos separados). Sequência de textos, como a DonBet.
  function capturarShuffle() {
    const S = folhas(document.body || document.documentElement);
    const virar = (x) => (/^[^,]+,\s*[^,]+$/.test(x) ? x.replace(/^([^,]+),\s*(.+)$/, "$2 $1") : x).trim();
    const tituloSh = (x) => {
      if (x.length > 110 || !/prolongamento|overtime|incl/i.test(x)) return null;
      const t = x.replace(/\s*\((?:incluindo|incl\.?|including)[^)]*\)\s*$/i, "").trim();
      let m = t.match(/^(.+?,\s*.+?)\s+(total\b.*)$/i); // "Bane, Desmond Total Ressaltos"
      if (m) return { jog: virar(m[1]), est: m[2] };
      m = t.match(/^(.+?)\s+totais\s+de\s+(.+?,\s*.+)$/i); // "Pontos + Ressaltos Totais De Bane, Desmond"
      if (m) return { jog: virar(m[2]), est: `Total ${m[1]}` };
      return null;
    };
    // v2.2: lado sem odd (botão travado) ou "Suspenso"/"-" = lado fechado; os dois fechados saem com O e U nulos
    const L = String.raw`(\d{1,3}(?:[.,]\d)?)`, P = String.raw`(?:\s+(?:(\d{1,3}[.,]\d{1,3})|suspens[oa]|suspended|fechad[oa]|closed|bloquead[oa]|locked|[-–—]))?`;
    const OU = new RegExp(String.raw`^(?:over|mais de|mais|acima de)\s*${L}${P}\s+(?:under|menos de|menos|abaixo de)\s*${L}${P}(\s|$)`, "i");
    const UO = new RegExp(String.raw`^(?:under|menos de|menos|abaixo de)\s*${L}${P}\s+(?:over|mais de|mais|acima de)\s*${L}${P}(\s|$)`, "i");
    const od = (x) => (x ? num(x) : null);
    const pares = [];
    for (let i = 0; i < S.length; i++) {
      const t = tituloSh(S[i]);
      if (!t || /quarto|tempo|parte|half|quarter|dupl|tripl|tentativ|faltas|lances livres|turnover|perdas/i.test(t.est)) continue;
      const prox = S.slice(i + 1, i + 9).join(" ");
      let m = prox.match(OU);
      if (m && m[1] === m[3]) { pares.push([t.est, t.jog, num(m[1]), od(m[2]), od(m[4])]); continue; }
      m = prox.match(UO);
      if (m && m[1] === m[3]) pares.push([t.est, t.jog, num(m[1]), od(m[4]), od(m[2])]);
    }
    return pares;
  }
  // nome do jogo na Shuffle: pelo endereço ".../73719694-orlando-magic-vs-philadelphia-76ers" → "Orlando Magic - Philadelphia 76ers"
  const jogoShuffle = () => {
    const m = location.pathname.split("/").map((x) => x.match(/^\d+-(.+)-vs-(.+)$/)).find(Boolean);
    const cap = (x) => x.replaceAll("-", " ").replace(/\b\w/g, (c) => c.toUpperCase());
    return m ? `${cap(m[1])} - ${cap(m[2])}` : "";
  };
  // Stake v1.28 (28/11/2026, pelos prints do usuário; stake.com/pt/sports/basketball/usa/nba/<id>-<times>/markets/player-props):
  // Mercados › aba "Aposta ao Jogador" › time › quadro do jogador "Deandre Ayton (C)" › uma linha por estatística:
  //   "Pontos (Atual: 0)" | "Últimos 5: 4 ▸ 0 ▸ 0 ▸ 0 ▸ 0" | "4.5" | "Acima" 1,89 | "Abaixo" 1,79
  // ("(Atual: N)" só ao vivo; lado fechado = "Acima" + "Suspenso" no lugar da odd — v1.29, Diagnóstico real de 28/11: a v1.28
  // esperava só "Suspenso" e perdia ~1/3 das linhas; sem o rótulo também vale: o 1º botão é o Acima, o 2º o Abaixo).
  // Lê a página como sequência de textos (aguenta o texto quebrado em pedaços e setas em texto ou em ícone); o jogador é o
  // último nome antes da linha (o quadro de cima), com a posição entre parênteses ou sem ela.
  function capturarStake() {
    const S = folhas(document.body || document.documentElement).filter((x) => !/^[▸›•·▾▴▼▲↑↓]+$/.test(x));
    const J = "\n" + S.join("\n") + "\n";
    const ODD = String.raw`(\d{1,3}[.,]\d{1,3})`;
    const ROW = new RegExp(String.raw`\n([^\n(\d][^\n(]{1,58}?)\s*(?:\n?\(\s*\n?(?:Atual|Current)\s*:?\s*\n?(\d+)\s*\n?\)\s*)?\n(?:(?:[ÚU]ltimos|Last)[^A-Za-zÀ-ÿ]*?\n)?(\d{1,3}(?:[.,]\d)?)\n(?:(?:Acima|Over|Mais)[^\dA-Za-zÀ-ÿ]{0,8}?${ODD}|(?:(?:Acima|Over|Mais)\s*)?(?:Suspenso|Suspended))\n(?:[^\d\n]{1,3}\n)?(?:(?:Abaixo|Under|Menos)[^\dA-Za-zÀ-ÿ]{0,8}?${ODD}|(?:(?:Abaixo|Under|Menos)\s*)?(?:Suspenso|Suspended))(?=\n)`, "g");
    const NAO_NOME = /pontos|rebotes|assist|tr[eê]s|roubos|tocos|duplo|triplo|acima|abaixo|suspenso|[uú]ltimos|atual|mercados|aposta|popular|quarters|half|combo|points|basquete|procurar|equipe|partida|mostrar|ver mais|carregar/i;
    // nome do quadro no trecho entre duas linhas de mercado: o último "Nome (POS)" (junta "(C)" quebrado do nome); se não
    // houver posição, o último texto com cara de nome (2+ palavras, sem número, sem palavra de mercado)
    const CAB = /(?:^|\n)([^\n()]{3,45}?)\s*\n?\s*\(\s*\n?\s*(?:PG|SG|SF|PF|C|G|F|G-F|F-G|F-C|C-F|GF|FC)\s*\n?\s*\)/g;
    const TIME = /^(washington|orlando|los angeles|new york|golden state|san antonio|oklahoma|new orleans|portland|utah|denver|phoenix|sacramento|memphis|minnesota|milwaukee|chicago|cleveland|detroit|indiana|toronto|boston|brooklyn|philadelphia|charlotte|atlanta|miami|houston|dallas|la)\b/i;
    const nomeNoTrecho = (t) => {
      const cab = [...t.matchAll(CAB)].map((m) => m[1].trim()).filter((x) => !/\d/.test(x) && !NAO_NOME.test(x)).pop();
      if (cab) return cab;
      const T = t.split("\n").map((x) => x.trim()).filter(Boolean);
      for (let i = T.length - 1; i >= 0; i--) if (/^[\p{L}][\p{L}\p{M}'’.\- ]{2,40}$/u.test(T[i]) && /\s/.test(T[i]) && !NAO_NOME.test(T[i]) && !TIME.test(T[i])) return T[i];
      return null;
    };
    const pares = [];
    let jog = null, fim = 0;
    for (const m of J.matchAll(ROW)) {
      const trecho = J.slice(fim, m.index);
      if (trecho.replace(/\s/g, "")) jog = nomeNoTrecho(trecho) || jog;
      fim = m.index + m[0].length;
      const est = m[1].replace(/\s+/g, " ").trim();
      if (!jog || /quarto|tempo|parte|metade|half|quarter|dupl|tripl|tentativ|faltas|lances livres|perdas|turnover|primeir|[1-4]º/i.test(est)) continue;
      // v2.0: suspensa dos dois lados também sai (O e U nulos) e o 6º campo é o "Atual" da casa (só ao vivo)
      const O = m[4] ? num(m[4]) : null, U = m[5] ? num(m[5]) : null;
      pares.push([/tr[eê]s convertid/i.test(est) ? "Cestas de três pontos" : est, jog, num(m[3]), O, U, m[2] ? +m[2] : null]);
    }
    return pares;
  }
  // nome do jogo na Stake: o endereço ".../1795903200000-washington-wizards-orlando-magic/markets/…" não separa os times →
  // "Washington Wizards Orlando Magic · 1795903200000" (a aba acha o jogo pelos jogadores)
  const jogoStake = () => {
    const m = location.pathname.split("/").filter(Boolean).map((x) => x.match(/^(\d{6,})-([a-z0-9-]+)$/i)).find(Boolean);
    return m ? `${m[2].replaceAll("-", " ").replace(/\b\w/g, (c) => c.toUpperCase())} · ${m[1]}` : "";
  };
  const JOGO = { stake: jogoStake, shuffle: jogoShuffle, overtime: jogoOvertime }[CASA];
  const LEITOR = { stake: capturarStake, shuffle: capturarShuffle, overtime: capturarOvertime }[CASA];
  function capturar() {
    const pares = LEITOR(); // antes do nome: na Overtime ele sai da leitura
    const nome = JOGO() || `${document.title || CASA} · evento ${(location.href.match(/event(?:Id=|\/)(\d+)/) || [, location.pathname.split("/").filter(Boolean).pop() || "?"])[1]}`;
    return { nome, pares };
  }
  // textos dos elementos com preço (o suficiente para ajustar o leitor); nada da conta (saldo, nome) e nada da caixa
  function diagnosticoAqui() {
    const els = todos(document.documentElement).filter((el) => !fora(el));
    const amostra = els.map(folhas).filter((f) => f.length >= 2 && f.length <= 14 && f.some((t) => PRECO.test(t)) && !f.some((t) => /R\$|B\$|saldo|balance/i.test(t))).slice(0, 400);
    return { url: location.origin + location.pathname, elementos: els.length, sombras: els.filter((el) => raiz(el)).length, capturado: LEITOR(), amostra: [...new Set(amostra.map((f) => JSON.stringify(f)))].map((x) => JSON.parse(x)) };
  }

  // ---------- leitura automática (cada casa com o seu liga/desliga) ----------
  const AUTO = gm, CH_AUTO = `auto_${CASA}`;
  let autoV = AUTO && !!GM_getValue(CH_AUTO, false);
  const ligada = () => autoV;
  const ESPACO_MS = 500, DORME_MS = 10 * 60e3, LEMBRA_MS = 10 * 60e3;
  const auto = (() => {
    if (!AUTO) return { muda() {}, agora() {} };
    const id = Math.random().toString(36).slice(2, 10);
    let seq = 0, obs = null, timer = null, ultLeitura = 0, espaco = ESPACO_MS, primMut = 0, ultMut = Date.now(), ultPing = 0, nome = "", ant = new Map(), saiu = new Map();
    // pausa pedida pela aba: "so" = lê só os jogos da lista; "menos" = lê todos menos os da lista
    let pz = null, parada = false;
    const pausada = () => !!pz && (pz.modo === "so") !== pz.l.includes(nome);
    // Overtime: o endereço não diz o jogo; o nome fica o mesmo enquanto os jogadores forem os mesmos (as apostas recentes da
    // página trocam o tempo todo) e some depois de 60 s sem linhas. As outras: pelo endereço
    let elenco = new Set(), ultLinhas = 0, href = "";
    function nomeOvertime(pares) {
      const J = new Set(pares.map((p) => p[1]));
      if (!J.size) return nome && Date.now() - ultLinhas < 60e3 ? nome : "";
      ultLinhas = Date.now();
      if (!nome || [...J].filter((x) => elenco.has(x)).length < J.size / 2) { elenco = J; return `${jogoOvertime() || `jogo ${id.slice(0, 4)}`} · Overtime`; }
      for (const x of J) elenco.add(x);
      return nome;
    }
    const nomeEndereco = () => { const x = JOGO(); return x && CASA === "shuffle" ? `${x} · Shuffle` : x; };
    const limpa = () => { ant = new Map(); saiu = new Map(); };
    const envia = (o) => GM_setValue("tp_msg", JSON.stringify({ a: id, s: ++seq, casa: CASA, nome, t: Date.now(), oc: document.hidden, um: ultMut, n: ant.size, pausada: parada, ...o }));
    const arr = (k, v) => [k, v.est, v.jog, v.L, v.O, v.U, v.at, v.mudou, v.pri ? 1 : 0];
    function leitura(cheio) {
      clearTimeout(timer); timer = null;
      const t0 = performance.now(), agora = Date.now(), tm = primMut || agora;
      ultLeitura = agora; primMut = 0;
      let pares = null, jogo;
      if (CASA !== "overtime") jogo = nomeEndereco();
      else if (nome && pausada() && href === location.href) jogo = nome; // pausada: nem para saber o nome
      else { pares = LEITOR(); jogo = nomeOvertime(pares); href = location.href; }
      if (jogo !== nome) { if (nome) envia({ tipo: "fim" }); nome = jogo; limpa(); cheio = true; }
      if (!nome) return;
      if (pausada()) { // não lê a página; só avisa uma vez (ou quando pedirem)
        const avisa = !parada || cheio;
        parada = true; limpa();
        if (avisa) envia({ tipo: "cheio", linhas: [] });
        return;
      }
      if (parada) { parada = false; limpa(); cheio = true; }
      const novo = new Map(), dif = [];
      for (const [est, jog, L, O, U, at] of pares || LEITOR()) {
        const k = `${est}|${jog}`;
        if (novo.has(k)) continue;
        // saiu da tela (aba, quadro fechado, lista rolada) e voltou igual: vale a hora da última mudança, não a da volta
        const a = ant.get(k), base = a || saiu.get(k)?.v;
        const igual = base && base.L === L && base.O === O && base.U === U;
        const v = { est, jog, L, O, U, at, mudou: igual ? base.mudou : agora, pri: igual ? base.pri : !base };
        novo.set(k, v);
        if (!a || !igual || a.at !== at) dif.push(arr(k, v));
      }
      const some = [...ant.keys()].filter((k) => !novo.has(k));
      for (const [k, s] of saiu) if (agora - s.t > LEMBRA_MS || novo.has(k)) saiu.delete(k);
      for (const k of some) saiu.set(k, { v: ant.get(k), t: agora });
      ant = novo;
      const ms = performance.now() - t0;
      espaco = Math.max(ESPACO_MS, 25 * ms); // a leitura nunca passa de ~4% do tempo da aba
      if (cheio) envia({ tipo: "cheio", linhas: [...ant].map(([k, v]) => arr(k, v)), tm, ms });
      else if (dif.length || some.length) envia({ tipo: "dif", linhas: dif, fora: some, tm, ms });
    }
    function mudouPagina() {
      ultMut = Date.now();
      if (!primMut) primMut = ultMut;
      if (ultMut - ultPing > DORME_MS) { primMut = 0; return; } // ninguém ouvindo: não lê
      const falta = espaco - (ultMut - ultLeitura);
      if (falta <= 0) leitura(false); // direto no aviso de mudança: aba em segundo plano desacelera os timers
      else if (!timer) timer = setTimeout(() => leitura(false), falta);
    }
    function liga() {
      if (obs || !document.body) return;
      obs = new MutationObserver(mudouPagina);
      obs.observe(document.body, { childList: true, characterData: true, subtree: true });
    }
    function desliga() {
      if (!obs) return;
      obs.disconnect(); obs = null; clearTimeout(timer); timer = null;
      if (nome) envia({ tipo: "fim" });
      nome = ""; limpa();
    }
    GM_addValueChangeListener("tp_ping", (_n, _v, novo) => {
      if (!obs) return;
      let p = {};
      try { p = JSON.parse(novo); } catch { /* ping estranho */ }
      if (Date.now() - ultPing > DORME_MS) limpa(); // estava dormindo: a hora das mudanças antigas não é conhecida
      ultPing = Date.now();
      pz = p.pausa && Array.isArray(p.pausa.l) ? { modo: p.pausa.modo === "so" ? "so" : "menos", l: p.pausa.l.map(String) } : null;
      const cheio = Array.isArray(p.quer) && (p.quer.includes("todos") || p.quer.includes(id));
      const s0 = seq;
      if (cheio || ultPing - ultLeitura > 2000 || (CASA !== "overtime" && nomeEndereco() !== nome) || pausada() !== parada) leitura(cheio);
      if (nome && seq === s0) envia({ tipo: "vivo" });
    });
    addEventListener("pagehide", () => { if (obs && nome) envia({ tipo: "fim" }); });
    return { muda: () => (ligada() ? liga() : desliga()), agora: () => { if (obs) leitura(true); } };
  })();

  // ---------- ações manuais (caixa e menu do Tampermonkey) ----------
  const resumo = () => {
    const jogos = Object.values(ler()), n = jogos.reduce((t, j) => t + Object.keys(j.pares || {}).length, 0);
    const velhos = jogos.filter((j) => Date.now() - j.em > 30 * 60e3).length;
    return `📊 Trader Poly · ${jogos.length} jogo(s), ${n} linhas capturadas${velhos ? ` (${velhos} jogo(s) com mais de 30 min)` : ""}`;
  };
  const COMO = CASA === "stake"
    ? "Abra o jogo › Mercados › aba \"Aposta ao Jogador\", deixe abertos os quadros dos jogadores (os dois times), role a lista até o fim e aperte D (ou \"Capturar esta tela\"). Depois, \"Abrir a comparação\"."
    : CASA === "shuffle"
    ? "Abra o jogo › aba de mercados de jogadores (PLAYER_MARKETS), role a lista até o fim e aperte D (ou \"Capturar esta tela\"); se ela carrega aos poucos, capture de novo (as capturas se somam). No fim, \"Abrir a comparação\"."
    : "Abra o jogo (ele aparece à direita com \"Time A - Time B\") e, em cada aba (Pontos, Ressaltos, Assistências, Triplos do jogador), role a lista e aperte D (ou \"Capturar esta tela\"). As capturas se somam; no fim, \"Abrir a comparação\".";
  const COMO_AUTO = " Leitura automática: liga na aba Casa × Painel ou no menu do Tampermonkey.";
  let mostrar = () => {}; // troca o texto da caixa (montada abaixo)
  const avisa = (t, peloMenu) => { mostrar(t); if (peloMenu) alert(`${resumo()}\n${t}`); };
  function acaoCapturar(peloMenu) {
    const j = capturar(), abertas = j.pares.filter((p) => p[3] != null || p[4] != null);
    if (!abertas.length) { avisa(`Não achei props abertas nesta tela. ${COMO} Se continuar, use "Diagnóstico" e mande o arquivo.`, peloMenu); return; }
    const c = ler(), g = (c[j.nome] ||= { nome: j.nome, em: 0, pares: {} }), agora = Date.now();
    // o que foi lido agora substitui o anterior: na Stake o quadro do jogador inteiro; nas outras, jogador × mercado
    const grupo = (p) => (CASA === "stake" ? p[1] : `${p[0]}|${p[1]}`);
    const lidos = new Set(j.pares.map(grupo));
    for (const [k, p] of Object.entries(g.pares)) if (lidos.has(grupo(p))) delete g.pares[k];
    for (const [titulo, jogador, L, O, U] of abertas) g.pares[`${titulo}|${jogador}|${L}`] = [titulo, jogador, L, O, U, agora];
    g.em = agora;
    const mercados = new Set(abertas.map((p) => p[0].replace(/\s*\(incluindo.*$/i, "")));
    avisa(grava(c) ? `Capturado em ${j.nome}: ${abertas.length} linhas em ${mercados.size} mercados${mercados.size <= 6 ? ` — ${[...mercados].join(", ")}` : ""}.\nContinue capturando; no fim, "Abrir a comparação".` : "Não consegui guardar neste navegador.", peloMenu);
  }
  async function acaoAbrir(peloMenu, destino) {
    // formato compacto que a aba lê: [mercado "título | jogador", linha, [[Mais], [Menos]], hora em que a linha foi lida]
    const eventos = Object.values(ler()).map((j) => ({ id: j.nome, nome: j.nome, inicio: null, em: j.em,
      mercados: Object.values(j.pares).map(([titulo, jogador, L, O, U, em]) => [jogador ? `${titulo} | ${jogador}` : titulo, L, [[`Mais de ${L}`, O, L], [`Menos de ${L}`, U, L]], em || j.em]) }));
    if (!eventos.length) { avisa(`Nada capturado ainda. ${COMO}`, peloMenu); return; }
    const aba = typeof GM_openInTab === "function" ? null : window.open("about:blank", "_blank"); // sem GM: a janela abre JÁ no clique
    const txt = JSON.stringify({ v: 2, casa: CASA, em: Math.min(...eventos.map((e) => e.em)), fonte: "tela", eventos, erros: 0 });
    const buf = new Uint8Array(await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const url = `${SITE}/${destino === "dk" ? "props.html?aba=campeon" : "padroes.html?aba=casa"}#campeon=${btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
    if (typeof GM_openInTab === "function") GM_openInTab(url, { active: true });
    else if (aba) aba.location.href = url; else location.href = url;
  }
  function acaoLimpar(peloMenu) { grava({}); avisa("Capturas apagadas.", peloMenu); }
  function acaoDiagnostico() {
    const dados = { casa: CASA, versao: VERSAO, automatica: ligada(), pagina: diagnosticoAqui() };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 1)], { type: "application/json" }));
    a.download = `${CASA}-diagnostico-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
    a.click();
  }

  // ---------- caixa (só no modo manual; com a leitura automática ligada ou escondida pelo menu, não existe na página) ----------
  let host = null, vigia = null, relogioCaixa = null;
  const querCaixa = () => !ligada() && !(gm && GM_getValue(`sem_caixa_${CASA}`, false));
  function desmontarCaixa() {
    vigia?.disconnect(); clearInterval(relogioCaixa); host?.remove();
    host = vigia = relogioCaixa = null; mostrar = () => {};
  }
  function montarCaixa() {
    if (host) return;
    host = document.createElement("trader-poly-caixa");
    host.id = "trader-poly-caixa";
    host.setAttribute("style", "all:initial !important;display:block !important;position:fixed !important;z-index:2147483647 !important;left:16px !important;bottom:16px !important;visibility:visible !important;opacity:1 !important;pointer-events:auto !important;transform:none !important;clip-path:none !important");
    const sombra = host.attachShadow ? host.attachShadow({ mode: "closed" }) : host;
    const caixa = document.createElement("div");
    caixa.style.cssText = "max-width:400px;padding:10px 12px;border-radius:8px;background:#10243e;color:#fff;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35)";
    const texto = document.createElement("div");
    texto.style.whiteSpace = "pre-line";
    caixa.appendChild(texto);
    sombra.appendChild(caixa);
    const botao = (rot, fn) => { const b = document.createElement("button"); b.textContent = rot; b.style.cssText = "margin:8px 6px 0 0;padding:6px 10px;border:0;border-radius:6px;background:#3d8bfd;color:#fff;font:600 12px system-ui,sans-serif;cursor:pointer"; b.addEventListener("click", () => fn(false)); caixa.appendChild(b); };
    mostrar = (t) => { texto.textContent = t ? `${resumo()}\n${t}` : resumo(); };
    botao("Capturar esta tela (D)", acaoCapturar);
    botao("Abrir a comparação", acaoAbrir);
    botao("Casas × DK", (m) => acaoAbrir(m, "dk"));
    botao("Limpar", acaoLimpar);
    botao("Diagnóstico", acaoDiagnostico);
    mostrar(COMO + (AUTO ? COMO_AUTO : ""));
    const prende = () => { if (host && !host.isConnected) document.documentElement.appendChild(host); };
    prende();
    vigia = new MutationObserver(prende);
    vigia.observe(document.documentElement, { childList: true });
    relogioCaixa = setInterval(prende, 1000);
  }
  const ajusta = () => { auto.muda(); if (querCaixa()) montarCaixa(); else desmontarCaixa(); };

  // tecla D: no automático, relê e manda tudo já; no manual, captura (sem caixa visível o resultado vem num aviso). Não vale
  // digitando num campo nem com Ctrl/Alt/⌘
  let ultimaTecla = 0;
  const visivel = () => { if (!host?.isConnected) return false; const r = host.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(host).visibility !== "hidden"; };
  addEventListener("keydown", (e) => {
    if (e.key?.toLowerCase() !== "d" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const alvo = e.composedPath?.()[0] || e.target;
    if (alvo && (alvo.isContentEditable || /^(input|textarea|select)$/i.test(alvo.tagName || ""))) return;
    e.preventDefault();
    if (Date.now() - ultimaTecla < 800) return;
    ultimaTecla = Date.now();
    if (ligada()) auto.agora(); else acaoCapturar(!visivel());
  }, true);

  if (typeof GM_registerMenuCommand === "function") {
    if (AUTO) GM_registerMenuCommand("Leitura automática nesta casa: ligar/desligar", () => { autoV = !autoV; GM_setValue(CH_AUTO, autoV); ajusta(); alert(`Leitura automática ${ligada() ? "LIGADA" : "desligada"}.`); });
    GM_registerMenuCommand("📊 Capturar esta tela (tecla D)", () => acaoCapturar(true));
    GM_registerMenuCommand("Abrir a comparação (Casa × Painel)", () => acaoAbrir(true));
    GM_registerMenuCommand("Casas × DK (pré-jogo)", () => acaoAbrir(true, "dk"));
    GM_registerMenuCommand("Limpar capturas", () => acaoLimpar(true));
    GM_registerMenuCommand("Diagnóstico", () => acaoDiagnostico());
    if (gm) GM_registerMenuCommand("Mostrar/esconder a caixa nesta casa", () => { GM_setValue(`sem_caixa_${CASA}`, !GM_getValue(`sem_caixa_${CASA}`, false)); ajusta(); });
  }
  if (AUTO) GM_addValueChangeListener(CH_AUTO, (_n, _velho, novo) => { autoV = !!novo; ajusta(); });
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ajusta, { once: true }); else ajusta();
})();
