const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
const { execFileSync: pgExecFileSync } = require("child_process");

let ethersPkg = null;
try { ethersPkg = require("ethers"); } catch (_) { ethersPkg = null; }

let bip39Pkg = null;
try { bip39Pkg = require("bip39"); } catch (_) { bip39Pkg = null; }

let sqliteDbSync = null;
try { ({ DatabaseSync: sqliteDbSync } = require("node:sqlite")); } catch (_) { sqliteDbSync = null; }

const APP_NAME = process.env.APP_NAME || "dimex-core";
const PORT = Number(process.env.PORT || 3080);
const HOST = process.env.HOST || "127.0.0.1";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin@1234";
const ADMIN_KEY = process.env.ADMIN_KEY || ADMIN_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const USER_PIN_HASH = process.env.USER_PIN_HASH || "";
const USER_PIN_DEFAULT = process.env.USER_PIN_DEFAULT || "123456";

const CONFIG_DIR = process.env.CONFIG_DIR || path.join(__dirname, "config");
const PIN_STORE_FILE = process.env.PIN_STORE_FILE || path.join(CONFIG_DIR, "user-pin.json");
const CUSTOMERS_FILE = process.env.CUSTOMERS_FILE || path.join(__dirname, "customers-public.json");
const TX_HISTORY_FILE = process.env.TX_HISTORY_FILE || path.join(__dirname, "transactions-history.json");
const AUDIT_LOG_FILE = process.env.AUDIT_LOG_FILE || path.join(__dirname, "audit-log.json");
const KEYSTORE_DIR = process.env.KEYSTORE_DIR || path.join(__dirname, "keystores");
const SIGNING_DIR = process.env.SIGNING_DIR || path.join(__dirname, "signing-modules");
const RECEIVE_MAP_FILE = process.env.RECEIVE_MAP_FILE || "";
const SQLITE_DB_PATH = process.env.SQLITE_DB_PATH || path.join(__dirname, "data", "registry.db");
const PG_DB_NAME = process.env.PG_DB_NAME || "dimex_wallet";
const HTML_FILE = process.env.PUBLIC_HTML || path.join(__dirname, "public", "index.html");

const TOK_DIR = process.env.CUSTOM_TOKENS_DIR || path.join(__dirname, "custom-tokens-store");
const TOK_FILE = path.join(TOK_DIR, "custom-tokens.json");

const SEND_FEE_PERCENT = Number(process.env.SEND_FEE_PERCENT || 0.25);
const SWAP_FEE_PERCENT = Number(process.env.SWAP_FEE_PERCENT || 0.5);
const LIFI_INTEGRATOR = process.env.LIFI_INTEGRATOR || APP_NAME;
const LIFI_FEE_DECIMAL = String(SWAP_FEE_PERCENT / 100);

// 5 Swap Providers (lifi, zeroex, paraswap, jupiter, oneinch)
const SWAP_PROVIDERS = {
  lifi: { id: "lifi", name: "LI.FI", baseUrl: process.env.LIFI_API_URL || "https://li.quest/v1" },
  zeroex: { id: "zeroex", name: "0x Protocol", baseUrl: process.env.ZEROEX_API_URL || "https://api.0x.org", apiKey: process.env.ZEROEX_API_KEY || "" },
  paraswap: { id: "paraswap", name: "ParaSwap", baseUrl: process.env.PARASWAP_API_URL || "https://api.paraswap.io" },
  jupiter: { id: "jupiter", name: "Jupiter", baseUrl: process.env.JUPITER_API_URL || "https://quote-api.jup.ag/v6" },
  oneinch: { id: "oneinch", name: "1inch", baseUrl: process.env.ONEINCH_API_URL || "https://api.1inch.dev/swap/v6.0", apiKey: process.env.ONEINCH_API_KEY || "" }
};

// 33-network family/path mapping (no hardcoded market lists; names/tokens/RPCs come from DB)
const NETWORKS_33 = [
  { networkId: "evm-master", symbol: "EVM", family: "evm", path: "m/44'/60'/0'/0/0" },
  { networkId: "bitcoin", symbol: "BTC", family: "utxo", path: "m/84'/0'/0'/0/0" },
  { networkId: "litecoin", symbol: "LTC", family: "utxo", path: "m/84'/2'/0'/0/0" },
  { networkId: "dogecoin", symbol: "DOGE", family: "utxo", path: "m/44'/3'/0'/0/0" },
  { networkId: "bitcoin-cash", symbol: "BCH", family: "utxo", path: "m/44'/145'/0'/0/0" },
  { networkId: "dash", symbol: "DASH", family: "utxo", path: "m/44'/5'/0'/0/0" },
  { networkId: "zcash", symbol: "ZEC", family: "utxo", path: "m/44'/133'/0'/0/0" },
  { networkId: "tron", symbol: "TRX", family: "tron", path: "m/44'/195'/0'/0/0" },
  { networkId: "solana", symbol: "SOL", family: "solana", path: "m/44'/501'/0'/0'" },
  { networkId: "xrp", symbol: "XRP", family: "xrp", path: "m/44'/144'/0'/0/0" },
  { networkId: "stellar", symbol: "XLM", family: "stellar", path: "m/44'/148'/0'" },
  { networkId: "ton", symbol: "TON", family: "ton", path: "m/44'/607'/0'" },
  { networkId: "cardano", symbol: "ADA", family: "cardano", path: "m/1852'/1815'/0'/0/0" },
  { networkId: "polkadot", symbol: "DOT", family: "substrate", path: "m/44'/354'/0'/0/0" },
  { networkId: "kusama", symbol: "KSM", family: "substrate", path: "m/44'/434'/0'/0/0" },
  { networkId: "cosmos", symbol: "ATOM", family: "cosmos", path: "m/44'/118'/0'/0/0" },
  { networkId: "osmosis", symbol: "OSMO", family: "cosmos", path: "m/44'/118'/0'/0/0" },
  { networkId: "celestia", symbol: "TIA", family: "cosmos", path: "m/44'/118'/0'/0/0" },
  { networkId: "injective", symbol: "INJ", family: "cosmos", path: "m/44'/60'/0'/0/0" },
  { networkId: "sei", symbol: "SEI", family: "cosmos", path: "m/44'/118'/0'/0/0" },
  { networkId: "near", symbol: "NEAR", family: "near", path: "m/44'/397'/0'" },
  { networkId: "aptos", symbol: "APT", family: "move", path: "m/44'/637'/0'/0'/0'" },
  { networkId: "sui", symbol: "SUI", family: "move", path: "m/44'/784'/0'/0'/0'" },
  { networkId: "algorand", symbol: "ALGO", family: "algorand", path: "m/44'/283'/0'/0/0" },
  { networkId: "hedera", symbol: "HBAR", family: "hedera", path: "m/44'/3030'/0'/0/0" },
  { networkId: "tezos", symbol: "XTZ", family: "tezos", path: "m/44'/1729'/0'/0'" },
  { networkId: "monero", symbol: "XMR", family: "monero", path: "m/44'/128'/0'/0/0" },
  { networkId: "filecoin", symbol: "FIL", family: "filecoin", path: "m/44'/461'/0'/0/0" },
  { networkId: "vechain", symbol: "VET", family: "vechain", path: "m/44'/818'/0'/0/0" },
  { networkId: "icp", symbol: "ICP", family: "icp", path: "m/44'/223'/0'/0/0" },
  { networkId: "multiversx", symbol: "EGLD", family: "multiversx", path: "m/44'/508'/0'/0'/0'" },
  { networkId: "kaspa", symbol: "KAS", family: "kaspa", path: "m/44'/111111'/0'/0/0" },
  { networkId: "flow", symbol: "FLOW", family: "flow", path: "m/44'/539'/0'/0/0" }
];

