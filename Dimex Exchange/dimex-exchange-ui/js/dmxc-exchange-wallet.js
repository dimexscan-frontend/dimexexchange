export const walletState = { address: '', chainId: null };
document.getElementById('btn-connect-wallet')?.addEventListener('click', async () => {
  if (!window.ethereum) return;
  const [address] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  const chainHex = await window.ethereum.request({ method: 'eth_chainId' });
  walletState.address = address;
  walletState.chainId = parseInt(chainHex, 16);
  document.getElementById('auth-status').textContent = `Wallet: ${address.slice(0,6)}...${address.slice(-4)}`;
  window.dispatchEvent(new CustomEvent('dmxc:wallet-connected', { detail: { ...walletState } }));
});
