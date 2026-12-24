'use strict';

/*
 * DimeX Wallet Backend
 * EVM Master + 32 Non-EVM Networks
 * PostgreSQL: dimex_exchange_db
 * API Port: 8788
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const { Pool } = require('pg');
const crypto = require('crypto');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const { ethers } = require('ethers');

const app = express();

const PORT = Number(process.env.PORT || 8788);

const JWT_SECRET = process.env.JWT_SECRET;
const WALLET_ENCRYPTION_KEY = process.env.WALLET_ENCRYPTION_KEY;

if (!JWT_SECRET || !WALLET_ENCRYPTION_KEY) {
    throw new Error(
        'JWT_SECRET and WALLET_ENCRYPTION_KEY are required in .env'
    );
}

if (Buffer.from(WALLET_ENCRYPTION_KEY, 'hex').length !== 32) {
    throw new Error(
        'WALLET_ENCRYPTION_KEY must be a 64-character hexadecimal key'
    );
}

const ENCRYPTION_KEY = Buffer.from(
    WALLET_ENCRYPTION_KEY,
    'hex'
);

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: process.env.DB_SSL === 'true'
        ? { rejectUnauthorized: false }
        : undefined
});

app.disable('x-powered-by');

app.use(helmet());

app.use(cors({
    origin: (process.env.FRONTEND_ORIGIN || '')
        .split(',')
        .map(x => x.trim())
        .filter(Boolean),
    credentials: true
}));

app.use(express.json({
    limit: '1mb'
}));

app.use(express.urlencoded({
    extended: false,
    limit: '1mb'
}));

app.use(cookieParser());

app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 200,
    standardHeaders: true,
    legacyHeaders: false
}));

// --------------------------------------------------
// NETWORK REGISTRY
// --------------------------------------------------

const NETWORKS = [

    {
        networkId: 'evm-master',
        name: 'EVM Master',
        symbol: 'EVM',
        family: 'evm',
        derivationPath: "m/44'/60'/0'/0/0"
    },

    {
        networkId: 'bitcoin',
        name: 'Bitcoin',
        symbol: 'BTC',
        family: 'utxo',
        derivationPath: "m/84'/0'/0'/0/0"
    },

    {
        networkId: 'litecoin',
        name: 'Litecoin',
        symbol: 'LTC',
        family: 'utxo',
        derivationPath: "m/84'/2'/0'/0/0"
    },

    {
        networkId: 'dogecoin',
        name: 'Dogecoin',
        symbol: 'DOGE',
        family: 'utxo',
        derivationPath: "m/44'/3'/0'/0/0"
    },

    {
        networkId: 'bitcoin-cash',
        name: 'Bitcoin Cash',
        symbol: 'BCH',
        family: 'utxo',
        derivationPath: "m/44'/145'/0'/0/0"
    },

    {
        networkId: 'dash',
        name: 'Dash',
        symbol: 'DASH',
        family: 'utxo',
        derivationPath: "m/44'/5'/0'/0/0"
    },

    {
        networkId: 'zcash',
        name: 'Zcash',
        symbol: 'ZEC',
        family: 'utxo',
        derivationPath: "m/44'/133'/0'/0/0"
    },

    {
        networkId: 'tron',
        name: 'TRON',
        symbol: 'TRX',
        family: 'tron',
        derivationPath: "m/44'/195'/0'/0/0"
    },

    {
        networkId: 'solana',
        name: 'Solana',
        symbol: 'SOL',
        family: 'solana',
        derivationPath: "m/44'/501'/0'/0'"
    },

    {
        networkId: 'xrp',
        name: 'XRP Ledger',
        symbol: 'XRP',
        family: 'xrp',
        derivationPath: "m/44'/144'/0'/0/0"
    },

    {
        networkId: 'stellar',
        name: 'Stellar',
        symbol: 'XLM',
        family: 'stellar',
        derivationPath: "m/44'/148'/0'"
    },

    {
        networkId: 'ton',
        name: 'Toncoin',
        symbol: 'TON',
        family: 'ton',
        derivationPath: "m/44'/607'/0'"
    },

    {
        networkId: 'cardano',
        name: 'Cardano',
        symbol: 'ADA',
        family: 'cardano',
        derivationPath: "m/1852'/1815'/0'/0/0"
    },

    {
        networkId: 'polkadot',
        name: 'Polkadot',
        symbol: 'DOT',
        family: 'substrate',
        derivationPath: "m/44'/354'/0'/0/0"
    },

    {
        networkId: 'kusama',
        name: 'Kusama',
        symbol: 'KSM',
        family: 'substrate',
        derivationPath: "m/44'/434'/0'/0/0"
    },

    {
        networkId: 'cosmos',
        name: 'Cosmos Hub',
        symbol: 'ATOM',
        family: 'cosmos',
        derivationPath: "m/44'/118'/0'/0/0"
    },

    {
        networkId: 'osmosis',
        name: 'Osmosis',
        symbol: 'OSMO',
        family: 'cosmos',
        derivationPath: "m/44'/118'/0'/0/0"
    },

    {
        networkId: 'celestia',
        name: 'Celestia',
        symbol: 'TIA',
        family: 'cosmos',
        derivationPath: "m/44'/118'/0'/0/0"
    },

    {
        networkId: 'injective',
        name: 'Injective',
        symbol: 'INJ',
        family: 'cosmos',
        derivationPath: "m/44'/60'/0'/0/0"
    },

    {
        networkId: 'sei',
        name: 'Sei',
        symbol: 'SEI',
        family: 'cosmos',
        derivationPath: "m/44'/118'/0'/0/0"
    },

    {
        networkId: 'near',
        name: 'NEAR Protocol',
        symbol: 'NEAR',
        family: 'near',
        derivationPath: "m/44'/397'/0'"
    },

    {
        networkId: 'aptos',
        name: 'Aptos',
        symbol: 'APT',
        family: 'move',
        derivationPath: "m/44'/637'/0'/0'/0'"
    },

    {
        networkId: 'sui',
        name: 'Sui',
        symbol: 'SUI',
        family: 'move',
        derivationPath: "m/44'/784'/0'/0'/0'"
    },

    {
        networkId: 'algorand',
        name: 'Algorand',
        symbol: 'ALGO',
        family: 'algorand',
        derivationPath: "m/44'/283'/0'/0/0"
    },

    {
        networkId: 'hedera',
        name: 'Hedera',
        symbol: 'HBAR',
        family: 'hedera',
        derivationPath: "m/44'/3030'/0'/0/0"
    },

    {
        networkId: 'tezos',
        name: 'Tezos',
        symbol: 'XTZ',
        family: 'tezos',
        derivationPath: "m/44'/1729'/0'/0'"
    },

    {
        networkId: 'monero',
        name: 'Monero',
        symbol: 'XMR',
        family: 'monero',
        derivationPath: "m/44'/128'/0'/0/0"
    },

    {
        networkId: 'filecoin',
        name: 'Filecoin',
        symbol: 'FIL',
        family: 'filecoin',
        derivationPath: "m/44'/461'/0'/0/0"
    },

    {
        networkId: 'vechain',
        name: 'VeChain',
        symbol: 'VET',
        family: 'vechain',
        derivationPath: "m/44'/818'/0'/0/0"
    },

    {
        networkId: 'internet-computer',
        name: 'Internet Computer',
        symbol: 'ICP',
        family: 'icp',
        derivationPath: "m/44'/223'/0'/0/0"
    },

    {
        networkId: 'multiversx',
        name: 'MultiversX',
        symbol: 'EGLD',
        family: 'multiversx',
        derivationPath: "m/44'/508'/0'/0'/0'"
    },

    {
        networkId: 'kaspa',
        name: 'Kaspa',
        symbol: 'KAS',
        family: 'kaspa',
        derivationPath: "m/44'/111111'/0'/0/0"
    },

    {
        networkId: 'flow',
        name: 'Flow',
        symbol: 'FLOW',
        family: 'flow',
        derivationPath: "m/44'/539'/0'/0/0"
    }

];

// --------------------------------------------------
// DATABASE INITIALIZATION
// --------------------------------------------------

async function initializeDatabase() {

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        await client.query(`
            CREATE TABLE IF NOT EXISTS wallet_users (
                id BIGSERIAL PRIMARY KEY,
                email VARCHAR(255) UNIQUE NOT NULL,
                pin_hash TEXT NOT NULL,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS wallets (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL
                    REFERENCES wallet_users(id) ON DELETE CASCADE,
                wallet_name VARCHAR(100) NOT NULL DEFAULT 'My Wallet',
                encrypted_mnemonic TEXT NOT NULL,
                encryption_version INTEGER NOT NULL DEFAULT 1,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(user_id)
            )
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS wallet_addresses (
                id BIGSERIAL PRIMARY KEY,
                wallet_id BIGINT NOT NULL
                    REFERENCES wallets(id) ON DELETE CASCADE,
                network_id VARCHAR(100) NOT NULL,
                network_family VARCHAR(50) NOT NULL,
                address TEXT NOT NULL,
                derivation_path TEXT,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(wallet_id, network_id)
            )
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS wallet_activity (
                id BIGSERIAL PRIMARY KEY,
                wallet_id BIGINT NOT NULL
                    REFERENCES wallets(id) ON DELETE CASCADE,
                network_id VARCHAR(100),
                activity_type VARCHAR(50) NOT NULL,
                tx_hash TEXT,
                status VARCHAR(50) DEFAULT 'pending',
                details JSONB DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_wallet_addresses_wallet
            ON wallet_addresses(wallet_id)
        `);

        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_wallet_activity_wallet
            ON wallet_activity(wallet_id, created_at DESC)
        `);

        await client.query('COMMIT');

    } catch (error) {

        await client.query('ROLLBACK');
        throw error;

    } finally {

        client.release();

    }

}

// --------------------------------------------------
// ENCRYPTION HELPERS
// --------------------------------------------------

function encryptSecret(plainText) {

    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        'aes-256-gcm',
        ENCRYPTION_KEY,
        iv
    );

    const encrypted = Buffer.concat([
        cipher.update(String(plainText), 'utf8'),
        cipher.final()
    ]);

    const authTag = cipher.getAuthTag();

    return [
        'v1',
        iv.toString('hex'),
        authTag.toString('hex'),
        encrypted.toString('hex')
    ].join(':');

}

function decryptSecret(payload) {

    const parts = String(payload).split(':');

    if (parts.length !== 4 || parts[0] !== 'v1') {
        throw new Error('Invalid encrypted wallet data');
    }

    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const encrypted = Buffer.from(parts[3], 'hex');

    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        ENCRYPTION_KEY,
        iv
    );

    decipher.setAuthTag(authTag);

    return Buffer.concat([
        decipher.update(encrypted),
        decipher.final()
    ]).toString('utf8');

}

// --------------------------------------------------
// COMMON HELPERS
// --------------------------------------------------

function normalizeEmail(email) {

    return String(email || '')
        .trim()
        .toLowerCase();

}

function validateEmail(email) {

    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

}

function validatePin(pin) {

    return /^\d{6}$/.test(String(pin || ''));

}

function getNetwork(networkId) {

    return NETWORKS.find(
        network => network.networkId === networkId
    );

}

function createToken(userId) {

    return jwt.sign(
        { userId: String(userId) },
        JWT_SECRET,
        {
            expiresIn: '12h',
            issuer: 'dimex-wallet'
        }
    );

}

function setAuthCookie(res, token) {

    res.cookie('dimex_wallet_session', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 12 * 60 * 60 * 1000,
        path: '/'
    });

}

// --------------------------------------------------
// AUTHENTICATION MIDDLEWARE
// --------------------------------------------------

async function requireAuth(req, res, next) {

    try {

        const token =
            req.cookies?.dimex_wallet_session ||
            String(req.headers.authorization || '')
                .replace(/^Bearer\s+/i, '');

        if (!token) {
            return res.status(401).json({
                success: false,
                error: 'LOGIN_REQUIRED'
            });
        }

        const decoded = jwt.verify(
            token,
            JWT_SECRET,
            { issuer: 'dimex-wallet' }
        );

        const result = await pool.query(
            `SELECT id, email
             FROM wallet_users
             WHERE id = $1`,
            [decoded.userId]
        );

        if (!result.rowCount) {
            return res.status(401).json({
                success: false,
                error: 'USER_NOT_FOUND'
            });
        }

        req.user = result.rows[0];

        next();

    } catch (error) {

        return res.status(401).json({
            success: false,
            error: 'INVALID_SESSION'
        });

    }

}

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get('/api/wallet/health', async (req, res) => {

    try {

        await pool.query('SELECT 1');

        res.json({
            success: true,
            service: 'DimeX Wallet Backend',
            database: 'connected',
            networkRecords: NETWORKS.length,
            evmMaster: 1,
            nonEvmNetworks: NETWORKS.length - 1
        });

    } catch (error) {

        res.status(503).json({
            success: false,
            database: 'disconnected'
        });

    }

});

// --------------------------------------------------
// NETWORK LIST
// --------------------------------------------------

app.get('/api/wallet/networks', (req, res) => {

    res.json({
        success: true,
        total: NETWORKS.length,
        networks: NETWORKS
    });

});

// --------------------------------------------------
// CREATE NEW WALLET
// --------------------------------------------------

app.post('/api/wallet/create', async (req, res) => {

    const client = await pool.connect();

    try {

        const email = normalizeEmail(req.body.email);
        const pin = String(req.body.pin || '');

        if (!validateEmail(email)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_EMAIL'
            });
        }

        if (!validatePin(pin)) {
            return res.status(400).json({
                success: false,
                error: 'PIN_MUST_BE_6_DIGITS'
            });
        }

        const existing = await client.query(
            'SELECT id FROM wallet_users WHERE email = $1',
            [email]
        );

        if (existing.rowCount) {
            return res.status(409).json({
                success: false,
                error: 'WALLET_ALREADY_EXISTS'
            });
        }

        const wallet = ethers.Wallet.createRandom();

        const mnemonic = wallet.mnemonic.phrase;

        const encryptedMnemonic = encryptSecret(mnemonic);

        const pinHash = await argon2.hash(pin, {
            type: argon2.argon2id,
            memoryCost: 19456,
            timeCost: 2,
            parallelism: 1
        });

        await client.query('BEGIN');

        const userResult = await client.query(
            `INSERT INTO wallet_users (email, pin_hash)
             VALUES ($1, $2)
             RETURNING id, email`,
            [email, pinHash]
        );

        const user = userResult.rows[0];

        const walletResult = await client.query(
            `INSERT INTO wallets
             (user_id, wallet_name, encrypted_mnemonic)
             VALUES ($1, $2, $3)
             RETURNING id, wallet_name`,
            [
                user.id,
                'My Wallet',
                encryptedMnemonic
            ]
        );

        const walletRecord = walletResult.rows[0];

        const evmWallet = ethers.HDNodeWallet.fromPhrase(
            mnemonic,
            undefined,
            "m/44'/60'/0'/0/0"
        );

        await client.query(
            `INSERT INTO wallet_addresses
             (wallet_id, network_id, network_family,
              address, derivation_path)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (wallet_id, network_id)
             DO NOTHING`,
            [
                walletRecord.id,
                'evm-master',
                'evm',
                evmWallet.address,
                "m/44'/60'/0'/0/0"
            ]
        );

        await client.query('COMMIT');

        const token = createToken(user.id);

        setAuthCookie(res, token);

        res.status(201).json({
            success: true,
            message: 'WALLET_CREATED',
            user: {
                id: user.id,
                email: user.email
            },
            wallet: {
                id: walletRecord.id,
                name: walletRecord.wallet_name
            },
            evmAddress: evmWallet.address,
            networks: NETWORKS.length,
            mnemonic: mnemonic
        });

    } catch (error) {

        await client.query('ROLLBACK').catch(() => {});

        console.error('CREATE WALLET ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'WALLET_CREATION_FAILED'
        });

    } finally {

        client.release();

    }

});


// --------------------------------------------------
// IMPORT EXISTING WALLET
// --------------------------------------------------

app.post('/api/wallet/import', async (req, res) => {

    const client = await pool.connect();

    try {

        const email = normalizeEmail(req.body.email);
        const pin = String(req.body.pin || '');
        const mnemonic = String(req.body.mnemonic || '')
            .trim()
            .toLowerCase()
            .replace(/\s+/g, ' ');

        if (!validateEmail(email)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_EMAIL'
            });
        }

        if (!validatePin(pin)) {
            return res.status(400).json({
                success: false,
                error: 'PIN_MUST_BE_6_DIGITS'
            });
        }

        if (!ethers.Mnemonic.isValidMnemonic(mnemonic)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_SEED_PHRASE'
            });
        }

        const existing = await client.query(
            'SELECT id FROM wallet_users WHERE email = $1',
            [email]
        );

        if (existing.rowCount) {
            return res.status(409).json({
                success: false,
                error: 'WALLET_ALREADY_EXISTS'
            });
        }

        const pinHash = await argon2.hash(pin, {
            type: argon2.argon2id,
            memoryCost: 19456,
            timeCost: 2,
            parallelism: 1
        });

        const encryptedMnemonic = encryptSecret(mnemonic);

        const evmWallet = ethers.HDNodeWallet.fromPhrase(
            mnemonic,
            undefined,
            "m/44'/60'/0'/0/0"
        );

        await client.query('BEGIN');

        const userResult = await client.query(
            `INSERT INTO wallet_users (email, pin_hash)
             VALUES ($1, $2)
             RETURNING id, email`,
            [email, pinHash]
        );

        const user = userResult.rows[0];

        const walletResult = await client.query(
            `INSERT INTO wallets
             (user_id, wallet_name, encrypted_mnemonic)
             VALUES ($1, $2, $3)
             RETURNING id, wallet_name`,
            [
                user.id,
                'Imported Wallet',
                encryptedMnemonic
            ]
        );

        const walletRecord = walletResult.rows[0];

        await client.query(
            `INSERT INTO wallet_addresses
             (wallet_id, network_id, network_family,
              address, derivation_path)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (wallet_id, network_id)
             DO NOTHING`,
            [
                walletRecord.id,
                'evm-master',
                'evm',
                evmWallet.address,
                "m/44'/60'/0'/0/0"
            ]
        );

        await client.query('COMMIT');

        const token = createToken(user.id);

        setAuthCookie(res, token);

        res.status(201).json({
            success: true,
            message: 'WALLET_IMPORTED',
            user: {
                id: user.id,
                email: user.email
            },
            wallet: {
                id: walletRecord.id,
                name: walletRecord.wallet_name
            },
            evmAddress: evmWallet.address
        });

    } catch (error) {

        await client.query('ROLLBACK').catch(() => {});

        console.error('IMPORT WALLET ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'WALLET_IMPORT_FAILED'
        });

    } finally {

        client.release();

    }

});


// --------------------------------------------------
// WALLET LOGIN
// --------------------------------------------------

app.post('/api/wallet/login', async (req, res) => {

    try {

        const email = normalizeEmail(req.body.email);
        const pin = String(req.body.pin || '');

        if (!validateEmail(email) || !validatePin(pin)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_LOGIN_DETAILS'
            });
        }

        const result = await pool.query(
            `SELECT id, email, pin_hash
             FROM wallet_users
             WHERE email = $1`,
            [email]
        );

        if (!result.rowCount) {
            return res.status(401).json({
                success: false,
                error: 'INVALID_EMAIL_OR_PIN'
            });
        }

        const user = result.rows[0];

        const validPin = await argon2.verify(
            user.pin_hash,
            pin
        );

        if (!validPin) {
            return res.status(401).json({
                success: false,
                error: 'INVALID_EMAIL_OR_PIN'
            });
        }

        const walletResult = await pool.query(
            `SELECT id, wallet_name
             FROM wallets
             WHERE user_id = $1`,
            [user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const token = createToken(user.id);

        setAuthCookie(res, token);

        res.json({
            success: true,
            message: 'LOGIN_SUCCESS',
            user: {
                id: user.id,
                email: user.email
            },
            wallet: walletResult.rows[0]
        });

    } catch (error) {

        console.error('LOGIN ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'LOGIN_FAILED'
        });

    }

});


// --------------------------------------------------
// CURRENT SESSION
// --------------------------------------------------

app.get('/api/wallet/me', requireAuth, async (req, res) => {

    try {

        const walletResult = await pool.query(
            `SELECT id, wallet_name, created_at
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const wallet = walletResult.rows[0];

        const addressResult = await pool.query(
            `SELECT network_id, network_family, address
             FROM wallet_addresses
             WHERE wallet_id = $1
             ORDER BY id ASC`,
            [wallet.id]
        );

        res.json({
            success: true,
            user: {
                id: req.user.id,
                email: req.user.email
            },
            wallet,
            addresses: addressResult.rows
        });

    } catch (error) {

        console.error('SESSION ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'SESSION_LOAD_FAILED'
        });

    }

});


// --------------------------------------------------
// LOGOUT
// --------------------------------------------------

app.post('/api/wallet/logout', (req, res) => {

    res.clearCookie('dimex_wallet_session', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/'
    });

    res.json({
        success: true,
        message: 'LOGOUT_SUCCESS'
    });

});

// --------------------------------------------------
// GET WALLET DETAILS
// --------------------------------------------------

app.get('/api/wallet/details', requireAuth, async (req, res) => {

    try {

        const result = await pool.query(
            `SELECT id, wallet_name, created_at
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!result.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const wallet = result.rows[0];

        const addresses = await pool.query(
            `SELECT network_id, network_family, address,
                    derivation_path
             FROM wallet_addresses
             WHERE wallet_id = $1
             ORDER BY id`,
            [wallet.id]
        );

        res.json({
            success: true,
            wallet,
            addresses: addresses.rows
        });

    } catch (error) {

        console.error('WALLET DETAILS ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'WALLET_DETAILS_FAILED'
        });

    }

});


// --------------------------------------------------
// REVEAL SEED PHRASE
// PIN REQUIRED
// --------------------------------------------------

app.post('/api/wallet/reveal-seed', requireAuth, async (req, res) => {

    try {

        const pin = String(req.body.pin || '');

        if (!validatePin(pin)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_PIN_FORMAT'
            });
        }

        const userResult = await pool.query(
            `SELECT pin_hash
             FROM wallet_users
             WHERE id = $1`,
            [req.user.id]
        );

        if (!userResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'USER_NOT_FOUND'
            });
        }

        const validPin = await argon2.verify(
            userResult.rows[0].pin_hash,
            pin
        );

        if (!validPin) {
            return res.status(401).json({
                success: false,
                error: 'INVALID_PIN'
            });
        }

        const walletResult = await pool.query(
            `SELECT encrypted_mnemonic
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const mnemonic = decryptSecret(
            walletResult.rows[0].encrypted_mnemonic
        );

        res.setHeader('Cache-Control', 'no-store');

        res.json({
            success: true,
            mnemonic
        });

    } catch (error) {

        console.error('SEED REVEAL ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'SEED_REVEAL_FAILED'
        });

    }

});


// --------------------------------------------------
// REVEAL EVM PRIVATE KEY
// PIN REQUIRED
// --------------------------------------------------

app.post('/api/wallet/reveal-private-key', requireAuth, async (req, res) => {

    try {

        const pin = String(req.body.pin || '');

        if (!validatePin(pin)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_PIN_FORMAT'
            });
        }

        const userResult = await pool.query(
            `SELECT pin_hash
             FROM wallet_users
             WHERE id = $1`,
            [req.user.id]
        );

        if (!userResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'USER_NOT_FOUND'
            });
        }

        const validPin = await argon2.verify(
            userResult.rows[0].pin_hash,
            pin
        );

        if (!validPin) {
            return res.status(401).json({
                success: false,
                error: 'INVALID_PIN'
            });
        }

        const walletResult = await pool.query(
            `SELECT encrypted_mnemonic
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const mnemonic = decryptSecret(
            walletResult.rows[0].encrypted_mnemonic
        );

        const evmWallet = ethers.HDNodeWallet.fromPhrase(
            mnemonic,
            undefined,
            "m/44'/60'/0'/0/0"
        );

        res.setHeader('Cache-Control', 'no-store');

        res.json({
            success: true,
            network: 'EVM Master',
            address: evmWallet.address,
            privateKey: evmWallet.privateKey
        });

    } catch (error) {

        console.error('PRIVATE KEY REVEAL ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'PRIVATE_KEY_REVEAL_FAILED'
        });

    }

});


// --------------------------------------------------
// GET EVM MASTER ADDRESS
// --------------------------------------------------

app.get('/api/wallet/address/evm', requireAuth, async (req, res) => {

    try {

        const result = await pool.query(
            `SELECT wa.address
             FROM wallet_addresses wa
             JOIN wallets w ON w.id = wa.wallet_id
             WHERE w.user_id = $1
             AND wa.network_id = 'evm-master'`,
            [req.user.id]
        );

        if (!result.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'EVM_ADDRESS_NOT_FOUND'
            });
        }

        res.json({
            success: true,
            network: 'EVM Master',
            address: result.rows[0].address
        });

    } catch (error) {

        console.error('EVM ADDRESS ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'ADDRESS_LOAD_FAILED'
        });

    }

});


// --------------------------------------------------
// GET RECEIVE ADDRESS BY NETWORK
// --------------------------------------------------

app.get('/api/wallet/receive/:networkId', requireAuth, async (req, res) => {

    try {

        const network = getNetwork(req.params.networkId);

        if (!network) {
            return res.status(404).json({
                success: false,
                error: 'NETWORK_NOT_FOUND'
            });
        }

        const walletResult = await pool.query(
            `SELECT id, encrypted_mnemonic
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const wallet = walletResult.rows[0];

        // EVM networks share one EVM Master address.
        if (network.family === 'evm') {

            const addressResult = await pool.query(
                `SELECT address
                 FROM wallet_addresses
                 WHERE wallet_id = $1
                 AND network_id = 'evm-master'`,
                [wallet.id]
            );

            if (!addressResult.rowCount) {
                return res.status(404).json({
                    success: false,
                    error: 'EVM_ADDRESS_NOT_FOUND'
                });
            }

            return res.json({
                success: true,
                network: network.name,
                symbol: network.symbol,
                family: 'evm',
                address: addressResult.rows[0].address
            });

        }

        // Never return a fake EVM address for Non-EVM.
        const addressResult = await pool.query(
            `SELECT address
             FROM wallet_addresses
             WHERE wallet_id = $1
             AND network_id = $2`,
            [wallet.id, network.networkId]
        );

        if (addressResult.rowCount) {

            return res.json({
                success: true,
                network: network.name,
                symbol: network.symbol,
                family: network.family,
                address: addressResult.rows[0].address
            });

        }

        return res.status(501).json({
            success: false,
            error: 'NON_EVM_ADDRESS_NOT_CONFIGURED',
            network: network.name,
            family: network.family,
            message: 'இந்த network-க்கான சரியான derivation adapter இன்னும் இணைக்கப்படவில்லை.'
        });

    } catch (error) {

        console.error('RECEIVE ADDRESS ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'RECEIVE_ADDRESS_FAILED'
        });

    }

});


// --------------------------------------------------
// RENAME WALLET
// --------------------------------------------------

app.post('/api/wallet/rename', requireAuth, async (req, res) => {

    try {

        const walletName = String(req.body.name || '').trim();

        if (
            !walletName ||
            walletName.length > 100
        ) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_WALLET_NAME'
            });
        }

        const result = await pool.query(
            `UPDATE wallets
             SET wallet_name = $1,
                 updated_at = NOW()
             WHERE user_id = $2
             RETURNING id, wallet_name`,
            [walletName, req.user.id]
        );

        if (!result.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        res.json({
            success: true,
            wallet: result.rows[0]
        });

    } catch (error) {

        console.error('RENAME WALLET ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'WALLET_RENAME_FAILED'
        });

    }

});


// --------------------------------------------------
// WALLET ACTIVITY HISTORY
// --------------------------------------------------

app.get('/api/wallet/history', requireAuth, async (req, res) => {

    try {

        const walletResult = await pool.query(
            `SELECT id
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const limit = Math.min(
            Math.max(Number(req.query.limit) || 50, 1),
            100
        );

        const result = await pool.query(
            `SELECT id, network_id, activity_type,
                    tx_hash, status, details, created_at
             FROM wallet_activity
             WHERE wallet_id = $1
             ORDER BY created_at DESC
             LIMIT $2`,
            [walletResult.rows[0].id, limit]
        );

        res.json({
            success: true,
            activities: result.rows
        });

    } catch (error) {

        console.error('WALLET HISTORY ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'HISTORY_LOAD_FAILED'
        });

    }

});

// --------------------------------------------------
// DATABASE-DRIVEN COIN AND TOKEN LIST
// Source: Existing v_tokens_ranked
// No hardcoded coin or network list
// --------------------------------------------------

app.get('/api/wallet/coins', requireAuth, async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT
                symbol,
                name,
                token_address,
                network_chain_id,
                rate_usd,
                volume_24h_usd,
                liquidity_usd,
                change_24h_pct
            FROM v_tokens_ranked
            ORDER BY
                COALESCE(volume_24h_usd, 0) DESC,
                symbol ASC
        `);

        res.json({
            success: true,
            total: result.rowCount,
            coins: result.rows
        });

    } catch (error) {

        console.error('DATABASE COIN LIST ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'DATABASE_COIN_LOAD_FAILED'
        });

    }

});


// --------------------------------------------------
// GET COINS BY CHAIN ID
// --------------------------------------------------

app.get('/api/wallet/coins/chain/:chainId', requireAuth, async (req, res) => {

    try {

        const chainId = req.params.chainId;

        if (!/^\d+$/.test(chainId)) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_CHAIN_ID'
            });
        }

        const result = await pool.query(`
            SELECT
                symbol,
                name,
                token_address,
                network_chain_id,
                rate_usd,
                volume_24h_usd,
                liquidity_usd,
                change_24h_pct
            FROM v_tokens_ranked
            WHERE network_chain_id = $1
            ORDER BY
                COALESCE(volume_24h_usd, 0) DESC,
                symbol ASC
        `, [chainId]);

        res.json({
            success: true,
            chainId,
            total: result.rowCount,
            coins: result.rows
        });

    } catch (error) {

        console.error('CHAIN COIN ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'CHAIN_COIN_LOAD_FAILED'
        });

    }

});


// --------------------------------------------------
// GET ALL AVAILABLE CHAIN IDS FROM DATABASE
// --------------------------------------------------

app.get('/api/wallet/chains', requireAuth, async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT
                network_chain_id,
                COUNT(*)::INTEGER AS token_count
            FROM v_tokens_ranked
            GROUP BY network_chain_id
            ORDER BY network_chain_id
        `);

        res.json({
            success: true,
            total: result.rowCount,
            chains: result.rows
        });

    } catch (error) {

        console.error('DATABASE CHAIN ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'CHAIN_LIST_FAILED'
        });

    }

});


// --------------------------------------------------
// WALLET COIN VISIBILITY TABLE
// --------------------------------------------------

async function initializeWalletPreferences() {

    await pool.query(`
        CREATE TABLE IF NOT EXISTS wallet_coin_preferences (
            id BIGSERIAL PRIMARY KEY,

            wallet_id BIGINT NOT NULL
                REFERENCES wallets(id) ON DELETE CASCADE,

            network_chain_id BIGINT NOT NULL,

            token_address TEXT NOT NULL,

            is_visible BOOLEAN NOT NULL DEFAULT TRUE,

            created_at TIMESTAMPTZ DEFAULT NOW(),

            UNIQUE (
                wallet_id,
                network_chain_id,
                token_address
            )
        )
    `);

}


// --------------------------------------------------
// GET MANAGE COINS
// --------------------------------------------------

app.get('/api/wallet/manage-coins', requireAuth, async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT
                t.symbol,
                t.name,
                t.token_address,
                t.network_chain_id,
                t.rate_usd,
                t.volume_24h_usd,
                t.liquidity_usd,
                t.change_24h_pct,

                COALESCE(
                    p.is_visible,
                    TRUE
                ) AS is_visible

            FROM v_tokens_ranked t

            JOIN wallets w
                ON w.user_id = $1

            LEFT JOIN wallet_coin_preferences p
                ON p.wallet_id = w.id
                AND p.network_chain_id = t.network_chain_id
                AND LOWER(p.token_address) =
                    LOWER(COALESCE(t.token_address, 'native'))

            ORDER BY
                t.network_chain_id,
                COALESCE(t.volume_24h_usd, 0) DESC

        `, [req.user.id]);

        res.json({
            success: true,
            total: result.rowCount,
            coins: result.rows
        });

    } catch (error) {

        console.error('MANAGE COINS ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'MANAGE_COINS_FAILED'
        });

    }

});


// --------------------------------------------------
// SHOW / HIDE COIN
// --------------------------------------------------

app.post('/api/wallet/manage-coins', requireAuth, async (req, res) => {

    try {

        const chainId = String(req.body.network_chain_id || '');
        const tokenAddress = String(
            req.body.token_address || 'native'
        ).trim();

        const visible = req.body.visible;

        if (
            !/^\d+$/.test(chainId) ||
            typeof visible !== 'boolean'
        ) {
            return res.status(400).json({
                success: false,
                error: 'INVALID_COIN_SETTINGS'
            });
        }

        const walletResult = await pool.query(
            `SELECT id
             FROM wallets
             WHERE user_id = $1`,
            [req.user.id]
        );

        if (!walletResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'WALLET_NOT_FOUND'
            });
        }

        const walletId = walletResult.rows[0].id;

        const coinResult = await pool.query(
            `SELECT 1
             FROM v_tokens_ranked
             WHERE network_chain_id = $1
             AND LOWER(COALESCE(token_address, 'native')) = LOWER($2)
             LIMIT 1`,
            [chainId, tokenAddress]
        );

        if (!coinResult.rowCount) {
            return res.status(404).json({
                success: false,
                error: 'COIN_NOT_FOUND'
            });
        }

        await pool.query(`
            INSERT INTO wallet_coin_preferences (
                wallet_id,
                network_chain_id,
                token_address,
                is_visible
            )
            VALUES ($1, $2, $3, $4)

            ON CONFLICT (
                wallet_id,
                network_chain_id,
                token_address
            )
            DO UPDATE SET
                is_visible = EXCLUDED.is_visible
        `, [
            walletId,
            chainId,
            tokenAddress,
            visible
        ]);

        res.json({
            success: true,
            network_chain_id: chainId,
            token_address: tokenAddress,
            visible
        });

    } catch (error) {

        console.error('COIN VISIBILITY ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'COIN_VISIBILITY_FAILED'
        });

    }

});


// --------------------------------------------------
// GET USER'S VISIBLE COINS
// --------------------------------------------------

app.get('/api/wallet/my-coins', requireAuth, async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT
                t.symbol,
                t.name,
                t.token_address,
                t.network_chain_id,
                t.rate_usd,
                t.volume_24h_usd,
                t.liquidity_usd,
                t.change_24h_pct

            FROM v_tokens_ranked t

            JOIN wallets w
                ON w.user_id = $1

            LEFT JOIN wallet_coin_preferences p
                ON p.wallet_id = w.id
                AND p.network_chain_id = t.network_chain_id
                AND LOWER(p.token_address) =
                    LOWER(COALESCE(t.token_address, 'native'))

            WHERE COALESCE(p.is_visible, TRUE) = TRUE

            ORDER BY
                COALESCE(t.volume_24h_usd, 0) DESC,
                t.symbol ASC

        `, [req.user.id]);

        res.json({
            success: true,
            total: result.rowCount,
            coins: result.rows
        });

    } catch (error) {

        console.error('MY COINS ERROR:', error);

        res.status(500).json({
            success: false,
            error: 'MY_COINS_FAILED'
        });

    }

});

// ============================================================
// PART 5: DATABASE-DRIVEN RPC + NATIVE / TOKEN BALANCES
// Uses: dimex_core.networks + dimex_core.tokens
// Requires existing: app, pool, ethers, requireAuth
// ============================================================

await pool.query(`
  CREATE TABLE IF NOT EXISTS wallet_balances (
    id BIGSERIAL PRIMARY KEY,
    wallet_id BIGINT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
    network_chain_id BIGINT NOT NULL,
    token_address TEXT NOT NULL DEFAULT '',
    balance_raw TEXT NOT NULL DEFAULT '0',
    balance NUMERIC(50,18) NOT NULL DEFAULT 0,
    price_usd NUMERIC(30,12) NOT NULL DEFAULT 0,
    value_usd NUMERIC(40,12) NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(wallet_id, network_chain_id, token_address)
  )
`);

const WALLET_ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)'
];

const walletBalanceAdapters = new Map();

// Non-EVM signing/balance modules register their adapters here.
// Adapter contract:
// getBalance({ walletId, network, coin, pool })
// returns { rawBalance: string, decimals: number }

function registerWalletBalanceAdapter(family, adapter) {
  if (!family || !adapter || typeof adapter.getBalance !== 'function') {
    throw new Error('INVALID_WALLET_BALANCE_ADAPTER');
  }

  walletBalanceAdapters.set(String(family).toLowerCase(), adapter);
}

async function getWalletRegistry() {
  const result = await pool.query(`
    SELECT
      n.id AS network_id,
      n.network_key,
      n.name AS network_name,
      n.symbol AS native_symbol,
      n.chain_id,
      n.rpc_url,
      n.network_details,
      COALESCE(
        n.network_details->>'network_family',
        n.network_details->>'family',
        'evm'
      ) AS network_family,
      t.id AS token_id,
      t.token_key,
      t.name AS token_name,
      t.symbol AS token_symbol,
      t.token_address,
      t.decimals,
      t.rate_usd,
      t.logo_url
    FROM networks n
    INNER JOIN tokens t
      ON t.network_chain_id = n.chain_id
    WHERE n.is_active = TRUE
      AND t.is_active = TRUE
      AND n.chain_id IS NOT NULL
    ORDER BY n.rank_priority NULLS LAST,
             t.rank_priority NULLS LAST,
             t.symbol
  `);

  return result.rows;
}

async function getEvmWalletAddress(walletId) {
  const result = await pool.query(`
    SELECT address
    FROM wallet_addresses
    WHERE wallet_id = $1
      AND network_id = 'EVM_MASTER'
    LIMIT 1
  `, [walletId]);

  return result.rows[0]?.address || null;
}

async function getEvmBalance(network, coin, walletAddress) {
  if (!network.rpc_url) {
    throw new Error('RPC_NOT_CONFIGURED');
  }

  if (!ethers.isAddress(walletAddress)) {
    throw new Error('INVALID_EVM_WALLET_ADDRESS');
  }

  const provider = new ethers.JsonRpcProvider(network.rpc_url);

  const rpcNetwork = await provider.getNetwork();

  if (rpcNetwork.chainId !== BigInt(network.chain_id)) {
    throw new Error('RPC_CHAIN_ID_MISMATCH');
  }

  const tokenAddress = String(coin.token_address || '').trim();

  // Native coin
  if (
    !tokenAddress ||
    tokenAddress === '0' ||
    tokenAddress.toLowerCase() ===
      '0x0000000000000000000000000000000000000000'
  ) {
    const rawBalance = await provider.getBalance(walletAddress);

    const decimals = Number(
      network.network_details?.native_decimals ?? 18
    );

    return {
      rawBalance: rawBalance.toString(),
      decimals
    };
  }

  // ERC20 token
  if (!ethers.isAddress(tokenAddress)) {
    throw new Error('INVALID_TOKEN_CONTRACT_ADDRESS');
  }

  const contract = new ethers.Contract(
    tokenAddress,
    WALLET_ERC20_ABI,
    provider
  );

  const [rawBalance, decimals] = await Promise.all([
    contract.balanceOf(walletAddress),
    contract.decimals()
  ]);

  return {
    rawBalance: rawBalance.toString(),
    decimals: Number(decimals)
  };
}

async function saveWalletBalance(walletId, network, coin, result) {
  const formattedBalance = ethers.formatUnits(
    BigInt(result.rawBalance),
    result.decimals
  );

  const price = String(coin.rate_usd || 0);
  const tokenAddress = String(coin.token_address || '').trim();

  await pool.query(`
    INSERT INTO wallet_balances (
      wallet_id,
      network_chain_id,
      token_address,
      balance_raw,
      balance,
      price_usd,
      value_usd,
      updated_at
    )
    VALUES (
      $1, $2, $3, $4,
      $5::numeric,
      $6::numeric,
      ($5::numeric * $6::numeric),
      NOW()
    )
    ON CONFLICT (
      wallet_id,
      network_chain_id,
      token_address
    )
    DO UPDATE SET
      balance_raw = EXCLUDED.balance_raw,
      balance = EXCLUDED.balance,
      price_usd = EXCLUDED.price_usd,
      value_usd = EXCLUDED.value_usd,
      updated_at = NOW()
  `, [
    walletId,
    network.chain_id,
    tokenAddress,
    result.rawBalance,
    formattedBalance,
    price
  ]);

  return {
    network: network.network_name,
    chainId: network.chain_id,
    symbol: coin.token_symbol,
    name: coin.token_name,
    balance: formattedBalance,
    priceUsd: price
  };
}

// Refresh all active database-listed coins for this wallet.
app.post('/api/wallet/balances/refresh', requireAuth, async (req, res) => {
  try {
    const walletId = req.user.walletId;

    if (!walletId) {
      return res.status(401).json({ error: 'WALLET_NOT_FOUND' });
    }

    const registry = await getWalletRegistry();

    const updated = [];
    const skipped = [];

    let evmAddress = null;

    for (const coin of registry) {
      try {
        const network = {
          network_key: coin.network_key,
          network_name: coin.network_name,
          chain_id: coin.chain_id,
          rpc_url: coin.rpc_url,
          network_details: coin.network_details || {},
          network_family: String(coin.network_family || 'evm').toLowerCase()
        };

        const family = network.network_family;

        let balanceResult;

        if (family === 'evm') {
          if (!evmAddress) {
            evmAddress = await getEvmWalletAddress(walletId);
          }

          if (!evmAddress) {
            throw new Error('EVM_ADDRESS_NOT_FOUND');
          }

          balanceResult = await getEvmBalance(
            network,
            coin,
            evmAddress
          );
        } else {
          const adapter = walletBalanceAdapters.get(family);

          if (!adapter) {
            throw new Error('NON_EVM_ADAPTER_NOT_REGISTERED');
          }

          balanceResult = await adapter.getBalance({
            walletId,
            network,
            coin,
            pool
          });
        }

        if (
          !balanceResult ||
          balanceResult.rawBalance === undefined ||
          !Number.isInteger(Number(balanceResult.decimals)) ||
          Number(balanceResult.decimals) < 0 ||
          Number(balanceResult.decimals) > 255
        ) {
          throw new Error('INVALID_BALANCE_ADAPTER_RESPONSE');
        }

        const saved = await saveWalletBalance(
          walletId,
          network,
          coin,
          {
            rawBalance: String(balanceResult.rawBalance),
            decimals: Number(balanceResult.decimals)
          }
        );

        updated.push(saved);

      } catch (error) {
        skipped.push({
          symbol: coin.token_symbol,
          chainId: coin.chain_id,
          reason: error.message
        });
      }
    }

    return res.json({
      success: true,
      totalCoins: registry.length,
      updatedCount: updated.length,
      skippedCount: skipped.length,
      updated,
      skipped
    });

  } catch (error) {
    console.error('Wallet balance refresh:', error.message);

    return res.status(500).json({
      success: false,
      error: 'BALANCE_REFRESH_FAILED'
    });
  }
});

// Read cached wallet balances.
app.get('/api/wallet/balances', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        network_chain_id,
        token_address,
        balance_raw,
        balance,
        price_usd,
        value_usd,
        updated_at
      FROM wallet_balances
      WHERE wallet_id = $1
      ORDER BY value_usd DESC
    `, [req.user.walletId]);

    return res.json({
      success: true,
      balances: result.rows
    });

  } catch (error) {
    console.error('Wallet balance read:', error.message);

    return res.status(500).json({
      success: false,
      error: 'BALANCE_READ_FAILED'
    });
  }
});

// Database-driven coin list for Manage Coins.
app.get('/api/wallet/coins', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        n.network_key,
        n.name AS network_name,
        n.chain_id,
        n.logo_url AS network_logo,
        t.id AS token_id,
        t.name,
        t.symbol,
        t.token_address,
        t.decimals,
        t.logo_url,
        t.rate_usd,
        t.is_verified,
        t.rank_priority
      FROM networks n
      INNER JOIN tokens t
        ON t.network_chain_id = n.chain_id
      WHERE n.is_active = TRUE
        AND t.is_active = TRUE
      ORDER BY
        n.rank_priority NULLS LAST,
        t.rank_priority NULLS LAST,
        t.symbol
    `);

    return res.json({
      success: true,
      total: result.rows.length,
      coins: result.rows
    });

  } catch (error) {
    console.error('Wallet coin list:', error.message);

    return res.status(500).json({
      success: false,
      error: 'WALLET_COINS_READ_FAILED'
    });
  }
});

// Complete saveWalletBalance() from the previous code

    VALUES ($1,$2,$3,$4,$5::numeric,$6::numeric,
            ($5::numeric * $6::numeric),NOW())
    ON CONFLICT (wallet_id,network_chain_id,token_address)
    DO UPDATE SET
      balance_raw = EXCLUDED.balance_raw,
      balance = EXCLUDED.balance,
      price_usd = EXCLUDED.price_usd,
      value_usd = EXCLUDED.value_usd,
      updated_at = NOW()
  `, [
    walletId,
    network.chain_id,
    tokenAddress,
    raw.toString(),
    balance,
    price
  ]);

  return {
    network: network.network_name,
    chainId: network.chain_id,
    symbol: coin.token_symbol,
    name: coin.token_name,
    balance,
    priceUsd: price
  };
}

// REFRESH BALANCES: EVM + NON-EVM
app.post('/api/wallet/balances/refresh', requireAuth, async (req, res) => {
  try {
    const walletId = await getWalletId(req.user.id);

    if (!walletId) {
      return res.status(404).json({ error: 'WALLET_NOT_FOUND' });
    }

    const registry = await getWalletRegistry();
    const updated = [];
    const skipped = [];
    const addressCache = new Map();

    for (const coin of registry) {
      try {
        const network = {
          network_key: coin.network_key,
          network_name: coin.network_name,
          chain_id: coin.chain_id,
          rpc_url: coin.rpc_url,
          network_details: coin.network_details || {},
          network_family: String(coin.network_family || 'evm').toLowerCase()
        };

        const family = network.network_family;

        let address = addressCache.get(
          family === 'evm' ? 'evm-master' : network.network_key
        );

        if (!address) {
          address = await getStoredWalletAddress(walletId, network);

          if (address) {
            addressCache.set(
              family === 'evm' ? 'evm-master' : network.network_key,
              address
            );
          }
        }

        if (!address) {
          throw new Error('WALLET_ADDRESS_NOT_FOUND');
        }

        let balanceResult;

        if (family === 'evm') {
          balanceResult = await getEvmWalletBalance(
            network,
            coin,
            address
          );
        } else {
          const adapter = walletBalanceAdapters.get(family);

          if (!adapter) {
            throw new Error('NON_EVM_BALANCE_ADAPTER_NOT_REGISTERED');
          }

          balanceResult = await adapter.getBalance({
            address,
            walletId,
            network,
            coin,
            pool
          });
        }

        if (
          !balanceResult ||
          balanceResult.rawBalance === undefined
        ) {
          throw new Error('INVALID_BALANCE_RESPONSE');
        }

        updated.push(await saveWalletBalance(
          walletId,
          network,
          coin,
          balanceResult
        ));

      } catch (error) {
        skipped.push({
          network: coin.network_name,
          symbol: coin.token_symbol,
          chainId: coin.chain_id,
          reason: error.message
        });
      }
    }

    return res.json({
      success: true,
      totalCoins: registry.length,
      updatedCount: updated.length,
      skippedCount: skipped.length,
      updated,
      skipped
    });

  } catch (error) {
    console.error('Wallet balance refresh:', error.message);
    return res.status(500).json({
      success: false,
      error: 'BALANCE_REFRESH_FAILED'
    });
  }
});

// READ CACHED BALANCES
app.get('/api/wallet/balances', requireAuth, async (req, res) => {
  try {
    const walletId = await getWalletId(req.user.id);

    if (!walletId) {
      return res.status(404).json({ error: 'WALLET_NOT_FOUND' });
    }

    const result = await pool.query(`
      SELECT
        network_chain_id,
        token_address,
        balance_raw,
        balance,
        price_usd,
        value_usd,
        updated_at
      FROM wallet_balances
      WHERE wallet_id = $1
      ORDER BY value_usd DESC
    `, [walletId]);

    return res.json({
      success: true,
      balances: result.rows
    });

  } catch (error) {
    console.error('Wallet balance read:', error.message);
    return res.status(500).json({
      success: false,
      error: 'BALANCE_READ_FAILED'
    });
  }
});


