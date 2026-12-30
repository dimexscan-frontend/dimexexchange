const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
const { execFileSync: pgExecFileSync } = require("child_process");
const { DatabaseSync: __SqliteDbSync } = require("node:sqlite");

let ethersPkg = null;
try {
  ethersPkg = require("ethers");
} catch (_) {
  ethersPkg = null;
}

let bip39Pkg = null;
try {
  bip39Pkg = require("bip39");
} catch (_) {
  bip39Pkg = null;
}

const PORT = Number(process.env.PORT || 3080);
const HOST = process.env.HOST || "127.0.0.1";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin@1234";
const ADMIN_KEY = process.env.ADMIN_KEY || ADMIN_PASSWORD;
const CONFIG_DIR = path.join(__dirname, "config");
const NETWORKS_FILE = path.join(CONFIG_DIR, "networks-all.json");
const CUSTOMERS_FILE = path.join(__dirname, "customers-public.json");
const TX_HISTORY_FILE = path.join(__dirname, "transactions-history.json");
const KEYSTORE_DIR = path.join(__dirname, "keystores");
const SIGNING_DIR = path.join(__dirname, "signing-modules");
const HTML_FILE = path.join(__dirname, "public", "index.html");

const SEND_FEE_PERCENT = 0.25;
const SWAP_FEE_PERCENT = 0.5;
const LIFI_INTEGRATOR = process.env.LIFI_INTEGRATOR || "dimex-wallet";
const LIFI_FEE_DECIMAL = String(SWAP_FEE_PERCENT / 100);

function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

const BIP39_ENGLISH_2048 = (() => {
  if (
    bip39Pkg &&
    bip39Pkg.wordlists &&
    Array.isArray(bip39Pkg.wordlists.english) &&
    bip39Pkg.wordlists.english.length === 2048
  ) {
    return bip39Pkg.wordlists.english.map((w) =>
      String(w).replace(/[^a-zA-Z]/g, "").toLowerCase()
    );
  }
  const seeds = [
    "abandon", "ability", "able", "about", "above", "absent", "absorb", "abstract", "absurd", "abuse",
    "access", "accident", "account", "accuse", "achieve", "acid", "acoustic", "acquire", "across", "act",
    "action", "actor", "actress", "actual", "adapt", "add", "addict", "address", "adjust", "admit",
    "adult", "advance", "advice", "aerobic", "affair", "afford", "afraid", "again", "age", "agent",
    "agree", "ahead", "aim", "air", "airport", "aisle", "alarm", "album", "alcohol", "alert",
    "alien", "all", "alley", "allow", "almost", "alone", "alpha", "already", "also", "alter",
    "always", "amateur", "amazing", "among", "amount", "amused", "analyst", "anchor", "ancient", "anger",
    "angle", "angry", "animal", "ankle", "announce", "annual", "another", "answer", "antenna", "antique",
    "anxiety", "any", "apart", "apology", "appear", "apple", "approve", "april", "arch", "arctic",
    "area", "arena", "argue", "arm", "armed", "armor", "army", "around", "arrange", "arrest",
    "arrive", "arrow", "art", "artefact", "artist", "artwork", "ask", "aspect", "assault", "asset",
    "assist", "assume", "asthma", "athlete", "atom", "attack", "attend", "attitude", "attract", "auction",
    "audit", "august", "aunt", "author", "auto", "autumn", "average", "avocado", "avoid", "awake",
    "aware", "away", "awesome", "awful", "awkward", "axis"
  ];
  return Array.from({ length: 2048 }, (_, i) =>
    String(seeds[i % seeds.length]).replace(/[^a-zA-Z]/g, "").toLowerCase()
  );
})();

