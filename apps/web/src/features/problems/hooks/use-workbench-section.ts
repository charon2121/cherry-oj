import { useEffect, useRef, useState } from 'react';

export function useWorkbenchSection(
  wide: boolean,
  titleId: string,
  samplesId: string,
  languagesId: string,
  preparationId: string,
) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState(titleId);

  useEffect(() => {
    const toolbar = toolbarRef.current;
    const viewport = toolbar?.closest('main');
    if (!wide || !toolbar || !viewport) return;

    const title = document.getElementById(titleId);
    const form = title?.closest('form');
    const samples = document.getElementById(samplesId);
    const languages = document.getElementById(languagesId);
    const preparation = document.getElementById(preparationId);

    function sectionFor(target: Element) {
      if (preparation?.contains(target)) return preparationId;
      if (languages?.contains(target)) return languagesId;
      if (samples?.contains(target)) return samplesId;
      if (form?.contains(target)) return titleId;
      return undefined;
    }

    const trackFocus = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      const current = sectionFor(event.target);
      if (current) setSection(current);
    };

    let frame = 0;
    const trackScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const top = toolbar.getBoundingClientRect().bottom;
        const bottom = viewport.getBoundingClientRect().bottom;
        const focused = document.activeElement;
        const focusedSection = focused && sectionFor(focused);
        if (focused && focusedSection) {
          const bounds = focused.getBoundingClientRect();
          if (bounds.bottom > top && bounds.top < bottom) {
            setSection(focusedSection);
            return;
          }
        }
        // 短语言区可能已经可见，但页面滚到底也无法将它移到导航下方。
        const atEnd =
          viewport.scrollTop > 0 &&
          Math.ceil(viewport.scrollTop + viewport.clientHeight) >= viewport.scrollHeight;
        if (atEnd && languages && languages.getBoundingClientRect().top < bottom) {
          setSection(languagesId);
          return;
        }
        // 与导航跳转的滚动留白对齐，避免标题刚定位时仍显示上一区。
        const readingLine = top + 40;
        const visible = [languages, samples].find(
          (element) => element && element.getBoundingClientRect().top <= readingLine,
        );
        setSection(visible?.id ?? titleId);
      });
    };

    viewport.addEventListener('focusin', trackFocus);
    viewport.addEventListener('scroll', trackScroll, { passive: true });
    trackScroll();
    return () => {
      viewport.removeEventListener('focusin', trackFocus);
      viewport.removeEventListener('scroll', trackScroll);
      window.cancelAnimationFrame(frame);
    };
  }, [wide, titleId, samplesId, languagesId, preparationId]);

  return { toolbarRef, section };
}
