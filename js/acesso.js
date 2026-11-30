// Acesso ao site (30/11/2026, pedido do usuário: login e senha simples, uma camada de acesso não pública).
// Carregado no <head> sem defer, depois do tema.js: esconde a página até entrar. O login não é só visual: a senha gera
// (PBKDF2-SHA256, sal e iterações em data/acesso.json) a chave que decifra os dados fechados (*.enc, dados do PropLine:
// scripts/acesso.mjs cifra) e o token que o Worker pede nas rotas /pl/* (secret PL_ACESSO; vai em ?acesso=). Sem a senha, esses dados
// não abrem nem baixando o arquivo direto. A chave fica guardada neste navegador até "Sair".
// Para os módulos: await TP_ACESSO.pronto → {token}; await TP_ACESSO.decifrar("data/....enc") → objeto.
(function () {
  var CH = "traderpoly.acesso";
  var raiz = document.documentElement;
  raiz.classList.add("acesso-fechado");
  var st = document.createElement("style");
  st.textContent =
    "html.acesso-fechado body > :not(#acesso) { display: none !important; }" +
    "#acesso { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--bg); z-index: 2147483000; font-family: var(--body); }" +
    "#acesso form { width: 100%; max-width: 340px; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 24px; display: flex; flex-direction: column; gap: 12px; }" +
    "#acesso h1 { margin: 0 0 4px; font: 700 22px var(--display); color: var(--ink); }" +
    "#acesso p { margin: 0; font-size: 13px; color: var(--ink-3); }" +
    "#acesso label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--ink-2); }" +
    "#acesso input { font: 15px var(--body); padding: 9px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); }" +
    "#acesso button { font: 600 15px var(--body); padding: 10px; border: 0; border-radius: 8px; background: var(--accent); color: var(--panel); cursor: pointer; }" +
    "#acesso button:disabled { opacity: .6; cursor: wait; }" +
    "#acesso .erro { color: var(--bad); min-height: 1em; }";
  document.head.appendChild(st);

  var enc = new TextEncoder();
  var b64d = function (s) { var r = atob(s), u = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) u[i] = r.charCodeAt(i); return u; };
  var b64e = function (u) { var s = ""; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); };
  var hex = function (buf) { return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); };
  var cfgP = null;
  function cfg() {
    if (!cfgP) cfgP = fetch("data/acesso.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("data/acesso.json " + r.status); return r.json(); });
    return cfgP;
  }
  async function derivar(usuario, senha, c) {
    var base = await crypto.subtle.importKey("raw", enc.encode(String(usuario).trim().toLowerCase() + "\n" + senha), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: b64d(c.salt), iterations: c.iter, hash: "SHA-256" }, base, 256));
  }
  async function abrir(raw, env) {
    var k = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(env.iv) }, k, b64d(env.ct));
    var txt = await new Response(new Blob([pt]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return txt;
  }
  async function tokenDe(raw) {
    var u = new Uint8Array(raw.length + 6);
    u.set(raw); u.set(enc.encode("worker"), raw.length);
    return hex(await crypto.subtle.digest("SHA-256", u));
  }
  // false = chave errada; erro = não deu para buscar a conferência (rede)
  async function conferir(raw) {
    var c = await cfg();
    try { return (await abrir(raw, c.check)) === "trader-poly"; } catch (e) { return false; }
  }

  var liberar, estado = null;
  var pronto = new Promise(function (res) { liberar = res; });
  async function entrar(raw) {
    estado = { raw: raw, token: await tokenDe(raw) };
    raiz.classList.remove("acesso-fechado");
    var t = document.getElementById("acesso");
    if (t) t.remove();
    botaoSair();
    liberar({ token: estado.token });
  }
  window.TP_ACESSO = {
    pronto: pronto,
    token: function () { return estado ? estado.token : null; },
    decifrar: async function (url) {
      await pronto;
      var r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(url + " " + r.status);
      return JSON.parse(await abrir(estado.raw, await r.json()));
    },
    sair: function () { try { localStorage.removeItem(CH); } catch (e) {} location.reload(); },
  };

  function tela() {
    if (document.getElementById("acesso")) return;
    var d = document.createElement("div");
    d.id = "acesso";
    d.innerHTML = '<form autocomplete="on"><h1>Trader Poly</h1><p>Acesso restrito.</p>' +
      '<label>Usuário<input name="u" autocomplete="username" autocapitalize="none" required></label>' +
      '<label>Senha<input name="s" type="password" autocomplete="current-password" required></label>' +
      '<button type="submit">Entrar</button><p class="erro" role="alert"></p></form>';
    document.body.appendChild(d);
    var f = d.querySelector("form"), bt = d.querySelector("button"), er = d.querySelector(".erro");
    var cu = f.querySelector("[name=u]"), cs = f.querySelector("[name=s]");
    f.onsubmit = async function (ev) {
      ev.preventDefault();
      bt.disabled = true; er.textContent = "";
      try {
        var raw = await derivar(cu.value, cs.value, await cfg());
        if (!(await conferir(raw))) {
          er.textContent = "Usuário ou senha incorretos.";
          bt.disabled = false;
          return;
        }
        try { localStorage.setItem(CH, b64e(raw)); } catch (e) {}
        await entrar(raw);
      } catch (e) {
        console.error(e);
        er.textContent = window.isSecureContext === false ? "Abra o site pelo endereço https." : "Não deu para conferir agora; tente de novo.";
        bt.disabled = false;
      }
    };
    cu.focus();
  }
  function botaoSair() {
    var lugar = document.querySelector(".bar-right");
    if (!lugar || document.getElementById("sair-btn")) return;
    var b = document.createElement("button");
    b.type = "button"; b.id = "sair-btn"; b.className = "pill"; b.textContent = "Sair";
    b.title = "Sair do site neste navegador";
    b.onclick = window.TP_ACESSO.sair;
    lugar.appendChild(b);
  }
  function quandoPronto(fn) { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn); else fn(); }

  var salvo = null;
  try { salvo = localStorage.getItem(CH); } catch (e) {}
  (async function () {
    if (salvo) {
      var raw = b64d(salvo);
      var ok = await conferir(raw).catch(function () { return null; });
      if (ok) return quandoPronto(function () { entrar(raw); });
      if (ok === false) try { localStorage.removeItem(CH); } catch (e) {} // senha trocada
    }
    quandoPronto(tela);
  })();
})();
