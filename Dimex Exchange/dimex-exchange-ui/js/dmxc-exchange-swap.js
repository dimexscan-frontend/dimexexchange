const ZERO = '0x0000000000000000000000000000000000000000';
const CHAIN_NAMES = {
  1: 'Ethereum', 56: 'BNB Chain', 137: 'Polygon', 42161: 'Arbitrum', 10: 'Optimism',
  8453: 'Base', 43114: 'Avalanche', 250: 'Fantom', 100: 'Gnosis', 324: 'zkSync Era',
  59144: 'Linea', 534352: 'Scroll', 5000: 'Mantle', 81457: 'Blast', 25: 'Cronos',
};

let walletState = { address: '', chainId: 1 };
import('./dmxc-exchange-wallet.js')
  .then((m) => { if (m?.walletState) walletState = m.walletState; })
  .catch(() => {});

let allMarkets = [];
let pickerSide = 'from';
let selectedNetwork = 'ALL';

const state = {
  from: { chainId: 1, network: 'Ethereum', symbol: '', name: 'Select Token', address: ZERO, decimals: 18, priceUsd: 0 },
  to:   { chainId: 1, network: 'Ethereum', symbol: '', name: 'Select Token', address: ZERO, decimals: 6, priceUsd: 0 },
};

function normChainId(item) {
  const raw = item.chainId ?? item.chain_id ?? item.networkId ?? 1;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function normNetworkName(item, chainId) {
  return String(item.network || item.chainName || item.chain_name || CHAIN_NAMES[chainId] || `Chain ${chainId}`).trim();
}

function normAddress(item) {
  const a = String(item.contractAddress || item.address || item.contract_address || item.tokenAddress || '').trim();
  return /^0x[a-fA-F0-9]{40}$/.test(a) ? a : ZERO;
}

function normItem(item) {
  const chainId = normChainId(item);
  const network = normNetworkName(item, chainId);
  const symbol = String(item.symbol || item.ticker || '').trim() || 'TOKEN';
  const name = String(item.name || symbol).trim();
  const address = normAddress(item);
  const rawDecimals = Number(item.decimals ?? 18);
  const decimals = Number.isInteger(rawDecimals) && rawDecimals >= 0 && rawDecimals <= 255
    ? rawDecimals : 18;
  const priceUsd = Number(item.priceUsd ?? item.price_usd ?? item.price ?? 0) || 0;
  const change24h = Number(item.change24h ?? item.priceChange24h ?? item.change_24h ?? 0);
  const logo = String(item.logo || item.logoURI || item.logo_url || '').trim()
    || (symbol.toUpperCase() === 'DMXC' ? '/storage/logos/networks/dimex.svg' : '');
  return { chainId, network, symbol, name, address, decimals, priceUsd, change24h, logo, raw: item };
}

function renderSelectedButtons() {
  for (const side of ['from', 'to']) {
    const t = state[side];
    const btn = document.getElementById(side === 'from' ? 'btn-swap-from-picker' : 'btn-swap-to-picker');
    const badge = document.getElementById(side === 'from' ? 'swap-from-net-badge' : 'swap-to-net-badge');
    const addrEl = document.getElementById(side === 'from' ? 'swap-from-addr' : 'swap-to-addr');
    if (btn) btn.textContent = t.symbol ? `${t.symbol} · ${t.name}` : 'Select Token';
    if (badge) badge.textContent = allMarkets.length ? `${t.network} (${t.chainId})` : 'Loading networks...';
    if (addrEl) addrEl.textContent = t.symbol ? (t.address === ZERO ? 'Native Coin' : t.address) : '';
  }
}

function renderNetworks() {
  const wrap = document.getElementById('swap-picker-networks');
  if (!wrap) return;
  const map = new Map();
  for (const m of allMarkets) {
    const key = String(m.chainId);
    if (!map.has(key)) map.set(key, `${m.network} (${m.chainId})`);
  }
  const entries = [['ALL', `All Networks (${map.size})`], ...map.entries()];
  wrap.innerHTML = '';
  for (const [key, label] of entries) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (selectedNetwork === key ? ' primary' : '');
    b.style.padding = '6px 10px';
    b.style.fontSize = '12px';
    b.textContent = label;
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      selectedNetwork = key;
      renderNetworks();
      renderPickerList();
    });
    wrap.appendChild(b);
  }
}

