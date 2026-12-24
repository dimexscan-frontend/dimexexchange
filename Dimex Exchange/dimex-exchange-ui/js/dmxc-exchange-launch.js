import { API_BASE } from './dmxc-exchange-auth.js';
document.getElementById('btn-launch-submit')?.addEventListener('click', async () => {
  const res = await fetch(`${API_BASE}/launch/create`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body:JSON.stringify({ chain_id:1723, name:document.getElementById('launch-name').value.trim(), symbol:document.getElementById('launch-symbol').value.trim(), initial_supply:document.getElementById('launch-supply').value }) });
  const d = await res.json();
  document.getElementById('launch-status').textContent = d.status || 'Launch order submitted';
});
