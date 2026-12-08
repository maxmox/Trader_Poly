// Lance a lance do PropLine por cima da ESPN (07/12/2026, pedido do usuário depois do teste de atraso em MIA @ IND:
// PropLine /plays viu o lance em 21 s (mediana) × ESPN 36 s; placar novo 18 s antes; on_court em 301/301 lances).
// A ESPN continua a base (box, ids, cabeçalho, linescores). Os lances do PropLine MAIS NOVOS que o último da ESPN entram no
// fim de s.plays no formato da ESPN (participants com o id ESPN, casados pelo nome) e somam no box; status e placar andam
// junto. Só com o jogo em andamento; sem Worker/acesso/jogo casado, devolve o resumo da ESPN como veio.
import { nomeChave } from "./core.js";
import { contarAte } from "./jogada.js";
import { NOMES, mercadoVivo } from "./mercado.js";

const TTL = 4e3; // o Worker guarda 5 s por jogo; abaixo disso cada aba repetiria a mesma resposta
const MEM = new Map(); // ev → {em, d, pedindo}
const FOLGA_MS = 1500; // a ESPN grava o wallclock no segundo (sem ms): lance do PropLine até 1,5 s depois pode já estar lá

async function buscar(relay, ev) {
  const m = MEM.get(ev);
  if (m?.d && Date.now() - m.em < TTL) return m.d;
  if (m?.pedindo) return m.pedindo;
  const pedindo = (async () => {
    const ac = globalThis.TP_ACESSO ? await globalThis.TP_ACESSO.pronto : null;
    const r = await fetch(`${relay}/pl/plays?ev=${encodeURIComponent(ev)}${ac?.token ? `&acesso=${ac.token}` : ""}`, { cache: "no-store" });
    const d = await r.json();
    if (d.erro) throw new Error(d.erro);
    MEM.set(ev, { em: Date.now(), d });
    return d;
  })();
  MEM.set(ev, { ...(m || {}), pedindo });
  try { return await pedindo; } catch { MEM.set(ev, { ...(m || {}), pedindo: null }); return m?.d || null; }
}

// jogador do PropLine ("nba:123") → id ESPN, pelo nome no box (sem acento/sufixo; senão sobrenome + inicial, único no time)
function mapaIds(s, players) {
  const porTime = {};
  for (const t of s?.boxscore?.players || []) {
    const lado = t.team?.id === s.header?.competitions?.[0]?.competitors?.find((c) => c.homeAway === "home")?.id ? "home" : "away";
    for (const a of t.statistics?.[0]?.athletes || []) (porTime[lado] ??= []).push({ id: String(a.athlete.id), k: nomeChave(a.athlete.displayName) });
  }
  const out = {};
  for (const [pid, p] of Object.entries(players || {})) {
    const L = porTime[p.lado] || [], k = nomeChave(p.nome);
    let x = L.find((a) => a.k === k);
    if (!x) {
      const parte = String(p.nome).split(" "), sob = nomeChave(parte.slice(1).join(" ")), ini = nomeChave(parte[0])[0];
      const c = L.filter((a) => sob.length >= 3 && a.k.endsWith(sob) && a.k[0] === ini);
      if (c.length === 1) x = c[0];
    }
    if (x) out[pid] = x.id;
  }
  return out;
}

