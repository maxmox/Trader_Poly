// Acesso ao site (30/11/2026, pedido do usuário: login simples, uma camada de acesso não pública; dados do PropLine só
// para quem entra). O site é estático (GitHub Pages, repositório público): a tela de login sozinha não fecha arquivo
// nenhum. Por isso o que não pode ser público (dados do PropLine) vai CIFRADO — AES-256-GCM, gzip antes — com a chave
// tirada do usuário + senha (PBKDF2-SHA256); o navegador decifra depois do login (js/acesso.js). O Worker confere um
// token tirado da mesma chave (secret PL_ACESSO) nas rotas /pl/*.
//
//   node scripts/acesso.mjs criar <usuario> <senha>   → data/acesso.json (sal, iterações, conferência) e
//                                                        <dados>/acesso.txt (usuário e senha, FORA do repositório);
//                                                        mostra o token para o secret PL_ACESSO do Worker
//   node scripts/acesso.mjs cifrar <entrada.json> <saida.enc>
//   node scripts/acesso.mjs token                       → mostra o token de novo
// Trocar a senha = criar de novo + refazer os .enc + trocar o secret PL_ACESSO na Cloudflare.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CFG = path.join(RAIZ, "data", "acesso.json");
const DADOS = process.env.NBA_PBP_DADOS || path.join(os.homedir(), "nba_pbp_dados");
const SEGREDO = path.join(DADOS, "acesso.txt");
const ITER = 210000;
const b64 = (b) => Buffer.from(b).toString("base64");

// o navegador faz a mesma conta (js/acesso.js): usuário sem diferença de maiúsculas, senha exata
export function chaveDe(usuario, senha, cfg) {
  return crypto.pbkdf2Sync(`${String(usuario).trim().toLowerCase()}\n${senha}`, Buffer.from(cfg.salt, "base64"), cfg.iter, 32, "sha256");
}
export const tokenDe = (k) => crypto.createHash("sha256").update(Buffer.concat([k, Buffer.from("worker")])).digest("hex");

function selar(k, texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(texto))), c.final(), c.getAuthTag()]); // WebCrypto: etiqueta no fim
  return { v: 1, iv: b64(iv), ct: b64(ct) };
}
function minhaChave() {
  const cfg = JSON.parse(fs.readFileSync(CFG, "utf8"));
  const [u, s] = fs.readFileSync(SEGREDO, "utf8").split(/\r?\n/);
  return chaveDe(u, s, cfg);
}
// para os outros scripts: objeto → envelope cifrado {v, iv, ct}
export const cifrarObj = (obj) => selar(minhaChave(), JSON.stringify(obj));

const [cmd, a, b] = process.argv.slice(2);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (cmd === "criar") {
    if (!a || !b) throw new Error("uso: node scripts/acesso.mjs criar <usuario> <senha>");
    const cfg = { v: 1, salt: b64(crypto.randomBytes(16)), iter: ITER };
    const k = chaveDe(a, b, cfg);
    cfg.check = selar(k, "trader-poly");
    fs.writeFileSync(CFG, JSON.stringify(cfg, null, 1));
    fs.mkdirSync(DADOS, { recursive: true });
    fs.writeFileSync(SEGREDO, `${a}\n${b}\n`);
    console.log(`→ ${CFG}\n→ ${SEGREDO}\nsecret PL_ACESSO do Worker: ${tokenDe(k)}`);
  } else if (cmd === "cifrar") {
    if (!a || !b) throw new Error("uso: node scripts/acesso.mjs cifrar <entrada.json> <saida.enc>");
    fs.writeFileSync(b, JSON.stringify(cifrarObj(JSON.parse(fs.readFileSync(a, "utf8")))));
    console.log(`→ ${b}`);
  } else if (cmd === "token") {
    console.log(tokenDe(minhaChave()));
  } else {
    console.log("uso: criar <usuario> <senha> | cifrar <entrada.json> <saida.enc> | token");
  }
}
