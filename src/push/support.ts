export type PushSupport = 'ok' | 'ios-needs-install' | 'unsupported' | 'not-configured';

export type PushEnv = {
  configured: boolean;
  ua: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  sdkSupported: boolean;
};

export function isIosUa(ua: string, maxTouchPoints: number): boolean {
  // iPadOS reports a desktop Mac user agent; touch support is what gives it away.
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && maxTouchPoints > 1);
}

/** iPhone and iPad only get web push from a Home Screen app, so Safari tabs get install steps instead. */
export function classifyPush(env: PushEnv): PushSupport {
  if (!env.configured) return 'not-configured';
  if (isIosUa(env.ua, env.maxTouchPoints) && !env.standalone) return 'ios-needs-install';
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification || !env.sdkSupported) return 'unsupported';
  return 'ok';
}
