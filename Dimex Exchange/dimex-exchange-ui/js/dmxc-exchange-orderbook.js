import { API_BASE } from './dmxc-exchange-auth.js';
document.getElementById('btn-ob-place')?.addEventListener('click', async () => {
  const res = await fetch(`${API_BASE}/orderbook/orders`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body:JSON.stringify({ listing_id:Number(document.getElementById('ob-listing-id').value), side:document.getElementById('ob-side').value, price_quote:document.getElementById('ob-price').value, qty_base:document.getElementById('ob-qty').value }) });
  const d = await res.json();
  document.getElementById('ob-orders-list').textContent = JSON.stringify(d);
});
