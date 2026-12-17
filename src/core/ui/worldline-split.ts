import { getLang } from './i18n';

interface SplitOptions {
  id: string;
  label: string;
  /** Direction of movement. The previous sibling is resized unless reverse is set. */
  axis: 'x' | 'y';
  reverse?: boolean;
  property: `--${string}`;
  min: number;
  minOther: number;
}

// The browser owns only ratios, never graph data, chat IDs or host preferences.
const layoutKey = () => 'ce.worldline-layout.v1.' + (innerWidth <= 760 ? 'phone' : innerWidth <= 1030 ? 'tablet' : 'desktop');
const session = new Map<string, Record<string, number>>();
const resets = new WeakMap<HTMLElement, () => void>();
let nextId = 0;

function readLayout(key: string): Record<string, number> {
  const temporary = session.get(key);
  if (temporary) return temporary;
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Storage may be unavailable in a sandbox or private window. */ }
  return {};
}

function saveLayout(key: string, layout: Record<string, number>) {
  try {
    if (Object.keys(layout).length) localStorage.setItem(key, JSON.stringify(layout));
    else localStorage.removeItem(key);
    session.delete(key);
  } catch { session.set(key, layout); }
}

export function resetWorldlineSplits(root: HTMLElement) {
  saveLayout(layoutKey(), {});
  for (const handle of root.querySelectorAll<HTMLElement>('.cg-resize')) resets.get(handle)?.();
}

/** A fixed-width/height handle between two flex or grid panes. The parent consumes
 * the custom property, falling back to its normal layout on reset. */
export function bindWorldlineSplit(handle: HTMLElement, options: SplitOptions) {
  const { id, label, axis, reverse, property } = options;
  const parent = handle.parentElement;
  const pane = reverse ? handle.nextElementSibling : handle.previousElementSibling;
  if (!parent || !pane || resets.has(handle)) return;
  const vertical = axis === 'x', sign = reverse ? -1 : 1;
  const dimension = vertical ? 'width' : 'height';
  const coordinate = (e: PointerEvent) => vertical ? e.clientX : e.clientY;
  const english = getLang() === 'en';
  handle.classList.add('cg-resize');
  handle.dataset.split = id;
  handle.tabIndex = 0;
  handle.title = label + (english ? ' · Drag or use arrow keys. Double-click or press Enter to reset.' : ' · 拖动或按方向键调整，双击或按回车复位');
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
  handle.setAttribute('aria-label', label);
  if (!pane.id) pane.id = 'ce-worldline-pane-' + ++nextId;
  handle.setAttribute('aria-controls', pane.id);

  let key = '', ratio: number | undefined;
  let size = 0, min = 0, max = 0, current = 0;
  let drag: { pointer: number; start: number; initial: number } | undefined;

  const update = (value?: number) => {
    if (value === undefined) {
      parent.style.removeProperty(property);
      current = pane.getBoundingClientRect()[dimension];
    } else {
      current = Math.max(min, Math.min(max, Math.round(value)));
      parent.style.setProperty(property, current + 'px');
    }
    const px = Math.round(current);
    handle.setAttribute('aria-valuemin', String(Math.min(min, px)));
    handle.setAttribute('aria-valuemax', String(Math.max(max, px)));
    handle.setAttribute('aria-valuenow', String(px));
    handle.setAttribute('aria-valuetext', px + (english ? ' pixels' : ' 像素'));
  };

  const measure = () => {
    const next = layoutKey();
    if (key !== next) {
      key = next;
      const stored = readLayout(key)[id];
      ratio = Number.isFinite(stored) && stored > 0 && stored < 1 ? stored : undefined;
      if (ratio === undefined) parent.style.removeProperty(property);
    }
    const grip = handle.getBoundingClientRect()[dimension];
    size = grip ? Math.floor((vertical ? parent.clientWidth : parent.clientHeight) - grip) : 0;
    if (size <= 0) return;
    // On short landscape screens keep both panes reachable and leave room to drag.
    const scale = Math.min(1, .86 * size / (options.min + options.minOther));
    min = Math.floor(options.min * scale);
    max = size - Math.floor(options.minOther * scale);
    if (!drag) update(ratio === undefined ? undefined : size * ratio);
  };

  function remember(reset = false) {
    const layout = readLayout(key);
    if (reset) {
      delete layout[id];
      ratio = undefined;
      update();
    } else {
      layout[id] = ratio = current / size;
    }
    saveLayout(key, layout);
  }

  function finish(commit: boolean) {
    if (!drag) return;
    const { pointer, initial } = drag;
    drag = undefined;
    handle.classList.remove('cg-resizing');
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    if (commit && size > 0 && current !== initial) remember();
    else measure();
  }

  handle.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0 || !e.isPrimary) return;
    measure();
    if (size <= 0) return;
    e.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(e.pointerId);
    drag = { pointer: e.pointerId, start: coordinate(e), initial: current };
    handle.classList.add('cg-resizing');
  });
  handle.addEventListener('pointermove', e => {
    if (drag?.pointer === e.pointerId) update(drag.initial + sign * (coordinate(e) - drag.start));
  });
  handle.addEventListener('pointerup', e => { if (drag?.pointer === e.pointerId) finish(true); });
  const cancel = (e: PointerEvent) => { if (drag?.pointer === e.pointerId) finish(false); };
  handle.addEventListener('pointercancel', cancel);
  handle.addEventListener('lostpointercapture', cancel);
  handle.addEventListener('dblclick', () => remember(true));
  handle.addEventListener('keydown', e => {
    if (drag) {
      if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
      return;
    }
    const step = (e.shiftKey ? 32 : 8) * sign;
    const delta = e.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -step :
      e.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? step : 0;
    if (!delta && !['Home', 'End', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    measure();
    if (size <= 0) return;
    if (e.key === 'Enter') return remember(true);
    update(e.key === 'Home' ? min : e.key === 'End' ? max : current + delta);
    remember();
  });

  resets.set(handle, () => { finish(false); key = ''; measure(); });
  const observer = new ResizeObserver(() => {
    if (!handle.isConnected) return observer.disconnect();
    measure();
  });
  observer.observe(parent);
  observer.observe(handle);
  measure();
}

/** Called before draw, including redraws which reuse the surrounding shell. */
export function installWorldlineSplits(root: HTMLElement) {
  const detail = root.querySelector<HTMLElement>('.cg-body > .cg-detail');
  const story = root.querySelector<HTMLElement>('.cg-story-stack > .cg-story-strip');
  if (detail && !detail.previousElementSibling?.matches('.cg-resize')) {
    const handle = document.createElement('div');
    detail.before(handle);
    bindWorldlineSplit(handle, { id: 'detail', label: getLang() === 'en' ? 'Detail width' : '详情宽度',
      axis: 'x', reverse: true, property: '--wl-detail-width', min: 300, minOther: 340 });
  }
  if (story && !story.nextElementSibling?.matches('.cg-resize')) {
    const handle = document.createElement('div');
    story.after(handle);
    bindWorldlineSplit(handle, { id: 'story', label: getLang() === 'en' ? 'Story order height' : '原作顺位栏高度',
      axis: 'y', property: '--wl-story-height', min: 58, minOther: 180 });
  }
}