// lance compacto do Worker [ordem, wall ms, período, relógio, tipo, sub, descr, lado, jogador, casa, fora, resultado, pontos, extra{a,b,s}]
// → formato da ESPN que jogada.js / mercado.js / painel.js leem
export function converter(lances, ids) {
  const out = [];
  const P = (pid) => (pid && ids[pid] ? { athlete: { id: ids[pid] } } : null);
  const base = (x) => ({ id: `pl${x[0]}`, period: { number: x[2] }, clock: { displayValue: x[3] }, homeScore: x[9], awayScore: x[10],
    wallclock: new Date(x[1]).toISOString().replace(/\.\d+Z$/, "Z"), pl: true });
  for (let i = 0; i < lances.length; i++) {
    const x = lances[i], [, , , , tipo, sub, , , pid, , , res, pts, e = {}] = x;
    if (tipo === "2pt" || tipo === "3pt") {
      const ok = res === "made", ast = ok && e.a ? P(e.a) : null, blk = !ok && e.b ? P(e.b) : null;
      const quem = P(pid);
      if (!quem) continue;
      out.push({ ...base(x), type: { text: sub || "Shot" }, shootingPlay: true, scoringPlay: ok, scoreValue: ok ? pts : 0,
        pointsAttempted: tipo === "3pt" ? 3 : 2, participants: [quem, ast || blk].filter(Boolean),
        text: `${ok ? "makes" : "misses"} ${tipo}${ast ? " (assists)" : ""}${blk ? " blocks " : ""}` });
    } else if (tipo === "freethrow") {
      const quem = P(pid);
      if (quem) out.push({ ...base(x), type: { text: `Free Throw - ${sub || ""}` }, shootingPlay: true, scoringPlay: res === "made", scoreValue: res === "made" ? 1 : 0,
        pointsAttempted: 1, participants: [quem], text: `${res === "made" ? "makes" : "misses"} free throw` });
    } else if (tipo === "rebound") {
      const quem = P(pid);
      out.push({ ...base(x), type: { text: sub === "offensive" ? "Offensive Rebound" : "Defensive Rebound" }, participants: quem ? [quem] : [], text: "rebound" });
    } else if (tipo === "turnover") {
      const quem = P(pid), rob = e.s ? P(e.s) : null;
      if (quem) out.push({ ...base(x), type: { text: `${sub || "Lost Ball"} Turnover` }, participants: [quem, rob].filter(Boolean), text: rob ? "turnover (steals)" : "turnover" });
    } else if (tipo === "foul") {
      const quem = P(pid), t = sub === "technical" ? "Technical Foul" : sub === "offensive" ? "Offensive Foul" : `${sub || "Personal"} Foul`;
      if (quem) out.push({ ...base(x), type: { text: t }, participants: [quem], text: "foul" });
    } else if (tipo === "substitution") {
      // o PropLine manda "out" e "in" separados (mesma hora, mesmo time); a ESPN, uma troca "entra por": [entra, sai]
      if (sub !== "in") continue;
      const sai = lances.find((y) => y !== x && y[4] === "substitution" && y[5] === "out" && y[7] === x[7] && y[1] === x[1]
        && !out.some((o) => o._sai === y[0]));
      const a = P(pid), b = sai ? P(sai[8]) : null;
      if (a) out.push({ ...base(x), type: { text: "Substitution" }, participants: [a, b].filter(Boolean), text: "enters the game", _sai: sai?.[0] });
    } else if (tipo === "period" && sub === "end") {
      out.push({ ...base(x), type: { text: "End Period" }, participants: [], text: `End of period ${x[2]}` });
    }
  }
  return out;
}

// quem está em quadra (último lance do PropLine) e quem começou cada período, em ids da ESPN, PENDURADOS no próprio array de
// lances (jogada.js lê plays.quadraPL / plays.inicioPL; um recorte com slice não leva junto, então replay não vê o futuro)
function marcarQuadra(plays, d, ids) {
  if (!plays) return;
  const conv = (oc) => (oc ? [...(oc.home || []), ...(oc.away || [])].map((pid) => ids[pid]).filter(Boolean) : null);
  const q = conv(d.quadra);
  if (q?.length === 10) plays.quadraPL = new Set(q);
  const ini = {};
  for (const [p, oc] of Object.entries(d.inicio || {})) { const v = conv(oc); if (v?.length === 10) ini[p] = new Set(v); }
  if (Object.keys(ini).length) plays.inicioPL = ini;
}

