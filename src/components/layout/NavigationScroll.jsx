import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

export default function NavigationScroll() {
  const { pathname, hash, key, state } = useLocation();
  const navigationType = useNavigationType();
  const previousLocation = useRef({ pathname, key });

  useLayoutEffect(() => {
    const previous = previousLocation.current;
    const changed =
      previous.pathname !== pathname ||
      (previous.key !== key && state?.scrollToTop === true);
    previousLocation.current = { pathname, key };
    if (changed && !hash && navigationType !== 'POP') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }, [pathname, hash, key, state, navigationType]);

  return null;
}
