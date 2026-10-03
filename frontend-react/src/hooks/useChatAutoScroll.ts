import { useEffect, useRef, type RefObject } from 'react';
// Pin to newest messages on opening; preserve deliberate scrolling into history.
export function useChatAutoScroll(ref: RefObject<HTMLDivElement | null>, active: boolean, chatId?: number | null) {
  const pinned = useRef(true);
  useEffect(() => {
    if (!active || !chatId) return;
    pinned.current = true;
    let frame = 0;
    let stopped = false;
    let cleanup = () => {};
    let attempts = 0;
    const attach = () => {
      if (stopped) return;
      const container = ref.current;
      if (!container) { if (++attempts < 90) frame = requestAnimationFrame(attach); return; }
      const bottom = () => { if (pinned.current) container.scrollTop = container.scrollHeight; };
      const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(bottom); };
      const onScroll = () => { pinned.current = container.scrollHeight - container.clientHeight - container.scrollTop < 96; };
      const onWheel = (e: WheelEvent) => { if (e.deltaY < 0) pinned.current = false; };
      const resize = new ResizeObserver(schedule);
      const observe = () => { resize.observe(container); Array.from(container.children).forEach(child => resize.observe(child)); };
      const mutation = new MutationObserver(() => { observe(); schedule(); });
      observe(); mutation.observe(container, { childList: true, subtree: true, characterData: true });
      container.addEventListener('scroll', onScroll, { passive: true });
      container.addEventListener('wheel', onWheel, { passive: true });
      bottom(); schedule();
      cleanup = () => { mutation.disconnect(); resize.disconnect(); container.removeEventListener('scroll', onScroll); container.removeEventListener('wheel', onWheel); };
    };
    frame = requestAnimationFrame(attach);
    return () => { stopped = true; cancelAnimationFrame(frame); cleanup(); };
  }, [active, chatId, ref]);
}
