// Linhas da Stake na página Pontos da partida (12/12/2026, pedido do usuário): recebe do coletor js/pontos.user.js, pela ponte do
// Tampermonkey nesta página, o total do jogo, dos tempos e dos quartos que estão na tela da casa. Nada passa por servidor.
const PING_MS = 5e3;
export const VIVO_MS = 12e3;
const APELIDO = { ATL: "hawks", BOS: "celtics", BKN: "nets", CHA: "hornets", CHI: "bulls", CLE: "cavaliers", DAL: "mavericks", DEN: "nuggets", DET: "pistons", GS: "warriors", HOU: "rockets", IND: "pacers", LAC: "clippers", LAL: "lakers", MEM: "grizzlies", MIA: "heat", MIL: "bucks", MIN: "timberwolves", NO: "pelicans", NY: "knicks", OKC: "thunder", ORL: "magic", PHI: "76ers", PHX: "suns", POR: "blazers", SAC: "kings", SA: "spurs", TOR: "raptors", UTAH: "jazz", WSH: "wizards" };
const MKS = ["q1", "q2", "q3", "q4", "h1", "h2", "jogo"];
const C = { ola: null, abas: new Map(), aoMudar: null };

const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null), odd = (v) => (n(v) != null && v > 1 && v < 100 ? v : null);
const tem = (txt, sigla) => new RegExp(`(^|[ -])${APELIDO[sigla] || "\\0"}($|[ -])`, "i").test(txt);
// o jogo do painel que corresponde aos nomes (lista) ou ao endereço (página do jogo) da casa
export function acharJogo(x, jogos) {
  const t = (Array.isArray(x.times) ? x.times.join(" ") : String(x.slug || "")).slice(0, 120);
  return jogos.find((g) => tem(t, g.casa) && tem(t, g.fora)) || null;
}
const pontosDe = (pl, sigla) => { const k = Object.keys(pl || {}).find((y) => tem(y, sigla)); return k ? n(pl[k]) : null; };

export function receber(m) {
  if (!m || typeof m.a !== "string" || m.casa !== "stake") return;
  if (m.fim) C.abas.delete(m.a);
  else C.abas.set(m.a, { vivo: Date.now(), oc: !!m.oc, lista: !!m.lista, jogos: Array.isArray(m.jogos) ? m.jogos.slice(0, 60) : [], naoLi: (m.naoLi || []).map((x) => String(x).slice(0, 70)).slice(0, 12) });
  C.aoMudar?.();
}

// {mk: {L, O, U, mudou, pri, susp}, pl: [casa, fora] | null, lista} do jogo g, só das abas vivas; a página do jogo vale mais que a lista
export function daCasa(g, agora = Date.now()) {
  const out = { mk: {}, pl: null, n: 0 };
  for (const t of [...C.abas.values()].sort((a, b) => (a.lista ? 1 : 0) - (b.lista ? 1 : 0) || b.vivo - a.vivo)) {
    if (agora - t.vivo > VIVO_MS) continue;
    for (const x of t.jogos) {
      if (!x || acharJogo(x, [g]) !== g) continue;
      for (const mk of MKS) {
        const v = x.mk?.[mk];
        if (!v || n(v.L) == null || out.mk[mk]) continue;
        out.mk[mk] = { L: v.L, O: odd(v.O), U: odd(v.U), susp: !odd(v.O) || !odd(v.U), mudou: n(v.mudou) || agora, pri: !!v.pri };
        out.n++;
      }
      const a = pontosDe(x.pl, g.casa), b = pontosDe(x.pl, g.fora);
      if (!out.pl && a != null && b != null) out.pl = [a, b];
    }
  }
  return out;
}

export const estadoCasa = (agora = Date.now()) => {
  const v = [...C.abas.values()].filter((t) => agora - t.vivo <= VIVO_MS);
  return { instalado: !!C.ola, ligada: !!C.ola?.ligada, versao: C.ola?.versao, abas: v.length, jogos: v.flatMap((t) => t.jogos.filter((x) => x && Object.keys(x.mk || {}).length)), naoLi: [...new Set(v.flatMap((t) => t.naoLi))] };
};
export const ligarCasa = (v) => window.postMessage({ tp: "pontos-liga", v: !!v }, location.origin);

export function iniciarCasa(aoMudar) {
  C.aoMudar = aoMudar;
  const ping = () => { if (C.ola?.ligada && !document.hidden) window.postMessage({ tp: "pontos-ping" }, location.origin); };
  addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.data?.tp !== "pontos-casa") return;
    if (e.data.tipo === "ola") { C.ola = { versao: String(e.data.versao || "").slice(0, 8), ligada: !!e.data.ligada }; if (!C.ola.ligada) C.abas.clear(); ping(); aoMudar(); }
    else if (e.data.tipo === "msg") { try { receber(JSON.parse(e.data.msg)); } catch { /* mensagem estranha */ } }
  });
  const oi = () => window.postMessage({ tp: "pontos-oi" }, location.origin);
  oi();
  setTimeout(oi, 2000); // a ponte pode entrar depois da página
  setInterval(() => { ping(); aoMudar(); }, PING_MS);
  document.addEventListener("visibilitychange", ping);
}
