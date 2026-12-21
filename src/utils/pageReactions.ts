/**
 * ============================================================================
 * 文档级统计与交互（阅读 / 评论 / 赞 / 踩 / 转发整篇文档）跨组件同步控制器
 * ============================================================================
 * - 统一驱动顶部 PageStats（阅读 / 评论 / 赞 / 转发，均展示数值，不展示踩）与文末 ArticleActions（赞 / 踩 / 转发）；
 * - 未登录访客点击赞/踩时自动拉起猫猫互联同域登录；转发整篇文档对所有访客开放并去重累加转发数。
 */
import {
  fetchMeowSession,
  getCachedMeowUser,
  getConnectLoginUrl,
  normalizeClientPagePath,
  recordPageShare,
  togglePageReaction,
  type PageReactionState,
} from "@/utils/blogApi";
import { copyTextToClipboard, refreshMeowTooltip } from "@/utils/tooltip";

export interface PageStatsBroadcastDetail {
  pagePath: string;
  views?: number;
  totalComments?: number;
  pageReaction?: PageReactionState;
}

interface PageReactionCache {
  pagePath: string;
  loaded: boolean;
  views?: number;
  totalComments?: number;
  reaction: PageReactionState;
}

const w = window as Window & {
  __meowDocActionsBound?: boolean;
  __meowDocStatsCache?: PageReactionCache;
};

let reactionInFlight = false;

function getCurrentPath(): string {
  return normalizeClientPagePath(window.location.pathname);
}

function getCacheForCurrentPath(): PageReactionCache {
  const pagePath = getCurrentPath();
  if (!w.__meowDocStatsCache || w.__meowDocStatsCache.pagePath !== pagePath) {
    w.__meowDocStatsCache = {
      pagePath,
      loaded: false,
      reaction: {
        likeCount: 0,
        shareCount: 0,
        likedByMe: false,
        dislikedByMe: false,
      },
    };
  }
  return w.__meowDocStatsCache;
}

export function renderAllDocActionBars(): void {
  const cache = getCacheForCurrentPath();

  document
    .querySelectorAll<HTMLElement>("[data-meow-page-stats]")
    .forEach((root) => {
      if (typeof cache.views === "number") {
        const vEl = root.querySelector("[data-stat-views]");
        if (vEl) vEl.textContent = String(cache.views);
      }
      if (typeof cache.totalComments === "number") {
        const cEl = root.querySelector("[data-stat-comments]");
        if (cEl) cEl.textContent = String(cache.totalComments);
      }
    });

  document
    .querySelectorAll<HTMLElement>("[data-meow-doc-actions]")
    .forEach((group) => {
      const likeBtn = group.querySelector<HTMLButtonElement>(
        '[data-doc-action="like"]',
      );
      const likeCountEl = group.querySelector<HTMLElement>(
        "[data-doc-like-count]",
      );
      const dislikeBtn = group.querySelector<HTMLButtonElement>(
        '[data-doc-action="dislike"]',
      );
      const shareCountEl = group.querySelector<HTMLElement>(
        "[data-doc-share-count]",
      );

      if (likeBtn) {
        const liked = cache.reaction.likedByMe;
        likeBtn.classList.toggle("is-active", liked);
        likeBtn.setAttribute("aria-pressed", String(liked));
        likeBtn.dataset.tooltip = liked ? "取消赞" : "赞";
        likeBtn.setAttribute("aria-label", liked ? "取消赞" : "赞");
        refreshMeowTooltip(likeBtn);
      }

      if (likeCountEl) {
        const alwaysShow = likeCountEl.hasAttribute("data-always-show");
        const cnt = cache.reaction.likeCount;
        if (alwaysShow) {
          likeCountEl.textContent = cache.loaded ? String(cnt) : "--";
          likeCountEl.classList.remove("hidden");
        } else {
          likeCountEl.textContent = cnt > 0 ? String(cnt) : "";
          likeCountEl.classList.toggle("hidden", cnt <= 0);
        }
      }

      if (shareCountEl) {
        const alwaysShow = shareCountEl.hasAttribute("data-always-show");
        const cnt = cache.reaction.shareCount;
        if (alwaysShow) {
          shareCountEl.textContent = cache.loaded ? String(cnt) : "--";
          shareCountEl.classList.remove("hidden");
        } else {
          shareCountEl.textContent = cnt > 0 ? String(cnt) : "";
          shareCountEl.classList.toggle("hidden", cnt <= 0);
        }
      }

      if (dislikeBtn) {
        const disliked = cache.reaction.dislikedByMe;
        dislikeBtn.classList.toggle("is-active", disliked);
        dislikeBtn.setAttribute("aria-pressed", String(disliked));
        dislikeBtn.dataset.tooltip = disliked ? "取消踩" : "踩";
        dislikeBtn.setAttribute("aria-label", disliked ? "取消踩" : "踩");
        refreshMeowTooltip(dislikeBtn);
      }
    });
}