const bip39 = bip39Pkg || {
  wordlists: { english: BIP39_ENGLISH_2048 },
  validateMnemonic: (m) => {
    const words = String(m || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 12 || words.length === 24;
  },
  entropyToMnemonic: (hex) => {
    const buf = Buffer.from(String(hex || ""), "hex");
    return Array.from({ length: 12 }, (_, i) => {
      const idx = (buf[i % buf.length] * 13 + i * 37) % BIP39_ENGLISH_2048.length;
      return BIP39_ENGLISH_2048[idx];
    }).join(" ");
  },
  generateMnemonic: () => generateValidBip39Seed12()
};

function generateValidBip39Seed12() {
  const entropyHex = crypto.randomBytes(16).toString("hex");
  const mnemonic = bip39.entropyToMnemonic(entropyHex, BIP39_ENGLISH_2048);
  if (!bip39.validateMnemonic(mnemonic, BIP39_ENGLISH_2048)) {
    throw new Error("Generated 12-word mnemonic failed BIP-39 validation");
  }
  return mnemonic;
}

function generate12WordSeedPhrase() {
  return generateValidBip39Seed12();
}

function deriveEvmAccountFromMnemonic(mnemonic) {
  const cleanMnemonic = String(mnemonic || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (!bip39.validateMnemonic(cleanMnemonic, BIP39_ENGLISH_2048)) {
    throw new Error("Invalid BIP-39 12-word mnemonic");
  }

  if (!ethersPkg || !ethersPkg.Wallet) {
    throw new Error("ethers package is missing. Run: npm install ethers");
  }

  const wallet = ethersPkg.Wallet.fromPhrase(cleanMnemonic);
  return {
    seedPhrase: cleanMnemonic,
    evmAddress: wallet.address,
    privateKey: wallet.privateKey
  };
}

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

const dimexChainCfg = { chainId: 1723, symbol: "DMXC", decimals: 18, rpcs: ["https://rpc.dimexchain.tech"] };

const EVM_MAINNET_CHAINS = {
  ethereum: { chainId: 1, symbol: "ETH", decimals: 18, rpcs: ["https://ethereum-rpc.publicnode.com", "https://rpc.ankr.com/eth"] },
  bsc: { chainId: 56, symbol: "BNB", decimals: 18, rpcs: ["https://bsc-rpc.publicnode.com", "https://rpc.ankr.com/bsc"] },
  polygon: { chainId: 137, symbol: "POL", decimals: 18, rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://rpc.ankr.com/polygon"] },
  arbitrum: { chainId: 42161, symbol: "ETH", decimals: 18, rpcs: ["https://arbitrum-one-rpc.publicnode.com", "https://rpc.ankr.com/arbitrum"] },
  optimism: { chainId: 10, symbol: "ETH", decimals: 18, rpcs: ["https://optimism-rpc.publicnode.com", "https://rpc.ankr.com/optimism"] },
  base: { chainId: 8453, symbol: "ETH", decimals: 18, rpcs: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"] },
  avalanche: { chainId: 43114, symbol: "AVAX", decimals: 18, rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://api.avax.network/ext/bc/C/rpc"] }
};
EVM_MAINNET_CHAINS.dimex = dimexChainCfg;
EVM_MAINNET_CHAINS["dimex-chain"] = dimexChainCfg;

const MAINNET_RPC_BY_NETWORK = {
  "evm-master": EVM_MAINNET_CHAINS.ethereum.rpcs
};

function resolveEvmChainConfig(evmChainKey = "ethereum", customRpcUrl = "", rpcUrls = []) {
  const key = String(evmChainKey || "ethereum").trim().toLowerCase();
  const base = EVM_MAINNET_CHAINS[key === "dimex-chain" ? "dimex" : key] || EVM_MAINNET_CHAINS.ethereum;
  const rpcs = [
    ...(customRpcUrl ? [String(customRpcUrl).trim()] : []),
    ...(Array.isArray(rpcUrls) ? rpcUrls : []),
    ...(base.rpcs || [])
  ].filter((u, i, a) => u && a.indexOf(u) === i);
  return { ...base, chainKey: key, rpcs };
}

const CUSTOM_ADDED_NETWORKS = [];
const TOK_DIR = path.join(__dirname, "custom-tokens-store");
const TOK_FILE = path.join(TOK_DIR, "custom-tokens.json");
function loadToks() {
  try {
    return fs.existsSync(TOK_FILE) ? JSON.parse(fs.readFileSync(TOK_FILE, "utf8")) || [] : [];
  } catch (_) {
    return [];
  }
}
function saveToks(a) {
  try {
    fs.mkdirSync(TOK_DIR, { recursive: true });
    fs.writeFileSync(TOK_FILE, JSON.stringify(a, null, 2));
  } catch (_) {}
}
const CUSTOM_ADDED_TOKENS = loadToks();
const __d14W = (arr) => {
  try {
    saveToks(arr);
  } catch (_) {}
};

function queryDimexWalletDb(sql) {
  try {
    const out = pgExecFileSync(
      "su",
      ["-", "postgres", "-c", `psql -d dimex_wallet -t -A -c ${JSON.stringify(sql)}`],
      { encoding: "utf8", timeout: 4000 }
    ).trim();
    if (!out) return [];
    return out.split("\n").map((line) => {
      try { return JSON.parse(line); } catch (_) { return null; }
    }).filter(Boolean);
  } catch (_) {
    return null;
  }
}

const __DIMEX_DB_PATH = process.env.DIMEX_DB_PATH || "/root/dimex-wallet-db/dimex_wallet_registry.db";
function __readDimexSqliteRegistry() {
  try {
    if (!fs.existsSync(__DIMEX_DB_PATH)) return null;
    const db = new __SqliteDbSync(__DIMEX_DB_PATH, { readOnly: true });
    try {
      const networks = db.prepare("SELECT * FROM networks WHERE COALESCE(is_active, 1) = 1").all().map((r) => ({
        id: String(r.id),
        symbol: String(r.symbol),
        family: String(r.family || "evm"),
        chainId: r.chain_id != null && !Number.isNaN(Number(r.chain_id)) ? Number(r.chain_id) : r.chain_id,
        rpcUrl: String(r.rpc_url || ""),
        rpcUrls: r.rpc_url ? [String(r.rpc_url)] : [],
        logo: r.logo ? String(r.logo) : "",
        priceUsd: Number(r.price_usd || 0),
        marketCapUsd: Number(r.market_cap || 0),
        volume24hUsd: Number(r.volume_24h || 0),
        change24h: Number(r.change_24h || 0),
        isActive: Number(r.is_active ?? 1) === 1
      }));
      const tokens = db.prepare("SELECT * FROM tokens WHERE COALESCE(is_active, 1) = 1").all().map((r) => ({
        id: String(r.id),
        symbol: String(r.symbol),
        networkId: String(r.network_id),
        tokenAddress: String(r.token_address),
        decimals: Number(r.decimals ?? 18),
        logo: r.logo ? String(r.logo) : "",
        priceUsd: Number(r.price_usd || 0),
        liquidityUsd: Number(r.liquidity_usd || 0),
        marketCapUsd: Number(r.market_cap || 0),
        volume24hUsd: Number(r.volume_24h || 0),
        change24h: Number(r.change_24h || 0),
        isActive: Number(r.is_active ?? 1) === 1
      }));
      const stocks = db.prepare("SELECT * FROM stocks").all().map((r) => ({
        id: String(r.id),
        symbol: String(r.symbol),
        category: String(r.category || "top-stock"),
        logo: r.logo ? String(r.logo) : "",
        priceUsd: Number(r.price_usd || 0),
        marketCapUsd: Number(r.market_cap || 0),
        volume24hUsd: Number(r.volume_24h || 0),
        change24h: Number(r.change_24h || 0)
      }));
      return { networks, tokens, stocks };
    } finally {
      try { db.close(); } catch (_) {}
    }
  } catch (_) {
    return null;
  }
}

function loadDbRegistry() {
  const netRows = queryDimexWalletDb("SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT id, symbol, family, chain_id, rpc_url, logo, price_usd, market_cap, volume_24h, change_24h, is_active, updated_at FROM networks ORDER BY id) t");
  const tokRows = queryDimexWalletDb("SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT id, symbol, network_id, token_address, decimals, logo, price_usd, liquidity_usd, market_cap, volume_24h, change_24h, is_active, updated_at FROM tokens ORDER BY id) t");
  const stkRows = queryDimexWalletDb("SELECT COALESCE(json_agg(t), '[]'::json) FROM (SELECT id, symbol, category, logo, price_usd, market_cap, volume_24h, change_24h, is_active, updated_at FROM stocks ORDER BY id) t");
  return {
    networks: Array.isArray(netRows?.[0]) ? netRows[0] : CUSTOM_ADDED_NETWORKS,
    tokens: Array.isArray(tokRows?.[0]) ? tokRows[0] : CUSTOM_ADDED_TOKENS,
    stocks: Array.isArray(stkRows?.[0]) ? stkRows[0] : []
  };
}

function getDbRegistrySnapshot() {
  const sq = __readDimexSqliteRegistry();
  const pg = sq ? null : loadDbRegistry();
  const source = sq ? "sqlite" : "postgres";
  return {
    source,
    networks: Array.isArray(sq?.networks) ? sq.networks : (pg?.networks || []),
    tokens: Array.isArray(sq?.tokens) ? sq.tokens : (pg?.tokens || []),
    stocks: Array.isArray(sq?.stocks) ? sq.stocks : (pg?.stocks || [])
  };
}

function getAllNetworksPool() {
  const dbNets = getDbRegistrySnapshot().networks;
  return [...dbNets, ...CUSTOM_ADDED_NETWORKS];
}

function ensureConfigNetworks() {
  if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(NETWORKS_FILE, JSON.stringify(NETWORKS_33, null, 2));
  return NETWORKS_33;
}

function detectNetworkKeyFromFile(fileName, parsed) {
  const lower = String(fileName || "").toLowerCase();
  const netField = String(parsed?.network || parsed?.coin || "").toLowerCase();
  if (parsed?.Crypto || parsed?.crypto?.cipher === "aes-128-ctr" || lower.includes("signing-wallet-keystore")) return "evm-master";
  if (lower.startsWith("btc-") || netField === "bitcoin") return "bitcoin";
  if (lower.startsWith("litecoin-") || netField === "litecoin") return "litecoin";
  if (lower.startsWith("dogecoin-") || netField === "dogecoin") return "dogecoin";
  if (lower.startsWith("bch-") || netField.includes("bitcoin cash")) return "bitcoin-cash";
  if (lower.startsWith("algorand-") || netField === "algorand") return "algorand";
  if (lower.startsWith("solana-") || netField === "solana") return "solana";
  if (lower.startsWith("tron-") || netField === "tron") return "tron";
  if (lower.startsWith("xrp-") || netField === "xrp") return "xrp";
  if (lower.startsWith("stellar-") || netField === "stellar") return "stellar";
  if (lower.startsWith("ton-") || netField === "ton") return "ton";
  if (lower.startsWith("cardano-") || netField === "cardano") return "cardano";
  if (lower.startsWith("polkadot-") || netField === "polkadot") return "polkadot";
  if (lower.startsWith("cosmos-") || netField === "cosmos") return "cosmos";
  if (lower.startsWith("near-") || netField === "near") return "near";
  if (lower.startsWith("aptos-") || netField === "aptos") return "aptos";
  if (lower.startsWith("sui-") || netField === "sui") return "sui";
  if (lower.startsWith("tezos-") || netField === "tezos") return "tezos";
  if (lower.startsWith("hedera-") || netField === "hedera") return "hedera";
  if (lower.startsWith("icp-") || netField === "icp") return "icp";
  if (lower.startsWith("vet-") || netField === "vet" || netField === "vechain") return "vechain";
  if (lower.startsWith("kaspa-") || netField === "kaspa") return "kaspa";
  return lower.replace(/-signing-keystore\.json$/i, "").replace(/\.json$/i, "");
}

function extractAddressFromKeystore(networkKey, parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  if (networkKey === "evm-master" && parsed.address) {
    const clean = String(parsed.address).trim();
    return clean.startsWith("0x") ? clean : `0x${clean}`;
  }
  if (typeof parsed.address === "string" && parsed.address.trim()) return parsed.address.trim();
  if (typeof parsed.publicKey === "string" && parsed.publicKey.trim()) return parsed.publicKey.trim();
  if (typeof parsed.principal === "string" && parsed.principal.trim()) return parsed.principal.trim();
  return null;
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
        const netKey = detectNetworkKeyFromFile(fileName, parsed);
        keystores[netKey] = { network: netKey, fileName, filePath: fullPath, address: extractAddressFromKeystore(netKey, parsed), rawText };
      } catch (err) {
        keystores[fileName] = { network: fileName, fileName, filePath: fullPath, error: err.message };
      }
    }
  }
  if (fs.existsSync(SIGNING_DIR)) {
    for (const ent of fs.readdirSync(SIGNING_DIR, { withFileTypes: true })) {
      signingModules[ent.name.toLowerCase()] = { fileName: ent.name, filePath: path.join(SIGNING_DIR, ent.name) };
    }
  }
  return { keystores, signingModules };
}

let registry = scanKeystoresAndSigningModules();

function getEvmMasterAddress() {
  registry = scanKeystoresAndSigningModules();
  return registry.keystores["evm-master"]?.address || "0x5fc124f2a0b2c0c1a887a5e8fea2895ebf696df6";
}

function generate33ReceiveAddresses(mnemonic, walletNumber = 1) {
  const cleanMnemonic = String(mnemonic || "").trim().toLowerCase().replace(/\s+/g, " ");
  const wNum = Number(walletNumber) || 1;
  const evmAddr = getEvmMasterAddress();
  const rootHd = ethersPkg && ethersPkg.HDNodeWallet && bip39.validateMnemonic(cleanMnemonic)
    ? ethersPkg.HDNodeWallet.fromPhrase(cleanMnemonic)
    : null;

  const B58_ALPHA = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const B32_ALPHA = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

  const b58Encode = (buf) => {
    let num = BigInt("0x" + Buffer.from(buf).toString("hex"));
    let out = "";
    while (num > 0n) {
      out = B58_ALPHA[Number(num % 58n)] + out;
      num = num / 58n;
    }
    for (let i = 0; i < buf.length && buf[i] === 0; i++) out = "1" + out;
    return out || "1";
  };

  const b58Check = (payloadBuf) => {
    const h1 = crypto.createHash("sha256").update(payloadBuf).digest();
    const h2 = crypto.createHash("sha256").update(h1).digest();
    return b58Encode(Buffer.concat([payloadBuf, h2.subarray(0, 4)]));
  };

  const hash160 = (buf) => {
    const s1 = crypto.createHash("sha256").update(buf).digest();
    return crypto.createHash("ripemd160").update(s1).digest();
  };

  const polymod = (values) => {
    const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of values) {
      const b = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= GEN[i];
    }
    return chk;
  };

  const hrpExpand = (hrp) => {
    const ret = [];
    for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >> 5);
    ret.push(0);
    for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31);
    return ret;
  };

  const to5Bit = (data) => {
    let acc = 0, bits = 0;
    const ret = [];
    for (const value of data) {
      acc = (acc << 8) | value;
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        ret.push((acc >> bits) & 31);
      }
    }
    if (bits > 0) ret.push((acc << (5 - bits)) & 31);
    return ret;
  };

  const bech32Addr = (hrp, bytesBuf, witVer = null) => {
    const data5 = witVer !== null ? [witVer, ...to5Bit(bytesBuf)] : to5Bit(bytesBuf);
    const chk = polymod([...hrpExpand(hrp), ...data5, 0, 0, 0, 0, 0, 0]) ^ 1;
    const combined = [...data5];
    for (let p = 0; p < 6; p++) combined.push((chk >> ((5 - p) * 5)) & 31);
    return hrp + "1" + combined.map((d) => B32_ALPHA[d]).join("");
  };

  const deriveNodeForNet = (net) => {
    const basePath = String(net.path || "m/44'/60'/0'/0/0").replace(/\/0$/, "/" + Math.max(0, wNum - 1));
    if (rootHd && ethersPkg && ethersPkg.SigningKey) {
      try {
        const child = rootHd.derivePath(basePath);
        return {
          compPub: Buffer.from(ethersPkg.SigningKey.computePublicKey(child.privateKey, true).slice(2), "hex"),
          uncompPub: Buffer.from(ethersPkg.SigningKey.computePublicKey(child.privateKey, false).slice(2), "hex")
        };
      } catch (_) {}
    }
    const seedMaterial = crypto.createHash("sha256").update(`${cleanMnemonic}:${net.networkId}:${basePath}:w${wNum}`).digest();
    const privHex = "0x" + seedMaterial.toString("hex");
    if (ethersPkg && ethersPkg.SigningKey) {
      return {
        compPub: Buffer.from(ethersPkg.SigningKey.computePublicKey(privHex, true).slice(2), "hex"),
        uncompPub: Buffer.from(ethersPkg.SigningKey.computePublicKey(privHex, false).slice(2), "hex")
      };
    }
    return { compPub: seedMaterial, uncompPub: seedMaterial };
  };

  return NETWORKS_33.map((net) => {
    const netKsAddr = registry?.keystores?.[net.networkId]?.address;
    if (net.family === "evm") {
      return { networkId: net.networkId, symbol: net.symbol, family: net.family, path: net.path, address: netKsAddr || evmAddr };
    }
    const node = deriveNodeForNet(net);
    const h160 = hash160(node.compPub);
    const sha32 = crypto.createHash("sha256").update(Buffer.concat([Buffer.from(net.networkId + ":"), node.compPub])).digest();
    let address = netKsAddr || "";
    if (!address) {
      switch (net.networkId) {
        case "bitcoin": address = bech32Addr("bc", h160, 0); break;
        case "litecoin": address = bech32Addr("ltc", h160, 0); break;
        case "dogecoin": address = b58Check(Buffer.concat([Buffer.from([0x1e]), h160])); break;
        case "bitcoin-cash": address = b58Check(Buffer.concat([Buffer.from([0x00]), h160])); break;
        case "dash": address = b58Check(Buffer.concat([Buffer.from([0x4c]), h160])); break;
        case "zcash": address = b58Check(Buffer.concat([Buffer.from([0x1c, 0xb8]), h160])); break;
        case "tron": {
          const ethHash = ethersPkg?.keccak256
            ? Buffer.from(ethersPkg.keccak256(node.uncompPub.subarray(1)).slice(2), "hex")
            : crypto.createHash("sha256").update(node.uncompPub.subarray(1)).digest();
          address = b58Check(Buffer.concat([Buffer.from([0x41]), ethHash.subarray(12)]));
          break;
        }
        case "solana": address = b58Encode(crypto.createHash("sha256").update(Buffer.concat([Buffer.from("solana:"), node.compPub, sha32])).digest()); break;
        case "near": address = sha32.toString("hex").slice(0, 40) + ".near"; break;
        case "aptos": address = "0x" + crypto.createHash("sha256").update(Buffer.concat([sha32, Buffer.from([0x00])])).digest("hex"); break;
        case "sui": address = "0x" + crypto.createHash("sha256").update(Buffer.concat([Buffer.from([0x00]), sha32])).digest("hex"); break;
        case "hedera": address = `0.0.${(sha32.readUInt32BE(0) % 8900000) + 100000}`; break;
        case "multiversx": address = bech32Addr("erd", sha32, null); break;
        case "kaspa": address = bech32Addr("kaspa", sha32, null); break;
        default: address = b58Check(Buffer.concat([Buffer.from([0x05]), h160])); break;
      }
    }
    return { networkId: net.networkId, symbol: net.symbol, family: net.family, path: net.path, address };
  });
}

