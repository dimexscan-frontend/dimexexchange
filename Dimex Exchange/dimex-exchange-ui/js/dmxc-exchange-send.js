import { API_BASE, state } from './dmxc-exchange-auth.js';
import { refreshInternalBalances } from './dmxc-exchange-balances.js';
document.getElementById('btn-send-submit')?.addEventListener('click', async () => {
  if (state.mode !== 'internal') return;
  const res = await fetch(`${API_BASE}/transfer/send`, {
    method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include',
    body:JSON.stringify({ token_key:document.getElementById('send-token').value, to:document.getElementById('send-to').value.trim(), amount:document.getElementById('send-amount').value })
  });
  if (res.ok) await refreshInternalBalances();
});
