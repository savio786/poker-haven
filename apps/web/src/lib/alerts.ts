import { api } from './api';
import { isInstalledApp, platform } from './install';

export type AlertState = 'on' | 'off' | 'blocked' | 'unsupported' | 'needs-install';

const b64ToBytes = (s: string) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function registration() {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
}

/** Can this browser get alerts, and are they on? */
export async function alertState(): Promise<AlertState> {
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) {
    // iPhones only allow alerts for games added to the Home Screen
    return platform() === 'ios' && !isInstalledApp() ? 'needs-install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Ask permission, subscribe this browser and tell the server. */
export async function turnAlertsOn(token: string): Promise<AlertState> {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'blocked' : 'off';
  const reg = await registration();
  if (!reg) return 'unsupported';
  await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>('/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await api('/push/subscribe', { token, body: { endpoint: sub.endpoint } });
  return 'on';
}

export async function turnAlertsOff(): Promise<AlertState> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe().catch(() => false);
  }
  return 'off';
}

/** A pop-up from the page itself (used for "your turn" while the game is in the background). */
export async function localAlert(title: string, body: string, tag: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const reg = await registration();
  if (reg) await reg.showNotification(title, { body, tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { link: location.hash || '#/' } } as NotificationOptions);
  else new Notification(title, { body, tag, icon: '/icons/icon-192.png' });
  return true;
}