function renderPickerList() {
  const list = document.getElementById('swap-picker-list');
  const q = (document.getElementById('swap-picker-search')?.value || '').trim().toLowerCase();
  if (!list) return;

  if (!allMarkets.length) {
    list.innerHTML = '<div class="muted" style="padding:12px">Loading Market Watch tokens...</div>';
    return;
  }

  const filtered = allMarkets.filter((m) => {
    if (selectedNetwork !== 'ALL' && String(m.chainId) !== selectedNetwork) return false;
    if (!q) return true;
    return (
      m.symbol.toLowerCase().includes(q) ||
      m.name.toLowerCase().includes(q) ||
      m.network.toLowerCase().includes(q) ||
      m.address.toLowerCase().includes(q)
    );
  });

  list.innerHTML = '';
  if (!filtered.length) {
    list.innerHTML = '<div class="muted" style="padding:12px">No matching assets in Market Watch.</div>';
    return;
  }

  for (const m of filtered.slice(0, 250)) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'btn';
    row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;text-align:left;padding:10px 12px';
    const priceStr = m.priceUsd > 0 ? `$${m.priceUsd < 0.01 ? m.priceUsd.toFixed(6) : m.priceUsd.toFixed(2)}` : '—';
    const chgStr = Number.isFinite(m.change24h) && m.change24h !== 0 ? `${m.change24h > 0 ? '+' : ''}${m.change24h.toFixed(2)}%` : '';
    const logoSrc = m.logo || m.raw?.logo || '/storage/logos/networks/dimex.svg';
    row.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px">
        <img src="${logoSrc}" alt="${m.symbol}" width="24" height="24" style="border-radius:50%;object-fit:cover;flex:0 0 24px" onerror="this.onerror=null;this.src='/storage/logos/networks/dimex.svg'">
        <div>
          <div style="font-weight:700">${m.symbol} <span class="muted" style="font-weight:400">${m.name}</span></div>
          <div class="muted" style="font-size:11px">${m.network} (${m.chainId}) · ${m.address === ZERO ? 'Native' : m.address.slice(0, 8) + '...' + m.address.slice(-6)}</div>
        </div>
      </div>
      <div style="text-align:right">
        <div style="font-weight:600">${priceStr}</div>
        <div class="muted" style="font-size:11px">${chgStr}</div>
      </div>
    `;
    row.addEventListener('click', (ev) => {
      ev.stopPropagation();
      state[pickerSide] = { ...m };
      renderSelectedButtons();
      closePicker();
      refreshQuotePreview();
    });
    list.appendChild(row);
  }
}

function openPicker(side) {
  pickerSide = side === 'to' ? 'to' : 'from';
  const modal = document.getElementById('dmxc-swap-picker-modal');
  const title = document.getElementById('swap-picker-title');
  if (title) title.textContent = pickerSide === 'from' ? 'Select From Token (Market Watch)' : 'Select To Token (Market Watch)';
  selectedNetwork = 'ALL';
  renderNetworks();
  const search = document.getElementById('swap-picker-search');
  if (search) search.value = '';
  renderPickerList();
  if (modal) {
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
    modal.style.zIndex = '99999';
  }
  if (!allMarkets.length) loadMarketWatchTokens().then(() => { renderNetworks(); renderPickerList(); });
  setTimeout(() => search?.focus(), 50);
}

function closePicker() {
  const modal = document.getElementById('dmxc-swap-picker-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.style.display = 'none';
  }
}

window.openSwapPicker = openPicker;
window.closeSwapPicker = closePicker;

async function loadMarketWatchTokens() {
  try {
    const r = await fetch('/api/dimex-core-markets', { cache: 'no-store' });
    const data = await r.json();
    const list = Array.isArray(data) ? data : (data.items || data.markets || data.tokens || []);
    if (Array.isArray(list) && list.length) {
      allMarkets = list.map(normItem);
      renderSelectedButtons();
      const metaEl = document.getElementById('swap-quote-meta');
      if (metaEl) metaEl.textContent = `${allMarkets.length} assets loaded`;
    }
  } catch (e) {
    const metaEl = document.getElementById('swap-quote-meta');
    if (metaEl) metaEl.textContent = 'Market Watch load failed';
  }
}

window.addEventListener('dmxc:core-markets-loaded', (ev) => {
  const list = ev?.detail?.items || ev?.detail || [];
  if (Array.isArray(list) && list.length) {
    allMarkets = list.map(normItem);
    renderSelectedButtons();
  }
});

function padAddr(addr) {
  return String(addr || '').toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

function toBaseUnits(amountStr, decimals) {
  const clean = String(amountStr || '').trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;
  const [whole, frac = ''] = clean.split('.');
  const meaningfulFrac = frac.replace(/0+$/, '');
  if (meaningfulFrac.length > decimals) return null;
  const padded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  return BigInt(whole + padded);
}

async function fetchQuote(account) {
  if (!state.from.symbol || !state.to.symbol) return null;
  if (!account || !/^0x[a-fA-F0-9]{40}$/.test(String(account))) return null;
  const amtInput = document.getElementById('swapFromAmt')?.value || '';
  if (!Number.isInteger(state.from.decimals) || state.from.decimals < 0 || state.from.decimals > 255) {
    throw new Error('Invalid token decimals.');
  }
  const amountBig = toBaseUnits(amtInput, state.from.decimals);
  if (!amountBig || amountBig <= 0n) return null;

  const qs = new URLSearchParams({
    fromChain: String(state.from.chainId),
    toChain: String(state.to.chainId),
    fromToken: state.from.address,
    toToken: state.to.address,
    fromAmount: amountBig.toString(),
    fromAddress: account,
  });
  const res = await fetch(`/api/dimex-core/swap/quote?${qs}`, { cache: 'no-store' });
  const quote = await res.json();
  if (!res.ok || !quote.ok) throw new Error(quote.error || 'Quote failed');
  return { quote, amountBig };
}

let swapInProgress = false;
let quoteTimer = null;
function refreshQuotePreview() {
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(async () => {
    const outEl = document.getElementById('swapToAmtPreview');
    const metaEl = document.getElementById('swap-quote-meta');
    try {
      const r = await fetchQuote(walletState?.address);
      if (!r) {
        if (outEl) outEl.value = '';
        return;
      }
      const toAmt = BigInt(r.quote.estimate?.toAmount || '0');
      const dec = Number(r.quote.action?.toToken?.decimals ?? state.to.decimals ?? 6);
      const div = 10n ** BigInt(dec);
      const human = `${toAmt / div}.${String(toAmt % div).padStart(dec, '0').slice(0, 6)}`;
      if (outEl) outEl.value = `${human} ${state.to.symbol}`;
      if (metaEl) metaEl.textContent = `Route: ${r.quote.tool || 'aggregator'}`;
    } catch (e) {
      if (outEl) outEl.value = '';
      if (metaEl) metaEl.textContent = e.message || 'Quote unavailable';
    }
  }, 300);
}

async function readAllowance(provider, token, owner, spender) {
  const allowanceData = '0xdd62ed3e' + padAddr(owner) + padAddr(spender);
  const currentHex = await provider.request({
    method: 'eth_call',
    params: [{ to: token, data: allowanceData }, 'latest'],
  });
  return BigInt(currentHex || '0x0');
}

async function waitForTransactionReceipt(provider, txHash) {
  for (let i = 0; i < 120; i++) {
    const receipt = await provider.request({
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    });

    if (receipt) {
      if (String(receipt.status).toLowerCase() !== '0x1') {
        throw new Error('Transaction failed on-chain.');
      }
      return receipt;
    }

    await new Promise(resolve => setTimeout(resolve, 1500));
  }

  throw new Error('Transaction confirmation timed out. Check the transaction in the explorer.');
}

async function waitForLifiSwapStatus(txHash, fromChain, toChain) {
  const qs = new URLSearchParams({
    txHash,
    fromChain: String(fromChain),
    toChain: String(toChain),
  });

  for (let i = 0; i < 24; i++) {
    try {
      const res = await fetch(`/api/dimex-core/swap/status?${qs}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.ok) {
        const status = String(data.status || '').toUpperCase();
        if (status === 'DONE') return data;
        if (status === 'FAILED') {
          const err = new Error(data.substatusMessage || 'LI.FI reports cross-chain swap failure.');
          err.lifiTerminal = true;
          throw err;
        }
      }
    } catch (e) {
      if (e.lifiTerminal) throw e;
    }

    if (i < 23) await new Promise(resolve => setTimeout(resolve, 5000));
  }

  return null;
}