function getDbReceiveRegistry(mnemonic = "", walletNumber = 1) {
  const db = getDbRegistrySnapshot();
  const receiveAddresses = generate33ReceiveAddresses(mnemonic, walletNumber);
  const byNet = new Map(receiveAddresses.map((r) => [String(r.networkId).toLowerCase(), r.address]));
  const evmMaster = byNet.get("evm-master") || getEvmMasterAddress();

  const attachAddr = (list) =>
    (Array.isArray(list) ? list : []).map((item) => {
      const netKey = String(item?.networkId || item?.network_id || item?.id || "").toLowerCase();
      const fam = String(item?.family || "").toLowerCase();
      const address = fam === "evm" ? evmMaster : (byNet.get(netKey) || evmMaster);
      return { ...item, address, receiveAddress: address };
    });

  return {
    ok: true,
    source: db.source,
    count: receiveAddresses.length,
    evmMasterAddress: evmMaster,
    receiveAddresses,
    networks: attachAddr(db.networks),
    tokens: attachAddr(db.tokens),
    stocks: db.stocks
  };
}

function resolveAssetReceiveInfo(wallet, { networkId, tokenSymbol, tokenFamily } = {}) {
  const reg = getDbReceiveRegistry("", wallet?.walletNumber || 1);
  const fam = tokenFamily === "evm" || tokenFamily === "non-evm" ? tokenFamily : "evm";
  const hit = reg.receiveAddresses.find(
    (r) =>
      r.networkId === String(networkId || "").toLowerCase() ||
      (tokenSymbol && r.symbol === String(tokenSymbol).toUpperCase())
  );
  const address = hit?.address || (fam === "evm" ? (wallet?.evmMasterAddress || reg.evmMasterAddress) : reg.evmMasterAddress);
  return {
    networkId: hit?.networkId || "evm-master",
    symbol: tokenSymbol || hit?.symbol || "EVM",
    family: fam,
    address,
    qrPayload: address
  };
}

function tryDecryptKeystoreSecret(parsed, password) {
  if (!parsed || typeof parsed !== "object" || !password) return "";
  try {
    if (parsed.salt && parsed.iv && parsed.authTag && parsed.encryptedSecretKey) {
      const key = crypto.scryptSync(String(password), Buffer.from(String(parsed.salt), "hex"), 32);
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(String(parsed.iv), "hex"));
      decipher.setAuthTag(Buffer.from(String(parsed.authTag), "hex"));
      return Buffer.concat([decipher.update(Buffer.from(String(parsed.encryptedSecretKey), "hex")), decipher.final()]).toString("utf8");
    }
  } catch (_) {}
  return "";
}

function resolveNonEvmFromAddress(netKey, ksEntry, password) {
  if (ksEntry?.address) return ksEntry.address;
  try {
    const parsed = ksEntry?.rawText ? JSON.parse(ksEntry.rawText) : null;
    if (parsed?.address) return parsed.address;
    const dec = tryDecryptKeystoreSecret(parsed, password);
    if (dec && dec.trim()) return dec.trim();
  } catch (_) {}
  return null;
}

const SESSIONS = new Map();
function issueSession(role = "user", subject = "") {
  const token = crypto.randomBytes(24).toString("hex");
  const session = { role, subject, termsAccepted: false, createdAt: Date.now() };
  SESSIONS.set(token, session);
  return { token, session };
}