const CURRENCY_SYMBOLS = { USD: "$", INR: "₹", EUR: "€", GBP: "£", AED: "د.إ", SGD: "S$", JPY: "¥" };
const FX_FROM_USD = { USD: 1, INR: 85.0, EUR: 0.94, GBP: 0.79, AED: 3.6725, SGD: 1.35, JPY: 156.0 };
const ERC20_SELECTORS = { name: "0x06fdde03", symbol: "0x95d89b41", decimals: "0x313ce567", balanceOf: "0x70a08231" };
const SESSIONS = new Map();

function classifyFamily(row = {}) {
  const raw = String(row.family || row.network_family || "").toLowerCase().trim();
  if (raw === "evm" || Number(row.chainId ?? row.chain_id) > 0) return "evm";
  return "non-evm";
}

function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function appendAudit(actor, action, meta = {}) {
  try {
    fs.mkdirSync(path.dirname(AUDIT_LOG_FILE), { recursive: true });
    const list = fs.existsSync(AUDIT_LOG_FILE) ? JSON.parse(fs.readFileSync(AUDIT_LOG_FILE, "utf8")) || [] : [];
    list.unshift({ ts: new Date().toISOString(), actor, action, ...meta });
    fs.writeFileSync(AUDIT_LOG_FILE, JSON.stringify(list.slice(0, 1000), null, 2));
  } catch (_) {}
}

function loadTransactionHistory() {
  if (!fs.existsSync(TX_HISTORY_FILE)) return [];
  try { return JSON.parse(fs.readFileSync(TX_HISTORY_FILE, "utf8")) || []; } catch (_) { return []; }
}

function recordTransaction(entry) {
  try {
    fs.mkdirSync(path.dirname(TX_HISTORY_FILE), { recursive: true });
    const list = loadTransactionHistory();
    const rec = { txId: `TX-${crypto.randomBytes(4).toString("hex").toUpperCase()}`, ts: new Date().toISOString(), ...entry };
    list.unshift(rec);
    fs.writeFileSync(TX_HISTORY_FILE, JSON.stringify(list.slice(0, 2000), null, 2));
    return rec;
  } catch (_) { return entry; }
}

function hashPin(pin, saltHex) {
  return crypto.scryptSync(String(pin), Buffer.from(saltHex, "hex"), 64).toString("hex");
}

function loadSavedPinRecord() {
  if (!fs.existsSync(PIN_STORE_FILE)) return null;
  try { return JSON.parse(fs.readFileSync(PIN_STORE_FILE, "utf8")); } catch (_) { return null; }
}

function saveUserPin(pin) {
  const clean = String(pin || "").trim();
  if (!/^\d{6}$/.test(clean)) throw new Error("PIN must be exactly 6 digits");
  const salt = crypto.randomBytes(16).toString("hex");
  const rec = { salt, hash: hashPin(clean, salt), updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(PIN_STORE_FILE), { recursive: true });
  fs.writeFileSync(PIN_STORE_FILE, JSON.stringify(rec, null, 2));
  return rec;
}