async function ensureAllowance(provider, token, owner, spender, amountBig) {
  const allowanceData = '0xdd62ed3e' + padAddr(owner) + padAddr(spender);

  const readAllowance = async () => {
    const result = await provider.request({
      method: 'eth_call',
      params: [{ to: token, data: allowanceData }, 'latest'],
    });
    return BigInt(result || '0x0');
  };

  let currentAllowance = await readAllowance();
  if (currentAllowance >= amountBig) return;

  const approve = async (amount) => {
    const amtHex = amount.toString(16).padStart(64, '0');
    const approveData = '0x095ea7b3' + padAddr(spender) + amtHex;

    const hash = await provider.request({
      method: 'eth_sendTransaction',
      params: [{ from: owner, to: token, data: approveData, value: '0x0' }],
    });

    if (!hash || !/^0x[a-fA-F0-9]{64}$/.test(hash)) {
      throw new Error('Wallet returned an invalid approval transaction hash.');
    }

    await waitForTransactionReceipt(provider, hash);
  };

  if (currentAllowance > 0n) {
    await approve(0n);
    currentAllowance = await readAllowance();
  }

  if (currentAllowance < amountBig) {
    await approve(amountBig);
  }

  currentAllowance = await readAllowance();
  if (currentAllowance < amountBig) {
    throw new Error('Token approval confirmed, but allowance is still insufficient.');
  }
}

