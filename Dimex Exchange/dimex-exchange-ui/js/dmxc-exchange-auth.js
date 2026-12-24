export const API_BASE = window.DMXC_EXCHANGE_API_BASE || '/api/dmxc-exchange';
export const state = { mode: 'external', sessionActive: false };
const $ = (id) => document.getElementById(id);

function setMode(nextMode) {
  state.mode = nextMode;
  const isInternal = nextMode === 'internal';
  $('mode-external').classList.toggle('active', !isInternal);
  $('mode-internal').classList.toggle('active', isInternal);
  $('btn-connect-wallet').classList.toggle('hidden', isInternal);
  $('btn-open-auth').classList.toggle('hidden', !isInternal);
  $('btn-lock-session').classList.toggle('hidden', !isInternal);
  $('receive-address-summary').classList.toggle('hidden', !isInternal);
  $('internal-account-box').classList.toggle('hidden', !isInternal);
  $('auth-status').textContent = isInternal ? 'Mode: Internal Account' : 'Mode: External Wallet';
  window.dispatchEvent(new CustomEvent('dmxc:mode-changed', { detail: { mode: nextMode } }));
}

$('mode-external')?.addEventListener('click', () => setMode('external'));
$('mode-internal')?.addEventListener('click', () => setMode('internal'));

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    btn.classList.add('active');
    $(`panel-${btn.dataset.tab}`)?.classList.remove('hidden');
  });
});

$('btn-open-auth')?.addEventListener('click', () => $('auth-modal')?.classList.remove('hidden'));
$('btn-auth-close')?.addEventListener('click', () => $('auth-modal')?.classList.add('hidden'));

async function postAuth(path, payload) {
  const res = await fetch(`${API_BASE}${path}`, { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body:JSON.stringify(payload) });
  return res.json();
}

$('btn-auth-signup')?.addEventListener('click', async () => {
  const d = await postAuth('/auth/signup', { full_name:$('auth-name').value.trim(), phone:$('auth-phone').value.trim(), email:$('auth-email').value.trim(), password:$('auth-password').value });
  if (d?.ok) { state.sessionActive = true; $('auth-modal').classList.add('hidden'); window.dispatchEvent(new Event('dmxc:session-ready')); }
});

$('btn-auth-login')?.addEventListener('click', async () => {
  const d = await postAuth('/auth/login', { email:$('auth-email').value.trim(), password:$('auth-password').value });
  if (d?.ok) { state.sessionActive = true; $('auth-modal').classList.add('hidden'); window.dispatchEvent(new Event('dmxc:session-ready')); }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.mode === 'internal' && state.sessionActive) sessionStorage.setItem('dmxc_locked','1');
  if (!document.hidden && state.mode === 'internal' && sessionStorage.getItem('dmxc_locked') === '1') $('lock-modal').classList.remove('hidden');
});

$('btn-lock-session')?.addEventListener('click', () => { sessionStorage.setItem('dmxc_locked','1'); $('lock-modal').classList.remove('hidden'); });
$('btn-request-otp')?.addEventListener('click', () => postAuth('/auth/otp/request', { purpose:'unlock', channel:'email' }));
$('btn-unlock-submit')?.addEventListener('click', async () => {
  const d = await postAuth('/auth/unlock', { secret:$('unlock-secret').value.trim() });
  if (d?.ok) { sessionStorage.removeItem('dmxc_locked'); $('lock-modal').classList.add('hidden'); $('unlock-secret').value=''; }
});