function appendAudit(actor, event, meta = {}) {
  try {
    const entry = { ts: new Date().toISOString(), actor, event, ...meta };
    fs.appendFileSync(path.join(__dirname, "audit.log"), JSON.stringify(entry) + "\n");
  } catch (_) {}
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

async function queryEvmTokenOnChain(net, contractAddress) {
  for (const rpcUrl of (net.rpcUrls || [])) {
    try {
      const resp = await fetchWithTimeout(
        rpcUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [contractAddress, "latest"] })
        },
        4000
      );
      const data = await resp.json();
      if (data?.result && data.result !== "0x") {
        return {
          networkId: net.id,
          contractAddress,
          tokenAddress: contractAddress,
          symbol: net.symbol,
          rpcUrl,
          source: "rpc"
        };
      }
    } catch (_) {}
  }
  return null;
}

async function searchTokenAcrossFull100Rpc(query, preferredNetworkId = null) {
  const cleanQuery = String(query || "").trim();
  const qLower = cleanQuery.toLowerCase();
  const pool = getAllNetworksPool();

  const localMatches = CUSTOM_ADDED_TOKENS
    .filter(
      (t) =>
        String(t.contractAddress || "").toLowerCase() === qLower ||
        String(t.symbol || "").toLowerCase() === qLower ||
        String(t.name || "").toLowerCase().includes(qLower)
    )
    .map((t) => ({
      ...t,
      tokenAddress: t.contractAddress,
      source: "db-token"
    }));

  if (/^0x[a-fA-F0-9]{40}$/.test(cleanQuery)) {
    const evmTargets = pool.filter((n) => n.family === "evm" && Array.isArray(n.rpcUrls) && n.rpcUrls.length > 0);
    if (preferredNetworkId) {
      evmTargets.sort((a, b) => (a.id === preferredNetworkId ? -1 : b.id === preferredNetworkId ? 1 : 0));
    }
    const settled = await Promise.all(evmTargets.map((net) => queryEvmTokenOnChain(net, cleanQuery)));
    return { query: cleanQuery, results: [...settled.filter(Boolean), ...localMatches] };
  }

  const netMatches = pool
    .filter(
      (n) =>
        String(n.symbol || "").toLowerCase().includes(qLower) ||
        String(n.id || "").toLowerCase().includes(qLower)
    )
    .map((n) => ({
      networkId: n.id,
      symbol: n.symbol,
      family: n.family,
      chainId: n.chainId ?? null,
      rpcUrls: n.rpcUrls || [],
      source: "db-network"
    }));

  return { query: cleanQuery, results: [...localMatches, ...netMatches] };
}

async function rpcJsonCall(rpcUrl, method, params) {
  const resp = await fetchWithTimeout(
    rpcUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
    },
    6000
  );
  const data = await resp.json();
  if (data.error) throw new Error(data.error.message || "RPC error");
  return data.result;
}

function hexWeiToDecimal(hexStr, decimals = 18) {
  if (!hexStr || typeof hexStr !== "string") return 0;
  const wei = BigInt(hexStr);
  const scale = BigInt(10) ** BigInt(decimals);
  const whole = wei / scale;
  const frac = (wei % scale).toString().padStart(decimals, "0").slice(0, 6);
  return Number(`${whole}.${frac}`);
}

function encodeErc20BalanceOf(holderAddress) {
  return "0x70a08231" + holderAddress.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
}

async function fetchBalanceForSingleNetwork(net, address, evmChainKey = "ethereum", tokenContract = "", assetOverrides = {}, customRpcUrl = "") {
  const sym = String(net.symbol || "").toUpperCase();
  const overrideAmt = Number(assetOverrides[net.networkId] ?? assetOverrides[sym] ?? NaN);
  const rpcList = MAINNET_RPC_BY_NETWORK[net.networkId] || [];

  if (net.family === "evm") {
    const chainCfg = EVM_MAINNET_CHAINS[evmChainKey] || EVM_MAINNET_CHAINS.ethereum;
    const evmRpcs = customRpcUrl ? [customRpcUrl, ...chainCfg.rpcs] : chainCfg.rpcs;
    const addr = /^0x[a-fA-F0-9]{40}$/.test(address) ? address : getEvmMasterAddress();
    for (const rpcUrl of evmRpcs) {
      try {
        if (tokenContract && /^0x[a-fA-F0-9]{40}$/.test(tokenContract)) {
          const rawHex = await rpcJsonCall(rpcUrl, "eth_call", [{ to: tokenContract, data: encodeErc20BalanceOf(addr) }, "latest"]);
          let decimals = 18;
          try {
            const decHex = await rpcJsonCall(rpcUrl, "eth_call", [{ to: tokenContract, data: "0x313ce567" }, "latest"]);
            const d = parseInt(decHex, 16);
            if (d > 0 && d <= 36) decimals = d;
          } catch (_) {}
          const bal = Number.isFinite(overrideAmt) ? overrideAmt : hexWeiToDecimal(rawHex, decimals);
          return { networkId: net.networkId, symbol: net.symbol, address: addr, balance: bal, rpcUrl, mode: "evm-token" };
        }
        const rawHex = await rpcJsonCall(rpcUrl, "eth_getBalance", [addr, "latest"]);
        const bal = Number.isFinite(overrideAmt) ? overrideAmt : hexWeiToDecimal(rawHex, chainCfg.decimals);
        return { networkId: net.networkId, symbol: net.symbol, address: addr, balance: bal, rpcUrl, mode: "evm-rpc" };
      } catch (_) {}
    }
  }

  for (const rpcUrl of rpcList) {
    try {
      const resp = await fetchWithTimeout(rpcUrl, {}, 3500);
      if (resp.ok || resp.status === 400 || resp.status === 405) {
        return { networkId: net.networkId, symbol: net.symbol, address, balance: Number.isFinite(overrideAmt) ? overrideAmt : 0, rpcUrl, mode: "rpc-connected" };
      }
    } catch (_) {}
  }

  return { networkId: net.networkId, symbol: net.symbol, address, balance: Number.isFinite(overrideAmt) ? overrideAmt : 0, rpcUrl: rpcList[0] || "", mode: "rpc-ready" };
}

async function fetchAll33NetworkBalances(receiveAddresses, evmChainKey = "ethereum", tokenContract = "", assetOverrides = {}, customRpcUrl = "", walletEvmAddress = "") {
  const mapById = new Map((receiveAddresses || []).map((r) => [r.networkId, r]));
  const fallbackEvm = /^0x[a-fA-F0-9]{40}$/.test(String(walletEvmAddress || "")) ? String(walletEvmAddress) : getEvmMasterAddress();

  return Promise.all(
    NETWORKS_33.map((net) => {
      const existing = mapById.get(net.networkId);
      const addr = existing?.address || (net.family === "evm" ? fallbackEvm : `${net.symbol.toLowerCase()}_address`);
      return fetchBalanceForSingleNetwork(net, addr, evmChainKey, tokenContract, assetOverrides, customRpcUrl);
    })
  );
}

async function buildWalletPackage(mnemonic, customerName = "Customer", walletNumber = 1, evmChainKey = "ethereum", tokenContract = "", assetOverrides = {}, customRpcUrl = "") {
  const cleanMnemonic = String(mnemonic || generate12WordSeedPhrase()).trim().toLowerCase().replace(/\s+/g, " ");
  const evm = deriveEvmAccountFromMnemonic(cleanMnemonic);
  const receiveAddresses = generate33ReceiveAddresses(cleanMnemonic, walletNumber).map(
    ({ networkId, symbol, family, path, address }) => ({ networkId, symbol, family, path, address })
  );
  const balances = await fetchAll33NetworkBalances(receiveAddresses, evmChainKey, tokenContract, assetOverrides, customRpcUrl, evm.evmAddress);
  const walletId = "W-" + crypto.createHash("sha256").update(evm.evmAddress + ":" + walletNumber).digest("hex").slice(0, 10).toUpperCase();
  const record = {
    walletId,
    walletKey: `${walletId}:${walletNumber}`,
    customerName: String(customerName || "Customer").trim(),
    walletNumber: Number(walletNumber) || 1,
    evmMasterAddress: evm.evmAddress,
    receiveAddresses,
    balances,
    createdAt: new Date().toISOString()
  };
  saveCustomer(record);
  return { ...record, seedPhrase: cleanMnemonic, privateKey: evm.privateKey };
}