document.addEventListener('click', async (ev) => {
  const t = ev.target?.closest?.('button, [data-swap-picker]') || ev.target;
  const id = t?.id || '';

  if (id === 'btn-swap-from-picker') { ev.preventDefault(); openPicker('from'); return; }
  if (id === 'btn-swap-to-picker')   { ev.preventDefault(); openPicker('to'); return; }
  if (id === 'btn-swap-picker-close') { ev.preventDefault(); closePicker(); return; }
  if (id === 'dmxc-swap-picker-modal' && ev.target === t) { closePicker(); return; }

  if (id === 'btn-swap-flip') {
    ev.preventDefault();
    const tmp = state.from;
    state.from = state.to;
    state.to = tmp;
    renderSelectedButtons();
    refreshQuotePreview();
    return;
  }

  if (id === 'btn-swap-submit') {
    ev.preventDefault();
    if (swapInProgress) return;
    const provider = window.ethereum;
    const account = walletState?.address || provider?.selectedAddress;

    if (!provider || !account) return alert('Connect wallet first.');
    if (!state.from.symbol || !state.to.symbol) return alert('Select From and To tokens first.');
    if (state.from.chainId === state.to.chainId &&
        state.from.address.toLowerCase() === state.to.address.toLowerCase()) {
      return alert('Choose different From and To tokens.');
    }

    swapInProgress = true;
    const submitButton = document.getElementById('btn-swap-submit');
    if (submitButton) submitButton.disabled = true;

    try {
      const r = await fetchQuote(account);
      if (!r || !r.quote?.transactionRequest) {
        throw new Error('Enter a valid amount and wait for quote.');
      }

      const txReq = r.quote.transactionRequest;
      if (!txReq.to || !txReq.data) {
        throw new Error('LI.FI returned an invalid transaction request.');
      }

      const targetChain = Number(txReq.chainId || state.from.chainId);
      if (!Number.isSafeInteger(targetChain) || targetChain <= 0) {
        throw new Error('Invalid transaction network.');
      }

      const targetHex = '0x' + targetChain.toString(16);
      const curHex = await provider.request({ method: 'eth_chainId' });
      if (String(curHex).toLowerCase() !== targetHex.toLowerCase()) {
        await provider.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: targetHex }],
        });
      }

      if (state.from.address.toLowerCase() !== ZERO.toLowerCase()) {
        const spender = r.quote.estimate?.approvalAddress;
        if (spender) {
          await ensureAllowance(
            provider, state.from.address, account, spender, r.amountBig
          );
        }
      }

      const txHash = await provider.request({
        method: 'eth_sendTransaction',
        params: [{
          from: account,
          to: txReq.to,
          data: txReq.data,
          value: txReq.value || '0x0',
          ...(txReq.gasLimit ? { gas: txReq.gasLimit } : {}),
        }],
      });

      if (!txHash || !/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
        throw new Error('Wallet returned an invalid swap transaction hash.');
      }

      alert('Swap transaction submitted: ' + txHash + '\nWaiting for blockchain confirmation...');

      await waitForTransactionReceipt(provider, txHash);

      const fromChainId = Number(r.quote.action?.fromToken?.chainId || state.from.chainId);
      const toChainId = Number(r.quote.action?.toToken?.chainId || state.to.chainId);

      if (!Number.isSafeInteger(fromChainId) || fromChainId <= 0 ||
          !Number.isSafeInteger(toChainId) || toChainId <= 0) {
        alert('Source-chain transaction confirmed: ' + txHash +
          '\nDestination status could not be checked: invalid quote chain IDs.');
      } else if (fromChainId !== toChainId) {
        alert('Source-chain transaction confirmed: ' + txHash +
          '\nChecking destination delivery status...');

        const finalStatus = await waitForLifiSwapStatus(txHash, fromChainId, toChainId);
        if (finalStatus) {
          alert('Cross-chain swap completed successfully: ' + txHash +
            (finalStatus.substatusMessage ? '\n' + finalStatus.substatusMessage : ''));
        } else {
          alert('Source-chain transaction confirmed: ' + txHash +
            '\nDestination delivery is still pending or taking longer than expected. Check again later.');
        }
      } else {
        alert('Swap transaction confirmed successfully: ' + txHash);
      }
    } catch (e) {
      alert(e.message || 'Swap failed.');
    } finally {
      swapInProgress = false;
      if (submitButton) submitButton.disabled = false;
    }
  }
});

document.addEventListener('input', (ev) => {
  if (ev.target?.id === 'swap-picker-search') renderPickerList();
  if (ev.target?.id === 'swapFromAmt') refreshQuotePreview();
});

closePicker();
renderSelectedButtons();
loadMarketWatchTokens();