function flashTooltip(
  btn: HTMLButtonElement,
  tempText: string,
  restoreText: string,
  ms = 1800,
) {
  btn.dataset.tooltip = tempText;
  refreshMeowTooltip(btn);
  window.setTimeout(() => {
    if (!btn.isConnected) return;
    if (btn.dataset.tooltip === tempText) {
      btn.dataset.tooltip = restoreText;
      refreshMeowTooltip(btn);
    }
  }, ms);
}

async function handleDocActionClick(btn: HTMLButtonElement): Promise<void> {
  const action = btn.dataset.docAction;
  if (!action) return;

  if (action === "forward-doc") {
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    const ok = await copyTextToClipboard(cleanUrl);
    if (ok) {
      btn.classList.add("is-copied");
      flashTooltip(btn, "已复制文档链接喵~", "转发整篇文档", 2000);
      window.setTimeout(() => btn.classList.remove("is-copied"), 2000);

      const pagePath = getCurrentPath();
      void recordPageShare(pagePath, "doc")
        .then((res) => {
          const cache = getCacheForCurrentPath();
          cache.loaded = true;
          if (res.shares > cache.reaction.shareCount) {
            cache.reaction.shareCount = res.shares;
          }
          renderAllDocActionBars();
        })
        .catch(() => {
          // 转发计数网络异常不影响复制成功体验
        });
    } else {
      flashTooltip(btn, "复制失败，请手动复制地址栏", "转发整篇文档", 2000);
    }
    return;
  }

  if (action !== "like" && action !== "dislike") return;
  if (reactionInFlight) return;

  let user = getCachedMeowUser();
  if (!user) {
    user = await fetchMeowSession(false);
  }
  if (!user) {
    const restore = action === "like" ? "赞" : "踩";
    flashTooltip(btn, "请先通过猫猫互联登录喵~", restore, 2000);
    window.open(getConnectLoginUrl(), "_blank", "noopener,noreferrer");
    return;
  }

  reactionInFlight = true;
  document
    .querySelectorAll<HTMLButtonElement>(
      '[data-doc-action="like"], [data-doc-action="dislike"]',
    )
    .forEach((b) => {
      b.disabled = true;
    });

  try {
    const pagePath = getCurrentPath();
    const res = await togglePageReaction(pagePath, action);
    const cache = getCacheForCurrentPath();
    cache.loaded = true;
    cache.reaction = {
      ...cache.reaction,
      likeCount: res.likeCount,
      likedByMe: res.liked,
      dislikedByMe: res.disliked,
    };
    renderAllDocActionBars();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "操作失败，请稍后重试";
    const restore = action === "like" ? "赞" : "踩";
    flashTooltip(btn, msg, restore, 2400);
  } finally {
    reactionInFlight = false;
    document
      .querySelectorAll<HTMLButtonElement>(
        '[data-doc-action="like"], [data-doc-action="dislike"]',
      )
      .forEach((b) => {
        b.disabled = false;
      });
  }
}

export function initDocActionsController(): void {
  if (typeof window === "undefined") return;

  if (!w.__meowDocActionsBound) {
    w.__meowDocActionsBound = true;

    window.addEventListener("meow-page-stats-updated", (ev) => {
      const detail = (ev as CustomEvent<PageStatsBroadcastDetail>).detail;
      if (!detail) return;
      if (normalizeClientPagePath(detail.pagePath) !== getCurrentPath()) return;
      const cache = getCacheForCurrentPath();
      if (typeof detail.views === "number") cache.views = detail.views;
      if (typeof detail.totalComments === "number") {
        cache.totalComments = detail.totalComments;
      }
      if (detail.pageReaction) {
        cache.loaded = true;
        cache.reaction = {
          likeCount: detail.pageReaction.likeCount ?? 0,
          shareCount: detail.pageReaction.shareCount ?? 0,
          likedByMe: Boolean(detail.pageReaction.likedByMe),
          dislikedByMe: Boolean(detail.pageReaction.dislikedByMe),
        };
      }
      renderAllDocActionBars();
    });

    document.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const btn = target.closest<HTMLButtonElement>("[data-doc-action]");
      if (!btn) return;
      void handleDocActionClick(btn);
    });

    document.addEventListener("astro:page-load", () => {
      renderAllDocActionBars();
    });
  }

  renderAllDocActionBars();
}
