import { API_BASE } from './dmxc-exchange-auth.js';
document.getElementById('btn-liq-add')?.addEventListener('click', async () => {
  const res = await fetch(`${API_BASE}/liquidity/add`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body:JSON.stringify({ chain_id:1723, token_a:document.getElementById('liq-token-a').value.trim(), token_b:document.getElementById('liq-token-b').value.trim() }) });
  const d = await res.json();
  document.getElementById('liq-status').textContent = d.message || 'Liquidity request sent';
});
