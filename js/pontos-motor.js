// Motor de pontos da partida no navegador (12/12/2026): porta de nba_pbp/motor_pontos/motor2.py, um estado por vez.
// Propaga a distribuição da margem (−60..+60) em passos de 30 s e, para cada margem, a média e a variância dos pontos que
// faltam no período, no tempo e no jogo. Cada mercado sai como mistura de normais pela margem. Sem sorteio.
// Mudou um lado, mudar o outro e rodar o teste de paridade (nba_pbp/motor_pontos/paridade_js.py).

const MM = 60, K = 2 * MM + 1, PMAX = 9, ND = 2 * PMAX - 1, DMU = 0.02, NMU = 400;
const MARG = [-16, -11, -7, -4, -1, 0, 1, 4, 7, 11, 16], AMARG = [0, 1, 4, 7, 11, 16], DECORR = [0, 360, 720, 1440, 2160];
const T_REST = [1440, 720, 360, 240, 120, 60, 30, 0];
const LIGAS = { nba: { n: 4, dur: 720, ot: 300 }, ncaab: { n: 2, dur: 1200, ot: 300 } };

export const iniPer = (liga, p) => { const L = LIGAS[liga]; return p <= L.n ? (p - 1) * L.dur : L.n * L.dur + (p - L.n - 1) * L.ot; };
export const durPer = (liga, p) => (p <= LIGAS[liga].n ? LIGAS[liga].dur : LIGAS[liga].ot);
export const perDe = (liga, t) => { let p = 1; while (t > iniPer(liga, p) + durPer(liga, p)) p++; return p; };

const faixa = (v, lim) => { let i = 0; for (let k = 0; k < lim.length; k++) if (v >= lim[k]) i = k; return i; };
const prende = (v, a, b) => Math.min(b, Math.max(a, v));

export function Phi(x) {
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + Math.sign(x) * y);
}

function tabelaPontos(d) {
  const a2 = (d - 1) / 2, a1 = 2 - d, fat = [1];
  for (let k = 1; k < PMAX; k++) fat[k] = fat[k - 1] * k;
  const T = new Float64Array(NMU * PMAX);
  for (let i = 0; i < NMU; i++) {
    const mu = i * DMU, p1 = [], p2 = [], o = new Array(PMAX).fill(0);
    for (let k = 0; k < PMAX; k++) {
      p1[k] = mu > 0 ? (Math.exp(-mu * a1) * (mu * a1) ** k) / fat[k] : k ? 0 : 1;
      p2[k] = mu > 0 ? (Math.exp(-mu * a2) * (mu * a2) ** k) / fat[k] : k ? 0 : 1;
    }
    let s = 0;
    for (let j = 0; 2 * j < PMAX; j++) for (let k = 0; k + 2 * j < PMAX; k++) o[k + 2 * j] += p2[j] * p1[k];
    for (const v of o) s += v;
    for (let k = 0; k < PMAX; k++) T[i * PMAX + k] = o[k] / s;
  }
  return T;
}

// distribuição dos pontos que FALTAM num mercado: mistura de normais
class Dist {
  constructor(partes, tau) {
    this.w = []; this.m = []; this.v = [];
    let tot = 0;
    for (const { w, a1, a2 } of partes) for (let i = 0; i < K; i++) if (w[i] > 1e-9) {
      const m = a1[i] / w[i];
      this.w.push(w[i]); this.m.push(m); this.v.push(Math.max(a2[i] / w[i] - m * m, 1e-4) + (tau * m) ** 2);
      tot += w[i];
    }
    for (let i = 0; i < this.w.length; i++) this.w[i] /= tot;
  }
  media() { let s = 0; for (let i = 0; i < this.w.length; i++) s += this.w[i] * this.m[i]; return s; }
  dp() { const mu = this.media(); let s = 0; for (let i = 0; i < this.w.length; i++) s += this.w[i] * (this.v[i] + this.m[i] ** 2); return Math.sqrt(Math.max(s - mu * mu, 0)); }
  pOver(L) { let s = 0; for (let i = 0; i < this.w.length; i++) s += this.w[i] * (1 - Phi((L - this.m[i]) / Math.sqrt(this.v[i]))); return s; }
  quantil(p) {
    const mu = this.media(), s = this.dp();
    let a = mu - 6 * s, b = mu + 6 * s;
    for (let i = 0; i < 40; i++) { const c = (a + b) / 2; if (1 - this.pOver(c) < p) a = c; else b = c; }
    return (a + b) / 2;
  }
}

