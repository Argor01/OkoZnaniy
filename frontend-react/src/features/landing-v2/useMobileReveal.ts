import { useLayoutEffect, type RefObject } from 'react';

const STAGGER_MS = 80;
const DURATION_MS = 600;

/**
 * Появление блоков при прокрутке на телефонах и планшетах.
 * Состояние хранится в data-атрибуте: React при перерисовке его не сбрасывает,
 * а после анимации он снимается и элементу возвращаются собственные стили.
 */
export const useMobileReveal = (root: RefObject<HTMLElement | null>, selectors: string[]) => {
  useLayoutEffect(() => {
    const host = root.current;
    if (!host || !('IntersectionObserver' in window)) return;
    if (!window.matchMedia('(max-width: 980px) and (prefers-reduced-motion: no-preference)').matches) return;

    const elements = Array.from(host.querySelectorAll<HTMLElement>(selectors.join(',')));
    const timers: number[] = [];
    const reset = (el: HTMLElement) => {
      el.removeAttribute('data-reveal');
      el.style.removeProperty('--reveal-delay');
    };

    const observer = new IntersectionObserver((entries) => {
      entries
        .filter((entry) => entry.isIntersecting)
        .forEach((entry, order) => {
          const el = entry.target as HTMLElement;
          const delay = Math.min(order, 5) * STAGGER_MS;
          observer.unobserve(el);
          el.style.setProperty('--reveal-delay', `${delay}ms`);
          el.setAttribute('data-reveal', 'in');
          timers.push(window.setTimeout(() => reset(el), delay + DURATION_MS + 100));
        });
    }, { rootMargin: '0px 0px -40px 0px' });

    elements.forEach((el) => {
      el.setAttribute('data-reveal', 'wait');
      observer.observe(el);
    });

    return () => {
      observer.disconnect();
      timers.forEach(window.clearTimeout);
      elements.forEach(reset);
    };
  }, [root, selectors]);
};