function verifySixDigitPin(pin) {
  const clean = String(pin || "").trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const saved = loadSavedPinRecord();
  if (saved?.salt && saved?.hash) {
    const actual = Buffer.from(hashPin(clean, saved.salt), "hex");
    const expected = Buffer.from(saved.hash, "hex");
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  if (USER_PIN_HASH) {
    const actual = Buffer.from(crypto.createHash("sha256").update(clean).digest("hex"));
    const expected = Buffer.from(USER_PIN_HASH.toLowerCase());
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  return clean === USER_PIN_DEFAULT;
}

function issueSession(role, subject) {
  const token = crypto.randomBytes(24).toString("hex");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(`${role}:${subject}:${token}`).digest("hex");
  const session = { role, subject, termsAccepted: false, createdAt: Date.now(), sig };
  SESSIONS.set(token, session);
  return { token, session };
}

function getSession(req) {
  const auth = String(req.headers.authorization || "");
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const headerTok = String(req.headers["x-session-token"] || "").trim();
  const tok = bearer || headerTok;
  if (!tok || !SESSIONS.has(tok)) return null;
  const s = SESSIONS.get(tok);
  if (Date.now() - s.createdAt > 24 * 3600 * 1000) { SESSIONS.delete(tok); return null; }
  return { token: tok, ...s };
}

function requirePinOrSession(req, bodyPin) {
  const s = getSession(req);
  const pinOk = verifySixDigitPin(bodyPin || req.headers["x-user-pin"]);
  if (!s && !pinOk) return { ok: false, error: "6-digit PIN or valid session required" };
  if (bodyPin && !pinOk) return { ok: false, error: "Invalid 6-digit PIN" };
  return { ok: true, session: s };
}

function validateMnemonic12Plus(mnemonic) {
  const clean = String(mnemonic || "").trim().toLowerCase().replace(/\s+/g, " ");
  const words = clean.split(" ").filter(Boolean);
  if (words.length < 12) return { ok: false, error: "Seed phrase must be at least 12 words" };
  if (bip39Pkg?.validateMnemonic && !bip39Pkg.validateMnemonic(clean)) {
    return { ok: false, error: "Invalid BIP-39 seed phrase" };
  }
  return { ok: true, mnemonic: clean };
}

function loadToks() {
  try { return fs.existsSync(TOK_FILE) ? JSON.parse(fs.readFileSync(TOK_FILE, "utf8")) || [] : []; } catch (_) { return []; }
}
function saveToks(arr) {
  try { fs.mkdirSync(TOK_DIR, { recursive: true }); fs.writeFileSync(TOK_FILE, JSON.stringify(arr, null, 2)); } catch (_) {}
}
const CUSTOM_ADDED_TOKENS = loadToks();

function loadExternalReceiveMap() {
  if (!RECEIVE_MAP_FILE || !fs.existsSync(RECEIVE_MAP_FILE)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(RECEIVE_MAP_FILE, "utf8"));
    return raw && typeof raw.addresses === "object" ? raw.addresses : (typeof raw === "object" && raw ? raw : {});
  } catch (_) { return {}; }
}

function queryPgRegistry(sql) {
  try {
    const out = pgExecFileSync("su", ["-", "postgres", "-c", `psql -d ${PG_DB_NAME} -t -A -c ${JSON.stringify(sql)}`], { encoding: "utf8", timeout: 4000 }).trim();
    if (!out) return null;
    return out.split("\n").map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  } catch (_) { return null; }
}

function readSqliteRegistry() {
  if (!sqliteDbSync || !SQLITE_DB_PATH || !fs.existsSync(SQLITE_DB_PATH)) return null;
  const db = new sqliteDbSync(SQLITE_DB_PATH, { readOnly: true });
  try {
    const networks = db.prepare("SELECT * FROM networks WHERE COALESCE(is_active, 1) = 1").all().map((r) => ({
      id: String(r.id),
      name: String(r.name),
      symbol: String(r.symbol),
      family: classifyFamily(r),
      chainId: r.chain_id != null && !Number.isNaN(Number(r.chain_id)) ? Number(r.chain_id) : null,
      rpcUrl: String(r.rpc_url || ""),
      rpcUrls: r.rpc_url ? [String(r.rpc_url)] : [],
      balanceApiUrl: String(r.balance_api_url || ""),
      logo: r.logo ? String(r.logo) : "",
      priceUsd: Number(r.price_usd || 0)
    }));
    const tokens = db.prepare("SELECT * FROM tokens WHERE COALESCE(is_active, 1) = 1").all().map((r) => ({
      id: String(r.id),
      name: String(r.name),
      symbol: String(r.symbol),
      networkId: String(r.network_id),
      tokenAddress: String(r.token_address || ""),
      decimals: Number(r.decimals ?? 18),
      logo: r.logo ? String(r.logo) : "",
      priceUsd: Number(r.price_usd || 0)
    }));
    return { networks, tokens };
  } catch (_) { return null; }
  finally { try { db.close(); } catch (_) {} }
}

function loadDbRegistry() {
  const sq = readSqliteRegistry();
  if (sq && sq.networks.length) return { ...sq, source: "sqlite" };

  const netRows = queryPgRegistry("SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT id, name, symbol, family, chain_id, rpc_url, logo, price_usd FROM networks WHERE COALESCE(is_active, true) = true ORDER BY id) t");
  const tokRows = queryPgRegistry("SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT id, name, symbol, network_id, token_address, decimals, logo, price_usd FROM tokens WHERE COALESCE(is_active, true) = true ORDER BY id) t");

  const networks = (Array.isArray(netRows?.[0]) ? netRows[0] : []).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    symbol: String(r.symbol),
    family: classifyFamily(r),
    chainId: r.chain_id != null ? Number(r.chain_id) : null,
    rpcUrl: String(r.rpc_url || ""),
    rpcUrls: r.rpc_url ? [String(r.rpc_url)] : [],
    balanceApiUrl: "",
    logo: r.logo ? String(r.logo) : "",
    priceUsd: Number(r.price_usd || 0)
  }));
  const tokens = Array.isArray(tokRows?.[0]) ? tokRows[0] : [];
  return { networks, tokens, source: networks.length ? "postgresql" : "empty" };
}

function scanKeystoresAndSigningModules() {
  const keystores = {};
  const signingModules = {};
  if (fs.existsSync(KEYSTORE_DIR)) {
    for (const fileName of fs.readdirSync(KEYSTORE_DIR).filter((f) => f.toLowerCase().endsWith(".json"))) {
      const fullPath = path.join(KEYSTORE_DIR, fileName);
      try {
        const rawText = fs.readFileSync(fullPath, "utf8");
        const parsed = JSON.parse(rawText);
        const lower = fileName.toLowerCase();
        const netKey = (parsed?.Crypto || parsed?.crypto?.cipher === "aes-128-ctr" || lower.includes("signing-wallet"))
          ? "evm-master"
          : lower.replace(/-signing-keystore\.json$/i, "").replace(/\.json$/i, "");
        const rawAddr = parsed?.address || parsed?.publicKey || parsed?.principal || null;
        const address = netKey === "evm-master" && rawAddr
          ? (String(rawAddr).startsWith("0x") ? String(rawAddr) : `0x${rawAddr}`)
          : (typeof rawAddr === "string" ? rawAddr : null);
        keystores[netKey] = { network: netKey, fileName, filePath: fullPath, address, rawText };
      } catch (err) {
        keystores[fileName] = { network: fileName, fileName, filePath: fullPath, error: err.message };
      }
    }
  }
  if (fs.existsSync(SIGNING_DIR)) {
    for (const ent of fs.readdirSync(SIGNING_DIR, { withFileTypes: true })) {
      const fullPath = path.join(SIGNING_DIR, ent.name);
      if (ent.isFile() && ent.name.toLowerCase().endsWith(".js")) {
        const key = ent.name.toLowerCase().includes("create-signing-wallet") ? "evm-master" : ent.name.replace(/-signing\.js$/i, "").toLowerCase();
        signingModules[key] = { network: key, fileName: ent.name, filePath: fullPath };
      }
    }
  }
  return { keystores, signingModules };
}

let registry = scanKeystoresAndSigningModules();

function getEvmMasterAddress() {
  registry = scanKeystoresAndSigningModules();
  return registry.keystores["evm-master"]?.address || "";
}

