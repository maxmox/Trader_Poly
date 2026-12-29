// USAGE NA LINHA JUSTA (28/12/2026, nba_pbp/usage/): a parte de cada um na bola com quem ainda vai jogar.
// A linha pré já supõe a rotação esperada; aqui entra só a DIFERENÇA: ln(parte com os minutos que FALTAM ÷ parte com os minutos
// que a linha supunha), no jogo normal (companhia) e no fim apertado (clutch, com quem costuma fechar). Uma conta só, igual para o
// time todo: substitui os blocos `estrelas` e `clutch` em pontos, assistências e cestas de 3 (rebotes seguem com `estrelas`).
// Espelho em Python: nba_pbp/usage/justa_viva.py (paridade 100%).
// Por jogador, na análise do dia: j.uso = [peso de finalização, peso de assistência, multiplicador do clutch, parte dos fins apertados que ele fecha]
const cdf = (z) => {
  z = Math.min(6, Math.max(-6, z));
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const y = (Math.exp((-z * z) / 2) / 2.5066282746) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - y : y;
};
/** chance de o jogo estar em até 6 pontos a 3:00 do fim (nba_pbp/usage/leitura.py p_clutch) */
export function chanceClutch(mg, t, h) {
  const r = Math.max(2700 - t, 30) / 2880, m = mg * (1 - 0.3 * r) - 1.2 * (h ?? 0) * r, d = 16 * Math.sqrt(r);
  return cdf((6.5 - m) / d) - cdf((-6.5 - m) / d);
}
/** partes na bola com os minutos `r`: normal (finalização, assistência), no clutch e quanto do que falta cai no clutch */
export function partes(U, time, r0, t, mg, h) {
  const resto = (2880 - t) / 60, s0 = r0.reduce((a, b) => a + b, 0), k = Math.min(1, (5 * resto) / Math.max(s0, 1e-6));
  const r = r0.map((x) => x * k), S = r.reduce((a, b) => a + b, 0), rb = Math.max(5 * resto - S, 0); // rb = minutos de quem não está na lista
  const parte = (i, w) => {
    const tot = r.reduce((a, x, n) => a + x * w[n], 0) + rb * w[time.length], co = (tot - r[i] * w[i]) / Math.max(S + rb - r[i], 1e-6);
    return w[i] / (w[i] + 4 * co);
  };
  const wf = [...time.map((p) => p.w[0]), U.banco[0]], wa = [...time.map((p) => p.w[1]), U.banco[1]];
  const f = time.map((p, i) => p.w[3] * (r[i] >= 0.3 * resto ? 1 : 0)), wc = time.map((p) => p.w[0] ** U.be * p.w[2]);
  const sf = f.reduce((a, b) => a + b, 0), swf = f.reduce((a, x, i) => a + x * wc[i], 0), pc = chanceClutch(mg, t, h);
  return time.map((p, i) => {
    const s = sf - f[i], co = s > 0.5 ? (swf - wc[i] * f[i]) / s : 0.85, cl = wc[i] / (wc[i] + 4 * co);
    const fin = parte(i, wf), fi = pc * Math.min(1, (f[i] * Math.min(5, resto)) / Math.max(r[i], 0.5));
    return { fin, ast: parte(i, wa), cl, fi, mis: 1 - fi + (fi * cl) / fin };
  });
}
/** quanto a usage muda a produção por minuto do que falta. time = [{aid, w, me (minutos que a linha supunha), r (minutos que faltam)}] */
export function fatoresUso(U, time, t, mg, h) {
  const a = partes(U, time, time.map((p) => p.me), 0, 0, h), b = partes(U, time, time.map((p) => p.r), t, mg, h), q = Math.min(3, Math.floor(t / 720));
  return Object.fromEntries(time.map((p, i) => {
    const xf = Math.log(b[i].fin / a[i].fin), xa = Math.log(b[i].ast / a[i].ast), xc = Math.log(b[i].mis / a[i].mis), f = {};
    for (const k of ["pts", "ast", "tpm"]) {
      const c = U.b[k];
      f[k] = U.nivel[k][q] * Math.exp(c[0] * (k === "ast" ? xa : xf) + (q === 3 ? c[1] : c[2]) * xc);
    }
    return [p.aid, { ...f, sempre: a[i].fin, hoje: b[i].fin, clutch: b[i].cl, fecha: p.w[3], pc: chanceClutch(mg, t, h) }];
  }));
}
/** o time tem usage na análise do dia? (senão a justa segue com as tabelas antigas) */
export const temUso = (tab, g, time) => !!tab?.uso && g.jogadores.filter((j) => j.time === time && j.uso).length >= 5;
/** 2ª passada: com os minutos que faltam de todos, corrige o que falta de cada um. itens = [{j, b, x, mg}] saídos de `estimar` */
export function aplicarUso(tab, g, itens, rel, minEspDe, hDe) {
  if (!tab?.uso || !(rel.p >= 1 && rel.p <= 4) || rel.fim) return null;
  const U = tab.uso, tudo = {};
  for (const time of new Set(g.jogadores.map((j) => j.time))) {
    if (!temUso(tab, g, time)) continue;
    const its = Object.fromEntries(itens.filter((p) => p.j.time === time).map((p) => [p.j.aid, p]));
    const lista = g.jogadores.filter((j) => j.time === time).map((j) => {
      const p = its[j.aid], joga = p && !p.b?.dnp && (p.b?.pf ?? 0) < 6;
      return { aid: j.aid, w: j.uso ?? [U.banco[0], U.banco[1], 1, 0], me: minEspDe(j) || 0, r: joga ? p.x.minJusta || 0 : 0 };
    });
    const mg = Object.values(its).find((p) => p.mg != null)?.mg;
    if (mg == null || !lista.some((p) => p.r > 0)) continue;
    const F = fatoresUso(U, lista, rel.t, mg, hDe(time));
    for (const p of Object.values(its)) {
      const f = F[p.j.aid], est = p.x.est;
      p.x.uso = f;
      if (!p.x.calibrada) continue;
      for (const k of ["pts", "ast", "tpm"]) if (est[k]?.justa != null) est[k].justa = est[k].feito + (est[k].justa - est[k].feito) * f[k];
      if (["pts", "reb", "ast"].every((k) => est[k].justa != null) && est.pra?.pre != null) est.pra.justa = est.pts.justa + est.reb.justa + est.ast.justa;
    }
    Object.assign(tudo, F);
  }
  return tudo;
}
