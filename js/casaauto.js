// Leitura automática da Casa × Painel (03/12/2026, pedido do usuário): recebe do coletor (js/campeon.user.js, pela ponte
// do Tampermonkey nesta página) as linhas que mudaram na tela da casa. Nada passa por servidor e nada é guardado: fechou a
// aba da casa ou parou de responder, a linha perde o EV. Só guarda e entrega os dados; as contas continuam em casavivo.js.
const PING_MS = 5e3, ESQUECE_MS = 120e3;
export const SEM_SINAL_MS = 12e3, AUTO = ["stake", "shuffle", "overtime"];
const ST = { ola: null, abas: new Map(), mudou: new Set(), lat: [], pend: [], quer: new Set(), aoMudar: null, timer: null, ult: 0 };

const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const odd = (v) => (n(v) != null && v > 1 && v < 1000 ? v : null);
const txt = (v) => String(v ?? "").slice(0, 80);
// jogos que ele não quer ler agora (vale para todas as abas do Painel deste navegador; esquece depois de 8 h)
const CH_PAUSA = "traderpoly.casa.pausa";
function lerPausa() {
  try { const p = JSON.parse(localStorage.getItem(CH_PAUSA) || "null"); if (p && Array.isArray(p.l) && Date.now() - p.t < 8 * 3600e3) return { modo: p.modo === "so" ? "so" : "menos", l: p.l.map(String) }; } catch { /* sem armazenamento */ }
  return { modo: "menos", l: [] };
}
export const pausado = (nome) => { const p = lerPausa(); return (p.modo === "so") !== p.l.includes(nome); };
export const temPausa = () => { const p = lerPausa(); return p.modo === "so" || p.l.length > 0; };
function gravarPausa(p) {
  try { localStorage.setItem(CH_PAUSA, JSON.stringify({ ...p, t: Date.now() })); } catch { /* sem armazenamento */ }
  for (const t of ST.abas.values()) ST.mudou.add(t.nome);
  pingar();
  ST.ult = 0; avisar(); // o clique responde na hora
}
export function alternarPausa(nome) { const p = lerPausa(); gravarPausa({ modo: p.modo, l: p.l.includes(nome) ? p.l.filter((x) => x !== nome) : [...p.l, nome] }); }
export const lerSo = (nome) => gravarPausa({ modo: "so", l: [nome] });
export const lerTodos = () => gravarPausa({ modo: "menos", l: [] });
// [chave, estatística, jogador, L, O, U, atual, mudou, primeira leitura] → registro (só números e texto curto)
function registro(x) {
  if (!Array.isArray(x) || n(x[3]) == null) return null;
  return { est: txt(x[1]), jog: txt(x[2]), L: x[3], O: odd(x[4]), U: odd(x[5]), at: n(x[6]), mudou: n(x[7]) || Date.now(), pri: !!x[8], pulo: 0 };
}
function receber(m) {
  if (!m || typeof m.a !== "string" || !AUTO.includes(m.casa) || !ST.ola?.ligadas[m.casa]) return;
  const agora = Date.now();
  if (m.tipo === "fim") { const t = ST.abas.get(m.a); if (t) { ST.mudou.add(t.nome); ST.abas.delete(m.a); avisar(); } return; }
  let t = ST.abas.get(m.a);
  const antes = t?.nome === m.nome ? t.linhas : null;
  const buraco = !t || t.nome !== m.nome || (m.s !== t.s + 1 && m.tipo !== "cheio");
  if (m.tipo === "cheio") { if (t && t.nome !== m.nome) ST.mudou.add(t.nome); t = { a: m.a, linhas: new Map() }; ST.abas.set(m.a, t); }
  else if (buraco) { // perdeu uma mensagem: pede tudo de novo antes de usar
    ST.quer.add(m.a);
    if (t) t.vivo = 0;
    pingar();
    return;
  }
  // "sem sinal" que voltou também precisa redesenhar
  if (t.vivo && agora - t.vivo > SEM_SINAL_MS) ST.mudou.add(m.nome);
  Object.assign(t, { s: m.s, casa: m.casa, nome: txt(m.nome), oc: !!m.oc, um: n(m.um) || agora, vivo: agora, pausada: !!m.pausada, ms: n(m.ms) ?? t.ms });
  if (m.tipo === "vivo") { if (n(m.n) != null && m.n !== t.linhas.size) { ST.quer.add(m.a); pingar(); } avisar(); return; }
  for (const x of m.linhas || []) { const r = registro(x); if (!r) continue;
    const k = txt(x[0]), a = antes?.get(k);
    // quando a casa trocou a linha, ou reabriu a suspensa/sumida (sem o "Atual", é o único aviso de lance que a ESPN ainda não tem)
    r.pulo = a ? (a.L !== r.L || (!a.O && !a.U && (r.O || r.U)) ? agora : a.pulo) : r.pri ? 0 : r.mudou;
    t.linhas.set(k, r);
  }
  for (const k of m.fora || []) t.linhas.delete(txt(k));
  ST.mudou.add(t.nome);
  if (m.tipo === "dif" && n(m.tm)) ST.pend.push(m.tm); // medida: mudança na tela da casa → desenhado aqui
  avisar();
}
// no máximo um redesenho a cada 0,8 s
function avisar() {
  if (ST.timer || !ST.mudou.size) return;
  ST.timer = setTimeout(() => { ST.timer = null; ST.ult = Date.now(); if (ST.mudou.size) ST.aoMudar?.(); }, Math.max(50, 800 - (Date.now() - ST.ult)));
}
function pingar() {
  if (!ST.ola?.ligada) return;
  window.postMessage({ tp: "casa-auto-ping", quer: ST.quer.size ? [...ST.quer] : null, pausa: lerPausa() }, location.origin);
  ST.quer.clear();
}
// ativo() = aba Casa × Painel na frente (escondida não pede leitura nenhuma)
export function iniciarCasaAuto(aoMudar, ativo) {
  ST.aoMudar = aoMudar;
  addEventListener("message", (e) => {
    if (e.origin !== location.origin || e.data?.tp !== "casa-auto") return;
    if (e.data.tipo === "ola") {
      const antes = JSON.stringify(ST.ola?.ligadas), tinha = ST.ola?.ligadas || {};
      // coletor até 2.1: só a Stake
      const l = e.data.ligadas || { stake: !!e.data.ligada }, ligadas = Object.fromEntries(AUTO.map((c) => [c, !!l[c]]));
      ST.ola = { versao: txt(e.data.versao), ligadas, ligada: AUTO.some((c) => ligadas[c]) };
      for (const t of [...ST.abas.values()]) if (!ligadas[t.casa]) ST.abas.delete(t.a);
      if (AUTO.some((c) => ligadas[c] && !tinha[c])) { ST.quer.add("todos"); if (ativo()) pingar(); }
      if (antes !== JSON.stringify(ligadas)) { ST.mudou.add("*"); avisar(); }
    } else if (e.data.tipo === "msg") { try { receber(JSON.parse(e.data.msg)); } catch { /* mensagem estranha */ } }
  });
  addEventListener("storage", (e) => { if (e.key === CH_PAUSA) { for (const t of ST.abas.values()) ST.mudou.add(t.nome); avisar(); } });
  const oi = () => window.postMessage({ tp: "casa-auto-oi" }, location.origin);
  oi();
  setTimeout(oi, 2000); // a ponte pode entrar depois da página
  const passo = () => {
    if (!ativo()) return;
    const agora = Date.now();
    for (const t of ST.abas.values()) {
      if (agora - t.vivo > ESQUECE_MS) { ST.abas.delete(t.a); ST.mudou.add(t.nome); }
      else if (agora - t.vivo > SEM_SINAL_MS && !t.mudo) { t.mudo = true; ST.mudou.add(t.nome); }
      else if (agora - t.vivo <= SEM_SINAL_MS) t.mudo = false;
    }
    if (!ST.abas.size) ST.quer.add("todos");
    pingar();
    avisar();
  };
  setInterval(passo, PING_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) passo(); });
}
export const ligarCasaAuto = (casa, v) => window.postMessage({ tp: "casa-auto-liga", casa, v: !!v }, location.origin);
export const casaAutoInstalada = () => ST.ola;
// nomes dos jogos que mudaram desde a última vez
export function mudancas() { const m = new Set(ST.mudou); ST.mudou.clear(); return m; }
// chamado depois de desenhar: fecha a medida das mudanças que entraram neste desenho
export function desenhou() {
  const agora = Date.now();
  for (const tm of ST.pend) ST.lat.push((agora - tm) / 1000);
  ST.pend = [];
  if (ST.lat.length > 200) ST.lat.splice(0, ST.lat.length - 200);
}
export function medida() {
  if (!ST.lat.length) return null;
  const o = [...ST.lat].sort((a, b) => a - b), q = (p) => o[Math.min(o.length - 1, Math.floor(p * o.length))];
  return { ult: ST.lat[ST.lat.length - 1], med: q(0.5), p90: q(0.9), n: o.length, ms: Math.max(0, ...[...ST.abas.values()].map((t) => t.ms || 0)) };
}
export const abasAuto = () => [...ST.abas.values()];
// mesmo formato das coletas do coletor ({casa: {eventos}}); o mesmo jogo aberto em duas janelas junta, valendo a mudança mais nova
export function coletasAuto() {
  const jogos = new Map();
  for (const t of ST.abas.values()) {
    if (pausado(t.nome)) continue;
    // Overtime: o nome vem da página e pode falhar; cada janela é um jogo (a conta acha o jogo pelos jogadores)
    const ch = `${t.casa}|${t.nome}${t.casa === "overtime" ? `|${t.a}` : ""}`, j = jogos.get(ch) || jogos.set(ch, { t, l: new Map() }).get(ch);
    for (const [k, v] of t.linhas) {
      const x = { ...v, vivo: t.vivo, oc: t.oc, um: t.um }, a = j.l.get(k);
      const morta = (y) => Date.now() - y.vivo > SEM_SINAL_MS;
      if (!a || (morta(a) && !morta(x)) || (morta(a) === morta(x) && x.mudou > a.mudou)) j.l.set(k, x);
    }
  }
  const out = {};
  for (const { t, l } of jogos.values()) {
    const ev = { id: t.nome, nome: t.nome, em: t.vivo || Date.now(), auto: true, mercados: [...l.values()].map((x) => {
      const par = { L: x.L, O: x.O, U: x.U, x };
      return { nome: `${x.est} | ${x.jog}`, em: x.vivo, pares: x.O && x.U ? [par] : [], soMais: !x.O !== !x.U ? [par] : [], susp: !x.O && !x.U ? [par] : [], opcoes: [] };
    }) };
    (out[t.casa] ||= { em: t.vivo, eventos: [] }).eventos.push(ev);
  }
  return out;
}