// soma no box (labels da ESPN, "certas-tentadas") o que os lances extras fizeram
function somarBox(s, extra) {
  const d = contarAte(extra, 99);
  const mexer = { PTS: "pts", REB: "reb", AST: "ast", PF: "pf", TO: "tov", STL: "stl", BLK: "blk" };
  const par = { FG: ["fgm", "fga"], "3PT": ["tpm", "tpa"], FT: ["ftm", "fta"] };
  for (const t of s?.boxscore?.players || []) {
    const st = t.statistics?.[0];
    if (!st?.labels) continue;
    for (const a of st.athletes || []) {
      const v = d[String(a.athlete.id)];
      if (!v || !a.stats?.length) continue;
      for (const [lab, k] of Object.entries(mexer)) {
        const i = st.labels.indexOf(lab);
        if (i >= 0 && v[k]) a.stats[i] = String((Number(a.stats[i]) || 0) + v[k]);
      }
      for (const [lab, [km, ka]] of Object.entries(par)) {
        const i = st.labels.indexOf(lab);
        if (i < 0 || !(v[km] || v[ka])) continue;
        const [m, at] = String(a.stats[i] || "0-0").split("-").map((n) => Number(n) || 0);
        a.stats[i] = `${m + (v[km] || 0)}-${at + (v[ka] || 0)}`;
      }
    }
  }
}

// junta no resumo (s) da ESPN os lances novos do PropLine; marca s.pl = {extra, ate, erro}
export async function fundirPropLine(s, relay) {
  const comp = s?.header?.competitions?.[0];
  if (!relay || comp?.status?.type?.state !== "in") return s;
  try {
    const casa = comp.competitors.find((c) => c.homeAway === "home"), fora = comp.competitors.find((c) => c.homeAway === "away");
    const m = await mercadoVivo();
    const ev = m?.jogos?.find((x) => x.casa === NOMES[casa.team.abbreviation] && x.fora === NOMES[fora.team.abbreviation])?.id;
    if (!ev) return s;
    const d = await buscar(relay, ev);
    if (!d?.lances?.length) return s;
    const ultEspn = Math.max(0, ...(s.plays || []).map((p) => Date.parse(p.wallclock || "") || 0));
    if (!ultEspn && s.plays?.length) return s; // ESPN sem hora nos lances: não dá para saber o que já está lá (somaria em dobro)
    const novos = d.lances.filter((x) => x[1] > ultEspn + FOLGA_MS);
    const ids = mapaIds(s, d.jog);
    const extra = converter(novos, ids);
    s.pl = { extra: extra.length, ate: d.lances[d.lances.length - 1][1], em: d.em };
    if (!extra.length) { marcarQuadra(s.plays, d, ids); return s; }
    // box da ESPN já à frente do lance a lance dela (pontos do box > placar do último lance): não soma, senão contaria em dobro
    const ultE = (s.plays || []).at(-1);
    const ptsBox = (s.boxscore?.players || []).reduce((t, x) => { const st = x.statistics?.[0], i = st?.labels?.indexOf("PTS") ?? -1;
      return t + (i < 0 ? 0 : (st.athletes || []).reduce((u, a) => u + (Number(a.stats?.[i]) || 0), 0)); }, 0);
    const boxAFrente = ultE && ptsBox > (Number(ultE.homeScore) || 0) + (Number(ultE.awayScore) || 0);
    s.plays = [...(s.plays || []), ...extra];
    marcarQuadra(s.plays, d, ids);
    if (!boxAFrente) somarBox(s, extra);
    s.pl.box = !boxAFrente;
    // status, relógio e placar do último lance do PropLine (o consertarResumo da ESPN roda antes e não sabe destes)
    const ult = novos[novos.length - 1], st = comp.status;
    const fimP = ult[4] === "period" && ult[5] === "end";
    const q = ult[2] > 4 ? `OT${ult[2] > 5 ? ult[2] - 4 : ""}` : ["1st", "2nd", "3rd", "4th"][ult[2] - 1];
    const rel = String(ult[3]).replace(/\.\d+$/, "");
    if (ult[2] >= (Number(st.period) || 0)) {
      st.period = ult[2];
      st.displayClock = fimP ? "0:00" : rel;
      st.type = { ...st.type, name: fimP ? "STATUS_END_PERIOD" : "STATUS_IN_PROGRESS", shortDetail: fimP ? `End of ${q}` : `${rel} - ${q}`, detail: fimP ? `End of ${q}` : `${rel} - ${q}` };
    }
    if (ult[9] + ult[10] >= (Number(casa.score) || 0) + (Number(fora.score) || 0)) {
      casa.score = String(ult[9]); fora.score = String(ult[10]);
    }
  } catch (e) { s.pl = { erro: String(e.message || e) }; }
  return s;
}
