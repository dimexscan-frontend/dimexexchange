import { API_BASE, state } from './dmxc-exchange-auth.js';
export async function refreshInternalBalances() {
  if (state.mode !== 'internal') return;
  const res = await fetch(`${API_BASE}/ledger/balances`, { credentials:'include' });
  if (!res.ok) return;
  const data = await res.json();
  const tokens = Array.isArray(data.tokens) ? data.tokens : [];
  const sel = document.getElementById('send-token');
  const list = document.getElementById('balance-list');
  const addr = document.getElementById('receive-address-summary');
  if (sel) sel.innerHTML = tokens.map(t => `<option value="${t.token_key}">${t.symbol} (${t.available ?? 0})</option>`).join('');
  if (list) list.textContent = tokens.length ? tokens.map(t => `${t.symbol}: ${t.available ?? 0}`).join(' | ') : 'No balances';
  if (addr && data.receive_addresses?.evm) addr.textContent = `Receive EVM/1723: ${data.receive_addresses.evm}`;
}
window.addEventListener('dmxc:session-ready', refreshInternalBalances);
window.addEventListener('dmxc:mode-changed', refreshInternalBalances);

window.addEventListener('dmxc:wallet-connected', async (ev) => {
  const addr = ev?.detail?.address;
  if (!addr) return;
  try {
    const r = await fetch('/api/dimex-core-markets', { cache: 'no-store' });
    const d = await r.json();
    window.dispatchEvent(new CustomEvent('dmxc:core-markets-loaded', {
      detail: { address: addr, items: Array.isArray(d?.items) ? d.items : [] }
    }));
  } catch (_) {}
});

  const chg = Number(x.change24h ?? x.change_24h_pct ?? 0);
  const cls = chg < 0 ? 'down' : 'up';
  const pct = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;
  const rate = Number(x.rateUsd ?? x.rate_usd ?? x.priceUsd ?? 0).toFixed(4);
  const vol = Number(x.volume24h ?? x.volume_24h_usd ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const logo = x.logo || '/storage/logos/networks/dimex.svg';
  const rawName = (x.name || x.symbol || '').replace(/\s*Native$/i, '').trim();
  const sym = (x.symbol || '').trim();
  return `<div class="trend-card"><div class="trend-top"><img src="${logo}" alt="${sym}" onerror="this.src='/storage/logos/networks/dimex.svg'"><span class="trend-name">${rawName}</span><span class="trend-sym">${sym}</span></div><div class="trend-rate">$${rate}</div><div class="trend-bottom"><span class="trend-vol">24h $${vol}</span><span class="trend-chg ${cls}">${pct}</span></div></div>`;
};
