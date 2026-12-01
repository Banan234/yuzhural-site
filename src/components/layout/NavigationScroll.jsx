import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

export default function NavigationScroll() {
  const { pathname, hash, key, state } = useLocation();
  const navigationType = useNavigationType();
  const catalogReturn = useRef(null);
  const previousLocation = useRef({ pathname, key });

  useLayoutEffect(() => {
    if (!/^\/catalog(?:\/|$)/.test(pathname)) return;
    const rememberProduct = (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return;
      const link = event.target.closest?.(
        '.products-grid--catalog article a[href^="/product/"]'
      );
      if (!link || (link.target && link.target !== '_self')) return;
      catalogReturn.current = {
        key,
        pathname: link.pathname,
        top: link.closest('article').getBoundingClientRect().top,
      };
    };
    document.addEventListener('click', rememberProduct, true);
    return () => document.removeEventListener('click', rememberProduct, true);
  }, [key, pathname]);

  useLayoutEffect(() => {
    const previous = previousLocation.current;
    const changed =
      previous.pathname !== pathname ||
      (previous.key !== key && state?.scrollToTop === true);
    previousLocation.current = { pathname, key };
    const saved = catalogReturn.current;
    if (navigationType === 'POP' && !hash && saved?.key === key &&
        previous.pathname === saved.pathname) {
      let frame;
      const restore = () => {
        const card = Array.from(document.querySelectorAll('.products-grid--catalog article')).find(
          (item) => item.querySelector('a[href^="/product/"]')?.pathname === saved.pathname
        );
        if (!card || frame) return;
        observer.disconnect();
        frame = requestAnimationFrame(() => {
          window.scrollBy({
            top: card.getBoundingClientRect().top - saved.top,
            behavior: 'instant',
          });
        });
      };
      const observer = new MutationObserver(restore);
      observer.observe(document.body, { childList: true, subtree: true });
      const timeout = setTimeout(() => observer.disconnect(), 5000);
      restore();
      return () => {
        observer.disconnect();
        clearTimeout(timeout);
        cancelAnimationFrame(frame);
      };
    }
    if (changed && !hash && navigationType !== 'POP') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }, [pathname, hash, key, state, navigationType]);

  return null;
}
