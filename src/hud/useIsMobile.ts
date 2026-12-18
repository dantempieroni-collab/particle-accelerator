import { useEffect, useState } from 'react';

/** Pantallas estrechas (teléfonos, tablets en vertical) usan el layout con dock inferior. */
export const MOBILE_QUERY = '(max-width: 760px), (pointer: coarse) and (max-width: 1024px) and (orientation: portrait)';

export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const on = () => setMobile(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return mobile;
}
