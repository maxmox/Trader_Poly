// Aba Cenário da página Funis (14/12/2026, pedido do usuário): o que um time muda no outro, jogo a jogo. Lê
// data/cenarios/<dia>.enc (CIFRADO), gerado por nba_pbp/funil/cenario.py publicar. Para entender o jogo, não é aposta.
import { esc } from "./formato.js";

const n1 = (x) => (x == null ? "–" : x.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const n0 = (x) => (x == null ? "–" : Math.round(x).toLocaleString("pt-BR"));
const sinal = (x) => (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toLocaleString("pt-BR");
const VER = { confirmada: "fun-validado", "provável": "fun-validando", derrubada: "fun-fraco" };
const lista = (v) => `<ul class="cen-ul">${v.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
const bloco = (t, sub, corpo, aberto = true) => `<details class="fd-bloco"${aberto ? " open" : ""}><summary>${t}${sub ? ` <span class="muted">${sub}</span>` : ""}</summary>${corpo}</details>`;

// barra divergente: quanto a medida sai do normal, em variação natural de um jogo (1 = barra cheia de um lado)
function barra(m) {
  const w = Math.min(50, (Math.abs(m.mv) / (m.varia || 1)) * 50);
  return `<span class="fd-div"><i class="${m.mv > 0 ? "o" : "u"}" style="width:${w.toFixed(0)}%"></i></span>`;
}

function linhaMed(m) {
  const u = m.pct ? "%" : "", c = m.forte ? (m.mv > 0 ? "fun-o" : "fun-u") : "muted";
  return `<tr><td>${esc(m.nome)}</td><td class="num">${n1(m.normal)}${u}</td>
    <td class="num"><span class="${c}">${m.forte ? (m.mv > 0 ? "▲ " : "▼ ") : ""}${n1(m.previsto)}${u}</span></td>
    <td>${barra(m)}</td><td class="num muted">${m.dir}%</td></tr>`;
}

function medidas(L) {
  const cab = `<thead><tr><th>por 100 posses</th><th>normal</th><th>hoje</th><th></th><th title="quantas vezes o método acertou a direção, na pior das duas temporadas">acerta</th></tr></thead>`;
  const tab = (v) => `<div class="tbl-wrap"><table class="fd-t">${cab}<tbody>${v.map(linhaMed).join("")}</tbody></table></div>`;
  const f = L.medidas.filter((m) => m.forte), r = L.medidas.filter((m) => !m.forte);
  return (f.length ? tab(f) : `<p class="muted">Nada foge do normal dele.</p>`)
    + `<details class="fd-sub"><summary>perto do normal (${r.length})</summary>${tab(r)}</details>`;
}

function semEles(L, outro) {
  const D = outro.defesa_sem;
  if (!D?.tipos.length) return "";
  return `<p class="fd-fn"><b>Defesa do ${esc(outro.time)} sem ${esc(D.quem.join(" e "))}</b> <span class="muted">(por 48 min)</span>: ${D.tipos.map((t) =>
    `${esc(t.nome)} ${n1(t.com)} → <b class="${t.sem > t.com ? "fun-o" : "fun-u"}">${n1(t.sem)}</b>`).join(" · ")}</p>`;
}

function celula([med, hoje, conf]) {
  const d = hoje - med, forte = Math.abs(d) >= 0.5 && Math.abs(d) >= 0.08 * Math.max(med, 1);
  return `<td class="num">${n1(med)} → <b class="${forte ? (d > 0 ? "fun-o" : "fun-u") : ""}">${n1(hoje)}</b> <small class="muted">${sinal(conf)}%</small></td>`;
}

function jogadores(L) {
  return `<div class="tbl-wrap"><table class="fd-t fd-jog"><thead><tr><th>${esc(L.time)}</th><th>min</th><th>pontos</th><th>rebotes</th><th>assistências</th><th>3 tentados</th><th>perdas</th></tr></thead><tbody>${L.jog.map((p) =>
    `<tr><td><b>${esc(p.nome)}</b></td><td class="num">${n0(p.min0)} → ${n0(p.min)}</td>${celula(p.pts)}${celula(p.reb)}${celula(p.ast)}
    <td class="num muted">${p.tres == null ? "–" : `${sinal(p.tres)}%`}</td><td class="num muted">${sinal(p.perdas)}%</td></tr>`).join("")}</tbody></table></div>`;
}

// nossa conta × linhas da FD e da DK (pré-jogo). Mercado = o que a linha e a odd projetam, média das duas casas
const dif1 = (x) => sinal(x).replace(/^([+−]?\d+)$/, "$1,0");
const casa = (x) => x == null ? `<td class="num muted">–</td>` : Array.isArray(x)
  ? `<td class="num"${x[1] ? ` title="Over ${x[1].toFixed(2).replace(".", ",")} · Under ${(x[2] ?? 0).toFixed(2).replace(".", ",")}"` : ""}>${n1(x[0])}</td>` : `<td class="num">${n1(x)}</td>`;
// 15/12/2026 (pedido do usuário): dif. com a cor do lado (verde = conta acima do mercado = Over, vermelho = Under), forte a partir
// de 1 ponto / 0,5 rebote ou assistência (nas faixas testadas em funil/dif_mercado.py é onde o mercado errou de lado); o cabeçalho
// "dif." ordena (padrão = mais longe da linha do que o comum → Over no topo → Under no topo; vale para as três tabelas)
let ORD_DIF = 0;
export function trocarOrdemDif() { ORD_DIF = ORD_DIF === 0 ? 1 : ORD_DIF === 1 ? -1 : 0; }
const FORTE = { pts: 1, reb: 0.5, ast: 0.5, jogo: 2 };
const corDif = (x, k) => {
  if (!x.dif || (k === "jogo" && x.margem)) return "muted";
  return `${x.dif > 0 ? "fun-o" : "fun-u"}${x.longe || Math.abs(x.dif) >= FORTE[k] ? "" : " cen-fraco"}`;
};
const tabLinhas = (tit, v, k) => {
  if (!v.length) return "";
  const ord = k === "jogo" || !ORD_DIF ? v : v.slice().sort((a, b) => ORD_DIF * ((b.dif ?? 0) - (a.dif ?? 0)));
  const th = k === "jogo" ? "<th>dif.</th>" : `<th><button type="button" class="cen-ord" data-ordif title="ordenar pela diferença (conta − mercado): padrão → Over no topo → Under no topo">dif. ${ORD_DIF > 0 ? "▼" : ORD_DIF < 0 ? "▲" : "↕"}</button></th>`;
  return `<div><div class="tbl-wrap"><table class="fd-t cen-lin"><thead><tr><th>${tit}</th><th>conta</th><th>mercado</th>${th}<th>FD</th><th>DK</th></tr></thead><tbody>${ord.map((x) =>
  `<tr><td>${x.time ? `<b>${esc(x.nome)}</b> <small class="muted">${esc(x.time)}</small>` : esc(x.nome)}</td><td class="num"><b>${n1(x.conta)}</b></td><td class="num">${n1(x.merc)}</td>
    <td class="num"><span class="${corDif(x, k)}">${x.longe ? (x.longe > 0 ? "▲ " : "▼ ") : ""}${dif1(x.dif)}</span></td>${casa(x.fd)}${casa(x.dk)}</tr>`).join("")}</tbody></table></div></div>`;
};

function contraLinhas(g) {
  const l = g.linhas;
  if (!l) return "";
  const h = new Date(l.hora).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const v = l.regua?.pts?.[0], vies = v == null || Math.abs(v) < 0.2 ? "" : ` Nos pontos a conta de hoje fica em média ${n1(Math.abs(v))} ${v < 0 ? "abaixo" : "acima"} das linhas, e isso já está descontado na marca.`;
  return bloco("Nossa conta × FD e DK", `linhas de ${h}`, `<div class="cen-duas">${tabLinhas("jogo", (l.jogo || []).map((x) => ({ ...x, margem: / na frente por$/.test(x.nome) })), "jogo")}${tabLinhas("pontos", l.pts, "pts")}${tabLinhas("rebotes", l.reb, "reb")}${tabLinhas("assistências", l.ast, "ast")}</div>
    ${l.sem?.length ? `<p class="muted fd-fn">Sem linha de pontos: ${esc(l.sem.join(", "))}.</p>` : ""}
    <p class="muted fun-nota">Mercado é o que a linha e a odd projetam juntas, média das duas casas. Dif. = conta − mercado: verde = a conta acima (lado do Over), vermelho = abaixo (Under); cor forte a partir de 1 ponto ou 0,5 rebote/assistência. ▲▼ = mais longe da linha do que o comum hoje. Clique em dif. para ordenar.${vies}
      Nos nossos testes a linha antes do jogo acertou mais do que qualquer projeção: a diferença mostra onde o cenário discorda do mercado.</p>`);
}

const quem = (v, c) => `<ul class="cen-ul">${v.map((x) => x.fora ? `<li class="muted"><b>${esc(x.nome)}</b> saiu da conta (fora hoje)</li>`
  : `<li><b class="${c}">${esc(x.nome)}</b> ${esc(x.oque)} <span class="muted">${esc(x.porque)}</span></li>`).join("")}</ul>`;
const hm = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

// 15/12/2026: ausência nova → recálculo no PC do usuário (nba_pbp/funil/cenario_auto.py, servidor 127.0.0.1:8767).
// O estado (pc) e os cliques ficam em funis.js; aqui só o desenho.
function atualizacoes(t) {
  const v = t.atualizacoes || [];
  if (!v.length) return "";
  const corpo = v.map((a, i) => `${i ? `<h5>${esc(hm(a.hora))}${a.noticia ? ` · ${esc(a.noticia)}` : ""}</h5>` : ""}
    ${a.avisos?.length ? `<p class="fd-fn"><b>${a.avisos.map(esc).join(" ")}</b></p>` : ""}${lista(a.itens)}`).join("")
    + (t.auto ? "" : `<p class="muted fun-nota">O texto ${t.escrita ? `foi escrito em ${esc(hm(t.escrita))}` : "é de antes"}; as tabelas e os números de quem ganha e perde já são da conta nova.</p>`);
  return bloco(`Atualizado em ${esc(hm(v[0].hora))}`, esc(v[0].noticia || ""), corpo);
}

export function painelPC(g, pc) {
  if (!pc) return "";
  const titulo = "Ausência nova: recalcular no meu PC";
  if (!pc.ligado) {
    return bloco(titulo, pc.msg ? esc(pc.msg) : "", `<p class="muted fd-fn">Com o servidor aberto no PC (<b>nba_pbp\\cenario_servidor.cmd</b>), marque aqui quem está fora e o PC refaz
      os minutos, o cenário e publica. Sem o site: <code>python funil/cenario_auto.py fora "Nome"</code> na pasta nba_pbp.</p>
      <p><button type="button" data-pcon>Conectar ao meu PC</button></p>`, false);
  }
  const marc = [...pc.fora].map((n) => `fora ${n}`).concat([...pc.joga].map((n) => `volta ${n}`));
  const btn = (n, tipo) => `<button type="button" class="fd-jbtn" data-pcm="${tipo}" data-n="${esc(n)}" aria-pressed="${pc[tipo].has(n)}">${esc(n)}</button>`;
  const lado = (L) => `<div><h5>${esc(L.time)} <span class="muted">toque em quem está fora</span></h5><p class="cen-pc">${L.jog.map((p) => btn(p.nome, "fora")).join("")}</p>
    ${L.ausentes.length ? `<h5 class="muted">fora na conta: toque se voltou</h5><p class="cen-pc">${L.ausentes.map((n) => btn(n, "joga")).join("")}</p>` : ""}</div>`;
  return bloco(titulo, pc.ocupado ? "recalculando…" : pc.doPC ? "PC conectado · aba lida do PC" : "PC conectado", `<p class="muted fd-fn">O PC refaz os minutos
    da análise só deste jogo, remonta o cenário e publica (Painel e esta aba). Leva alguns minutos; aqui aparece na hora, no site público em 10 a 15 min.
    Minutos, titulares e calcular sem publicar: <a href="http://127.0.0.1:8767/" target="_blank" rel="noopener">central do dia</a>.</p>
    <div class="cen-duas">${lado(g.lados[0])}${lado(g.lados[1])}</div>
    <p class="cen-pc"><input type="text" data-pcnome placeholder="outro nome (sobrenome basta)" aria-label="outro nome"><button type="button" class="fd-jbtn" data-pcadd>marcar fora</button></p>
    <p><button type="button" data-pcgo${pc.ocupado || !marc.length ? " disabled" : ""}>Recalcular${marc.length ? `: ${esc(marc.join(", "))}` : ""}</button>
      <span class="muted">${esc(pc.msg || "")}</span></p>
    ${pc.log?.length ? `<pre class="cen-log">${esc(pc.log.join("\n"))}</pre>` : ""}`, pc.ocupado || marc.length > 0 || !!pc.msg);
}

function conferencia(g) {
  const c = g.conferencia;
  if (!c) return "";
  return bloco("Como foi", `direção certa em ${c.certas} de ${c.total}`, `<p>${Object.entries(c.placar).map(([t, p]) => `${esc(t)} <b>${p}</b>`).join(" × ")}</p>
    <div class="tbl-wrap"><table class="fd-t"><thead><tr><th></th><th>normal</th><th>previsto</th><th>real</th><th></th></tr></thead><tbody>${c.itens.map((i) =>
    `<tr><td>${esc(i.time)} ${esc(i.nome)}</td><td class="num">${n1(i.normal)}</td><td class="num">${n1(i.previsto)}</td><td class="num"><b>${n1(i.real)}</b></td><td class="${i.certo ? "fun-o" : "fun-u"}">${i.certo ? "✓" : "✗"}</td></tr>`).join("")}</tbody></table></div>${desacordo(c.desacordo)}`);
}

// conta × mercado (15/12/2026): onde discordaram, quem acertou e por quê (minutos, performance; no time, ritmo ou acerto de arremesso)
const EST_NOME = { pts: "pontos", reb: "rebotes", ast: "assistências" };
function desacordo(d) {
  if (!d || (!d.time && !d.jog?.length)) return "";
  const quem = (q) => (q === "conta" ? "a conta" : "o mercado");
  const t = d.time ? `<p>Total do jogo: conta sem o mercado ${n1(d.time.conta)} × mercado ${n1(d.time.merc)} → <b>${d.time.real}</b>. Acertou <b>${quem(d.time.quem)}</b> (${esc(d.time.por)};
    ${n1(d.time.posses)} posses × ${n1(d.time.posses_conta)} na conta; acerto de arremesso ${sinal(d.time.sorte)} pontos sobre o esperado).</p>` : "";
  const n = d.jog?.length || 0, nc = (d.jog || []).filter((z) => z.quem === "conta").length;
  const j = n ? `<p class="muted">Jogadores em que a conta e a média da FD/DK discordaram: a conta acertou o lado em ${nc} de ${n}.</p>
    <div class="tbl-wrap"><table class="fd-t"><thead><tr><th></th><th>conta</th><th>mercado</th><th>real</th><th>min</th><th>acertou</th><th>por quê</th></tr></thead><tbody>${d.jog.slice(0, 12).map((z) =>
    `<tr><td>${esc(z.nome)} <span class="muted">${esc(EST_NOME[z.est] || z.est)}</span></td><td class="num">${n1(z.conta)}</td><td class="num">${n1(z.merc)}</td><td class="num"><b>${z.real}</b></td>
    <td class="num">${z.min}→${z.min_real}</td><td>${z.quem === "conta" ? "<b>conta</b>" : "mercado"}</td><td>${esc(z.por)}</td></tr>`).join("")}</tbody></table></div>` : "";
  return `<h5>Conta × mercado <span class="muted">quem acertou e por quê</span></h5>${t}${j}`;
}

export function cenarioJogo(g, pc) {
  const t = g.leitura, [a, b] = g.lados;
  const merc = g.handicap == null ? "" : ` · mercado ${esc(b.time)} ${sinal(g.handicap)} e total ${n1(g.total)}`;
  return `<p class="cen-frase">${t.auto ? `<span class="fun-tag">leitura automática</span> ` : ""}${esc(t.frase)}</p>
    <p class="muted">Conta: ${esc(a.time)} ${g.placar[a.time]} × ${esc(b.time)} ${g.placar[b.time]}, ritmo ${n1(g.ritmo)}${merc}</p>
    ${atualizacoes(t)}
    ${conferencia(g)}
    ${!t.hipoteses?.length ? "" : bloco(t.auto ? "Regras que valem hoje" : "Hipóteses testadas", t.auto ? "catálogo, não estão na conta" : "", `<div class="cen-hip">${t.hipoteses.map((h) => `<div><span class="fun-tag ${VER[h.veredito] ?? ""}">${esc(h.veredito)}</span>
      <div><b>${esc(h.texto)}</b><br><span class="muted">${esc(h.porque)}</span></div></div>`).join("")}</div>`)}
    ${t.corrente?.length ? bloco("Como uma coisa puxa a outra", "", lista(t.corrente)) : ""}
    ${bloco("O que muda em cada ataque", "", `<div class="cen-duas">${[[a, b], [b, a]].map(([L, o]) => `<div><h5>${esc(L.time)} no ataque</h5>
      ${L.ausentes.length ? `<p class="muted fd-fn">Fora: ${esc(L.ausentes.join(", "))}</p>` : ""}${medidas(L)}${semEles(L, o)}</div>`).join("")}</div>`)}
    ${bloco("Jogadores", "média da temporada → hoje", `<div class="cen-duas"><div><h5>Ganham</h5>${quem(t.ganha, "fun-o")}</div><div><h5>Perdem</h5>${quem(t.perde, "fun-u")}</div></div>
      <details class="fd-sub"><summary>todos os jogadores</summary>${jogadores(a)}${jogadores(b)}<p class="muted">O % pequeno é só o efeito da defesa, por minuto. Num jogo só o lado dá certo em 51 a 57% das vezes.</p></details>`)}
    ${contraLinhas(g)}
    ${bloco("Ao vivo", "", lista(t.vivo) + (t.duvidas?.length ? `<h5>O que pode mudar a conta</h5>${lista(t.duvidas)}` : ""))}
    ${painelPC(g, pc)}
    <p class="muted fun-nota">Feito ${g.feito ? new Date(g.feito).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}, com jogos até ${esc(g.base_ate.split("-").reverse().slice(0, 2).join("/"))}${g.faltam?.length ? ` (falta ${esc(g.faltam.join(" e "))})` : ""}.
    "Normal" é o ataque do time com o mando de hoje; "hoje" soma quem joga e a defesa que ele enfrenta. ▲▼ só no que foi validado. Serve para entender o jogo, não é aposta.</p>`;
}