function buildReceiveAddresses(dbNetworks = [], mnemonic = "", walletNumber = 1, externalMap = {}) {
  const evmAddr = getEvmMasterAddress();
  const rootHd = (ethersPkg?.HDNodeWallet && bip39Pkg?.validateMnemonic(String(mnemonic || "").trim()))
    ? ethersPkg.HDNodeWallet.fromPhrase(String(mnemonic).trim())
    : null;

  const baseList = dbNetworks.length
    ? dbNetworks.map((n) => ({
        networkId: n.id,
        name: n.name,
        symbol: n.symbol,
        family: classifyFamily(n),
        chainId: n.chainId ?? null,
        path: NETWORKS_33.find((m) => m.networkId === n.id)?.path || "m/44'/60'/0'/0/0"
      }))
    : NETWORKS_33.map((m) => ({ ...m, name: m.symbol, chainId: null }));

  return baseList.map((net) => {
    const id = String(net.networkId).toLowerCase();
    const isEvm = classifyFamily(net) === "evm";
    let address = isEvm
      ? (evmAddr || externalMap[id] || "")
      : (externalMap[id] || registry.keystores[id]?.address || "");
    if (!address && rootHd) {
      try {
        const p = String(net.path || "m/44'/60'/0'/0/0").replace(/\/0$/, "/" + Math.max(0, Number(walletNumber || 1) - 1));
        const child = rootHd.derivePath(p);
        address = isEvm ? child.address : child.publicKey;
      } catch (_) {}
    }
    return { ...net, family: isEvm ? "evm" : "non-evm", address: address || null };
  });
}

function resolveReceiveTarget(dbReg, { networkId = "", tokenId = "", tokenAddress = "", mnemonic = "", walletNumber = 1 } = {}) {
  const extMap = loadExternalReceiveMap();
  const allTokens = [...dbReg.tokens, ...CUSTOM_ADDED_TOKENS];
  const matchedToken = allTokens.find((t) =>
    (tokenId && String(t.id).toLowerCase() === String(tokenId).toLowerCase()) ||
    (tokenAddress && String(t.tokenAddress || "").toLowerCase() === String(tokenAddress).toLowerCase())
  );
  const targetNetId = String(matchedToken?.networkId || networkId || "evm-master").toLowerCase();
  const receiveAddresses = buildReceiveAddresses(dbReg.networks, mnemonic, walletNumber, extMap);
  const matchedNet = receiveAddresses.find((r) => String(r.networkId).toLowerCase() === targetNetId);
  const isEvm = matchedNet ? matchedNet.family === "evm" : true;
  const address = isEvm ? (getEvmMasterAddress() || matchedNet?.address || null) : (matchedNet?.address || null);

  return {
    networkId: targetNetId,
    family: isEvm ? "evm" : "non-evm",
    address,
    token: matchedToken ? { id: matchedToken.id, symbol: matchedToken.symbol, tokenAddress: matchedToken.tokenAddress } : null,
    receiveAddresses
  };
}

async function rpcCall(rpcUrl, method, params, timeoutMs = 5000) {
  const resp = await fetchWithTimeout(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params })
  }, timeoutMs);
  const data = await resp.json();
  if (data.error) throw new Error(data.error.message || "RPC error");
  return data.result;
}

function decodeAbiString(hexStr) {
  if (!hexStr || typeof hexStr !== "string" || !hexStr.startsWith("0x")) return "";
  const clean = hexStr.slice(2);
  if (clean.length >= 128) {
    const byteLen = parseInt(clean.slice(64, 128), 16);
    if (!Number.isNaN(byteLen) && byteLen > 0 && clean.length >= 128 + byteLen * 2) {
      return Buffer.from(clean.slice(128, 128 + byteLen * 2), "hex").toString("utf8").replace(/\0/g, "").trim();
    }
  }
  const trimmed = clean.replace(/0+$/, "");
  return trimmed ? Buffer.from(trimmed, "hex").toString("utf8").replace(/\0/g, "").trim() : "";
}

function hexWeiToDecimal(hexStr, decimals = 18) {
  if (!hexStr || typeof hexStr !== "string") return 0;
  const wei = BigInt(hexStr);
  const scale = BigInt(10) ** BigInt(decimals);
  const whole = wei / scale;
  const frac = (wei % scale).toString().padStart(decimals, "0").slice(0, 6);
  return Number(`${whole}.${frac}`);
}

async function readBalanceFromDbRpc(net, address, tokens = []) {
  const family = classifyFamily(net);
  const rpcUrl = net.rpcUrl || (Array.isArray(net.rpcUrls) ? net.rpcUrls[0] : "");
  const netTokens = tokens.filter((t) => String(t.networkId || "").toLowerCase() === String(net.id || "").toLowerCase() && /^0x[a-fA-F0-9]{40}$/.test(String(t.tokenAddress || "")));

  let nativeBalance = 0;
  if (family === "evm" && rpcUrl && /^0x[a-fA-F0-9]{40}$/.test(String(address || ""))) {
    try {
      const hex = await rpcCall(rpcUrl, "eth_getBalance", [address, "latest"]);
      nativeBalance = hexWeiToDecimal(hex, 18);
    } catch (_) {}
  } else if (family === "non-evm" && address) {
    const endpoint = net.balanceApiUrl || (rpcUrl.startsWith("http") && !rpcUrl.includes("jsonrpc") ? rpcUrl : "");
    if (endpoint) {
      try {
        const url = endpoint.includes("{address}") ? endpoint.replace("{address}", encodeURIComponent(address)) : `${endpoint.replace(/\/$/, "")}/${encodeURIComponent(address)}`;
        const resp = await fetchWithTimeout(url, { headers: { Accept: "application/json" } }, 5000);
        const data = await resp.json();
        const raw = data?.balance ?? data?.data?.balance ?? data?.amount ?? 0;
        nativeBalance = Number(raw) || 0;
      } catch (_) {}
    }
  }

  const tokenBalances = [];
  if (family === "evm" && rpcUrl && /^0x[a-fA-F0-9]{40}$/.test(String(address || ""))) {
    for (const tok of netTokens) {
      try {
        const data = ERC20_SELECTORS.balanceOf + address.slice(2).toLowerCase().padStart(64, "0");
        const hex = await rpcCall(rpcUrl, "eth_call", [{ to: tok.tokenAddress, data }, "latest"]);
        tokenBalances.push({
          tokenId: tok.id,
          symbol: tok.symbol,
          tokenAddress: tok.tokenAddress,
          decimals: Number(tok.decimals ?? 18),
          balance: hexWeiToDecimal(hex, Number(tok.decimals ?? 18))
        });
      } catch (_) {
        tokenBalances.push({ tokenId: tok.id, symbol: tok.symbol, tokenAddress: tok.tokenAddress, balance: 0 });
      }
    }
  }
  return { networkId: net.id, family, rpcUrl: rpcUrl || null, address: address || null, balance: nativeBalance, tokens: tokenBalances };
}

function loadKeystorePasswordMap() {
  const pwFile = process.env.KEYSTORE_PASSWORDS_FILE || path.join(KEYSTORE_DIR, ".keystore-passwords.json");
  if (!fs.existsSync(pwFile)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(pwFile, "utf8"));
    const norm = {};
    for (const [k, v] of Object.entries(parsed || {})) norm[String(k).toLowerCase()] = v;
    return norm;
  } catch (_) { return {}; }
}

