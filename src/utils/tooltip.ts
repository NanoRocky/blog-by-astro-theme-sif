/**
 * ============================================================================
 * 全局 el-tooltip 风格悬浮提示系统（参考 Home 的 effect="color" :show-arrow="false"）
 * ============================================================================
 * - 全部通过 `data-tooltip="提示文案"` 声明式触发，可选 `data-tooltip-placement="top" | "bottom"`；
 * - 使用单一 Portal 挂载于 document.body，无惧 overflow:hidden 裁剪，并自动进行视口边界防溢出与翻转；
 * - 全程事件委托监听，天然支持 Astro ClientRouter 视图过渡与动态渲染的评论节点；
 * - 触摸设备自动静默，避免移动端点击残留悬浮气泡。
 */

type TooltipPlacement = "top" | "bottom";

interface TooltipWindow extends Window {
  __meowTooltipController?: {
    showFor: (el: HTMLElement) => void;
    refresh: (el?: HTMLElement | null) => void;
    hide: () => void;
  };
}

const GAP_PX = 8;
const EDGE_PADDING_PX = 8;

let tooltipEl: HTMLDivElement | null = null;
let activeTrigger: HTMLElement | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;

function ensureTooltipElement(): HTMLDivElement {
  if (tooltipEl && tooltipEl.isConnected) return tooltipEl;
  const existing = document.getElementById("meow-tooltip");
  if (existing instanceof HTMLDivElement) {
    tooltipEl = existing;
    return tooltipEl;
  }
  const el = document.createElement("div");
  el.id = "meow-tooltip";
  el.className = "meow-tooltip";
  el.setAttribute("role", "tooltip");
  el.setAttribute("aria-hidden", "true");
  document.body.appendChild(el);
  tooltipEl = el;
  return el;
}

function positionTooltip(trigger: HTMLElement, tip: HTMLDivElement): void {
  const rect = trigger.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    hideMeowTooltip();
    return;
  }

  const preferred: TooltipPlacement =
    trigger.dataset.tooltipPlacement === "bottom" ? "bottom" : "top";

  // 先测量当前文字渲染尺寸
  tip.style.left = "0px";
  tip.style.top = "0px";
  const tipRect = tip.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let placement: TooltipPlacement = preferred;
  if (
    placement === "top" &&
    rect.top - tipRect.height - GAP_PX < EDGE_PADDING_PX
  ) {
    if (rect.bottom + tipRect.height + GAP_PX <= vh - EDGE_PADDING_PX) {
      placement = "bottom";
    }
  } else if (
    placement === "bottom" &&
    rect.bottom + tipRect.height + GAP_PX > vh - EDGE_PADDING_PX
  ) {
    if (rect.top - tipRect.height - GAP_PX >= EDGE_PADDING_PX) {
      placement = "top";
    }
  }

  const centerX = rect.left + rect.width / 2;
  let left = centerX - tipRect.width / 2;
  left = Math.max(
    EDGE_PADDING_PX,
    Math.min(left, vw - tipRect.width - EDGE_PADDING_PX),
  );

  const top =
    placement === "top"
      ? rect.top - tipRect.height - GAP_PX
      : rect.bottom + GAP_PX;

  tip.dataset.placement = placement;
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function showTooltipFor(trigger: HTMLElement): void {
  const text = trigger.dataset.tooltip?.trim();
  if (!text) {
    hideMeowTooltip();
    return;
  }

  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }

  const tip = ensureTooltipElement();
  activeTrigger = trigger;
  tip.textContent = text;
  positionTooltip(trigger, tip);
  tip.setAttribute("aria-hidden", "false");
  tip.classList.add("is-visible");
}

export function hideMeowTooltip(): void {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  activeTrigger = null;
  if (!tooltipEl) return;
  tooltipEl.classList.remove("is-visible");
  tooltipEl.setAttribute("aria-hidden", "true");
}

/** 当触发元素被点击并更新了 data-tooltip（例如复制成功/切换赞踩）时，实时刷新悬浮文案 */
export function refreshMeowTooltip(target?: HTMLElement | null): void {
  if (!activeTrigger || !activeTrigger.isConnected) {
    hideMeowTooltip();
    return;
  }
  if (target && target !== activeTrigger) return;
  const text = activeTrigger.dataset.tooltip?.trim();
  if (!text) {
    hideMeowTooltip();
    return;
  }
  const tip = ensureTooltipElement();
  tip.textContent = text;
  positionTooltip(activeTrigger, tip);
}

/** 通用剪贴板复制工具（优先 Clipboard API，降级 execCommand） */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 降级执行 textarea 复制
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function initGlobalTooltips(): void {
  if (typeof window === "undefined") return;
  const w = window as TooltipWindow;
  if (w.__meowTooltipController) {
    // Astro SPA 切页后重新确保 Portal 节点存在
    ensureTooltipElement();
    return;
  }

  w.__meowTooltipController = {
    showFor: showTooltipFor,
    refresh: refreshMeowTooltip,
    hide: hideMeowTooltip,
  };

  ensureTooltipElement();

  document.addEventListener("pointerover", (ev) => {
    if (ev.pointerType === "touch") return;
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const trigger = target.closest<HTMLElement>("[data-tooltip]");
    if (!trigger) return;
    if (trigger === activeTrigger) return;
    showTooltipFor(trigger);
  });

  document.addEventListener("pointerout", (ev) => {
    if (!activeTrigger) return;
    const related = ev.relatedTarget;
    if (related instanceof Element) {
      const nextTrigger = related.closest<HTMLElement>("[data-tooltip]");
      if (nextTrigger === activeTrigger) return;
      if (nextTrigger) {
        showTooltipFor(nextTrigger);
        return;
      }
    }
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideMeowTooltip();
    }, 60);
  });

  document.addEventListener("focusin", (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    const trigger = target.closest<HTMLElement>("[data-tooltip]");
    if (!trigger) return;
    try {
      if (trigger.matches(":focus-visible")) {
        showTooltipFor(trigger);
      }
    } catch {
      // 兼容旧版选择器
    }
  });

  document.addEventListener("focusout", () => {
    hideMeowTooltip();
  });

  window.addEventListener(
    "scroll",
    () => {
      if (activeTrigger) hideMeowTooltip();
    },
    { passive: true, capture: true },
  );

  window.addEventListener("resize", () => {
    if (activeTrigger && activeTrigger.isConnected && tooltipEl) {
      positionTooltip(activeTrigger, tooltipEl);
    } else {
      hideMeowTooltip();
    }
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") hideMeowTooltip();
  });

  document.addEventListener("astro:before-swap", () => {
    hideMeowTooltip();
  });

  document.addEventListener("astro:after-swap", () => {
    hideMeowTooltip();
    ensureTooltipElement();
  });
}
