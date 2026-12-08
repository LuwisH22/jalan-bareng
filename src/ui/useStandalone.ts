import { useEffect, useState } from 'react';
import { isStandaloneNow } from '../lib/install';

/** Whether this page runs as the installed app: read on mount, rechecked on resume and display-mode changes. */
export function useStandalone(): boolean {
  const [standalone, setStandalone] = useState(isStandaloneNow);
  useEffect(() => {
    const check = () => setStandalone(isStandaloneNow());
    const mq = matchMedia('(display-mode: standalone)');
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    mq.addEventListener('change', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      mq.removeEventListener('change', check);
    };
  }, []);
  return standalone;
}