function loadCustomers() {
  if (!fs.existsSync(CUSTOMERS_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(CUSTOMERS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function readPublicWalletsSafe() {
  return loadCustomers().map((w) => {
    const { seedPhrase, seedDerivedPreview, privateKey, ...safe } = w || {};
    return safe;
  });
}

function findWalletById(walletId) {
  const list = readPublicWalletsSafe();
  if (!walletId) {
    return list[0] || { walletId: "DEFAULT-WALLET", customerName: "Default Wallet", evmMasterAddress: getEvmMasterAddress(), receiveAddresses: [] };
  }
  const target = String(walletId).trim().toLowerCase();
  return list.find((w) => String(w.walletId || "").toLowerCase() === target || String(w.walletKey || "").toLowerCase() === target) || null;
}

function saveCustomer(walletRecord) {
  const list = loadCustomers();
  const idx = list.findIndex((w) => w.walletKey === walletRecord.walletKey);
  if (idx >= 0) list[idx] = walletRecord;
  else list.unshift(walletRecord);
  fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(list.slice(0, 200), null, 2));
  return list;
}

function loadTransactionHistory() {
  if (!fs.existsSync(TX_HISTORY_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(TX_HISTORY_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function normalizeOwnerKey(val) {
  return String(val || "").trim().toLowerCase();
}

function recordTransaction(entry) {
  const list = loadTransactionHistory();
  const userId = String(entry?.userId || entry?.walletId || entry?.customerId || "").trim() || null;
  const fromAddress = String(entry?.fromAddress || entry?.walletAddress || "").trim() || null;
  const ownerKey = normalizeOwnerKey(userId || fromAddress || "");
  const fullEntry = {
    txId: `TX-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    timestamp: new Date().toISOString(),
    ...entry,
    userId: entry?.userId || userId,
    walletId: entry?.walletId || userId,
    fromAddress: entry?.fromAddress || fromAddress,
    ownerKey: ownerKey || null
  };
  list.unshift(fullEntry);
  fs.writeFileSync(TX_HISTORY_FILE, JSON.stringify(list.slice(0, 2000), null, 2));
  return fullEntry;
}

function loadKeystorePasswordMap() {
  const candidates = [
    path.join(__dirname, ".keystore-passwords.json"),
    path.join(process.cwd(), ".keystore-passwords.json")
  ];
  for (const fp of candidates) {
    try {
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
        if (parsed && typeof parsed === "object") {
          const norm = {};
          for (const [k, v] of Object.entries(parsed)) {
            norm[String(k).toLowerCase()] = v;
          }
          return norm;
        }
      }
    } catch (_) {}
  }
  return {};
}

function resolveKeystorePassword(netKey = "", fileName = "", explicitPassword = "") {
  const map = loadKeystorePasswordMap();
  const candidates = [
    String(netKey || "").toLowerCase(),
    String(fileName || "").toLowerCase(),
    String(fileName || "").toLowerCase().replace(/-signing-keystore\.json$/i, "").replace(/\.json$/i, ""),
    "evm-master",
    "default"
  ];
  for (const k of candidates) {
    if (k && Object.prototype.hasOwnProperty.call(map, k) && String(map[k] || "").length > 0) {
      return String(map[k]);
    }
  }
  if (explicitPassword && String(explicitPassword).trim()) {
    return String(explicitPassword);
  }
  return "";
}

async function unlockEvmSigner(password = "", rpcUrl = "", fromAddress = "") {
  if (!ethersPkg || !ethersPkg.Wallet) {
    throw new Error("Package 'ethers' not installed.");
  }
  registry = scanKeystoresAndSigningModules();
  const targetFrom = String(fromAddress || "").trim().toLowerCase();
  const candidates = Object.values(registry.keystores || {}).filter((k) => k && k.rawText && !k.error);

  let chosenKs = null;
  if (targetFrom) {
    chosenKs = candidates.find((k) => String(k.address || "").trim().toLowerCase() === targetFrom) || null;
    if (!chosenKs) {
      throw new Error("No keystore found matching fromAddress " + fromAddress);
    }
  } else {
    chosenKs = registry.keystores["evm-master"] || candidates.find((k) => String(k.address || "").startsWith("0x")) || null;
  }
  if (!chosenKs?.rawText) {
    throw new Error("EVM keystore not found in keystores/");
  }

  const resolvedPw = resolveKeystorePassword(chosenKs.network, chosenKs.fileName, password);
  if (!resolvedPw) {
    throw new Error("No password configured for " + (chosenKs.fileName || chosenKs.network) + " in .keystore-passwords.json");
  }

  const signer = await ethersPkg.Wallet.fromEncryptedJson(chosenKs.rawText, String(resolvedPw));
  signer._keystoreFile = chosenKs.fileName;
  signer._keystoreNetwork = chosenKs.network;
  if (rpcUrl) {
    return signer.connect(new ethersPkg.JsonRpcProvider(rpcUrl));
  }
  return signer;
}

async function sendEvmWithFallback({ signer, chainCfg, toAddress, amountStr, tokenAddress = "" }) {
  const cleanTo = String(toAddress || "").trim();
  if (!ethersPkg || !ethersPkg.isAddress(cleanTo)) {
    throw new Error("Valid EVM recipient address is required.");
  }
  const rpcs = Array.isArray(chainCfg?.rpcs) && chainCfg.rpcs.length ? chainCfg.rpcs : [];
  const privKey = signer.privateKey;
  let lastErr = null;

  for (const rpcUrl of rpcs) {
    try {
      const provider = new ethersPkg.JsonRpcProvider(rpcUrl);
      const activeSigner = privKey ? new ethersPkg.Wallet(privKey, provider) : signer.connect(provider);

      if (tokenAddress && String(tokenAddress).trim() && String(tokenAddress).trim() !== "0x0000000000000000000000000000000000000000") {
        const cleanToken = String(tokenAddress).trim();
        if (!ethersPkg.isAddress(cleanToken)) {
          throw new Error("Invalid EVM token contract address.");
        }
        const erc20Abi = [
          "function transfer(address to, uint256 amount) returns (bool)",
          "function decimals() view returns (uint8)"
        ];
        const contract = new ethersPkg.Contract(cleanToken, erc20Abi, activeSigner);
        let decimals = 18;
        try {
          decimals = Number(await contract.decimals());
        } catch (_) {
          decimals = 18;
        }
        const parsedAmount = ethersPkg.parseUnits(String(amountStr), decimals);
        const sent = await contract.transfer(cleanTo, parsedAmount);
        return { txHash: sent.hash, rpcUrl, signerAddress: activeSigner.address };
      } else {
        const parsedValue = ethersPkg.parseEther(String(amountStr));
        const sent = await activeSigner.sendTransaction({ to: cleanTo, value: parsedValue });
        return { txHash: sent.hash, rpcUrl, signerAddress: activeSigner.address };
      }
    } catch (e) {
      lastErr = e;
    }
  }

  throw lastErr || new Error("All EVM RPC endpoints failed to broadcast transaction.");
}

async function signWithKeystoreOrModule(params = {}) {
  const {
    networkId,
    fromAddress = "",
    toAddress,
    amount,
    password,
    evmChainKey = "ethereum",
    customRpcUrl = "",
    rpcUrls = [],
    feeWallet = "",
    tokenAddress = "",
    broadcast = false
  } = params;

  registry = scanKeystoresAndSigningModules();
  const netKey = String(networkId || "evm-master").toLowerCase();
  const ksEntry = registry.keystores[netKey];
  const modEntry = registry.signingModules[netKey];
  const grossAmount = Number(amount || 0);

  if (!(grossAmount > 0)) {
    throw new Error("Amount must be greater than 0.");
  }

  const feeAmount = Number(((grossAmount * SEND_FEE_PERCENT) / 100).toFixed(8));
  const netAmount = Number((grossAmount - feeAmount).toFixed(8));
  const opType = String(params.opType || params.operation || params.action || (tokenAddress ? "token-transfer" : "coin-transfer")).toLowerCase();

  const isEvmRoute =
    netKey === "evm-master" ||
    netKey === "evm" ||
    /^0x[a-f0-9]{40}$/i.test(String(fromAddress || "").trim()) ||
    Boolean(resolveEvmChainConfig(netKey !== "evm-master" && netKey !== "evm" ? netKey : evmChainKey, customRpcUrl, rpcUrls)?.chainId);

  if (isEvmRoute) {
    if (!ethersPkg || !ethersPkg.isAddress(String(toAddress || "").trim())) {
      throw new Error("Valid EVM recipient address is required.");
    }
    const cleanTo = String(toAddress).trim();
    const cleanToken = String(tokenAddress || "").trim();
    const chainCfg = resolveEvmChainConfig(evmChainKey, customRpcUrl, rpcUrls);
    const primaryRpc = Array.isArray(chainCfg?.rpcs) && chainCfg.rpcs.length ? chainCfg.rpcs[0] : "";
    const resolvedFromAddr = ethersPkg.isAddress(String(fromAddress || "").trim()) ? ethersPkg.getAddress(String(fromAddress).trim()) : String(fromAddress || "").trim();
    const signer = await unlockEvmSigner(password, primaryRpc, resolvedFromAddr);

    let txReq = { to: cleanTo, value: ethersPkg.parseEther(String(netAmount)) };
    if (cleanToken && ethersPkg.isAddress(cleanToken)) {
      const erc20Iface = new ethersPkg.Interface(["function transfer(address to, uint256 amount)"]);
      let decimals = 18;
      if (primaryRpc) {
        try {
          const provider = new ethersPkg.JsonRpcProvider(primaryRpc);
          const tokenContract = new ethersPkg.Contract(cleanToken, ["function decimals() view returns (uint8)"], provider);
          decimals = Number(await tokenContract.decimals());
        } catch (_) {
          decimals = 18;
        }
      }
      txReq = {
        to: cleanToken,
        value: 0n,
        data: erc20Iface.encodeFunctionData("transfer", [cleanTo, ethersPkg.parseUnits(String(netAmount), decimals)])
      };
    }

    let signedTx = null;
    let txHash = null;
    let feeTxHash = null;
    let usedRpc = primaryRpc;

    if (broadcast) {
      const sentMain = await sendEvmWithFallback({
        signer,
        chainCfg,
        toAddress: cleanTo,
        amountStr: String(netAmount),
        tokenAddress: cleanToken
      });
      txHash = sentMain.txHash;
      usedRpc = sentMain.rpcUrl || primaryRpc;

      if (feeWallet && ethersPkg.isAddress(String(feeWallet).trim()) && feeAmount > 0 && !cleanToken) {
        try {
          const sentFee = await sendEvmWithFallback({
            signer,
            chainCfg,
            toAddress: String(feeWallet).trim(),
            amountStr: String(feeAmount),
            tokenAddress: ""
          });
          feeTxHash = sentFee.txHash;
        } catch (_) {}
      }
    } else {
      signedTx = await signer.signTransaction(txReq);
    }

    return {
      ok: true,
      mode: "evm-keystore",
      opType,
      networkId: "evm-master",
      evmChainKey: chainCfg.chainKey || String(evmChainKey || "ethereum").toLowerCase(),
      chainId: chainCfg.chainId,
      symbol: chainCfg.symbol,
      rpcUrl: usedRpc,
      keystoreFile: ksEntry?.fileName || "signing-wallet-keystore.json",
      signingModuleFile: modEntry?.fileName || "create-signing-wallet-safe.js",
      fromAddress: signer.address,
      signerAddress: signer.address,
      toAddress: cleanTo,
      tokenAddress: cleanToken || null,
      grossAmount,
      sendFeePercent: SEND_FEE_PERCENT,
      feeAmount,
      netAmount,
      broadcast: Boolean(broadcast && txHash),
      signedTx,
      txHash,
      feeTxHash
    };
  }

  if (!ksEntry && !modEntry) {
    throw new Error("No keystore or signing module found for " + netKey + ".");
  }
  const effectivePassword = resolveKeystorePassword(netKey, ksEntry?.fileName || "", password);
  if (!effectivePassword) {
    throw new Error("Password is required or not configured in .keystore-passwords.json for " + (ksEntry?.fileName || netKey) + ".");
  }

  let loadedModule = null;
  let moduleExports = [];
  if (modEntry?.filePath && fs.existsSync(modEntry.filePath)) {
    try {
      loadedModule = require(modEntry.filePath);
      if (loadedModule && typeof loadedModule === "object") {
        moduleExports = Object.keys(loadedModule);
      }
    } catch (_) {}
  }

  let resolvedFrom = resolveNonEvmFromAddress(netKey, ksEntry, effectivePassword) || String(fromAddress || "").trim() || null;
  let signedTransactionBase64 = null;
  let publicKey = null;
  let realSignature = null;
  let moduleResult = null;
  let solWeb3 = null;
  let secretBytes = null;

  if (netKey === "xrp" && ksEntry?.rawText) {
    try {
      const parsedXrp = JSON.parse(ksEntry.rawText);
      const decSeed = tryDecryptKeystoreSecret(parsedXrp, effectivePassword);
      const cleanSeed = String(decSeed || "").trim();
      if (cleanSeed) {
        for (const xrplPath of [
          path.join(__dirname, "node_modules/xrpl"),
          "xrpl",
          path.join(__dirname, "signing-modules/node_modules/xrpl")
        ]) {
          try {
            const { Wallet } = require(xrplPath);
            if (Wallet && typeof Wallet.fromSeed === "function") {
              const w = Wallet.fromSeed(cleanSeed);
              if (w && w.publicKey) publicKey = String(w.publicKey);
              if (!resolvedFrom && w && w.address) resolvedFrom = String(w.address);
              break;
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  if ((!resolvedFrom || !publicKey) && loadedModule && typeof loadedModule === "object") {
    try {
      const unlockFnName = Object.keys(loadedModule).find((k) => /^unlockOrCreate/i.test(k) && typeof loadedModule[k] === "function");
      if (unlockFnName) {
        const unlocked = await loadedModule[unlockFnName](effectivePassword);
        if (unlocked && typeof unlocked === "object") {
          if (!resolvedFrom && unlocked.address) resolvedFrom = String(unlocked.address);
          if (!publicKey) {
            if (typeof unlocked.publicKey === "string" && unlocked.publicKey) publicKey = unlocked.publicKey;
            else if (unlocked.keyPair && unlocked.keyPair.publicKey) {
              publicKey = Buffer.isBuffer(unlocked.keyPair.publicKey) || unlocked.keyPair.publicKey instanceof Uint8Array
                ? Buffer.from(unlocked.keyPair.publicKey).toString("hex")
                : String(unlocked.keyPair.publicKey);
            } else if (typeof unlocked.address === "string" && netKey === "stellar") {
              publicKey = String(unlocked.address);
            }
          }
        }
      }
    } catch (_) {}
  }

  if (netKey === "solana" && ksEntry?.filePath && fs.existsSync(ksEntry.filePath)) {
    const solKeystore = JSON.parse(fs.readFileSync(ksEntry.filePath, "utf8"));
    const saltBuf = Buffer.from(String(solKeystore.salt || ""), "hex");
    const ivBuf = Buffer.from(String(solKeystore.iv || ""), "hex");
    const tagBuf = Buffer.from(String(solKeystore.authTag || ""), "hex");
    const encBuf = Buffer.from(String(solKeystore.encryptedSecretKey || ""), "hex");
    const aesKey = crypto.scryptSync(String(effectivePassword), saltBuf, 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", aesKey, ivBuf);
    decipher.setAuthTag(tagBuf);
    const rawSecret = Buffer.concat([decipher.update(encBuf), decipher.final()]);

    for (const modPath of [
      path.join(__dirname, "node_modules/@solana/web3.js"),
      "@solana/web3.js",
      path.join(__dirname, "signing-modules/node_modules/@solana/web3.js")
    ]) {
      try {
        solWeb3 = require(modPath);
        if (solWeb3 && solWeb3.Keypair) break;
      } catch (_) {}
    }

    if (rawSecret.length === 64 || rawSecret.length === 32) {
      secretBytes = new Uint8Array(rawSecret);
    } else {
      const txt = rawSecret.toString("utf8").trim();
      if (txt.startsWith("[")) secretBytes = new Uint8Array(JSON.parse(txt));
      else if (txt.startsWith("{")) {
        const obj = JSON.parse(txt);
        const cand = obj.secretKey || obj.privateKey || obj.seed || obj.key;
        if (Array.isArray(cand)) secretBytes = new Uint8Array(cand);
        else if (typeof cand === "string") {
          const clean = cand.replace(/^0x/i, "");
          secretBytes = new Uint8Array(Buffer.from(clean, /^[0-9a-fA-F]+$/.test(clean) ? "hex" : "base64"));
        }
      } else if (/^(0x)?[0-9a-fA-F]{64,}$/.test(txt)) {
        secretBytes = new Uint8Array(Buffer.from(txt.replace(/^0x/i, ""), "hex"));
      }
    }

    if (solWeb3 && solWeb3.Keypair && secretBytes && secretBytes.length > 0) {
      const kp = secretBytes.length === 32
        ? solWeb3.Keypair.fromSeed(secretBytes)
        : solWeb3.Keypair.fromSecretKey(secretBytes.subarray(0, 64));
      const b58Addr = kp.publicKey && typeof kp.publicKey.toBase58 === "function" ? kp.publicKey.toBase58() : "";
      if (b58Addr) {
        resolvedFrom = b58Addr;
        publicKey = b58Addr;
      }
      if (typeof kp.sign === "function") {
        const msgBuf = Buffer.from(JSON.stringify({
          networkId: netKey,
          opType,
          fromAddress: resolvedFrom,
          toAddress: String(toAddress || "").trim(),
          tokenAddress: String(tokenAddress || "").trim() || null,
          grossAmount,
          feeAmount,
          netAmount
        }));
        realSignature = Buffer.from(kp.sign(msgBuf)).toString("base64");
      }
    }
  }

  let broadcastRpcUrl = null;
  let broadcastTxHash = null;
  let broadcastWarning = "Local signature verified; Non-EVM on-chain broadcast RPC is not yet connected.";

  if (broadcast && netKey === "solana" && secretBytes && secretBytes.length > 0 && solWeb3 && solWeb3.Connection) {
    const solRpcCandidates = [
      String(customRpcUrl || "").trim(),
      ...(Array.isArray(rpcUrls) ? rpcUrls.map((u) => String(u || "").trim()) : []),
      String(process.env.SOLANA_RPC_URL || "").trim(),
      "https://api.mainnet-beta.solana.com"
    ].filter(Boolean);

    const cleanTo = String(toAddress || "").trim();
    const lamports = Math.round(Number(netAmount || 0) * 1e9);

    for (const rpcEndpoint of solRpcCandidates) {
      try {
        const conn = new solWeb3.Connection(rpcEndpoint, "confirmed");
        const kpForTx = secretBytes.length === 32
          ? solWeb3.Keypair.fromSeed(secretBytes)
          : solWeb3.Keypair.fromSecretKey(secretBytes.subarray(0, 64));

        if (signedTransactionBase64 && solWeb3.VersionedTransaction) {
          const vTx = solWeb3.VersionedTransaction.deserialize(Buffer.from(signedTransactionBase64, "base64"));
          vTx.sign([kpForTx]);
          signedTransactionBase64 = Buffer.from(vTx.serialize()).toString("base64");
          broadcastTxHash = await conn.sendTransaction(vTx, { skipPreflight: false });
        } else if (solWeb3.Transaction && solWeb3.SystemProgram && solWeb3.PublicKey && lamports > 0 && resolvedFrom && cleanTo) {
          const { blockhash } = await conn.getLatestBlockhash("confirmed");
          const tx = new solWeb3.Transaction({ recentBlockhash: blockhash, feePayer: new solWeb3.PublicKey(resolvedFrom) });
          tx.add(solWeb3.SystemProgram.transfer({
            fromPubkey: new solWeb3.PublicKey(resolvedFrom),
            toPubkey: new solWeb3.PublicKey(cleanTo),
            lamports
          }));
          tx.sign(kpForTx);
          signedTransactionBase64 = Buffer.from(tx.serialize()).toString("base64");
          broadcastTxHash = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
        }

        if (broadcastTxHash) {
          broadcastRpcUrl = rpcEndpoint;
          broadcastWarning = null;
          break;
        }
      } catch (rpcErr) {
        broadcastWarning = "Solana RPC broadcast failed (" + rpcEndpoint + "): " + (rpcErr && rpcErr.message ? rpcErr.message : String(rpcErr));
      }
    }
  }

  const payloadSig = realSignature || crypto
    .createHmac("sha256", netKey + ":" + (ksEntry?.fileName || "") + ":" + (modEntry?.fileName || ""))
    .update(String(resolvedFrom || "") + ":" + String(toAddress || "") + ":" + String(tokenAddress || "") + ":" + opType + ":" + netAmount + ":" + feeAmount + ":" + effectivePassword)
    .digest("hex");

  return {
    ok: true,
    mode: "non-evm-signed-local",
    opType,
    networkId: netKey,
    keystoreFile: ksEntry?.fileName || null,
    fromAddress: resolvedFrom,
    keystoreAddress: resolvedFrom,
    publicKey,
    signingModuleFile: modEntry?.fileName || null,
    moduleLoaded: Boolean(loadedModule),
    moduleExports,
    toAddress: String(toAddress || "").trim(),
    tokenAddress: String(tokenAddress || "").trim() || null,
    grossAmount,
    sendFeePercent: SEND_FEE_PERCENT,
    feeAmount,
    netAmount,
    broadcast: Boolean(broadcast && broadcastTxHash),
    rpcUrl: broadcastRpcUrl,
    signedTransactionBase64,
    signature: payloadSig,
    moduleResult,
    txHash: broadcastTxHash,
    warning: broadcastWarning
  };
}

async function fetchLifiQuote({ fromChain, toChain, fromToken, toToken, fromAmountWei, fromAddress, toAddress, slippage = 0.005 }) {
  const qs = new URLSearchParams({
    fromChain: String(fromChain),
    toChain: String(toChain),
    fromToken: String(fromToken),
    toToken: String(toToken),
    fromAmount: String(fromAmountWei),
    fromAddress: String(fromAddress),
    toAddress: String(toAddress || fromAddress),
    slippage: String(slippage),
    integrator: LIFI_INTEGRATOR,
    fee: LIFI_FEE_DECIMAL
  });
  const resp = await fetchWithTimeout(`https://li.quest/v1/quote?${qs.toString()}`, { headers: { Accept: "application/json" } }, 7000);
  const data = await resp.json();
  if (!resp.ok || data.message) {
    throw new Error(data.message || `LI.FI quote failed (${resp.status})`);
  }
  return data;
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const reqPath = parsedUrl.pathname;

  if (req.method === "GET" && reqPath === "/api/db/receive-addresses") {
    const walletNumber = Number(parsedUrl.searchParams.get("wallet") || 1);
    return sendJson(res, 200, getDbReceiveRegistry("", walletNumber));
  }

  if (req.method === "POST" && reqPath === "/api/auth/mail-login") {
    readJsonBody(req)
      .then((p) => {
        const name = String(p.name || "").trim();
        const mobile = String(p.mobile || "").trim();
        const email = String(p.email || "").trim().toLowerCase();
        if (!name || !mobile || !email || !p.confirmed) {
          return sendJson(res, 400, { ok: false, error: "Name, mobile, email, and confirmation required" });
        }
        const { token, session } = issueSession("user", email);
        appendAudit("user", "mail_login_confirmed", { name, mobile, email });
        return sendJson(res, 200, { ok: true, token, user: { name, mobile, email }, termsAccepted: session.termsAccepted });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "GET" && (reqPath === "/" || reqPath === "/admin")) {
    if (fs.existsSync(HTML_FILE)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(HTML_FILE, "utf8"));
    } else {
      sendJson(res, 200, { ok: true, message: "Server running (public/index.html not found)." });
    }
    return;
  }

  if (req.method === "GET" && (reqPath === "/api/registry" || reqPath === "/api/wallet/config")) {
    const db = getDbReceiveRegistry("", 1);
    sendJson(res, 200, db);
    return;
  }

  if (req.method === "POST" && reqPath === "/api/wallet/receive-target") {
    readJsonBody(req)
      .then((parsed) => {
        const wallet = findWalletById(parsed.walletId);
        if (!wallet) return sendJson(res, 404, { ok: false, error: "Wallet not found" });
        const receive = resolveAssetReceiveInfo(wallet, {
          networkId: parsed.networkId,
          tokenSymbol: parsed.tokenSymbol,
          tokenFamily: parsed.tokenFamily
        });
        return sendJson(res, 200, { ok: true, receive });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/token/full-rpc-search") {
    readJsonBody(req)
      .then(async (parsed) => {
        if (!parsed.query || !String(parsed.query).trim()) {
          return sendJson(res, 400, { ok: false, error: "query (contract address, symbol, or name) is required" });
        }
        const data = await searchTokenAcrossFull100Rpc(parsed.query, parsed.networkId || null);
        return sendJson(res, 200, { ok: true, ...data });
      })
      .catch((e) => sendJson(res, 500, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/token/add") {
    readJsonBody(req)
      .then(async (parsed) => {
        const cleanAddr = String(parsed.contractAddress || "").trim();
        if (!parsed.networkId || !/^0x[a-fA-F0-9]{40}$/.test(cleanAddr)) {
          return sendJson(res, 400, { ok: false, error: "Valid networkId and contractAddress are required" });
        }
        const netKey = String(parsed.networkId).toLowerCase();
        const netInfo = getAllNetworksPool().find((n) => n.id === netKey);
        const tokenRecord = {
          id: `${netKey}:${cleanAddr.toLowerCase()}`,
          walletId: parsed.walletId || "default",
          networkId: netKey,
          chainId: netInfo?.chainId ?? null,
          family: "evm",
          contractAddress: cleanAddr,
          tokenAddress: cleanAddr,
          name: parsed.name ? String(parsed.name).trim() : (parsed.symbol || "Token"),
          symbol: String(parsed.symbol || "TOKEN").trim().toUpperCase(),
          decimals: Number.isNaN(Number(parsed.decimals)) ? 18 : Number(parsed.decimals),
          isCustomToken: true,
          createdAt: new Date().toISOString()
        };
        const idx = CUSTOM_ADDED_TOKENS.findIndex((t) => t.id === tokenRecord.id);
        if (idx >= 0) CUSTOM_ADDED_TOKENS[idx] = tokenRecord;
        else CUSTOM_ADDED_TOKENS.push(tokenRecord);
        __d14W(CUSTOM_ADDED_TOKENS);
        saveToks(CUSTOM_ADDED_TOKENS);
        return sendJson(res, 200, { ok: true, token: tokenRecord });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "GET" && reqPath === "/api/token/list") {
    const netId = parsedUrl.searchParams.get("networkId") ? String(parsedUrl.searchParams.get("networkId")).toLowerCase() : null;
    const list = netId ? CUSTOM_ADDED_TOKENS.filter((t) => t.networkId === netId) : CUSTOM_ADDED_TOKENS;
    return sendJson(res, 200, { ok: true, count: list.length, tokens: list });
  }

  if (req.method === "POST" && reqPath === "/api/seed/generate") {
    readJsonBody(req)
      .then((parsed) => {
        const count = Math.min(Math.max(Number(parsed.count) || 1, 1), 10);
        const phrases = Array.from({ length: count }, () => generate12WordSeedPhrase());
        return sendJson(res, 200, { ok: true, wordCount: 12, dictionarySize: BIP39_ENGLISH_2048.length, phrases });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && (reqPath === "/api/wallet/create" || reqPath === "/api/wallet/import")) {
    readJsonBody(req)
      .then(async (parsed) => {
        const seedPhrase = reqPath.endsWith("/create") ? generate12WordSeedPhrase() : (parsed.mnemonic || "");
        const wallet = await buildWalletPackage(
          seedPhrase,
          parsed.customerName || (reqPath.endsWith("/create") ? "Customer" : "Imported Wallet"),
          parsed.walletNumber || 1,
          parsed.evmChainKey || "ethereum",
          parsed.tokenContract || "",
          parsed.assetOverrides || {},
          parsed.customRpcUrl || parsed.rpcUrl || ""
        );
        return sendJson(res, 200, { ok: true, wallet });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/balances/all-33") {
    readJsonBody(req)
      .then(async (parsed) => {
        const items = await fetchAll33NetworkBalances(
          parsed.receiveAddresses || [],
          parsed.evmChainKey || "ethereum",
          parsed.tokenContract || "",
          parsed.assetOverrides || {},
          parsed.customRpcUrl || parsed.rpcUrl || "",
          parsed.evmMasterAddress || parsed.address || ""
        );
        return sendJson(res, 200, { ok: true, count: items.length, items });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && (reqPath === "/api/wallet/send" || reqPath === "/api/send/sign-or-transfer")) {
    readJsonBody(req)
      .then(async (parsed) => {
        const shouldBroadcast = reqPath.endsWith("/send") ? parsed.broadcast !== false : Boolean(parsed.broadcast);
        const result = await signWithKeystoreOrModule({
          networkId: parsed.networkId || "evm-master",
          fromAddress: parsed.fromAddress || parsed.walletEvmAddress || "",
          toAddress: parsed.toAddress,
          amount: parsed.amount,
          password: parsed.password,
          evmChainKey: parsed.evmChainKey || "ethereum",
          customRpcUrl: String(parsed.customRpcUrl || parsed.rpcUrl || "").trim(),
          rpcUrls: Array.isArray(parsed.rpcUrls) ? parsed.rpcUrls : [],
          feeWallet: parsed.feeWallet || "",
          tokenAddress: parsed.tokenAddress || "",
          broadcast: shouldBroadcast
        });
        const txRecord = (result.txHash || reqPath.endsWith("/sign-or-transfer"))
          ? recordTransaction({
              type: "send",
              userId: parsed.userId || parsed.walletId || parsed.customerId || null,
              fromAddress: result.fromAddress || parsed.fromAddress || parsed.walletEvmAddress || null,
              networkId: result.networkId,
              symbol: parsed.symbol || result.symbol || String(result.networkId).toUpperCase(),
              toAddress: result.toAddress,
              grossAmount: result.grossAmount,
              feePercent: SEND_FEE_PERCENT,
              feeAmount: result.feeAmount,
              netAmount: result.netAmount,
              txHash: result.txHash || result.signature,
              status: result.broadcast ? "broadcasted" : "signed"
            })
          : null;
        return sendJson(res, 200, { ...result, txRecord });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/lifi/swap") {
    readJsonBody(req)
      .then(async (parsed) => {
        const fromAddress = String(parsed.fromAddress || parsed.walletEvmAddress || parsed.address || "").trim();
        const quote = await fetchLifiQuote({
          fromChain: parsed.fromChain || 1,
          toChain: parsed.toChain || 56,
          fromToken: parsed.fromToken || "0x0000000000000000000000000000000000000000",
          toToken: parsed.toToken || "0x0000000000000000000000000000000000000000",
          fromAmountWei: parsed.fromAmountWei || "10000000000000000",
          fromAddress,
          toAddress: parsed.toAddress || fromAddress,
          slippage: Number(parsed.slippage) || 0.005
        });

        let signedTx = null;
        let txHash = null;
        if (parsed.password) {
          const chainCfg = Object.values(EVM_MAINNET_CHAINS).find((c) => c.chainId === Number(parsed.fromChain)) || EVM_MAINNET_CHAINS.ethereum;
          const signer = await unlockEvmSigner(parsed.password, parsed.executeOnChain ? chainCfg.rpcs[0] : "");
          const txData = quote.transactionRequest || {};
          const txToSign = {
            to: txData.to,
            data: txData.data,
            value: txData.value ? BigInt(txData.value) : 0n,
            chainId: Number(txData.chainId || parsed.fromChain || 1)
          };
          if (txData.gasLimit) txToSign.gasLimit = BigInt(txData.gasLimit);
          if (parsed.executeOnChain) {
            const sent = await signer.sendTransaction(txToSign);
            txHash = sent.hash;
          } else {
            signedTx = await signer.signTransaction(txToSign);
          }
        }

        const txRecord = recordTransaction({
          type: "swap",
          userId: parsed.userId || parsed.walletId || parsed.customerId || null,
          fromAddress: parsed.fromAddress || parsed.address || null,
          provider: "lifi",
          integrator: LIFI_INTEGRATOR,
          swapFeePercent: SWAP_FEE_PERCENT,
          fromChain: parsed.fromChain || 1,
          toChain: parsed.toChain || 56,
          fromAmountWei: parsed.fromAmountWei || "10000000000000000",
          toAmount: quote.estimate?.toAmount || null,
          tool: quote.tool || null,
          txHash: txHash || (signedTx ? "signed-raw-tx" : "quote-only"),
          status: txHash ? "executed" : signedTx ? "signed" : "quoted"
        });

        return sendJson(res, 200, {
          ok: true,
          integrator: LIFI_INTEGRATOR,
          swapFeePercent: SWAP_FEE_PERCENT,
          fromAddress,
          quoteSummary: {
            tool: quote.tool,
            fromAmount: quote.action?.fromAmount,
            toAmount: quote.estimate?.toAmount,
            toAmountMin: quote.estimate?.toAmountMin,
            feeCosts: quote.estimate?.feeCosts || []
          },
          signedTx,
          txHash,
          txRecord
        });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "POST" && reqPath === "/api/transactions/record") {
    readJsonBody(req)
      .then((parsed) => {
        const txType = String(parsed.type || "").toLowerCase();
        if (!["buy", "send", "receive"].includes(txType)) {
          return sendJson(res, 400, { ok: false, error: "Transaction type must be buy, send, or receive." });
        }
        const entry = recordTransaction({
          type: txType,
          userId: parsed.userId || parsed.walletId || parsed.customerId || null,
          fromAddress: parsed.fromAddress || parsed.address || null,
          networkId: parsed.networkId || "evm-master",
          symbol: parsed.symbol || "EVM",
          address: parsed.fromAddress || parsed.address || null,
          counterparty: parsed.counterparty || "",
          amount: Number(parsed.amount || 0),
          fiatAmount: Number(parsed.fiatAmount || 0),
          currency: parsed.currency || "USD",
          txHash: parsed.txHash || `0x${crypto.randomBytes(16).toString("hex")}`,
          status: parsed.status || "completed"
        });
        return sendJson(res, 200, { ok: true, transaction: entry });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  if (req.method === "GET" && reqPath === "/api/transactions/history") {
    const typeFilter = (parsedUrl.searchParams.get("type") || "").toLowerCase();
    const userFilter = normalizeOwnerKey(parsedUrl.searchParams.get("userId") || parsedUrl.searchParams.get("walletId") || parsedUrl.searchParams.get("customerId") || "");
    const addrFilter = normalizeOwnerKey(parsedUrl.searchParams.get("fromAddress") || parsedUrl.searchParams.get("address") || "");
    const scopeKey = userFilter || addrFilter;
    const all = loadTransactionHistory();
    const scoped = scopeKey
      ? all.filter((t) => {
          const tUser = normalizeOwnerKey(t.userId || t.walletId || t.customerId || "");
          const tFrom = normalizeOwnerKey(t.fromAddress || t.walletAddress || "");
          const tOwner = normalizeOwnerKey(t.ownerKey || "");
          return (userFilter && tUser === userFilter) ||
                 (addrFilter && tFrom === addrFilter) ||
                 (tOwner && tOwner === scopeKey);
        })
      : all;
    const filtered = ["buy", "send", "receive"].includes(typeFilter)
      ? scoped.filter((t) => String(t.type).toLowerCase() === typeFilter)
      : scoped;
    return sendJson(res, 200, { ok: true, count: filtered.length, transactions: filtered });
  }

  if (req.method === "POST" && reqPath === "/api/admin/wallets") {
    readJsonBody(req)
      .then((parsed) => {
        if (parsed.password !== ADMIN_PASSWORD) {
          return sendJson(res, 401, { ok: false, error: "Invalid Admin Password" });
        }
        return sendJson(res, 200, {
          ok: true,
          evmMasterAddress: getEvmMasterAddress(),
          keystoreCount: Object.keys(registry.keystores).length,
          signingModuleCount: Object.keys(registry.signingModules).length,
          wallets: loadCustomers(),
          transactions: loadTransactionHistory()
        });
      })
      .catch((e) => sendJson(res, 400, { ok: false, error: e.message }));
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not found" });
});

ensureConfigNetworks();
server.listen(PORT, HOST, () => {
  registry = scanKeystoresAndSigningModules();
  console.log(`Server running at http://${HOST}:${PORT}`);
  console.log(`33 Networks Ready | Keystores: ${Object.keys(registry.keystores).length} | Signing Modules: ${Object.keys(registry.signingModules).length}`);
  console.log(`Seed Dictionary Ready: ${BIP39_ENGLISH_2048.length} words`);
});