export class Motor {
  constructor(param, liga = "nba") {
    this.liga = liga; this.p = param; this.r = param.ritmo; this.e = param.efic;
    const L = LIGAS[liga];
    this.n = L.n; this.dur = L.dur; this.reg = L.n * L.dur;
    const d = param.dispersao ?? 1.4, red = 1 + 2 * (param.memoria?.proprio ?? 0), d2 = param.disp2 || {};
    this.tab = {};
    for (const k of [...Array.from({ length: this.n }, (_, i) => String(i + 1)), "fim", "ot"]) this.tab[k] = tabelaPontos(prende(d * red * (d2[k] ?? 1), 1.02, 1.98));
    this.tau = Number(param.tau ?? 0);
    this.bch = param.bonus_chance || {}; this.tesp = param.titulares_esperados || null;
    const emp = param.empate || {};
    this.qEmp = [emp["0"] ?? 0, emp["1-3"] ?? 0, emp["1-3"] ?? 0, emp["1-3"] ?? 0];
    const ch = new Map(); this.g = new Uint8Array(K); this.G = [];
    for (let i = 0; i < K; i++) {
      const m = i - MM, c = [faixa(m, MARG), faixa(-m, MARG), faixa(Math.abs(m), AMARG)], k = c.join();
      if (!ch.has(k)) { ch.set(k, this.G.length); this.G.push(c); }
      this.g[i] = ch.get(k);
    }
  }

  // fator por time para o minuto 0 devolver os pontos pré de cada lado
  ancorar(pre) {
    let f = { c: 1, f: 1 };
    const z = { t: 0, pc: 0, pf: 0, poss_c: 0, poss_f: 0, bonus_c: 0, bonus_f: 0 };
    for (let i = 0; i < 2; i++) { const D = this.projetar(z, pre, f); f = { c: (f.c * pre.pre_c) / D.pts_c, f: (f.f * pre.pre_f) / D.pts_f }; }
    return f;
  }

  desvios(E) {
    const cen = this.p.centros;
    const usa = ["faltas|x", "ritmo_q|ini"].some((k) => k in this.r || k in this.e);
    if (!cen || !usa || E.fbloco_c == null) return [0, 0];
    const per = perDe(this.liga, E.t + 1e-6), tp = E.t - iniPer(this.liga, per);
    if (tp < 1) return [0, 0];
    const i = Math.floor(tp / 30), w = tp / 30 - i;
    const med = (tab) => { const a = tab[`${per}|${30 * i}`] ?? 0, b = tab[`${per}|${30 * (i + 1)}`]; return a + (b == null ? 0 : w * (b - a)); };
    return [E.fbloco_c + E.fbloco_f - med(cen.faltas), E.poss_c + E.poss_f - E.i0_poss_c - E.i0_poss_f - med(cen.posses)];
  }