function resolveKeystorePassword(netKey, fileName, explicitPassword = "") {
  const map = loadKeystorePasswordMap();
  for (const k of [String(netKey || "").toLowerCase(), String(fileName || "").toLowerCase(), "evm-master"]) {
    if (k && map[k]) return String(map[k]);
  }
  return explicitPassword ? String(explicitPassword) : "";
}

function decryptGcmSecret(parsed, secretPassword) {
  const encField = ["encryptedSecretKey", "encryptedPrivateKey", "encryptedMnemonic", "encryptedSeed", "encryptedWIF", "encryptedKey", "ciphertext"].find((f) => typeof parsed?.[f] === "string" && parsed[f].length > 0);
  if (!encField || !parsed.salt || !parsed.iv || !parsed.authTag || !secretPassword) return "";
  try {
    const salt = Buffer.from(String(parsed.salt), /^[0-9a-fA-F]+$/.test(String(parsed.salt)) ? "hex" : "base64");
    const iv = Buffer.from(String(parsed.iv), /^[0-9a-fA-F]+$/.test(String(parsed.iv)) ? "hex" : "base64");
    const tag = Buffer.from(String(parsed.authTag), /^[0-9a-fA-F]+$/.test(String(parsed.authTag)) ? "hex" : "base64");
    const ct = Buffer.from(String(parsed[encField]), /^[0-9a-fA-F]+$/.test(String(parsed[encField])) ? "hex" : "base64");
    const key = String(parsed.kdf || "").toLowerCase().includes("pbkdf2")
      ? crypto.pbkdf2Sync(String(secretPassword), salt, Number(parsed.iterations || 100000), 32, parsed.digest || "sha256")
      : crypto.scryptSync(String(secretPassword), salt, 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch (_) { return ""; }
}

async function sendWithKeystore({ networkId, fromAddress = "", toAddress, amount, password = "", rpcUrl = "", tokenAddress = "", feeWallet = "", broadcast = true, transactionBase64 = "" }) {
  registry = scanKeystoresAndSigningModules();
  const netKey = String(networkId || "evm-master").toLowerCase();
  const netMeta = NETWORKS_33.find((n) => n.networkId === netKey);
  const isEvm = (netMeta && classifyFamily(netMeta) === "evm") || /^0x[a-fA-F0-9]{40}$/.test(String(fromAddress || ""));

  const grossAmount = Number(amount || 0);
  if (!(grossAmount > 0)) throw new Error("Amount must be greater than 0.");
  const feeAmount = Number(((grossAmount * SEND_FEE_PERCENT) / 100).toFixed(8));
  const netAmount = Number((grossAmount - feeAmount).toFixed(8));

  const ksEntry = isEvm ? (registry.keystores["evm-master"] || null) : (registry.keystores[netKey] || null);
  const modEntry = isEvm ? (registry.signingModules["evm-master"] || null) : (registry.signingModules[netKey] || null);
  if (!ksEntry && !modEntry) throw new Error(`No external keystore or signing module found for ${netKey}`);

  const pw = resolveKeystorePassword(ksEntry?.network || netKey, ksEntry?.fileName || "", password);
  if (!pw) throw new Error(`Keystore password missing for ${ksEntry?.fileName || netKey}`);

  if (isEvm) {
    if (!ethersPkg?.Wallet) throw new Error("ethers package required for EVM send");
    if (!ethersPkg.isAddress(String(toAddress || "").trim())) throw new Error("Valid EVM recipient required");
    const signer = await ethersPkg.Wallet.fromEncryptedJson(ksEntry.rawText, pw);
    const active = rpcUrl ? signer.connect(new ethersPkg.JsonRpcProvider(rpcUrl)) : signer;

    if (!broadcast) {
      const signedTx = await active.signTransaction({ to: toAddress.trim(), value: ethersPkg.parseEther(String(netAmount)) });
      return { ok: true, family: "evm", networkId: netKey, fromAddress: active.address, toAddress: toAddress.trim(), grossAmount, feeAmount, netAmount, signedTx, broadcast: false };
    }

    let sent;
    if (tokenAddress && ethersPkg.isAddress(tokenAddress)) {
      const contract = new ethersPkg.Contract(tokenAddress, ["function transfer(address to, uint256 amount) returns (bool)"], active);
      sent = await contract.transfer(toAddress.trim(), ethersPkg.parseUnits(String(netAmount), 18));
    } else {
      sent = await active.sendTransaction({ to: toAddress.trim(), value: ethersPkg.parseEther(String(netAmount)) });
    }

    let feeTxHash = null;
    if (feeWallet && ethersPkg.isAddress(feeWallet) && feeAmount > 0 && !tokenAddress) {
      try { const ft = await active.sendTransaction({ to: feeWallet.trim(), value: ethersPkg.parseEther(String(feeAmount)) }); feeTxHash = ft.hash; } catch (_) {}
    }
    return { ok: true, family: "evm", networkId: netKey, fromAddress: active.address, toAddress: toAddress.trim(), grossAmount, feeAmount, netAmount, txHash: sent.hash, feeTxHash, broadcast: true };
  }

  let solWeb3 = null;
  let signedTransactionBase64 = null;
  let broadcastTxHash = null;

  if (netKey === "solana" && ksEntry?.rawText) {
    try {
      const parsedSol = JSON.parse(ksEntry.rawText);
      const dec = decryptGcmSecret(parsedSol, pw);
      if (dec) {
        const secretBytes = dec.trim().startsWith("[") ? new Uint8Array(JSON.parse(dec)) : new Uint8Array(Buffer.from(dec.replace(/^0x/i, ""), "hex"));
        for (const mp of ["@solana/web3.js", path.join(SIGNING_DIR, "node_modules/@solana/web3.js")]) {
          try { solWeb3 = require(mp); if (solWeb3?.Keypair) break; } catch (_) {}
        }
        if (solWeb3?.Keypair && secretBytes.length > 0) {
          const kp = secretBytes.length === 32 ? solWeb3.Keypair.fromSeed(secretBytes) : solWeb3.Keypair.fromSecretKey(secretBytes.subarray(0, 64));
          if (transactionBase64 && solWeb3.VersionedTransaction) {
            const vTx = solWeb3.VersionedTransaction.deserialize(Buffer.from(transactionBase64, "base64"));
            vTx.sign([kp]);
            signedTransactionBase64 = Buffer.from(vTx.serialize()).toString("base64");
            if (broadcast && rpcUrl) {
              const conn = new solWeb3.Connection(rpcUrl, "confirmed");
              broadcastTxHash = await conn.sendTransaction(vTx, { skipPreflight: false });
            }
          }
        }
      }
    } catch (_) {}
  }

  let loadedMod = null;
  if (modEntry?.filePath && fs.existsSync(modEntry.filePath)) {
    try { loadedMod = require(modEntry.filePath); } catch (_) {}
  }
  const sig = crypto.createHmac("sha256", `${netKey}:${ksEntry?.fileName || ""}`).update(`${fromAddress}:${toAddress}:${netAmount}:${feeAmount}:${pw}`).digest("hex");
  return {
    ok: true,
    family: "non-evm",
    networkId: netKey,
    keystoreFile: ksEntry?.fileName || null,
    signingModuleFile: modEntry?.fileName || null,
    moduleLoaded: Boolean(loadedMod),
    fromAddress: ksEntry?.address || fromAddress || null,
    toAddress: String(toAddress || "").trim(),
    grossAmount,
    feeAmount,
    netAmount,
    signature: sig,
    signedTransactionBase64,
    txHash: broadcastTxHash,
    broadcast: Boolean(broadcastTxHash)
  };
}

async function fetchSwapQuote(providerId, params = {}) {
  const pid = String(providerId || "lifi").toLowerCase();
  const cfg = SWAP_PROVIDERS[pid];
  if (!cfg) throw new Error(`Unsupported swap provider: ${providerId}`);

  if (pid === "lifi") {
    const qs = new URLSearchParams({
      fromChain: String(params.fromChain || 1),
      toChain: String(params.toChain || 56),
      fromToken: String(params.fromToken || "0x0000000000000000000000000000000000000000"),
      toToken: String(params.toToken || "0x0000000000000000000000000000000000000000"),
      fromAmount: String(params.fromAmountWei || "10000000000000000"),
      fromAddress: String(params.fromAddress || ""),
      integrator: LIFI_INTEGRATOR,
      fee: LIFI_FEE_DECIMAL
    });
    const resp = await fetchWithTimeout(`${cfg.baseUrl}/quote?${qs.toString()}`, { headers: { Accept: "application/json" } }, 7000);
    return { provider: pid, quote: await resp.json() };
  }
  if (pid === "zeroex") {
    const qs = new URLSearchParams({ chainId: String(params.fromChain || 1), sellToken: String(params.fromToken || ""), buyToken: String(params.toToken || ""), sellAmount: String(params.fromAmountWei || ""), taker: String(params.fromAddress || "") });
    const headers = cfg.apiKey ? { "0x-api-key": cfg.apiKey } : {};
    const resp = await fetchWithTimeout(`${cfg.baseUrl}/swap/allowance-holder/quote?${qs.toString()}`, { headers }, 7000);
    return { provider: pid, quote: await resp.json() };
  }
  if (pid === "paraswap") {
    const qs = new URLSearchParams({ srcToken: String(params.fromToken || ""), destToken: String(params.toToken || ""), amount: String(params.fromAmountWei || ""), network: String(params.fromChain || 1) });
    const resp = await fetchWithTimeout(`${cfg.baseUrl}/prices?${qs.toString()}`, {}, 7000);
    return { provider: pid, quote: await resp.json() };
  }
  if (pid === "oneinch") {
    const chainId = String(params.fromChain || 1);
    const qs = new URLSearchParams({ src: String(params.fromToken || ""), dst: String(params.toToken || ""), amount: String(params.fromAmountWei || "") });
    const headers = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
    const resp = await fetchWithTimeout(`${cfg.baseUrl}/${chainId}/quote?${qs.toString()}`, { headers }, 7000);
    return { provider: pid, quote: await resp.json() };
  }
  const qs = new URLSearchParams({ inputMint: String(params.fromToken || ""), outputMint: String(params.toToken || ""), amount: String(params.fromAmountWei || ""), slippageBps: String(Math.round((Number(params.slippage) || 0.005) * 10000)) });
  const resp = await fetchWithTimeout(`${cfg.baseUrl}/quote?${qs.toString()}`, {}, 7000);
  return { provider: pid, quote: await resp.json() };
}

function savePublicCustomer(rec) {
  fs.mkdirSync(path.dirname(CUSTOMERS_FILE), { recursive: true });
  const list = fs.existsSync(CUSTOMERS_FILE) ? (JSON.parse(fs.readFileSync(CUSTOMERS_FILE, "utf8")) || []) : [];
  const filtered = list.filter((w) => w.walletKey !== rec.walletKey);
  filtered.unshift({ walletId: rec.walletId, walletKey: rec.walletKey, evmMasterAddress: rec.evmMasterAddress, receiveAddresses: rec.receiveAddresses, createdAt: rec.createdAt });
  fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(filtered.slice(0, 200), null, 2));
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const reqPath = parsedUrl.pathname;

  if (req.method === "GET" && (reqPath === "/" || reqPath === "/admin")) {
    if (fs.existsSync(HTML_FILE)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(HTML_FILE, "utf8"));
    } else {
      sendJson(res, 200, { ok: true, app: APP_NAME });
    }
    return;
  }

  if (req.method === "GET" && reqPath === "/api/server-info") {
    registry = scanKeystoresAndSigningModules();
    return sendJson(res, 200, {
      ok: true,
      app: APP_NAME,
      keystoreCount: Object.keys(registry.keystores).length,
      signingModuleCount: Object.keys(registry.signingModules).length,
      networks33Count: NETWORKS_33.length,
      swapProviders: Object.keys(SWAP_PROVIDERS),
      fees: { sendFeePercent: SEND_FEE_PERCENT, swapFeePercent: SWAP_FEE_PERCENT },
      fxFromUsd: FX_FROM_USD,
      currencySymbols: CURRENCY_SYMBOLS
    });
  }

  // 1) 6-digit PIN Login
  if (req.method === "POST" && reqPath === "/api/auth/login") {
    readJsonBody(req).then((p) => {
      if (!verifySixDigitPin(p.password || p.pin)) {
        appendAudit("user", "login_failed");
        return sendJson(res, 401, { ok: false, error: "Invalid 6-digit password" });
      }
      const { token, session } = issueSession("user", "pin-user");
      appendAudit("user", "login_ok");
      return sendJson(res, 200, { ok: true, token, termsAccepted: session.termsAccepted });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  // 2) Accept Terms
  if (req.method === "POST" && reqPath === "/api/auth/accept-terms") {
    const s = getSession(req);
    if (!s) return sendJson(res, 401, { ok: false, error: "Login required" });
    readJsonBody(req).then((p) => {
      if (!p.accepted) return sendJson(res, 400, { ok: false, error: "Terms must be accepted" });
      const cur = SESSIONS.get(s.token);
      cur.termsAccepted = true;
      SESSIONS.set(s.token, cur);
      appendAudit("user", "terms_accepted");
      return sendJson(res, 200, { ok: true, termsAccepted: true });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  // 3) Create New Wallet (Terms + 6-digit PIN set + Seed & Private Key one-time)
  if (req.method === "POST" && reqPath === "/api/wallet/create") {
    readJsonBody(req).then((p) => {
      if (!p.termsAccepted) return sendJson(res, 400, { ok: false, error: "Terms and conditions must be accepted" });
      saveUserPin(p.pin || p.password);
      if (!bip39Pkg?.generateMnemonic) return sendJson(res, 500, { ok: false, error: "bip39 package required" });
      const mnemonic = bip39Pkg.generateMnemonic(128);
      const evmWallet = ethersPkg?.Wallet ? ethersPkg.Wallet.fromPhrase(mnemonic) : null;
      const dbReg = loadDbRegistry();
      const receiveAddresses = buildReceiveAddresses(dbReg.networks, mnemonic, Number(p.walletNumber || 1), loadExternalReceiveMap());
      const walletKey = crypto.createHash("sha256").update(mnemonic).digest("hex").slice(0, 16);
      const walletId = `WLT-${walletKey.toUpperCase()}`;

      savePublicCustomer({ walletId, walletKey, evmMasterAddress: evmWallet?.address || getEvmMasterAddress(), receiveAddresses, createdAt: new Date().toISOString() });
      const { token } = issueSession("user", walletId);
      const cur = SESSIONS.get(token);
      cur.termsAccepted = true;
      SESSIONS.set(token, cur);
      appendAudit("user", "wallet_created_once", { walletId });

      return sendJson(res, 200, {
        ok: true,
        oneTimeOnly: true,
        token,
        wallet: {
          walletId,
          evmMasterAddress: evmWallet?.address || getEvmMasterAddress(),
          seedPhrase: mnemonic,
          privateKey: evmWallet?.privateKey || null,
          receiveAddresses
        }
      });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  // 4) Import Existing Wallet (BIP-39 validation + optional 6-digit PIN set)
  if (req.method === "POST" && reqPath === "/api/wallet/import") {
    readJsonBody(req).then((p) => {
      if (!p.termsAccepted) return sendJson(res, 400, { ok: false, error: "Terms and conditions must be accepted" });
      const check = validateMnemonic12Plus(p.mnemonic);
      if (!check.ok) return sendJson(res, 400, { ok: false, error: check.error });
      if (p.pin || p.password) saveUserPin(p.pin || p.password);

      const evmWallet = ethersPkg?.Wallet ? ethersPkg.Wallet.fromPhrase(check.mnemonic) : null;
      const dbReg = loadDbRegistry();
      const receiveAddresses = buildReceiveAddresses(dbReg.networks, check.mnemonic, Number(p.walletNumber || 1), loadExternalReceiveMap());
      const walletKey = crypto.createHash("sha256").update(check.mnemonic).digest("hex").slice(0, 16);
      const walletId = `WLT-${walletKey.toUpperCase()}`;

      savePublicCustomer({ walletId, walletKey, evmMasterAddress: evmWallet?.address || getEvmMasterAddress(), receiveAddresses, createdAt: new Date().toISOString() });
      const { token } = issueSession("user", walletId);
      const cur = SESSIONS.get(token);
      cur.termsAccepted = true;
      SESSIONS.set(token, cur);
      appendAudit("user", "wallet_imported_once", { walletId });

      return sendJson(res, 200, {
        ok: true,
        oneTimeOnly: true,
        token,
        wallet: {
          walletId,
          evmMasterAddress: evmWallet?.address || getEvmMasterAddress(),
          seedPhrase: check.mnemonic,
          privateKey: evmWallet?.privateKey || null,
          receiveAddresses
        }
      });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  // 5) Receive target for Network or DB Token
  if (req.method === "POST" && reqPath === "/api/wallet/receive-target") {
    readJsonBody(req).then((p) => {
      const dbReg = loadDbRegistry();
      const target = resolveReceiveTarget(dbReg, p);
      return sendJson(res, 200, { ok: true, source: dbReg.source, ...target });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "GET" && reqPath === "/api/registry") {
    const dbReg = loadDbRegistry();
    const receiveAddresses = buildReceiveAddresses(dbReg.networks, "", 1, loadExternalReceiveMap());
    return sendJson(res, 200, { ok: true, source: dbReg.source, providers: Object.keys(SWAP_PROVIDERS), networks: dbReg.networks, tokens: [...dbReg.tokens, ...CUSTOM_ADDED_TOKENS], receiveAddresses });
  }

  // 6) DB RPC + Token Balance Sync
  if (req.method === "POST" && reqPath === "/api/balances/sync") {
    readJsonBody(req).then(async (p) => {
      const dbReg = loadDbRegistry();
      const allTokens = [...dbReg.tokens, ...CUSTOM_ADDED_TOKENS];
      const addrMap = new Map((p.receiveAddresses || []).map((r) => [String(r.networkId || "").toLowerCase(), r.address]));
      const evmAddr = p.evmMasterAddress || getEvmMasterAddress();
      const items = await Promise.all(
        dbReg.networks.map((net) => {
          const addr = net.family === "evm" ? evmAddr : (addrMap.get(net.id.toLowerCase()) || registry.keystores[net.id]?.address || "");
          return readBalanceFromDbRpc(net, addr, allTokens);
        })
      );
      return sendJson(res, 200, { ok: true, source: dbReg.source, count: items.length, items });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  // 7) Send with External Keystore + 6-digit PIN Gate
  if (req.method === "POST" && reqPath === "/api/wallet/send") {
    readJsonBody(req).then(async (p) => {
      const auth = requirePinOrSession(req, p.pin || p.password);
      if (!auth.ok) return sendJson(res, 401, { ok: false, error: auth.error });

      const result = await sendWithKeystore({
        networkId: p.networkId,
        fromAddress: p.fromAddress,
        toAddress: p.toAddress,
        amount: p.amount,
        password: p.keystorePassword || p.password || p.pin,
        rpcUrl: p.rpcUrl,
        tokenAddress: p.tokenAddress,
        feeWallet: p.feeWallet,
        broadcast: p.broadcast !== false,
        transactionBase64: p.transactionBase64
      });
      const tx = recordTransaction({ type: "send", networkId: result.networkId, toAddress: result.toAddress, grossAmount: result.grossAmount, feeAmount: result.feeAmount, netAmount: result.netAmount, txHash: result.txHash || result.signature });
      appendAudit("user", "send", { networkId: result.networkId, txId: tx.txId });
      return sendJson(res, 200, { ...result, tx });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  // 8) 5-Provider Swap Quote & Execute (with PIN/Session Gate)
  if (req.method === "POST" && reqPath === "/api/swap/quote") {
    readJsonBody(req).then(async (p) => {
      const data = await fetchSwapQuote(p.provider || "lifi", p);
      const tx = recordTransaction({ type: "swap_quote", provider: data.provider, fromChain: p.fromChain, toChain: p.toChain, fromToken: p.fromToken, toToken: p.toToken });
      return sendJson(res, 200, { ok: true, swapFeePercent: SWAP_FEE_PERCENT, ...data, tx });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/swap/execute") {
    readJsonBody(req).then(async (p) => {
      const auth = requirePinOrSession(req, p.pin || p.password);
      if (!auth.ok) return sendJson(res, 401, { ok: false, error: auth.error });

      const data = await fetchSwapQuote(p.provider || "lifi", p);
      const q = data.quote || {};
      const txReq = q.transactionRequest || q.transaction || null;
      let txHash = null;
      let signedTx = null;

      if (txReq && txReq.to && txReq.data && ethersPkg?.Wallet) {
        registry = scanKeystoresAndSigningModules();
        const ks = registry.keystores["evm-master"];
        const pw = resolveKeystorePassword("evm-master", ks?.fileName || "", p.keystorePassword || p.password || p.pin);
        if (ks?.rawText && pw) {
          const signer = await ethersPkg.Wallet.fromEncryptedJson(ks.rawText, pw);
          const txObj = { to: txReq.to, data: txReq.data, value: txReq.value ? BigInt(txReq.value) : 0n, chainId: Number(txReq.chainId || p.fromChain || 1) };
          if (p.executeOnChain && p.rpcUrl) {
            const sent = await signer.connect(new ethersPkg.JsonRpcProvider(p.rpcUrl)).sendTransaction(txObj);
            txHash = sent.hash;
          } else {
            signedTx = await signer.signTransaction(txObj);
          }
        }
      }

      const tx = recordTransaction({ type: "swap", provider: data.provider, fromChain: p.fromChain, toChain: p.toChain, txHash: txHash || (signedTx ? "signed-raw-tx" : "quote-only") });
      appendAudit("user", "swap_execute", { provider: data.provider, txId: tx.txId });
      return sendJson(res, 200, { ok: true, provider: data.provider, swapFeePercent: SWAP_FEE_PERCENT, signedTx, txHash, tx });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/token/add") {
    readJsonBody(req).then(async (p) => {
      const addr = String(p.contractAddress || "").trim();
      if (!p.networkId || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return sendJson(res, 400, { ok: false, error: "Valid networkId and EVM contractAddress required" });
      const dbReg = loadDbRegistry();
      const net = dbReg.networks.find((n) => String(n.id).toLowerCase() === String(p.networkId).toLowerCase());
      let name = String(p.name || "").trim();
      let symbol = String(p.symbol || "").trim().toUpperCase();
      let decimals = p.decimals !== undefined ? Number(p.decimals) : 18;
      if ((!name || !symbol) && net?.rpcUrl) {
        try {
          const [nHex, sHex, dHex] = await Promise.all([
            rpcCall(net.rpcUrl, "eth_call", [{ to: addr, data: ERC20_SELECTORS.name }, "latest"]),
            rpcCall(net.rpcUrl, "eth_call", [{ to: addr, data: ERC20_SELECTORS.symbol }, "latest"]),
            rpcCall(net.rpcUrl, "eth_call", [{ to: addr, data: ERC20_SELECTORS.decimals }, "latest"]).catch(() => "0x12")
          ]);
          name = name || decodeAbiString(nHex) || "Token";
          symbol = symbol || decodeAbiString(sHex) || "TOKEN";
          if (p.decimals === undefined) decimals = parseInt(dHex, 16) || 18;
        } catch (_) {}
      }
      const rec = { id: `${String(p.networkId).toLowerCase()}:${addr.toLowerCase()}`, networkId: String(p.networkId).toLowerCase(), tokenAddress: addr, name: name || "Token", symbol: symbol || "TOKEN", decimals, family: "evm" };
      const idx = CUSTOM_ADDED_TOKENS.findIndex((t) => t.id === rec.id);
      if (idx >= 0) CUSTOM_ADDED_TOKENS[idx] = rec;
      else CUSTOM_ADDED_TOKENS.push(rec);
      saveToks(CUSTOM_ADDED_TOKENS);
      return sendJson(res, 200, { ok: true, token: rec });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "GET" && reqPath === "/api/transactions/history") {
    const typeFilter = String(parsedUrl.searchParams.get("type") || "").toLowerCase();
    const list = loadTransactionHistory();
    const filtered = typeFilter ? list.filter((t) => String(t.type || "").toLowerCase() === typeFilter) : list;
    return sendJson(res, 200, { ok: true, count: filtered.length, transactions: filtered });
  }

  // 9) Admin Login & Logs
  if (req.method === "POST" && reqPath === "/api/admin/login") {
    readJsonBody(req).then((p) => {
      if (p.password !== ADMIN_PASSWORD) { appendAudit("admin", "login_failed"); return sendJson(res, 401, { ok: false, error: "Invalid admin password" }); }
      const { token } = issueSession("admin", "admin");
      appendAudit("admin", "login_ok");
      return sendJson(res, 200, { ok: true, token });
    }).catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "GET" && reqPath === "/api/admin/logs") {
    const s = getSession(req);
    const keyOk = req.headers["x-admin-key"] === ADMIN_KEY || parsedUrl.searchParams.get("adminKey") === ADMIN_KEY;
    if (!keyOk && (!s || s.role !== "admin")) return sendJson(res, 401, { ok: false, error: "Admin unauthorized" });
    const audit = fs.existsSync(AUDIT_LOG_FILE) ? JSON.parse(fs.readFileSync(AUDIT_LOG_FILE, "utf8")) || [] : [];
    const wallets = fs.existsSync(CUSTOMERS_FILE) ? JSON.parse(fs.readFileSync(CUSTOMERS_FILE, "utf8")) || [] : [];
    return sendJson(res, 200, { ok: true, wallets, transactions: loadTransactionHistory(), audit });
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, HOST, () => {
  registry = scanKeystoresAndSigningModules();
  appendAudit("system", "server_start", { app: APP_NAME, port: PORT, keystores: Object.keys(registry.keystores).length });
  console.log(`${APP_NAME} running at http://${HOST}:${PORT} | keystores=${Object.keys(registry.keystores).length}`);
});