  // E: {t, pc, pf, poss_c, poss_f, bonus_c, bonus_f, tit_c?, tit_f?, fbloco_*?, i0_poss_*?}; pre: {pre_c, pre_f, ritmo_pre, ppp_c, ppp_f, ppp_tm_*, fq1..fq4}
  projetar(E, pre, anc = null) {
    anc = anc || this.ancorar(pre);
    const { r: rr, e: ee, G, g, liga, reg, n } = this, nG = G.length, t0 = E.t;
    let p = new Float64Array(K);
    p[prende(E.pc - E.pf, -MM, MM) + MM] = 1;
    const hor = n === 4 ? ["per", "half", "jogo"] : ["half", "jogo"], A1 = {}, A2 = {}, D = {};
    for (const h of hor) { A1[h] = new Float64Array(K); A2[h] = new Float64Array(K); }
    const guarda = (k, w, a1, a2) => (D[k] ??= []).push({ w: w.slice(), a1: a1.slice(), a2: a2.slice() });
    const pts = { c: 0, f: 0 }, spt = { c: 0, f: 0 };
    let sp = 0, pOT = 0;
    const rit = pre.ritmo_pre, ppp = { c: pre.ppp_c, f: pre.ppp_f }, tm = {};
    for (const l of "cf") { const x = pre[`ppp_tm_${l}`]; tm[l] = x > 0 ? prende(Math.log(x / ppp[l]), -0.3, 0.3) : 0; }
    const [dfal, drq] = this.desvios(E), per0 = perDe(liga, t0 + 1e-6);
    const eta = (tab, pref, i, fr, lim) => (i === lim ? 0 : tab[`${pref}|r${fr}`] ?? 0);
    const tc = new Float64Array(PMAX), tf = new Float64Array(PMAX), KG = [0, 1, 2].map(() => new Float64Array(nG * ND));
    const nPas = Math.floor(reg / 30);
    let acabou = false;
    for (let k = Math.floor((t0 + 1e-9) / 30); k < nPas + 30 && !acabou; k++) {
      const tk = 30 * k, ot = tk >= reg, per = perDe(liga, tk + 1e-6), ini = iniPer(liga, per);
      if (tk === ini && tk > 0 && t0 < tk) {
        if (tk <= reg) {
          const pp = per - 1;
          if (A1.per) { guarda(`q${pp}`, p, A1.per, A2.per); A1.per.fill(0); A2.per.fill(0); }
          if (pp === n / 2) { guarda("h1", p, A1.half, A2.half); A1.half.fill(0); A2.half.fill(0); }
        }
      }
      if (tk === ini && ot) {
        if (tk === reg) pOT = p[MM];
        const so = p[MM], fim = p.slice(); fim[MM] = 0;
        for (const h of hor) {
          const a1 = A1[h].slice(), a2 = A2[h].slice();
          for (let i = 0; i < K; i++) if (!(fim[i] > 0)) a1[i] = a2[i] = 0;
          if (h !== "per") guarda(h === "half" ? "h2" : "jogo", fim, a1, a2);
          const x1 = A1[h][MM], x2 = A2[h][MM];
          A1[h].fill(0); A2[h].fill(0); A1[h][MM] = x1; A2[h][MM] = x2;
        }
        p.fill(0); p[MM] = so;
        if (so < 1e-6) { acabou = true; break; }
      }
      const t = Math.max(t0, tk), dt = tk + 30 - t, no1 = t0 >= tk - 1e-9;
      let fr = 0;
      for (let q = 1; q < T_REST.length; q++) if (Math.max(reg - tk, 0) <= (T_REST[q - 1] * reg) / 2880) fr = q;
      const resta = ini + durPer(liga, per) - tk, tp = tk - ini, mq = Math.floor(tp / 60);
      const fase = (tab) => {
        let b = ot ? 0 : tab[`tempo|r${fr}`] ?? 0;
        if (resta <= 30) b += tab["fim_periodo|30s"] ?? 0;
        if (tp < 30) b += (tab["inicio|30s"] ?? 0) + (tk < 30 ? tab["inicio|jogo"] ?? 0 : 0);
        else if (tp < 60) b += tab["inicio|60s"] ?? 0;
        return b + (per === 2 ? tab["periodo|2"] ?? 0 : 0) + (ot ? tab["periodo|ot"] ?? 0 : 0) + (tab[`relogio|${per}|${mq}`] ?? 0);
      };
      const noPer = per0 === per, terco = tp < durPer(liga, 1) / 3;
      // ritmo
      const obs = ((E.poss_c + E.poss_f + 2 * sp) / 2 / Math.max(t / 60, 1)) * 48, fd = faixa(tk, DECORR);
      const lr = t >= 120 ? prende(Math.log(Math.max(obs, 1) / rit), -0.5, 0.5) : 0;
      let er = rr.intercepto + (rr[`ritmo_vivo|decorr${fd}`] ?? 0) * lr + fase(rr);
      if (noPer) er += ((rr["faltas|x"] ?? 0) * dfal) / 3 + (terco ? ((rr["ritmo_q|ini"] ?? 0) * drq) / 5 : 0);
      const bc = this.bch[`${Math.min(per, n + 1)}|${mq}`] ?? 0;
      const pb = noPer && (E.bonus_c > 0 || E.bonus_f > 0) ? 1 : no1 ? bc : Math.min(1, 2 * bc);
      er += Math.log1p(pb * (Math.exp(rr["bonus|algum"] ?? 0) - 1));
      const mn = Math.floor(tk / 60), MU = { c: new Float64Array(nG), f: new Float64Array(nG) }, ph = new Float64Array(nG);
      const ve = {};
      for (const l of "cf") {
        const o = l === "c" ? "f" : "c", px = E[`poss_${l}`] + sp, pt = (l === "c" ? E.pc : E.pf) + spt[l];
        const le = px >= 10 ? prende(Math.log(Math.max(pt / Math.max(px, 1), 0.3) / ppp[l]), -0.5, 0.5) : 0, bo = E[`bonus_${o}`];
        let x = ee.intercepto + (ee[`efic_vivo|decorr${fd}`] ?? 0) * le + fase(ee) + (l === "c" ? ee["casa|mandante"] ?? 0 : 0);
        if (noPer) x += ((ee["faltas|x"] ?? 0) * dfal) / 3 + (terco ? ((ee["ritmo_q|ini"] ?? 0) * drq) / 5 : 0);
        x += Math.log1p((noPer && bo > 0 ? 1 : bc) * (Math.exp(ee["bonus|adv"] ?? 0) - 1)) + (ee["times|ppp_pre"] ?? 0) * tm[l];
        if (liga === "ncaab" && noPer && bo >= 2) x += ee["bonus|adv_duplo"] ?? 0;
        ve[l] = x;
      }
      for (let q = 0; q < nG; q++) {
        const [gc, gf, ga] = G[q];
        const te = this.tesp ? this.tesp[`${mn}|${ga}`] ?? this.tesp[`${Math.min(mn, reg / 60 - 1)}|${ga}`] ?? 2.5 : 5;
        const Tc = no1 && E.tit_c != null ? E.tit_c : te, Tf = no1 && E.tit_f != null ? E.tit_f : te;
        let et = er + (rr["quadra|titulares_total"] ?? 0) * (Tc + Tf - 10);
        if (!ot) et += eta(rr, `placar_tempo|am${ga}`, ga, fr, 0);
        ph[q] = ((rit * 2) / 48) * (dt / 60) * Math.exp(et);
        for (const l of "cf") {
          const eu = l === "c" ? Tc : Tf, ad = l === "c" ? Tf : Tc, gi = l === "c" ? gc : gf;
          let x = ve[l] + (ee["quadra|titulares_proprios"] ?? 0) * (eu - 5) + (ee["quadra|titulares_adv"] ?? 0) * (ad - 5);
          if (!ot) x += eta(ee, `placar_tempo|m${MARG[gi]}`, gi, fr, 5);
          MU[l][q] = (ph[q] / 2) * ppp[l] * Math.exp(x) * anc[l] * (per <= 4 ? pre[`fq${per}`] ?? 1 : 1);
        }
      }
      // pontos de cada time no passo → núcleo por diferença de placar (massa, soma, soma²)
      const tb = this.tab[ot ? "ot" : reg - tk <= 240 ? "fim" : String(per)];
      for (const x of KG) x.fill(0);
      for (let q = 0; q < nG; q++) {
        for (const [l, v] of [["c", tc], ["f", tf]]) {
          const u = Math.min(MU[l][q] / DMU, NMU - 2), i = Math.floor(u), w = u - i;
          for (let a = 0; a < PMAX; a++) v[a] = tb[i * PMAX + a] * (1 - w) + tb[(i + 1) * PMAX + a] * w;
        }
        for (let a = 0; a < PMAX; a++) for (let b = 0; b < PMAX; b++) {
          const j = q * ND + a - b + PMAX - 1, w = tc[a] * tf[b], s = a + b;
          KG[0][j] += w; KG[1][j] += w * s; KG[2][j] += w * s * s;
        }
      }
      const ult = tk + 30 === reg && this.qEmp.some((v) => v > 0);
      const pn = new Float64Array(K), N1 = {}, N2 = {};
      for (const h of hor) { N1[h] = new Float64Array(K); N2[h] = new Float64Array(K); }
      for (let i = 0; i < K; i++) {
        const w = p[i];
        if (w <= 0) continue;
        const q = g[i], am = Math.abs(i - MM), qe = ult && am <= 3 ? this.qEmp[am] : 0;
        for (let d = 0; d < ND; d++) {
          let k0 = KG[0][q * ND + d], k1 = KG[1][q * ND + d], k2 = KG[2][q * ND + d];
          if (qe) { // joga pelo empate no último passo do regulamentar
            k0 *= 1 - qe; k1 *= 1 - qe; k2 *= 1 - qe;
            if (d - (PMAX - 1) === MM - i) { k0 += qe; k1 += qe * am; k2 += qe * am * am; }
          }
          if (!k0) continue;
          const j = prende(i + d - (PMAX - 1), 0, K - 1);
          pn[j] += w * k0;
          for (const h of hor) { N1[h][j] += A1[h][i] * k0 + w * k1; N2[h][j] += A2[h][i] * k0 + 2 * A1[h][i] * k1 + w * k2; }
        }
      }
      let sw = 0, sph = 0;
      const se = { c: 0, f: 0 };
      for (let i = 0; i < K; i++) { const q = g[i]; sw += p[i]; sph += p[i] * ph[q]; se.c += p[i] * MU.c[q]; se.f += p[i] * MU.f[q]; }
      for (const l of "cf") { pts[l] += se[l]; if (!ot) spt[l] += se[l] / Math.max(sw, 1e-9); }
      if (!ot) sp += sph / 2;
      p = pn;
      for (const h of hor) { A1[h] = N1[h]; A2[h] = N2[h]; }
    }
    guarda("h2", p, A1.half, A2.half);
    guarda("jogo", p, A1.jogo, A2.jogo);
    const out = { pts_c: E.pc + pts.c, pts_f: E.pf + pts.f, p_ot: pOT };
    for (const [k, v] of Object.entries(D)) out[k] = new Dist(v, this.tau);
    return out;
  }
}
