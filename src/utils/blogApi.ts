/**
 * ============================================================================
 * 博客评论系统与猫猫互联同域无感登录前端 API 客户端
 * ============================================================================
 * - 全部请求统一携带 `credentials: "include"`，浏览器自动附带 `.nanorocky.top` HttpOnly Cookie；
 * - 所有写操作统一附加 `X-Requested-With: MeowBlogComment` 防 CSRF 头；
 * - 维护页面级会话单例缓存与 `meow-session-changed` 事件，实现 Header 与评论区无缝联动。
 */
import { BLOG_API_BASE_URL, MEOW_CONNECT_URL } from "@/consts";
import { gasA } from "@/utils/authServer";

const BLOG_API_SKEY = (import.meta.env.PUBLIC_BLOG_API_SKEY || "").trim();
const CSRF_HEADER_VALUE = "MeowBlogComment";

export type UserRole = "admin" | "member";
export type CommentStatus = "pending" | "approved" | "rejected";
export type CommentSortMode = "newest" | "oldest" | "hottest";

export interface PublicUserProfile {
  userId: string;
  nickname: string;
  avatarUrl: string;
  website: string | null;
  role: UserRole;
}

export interface CommentItem {
  id: number;
  pagePath: string;
  rootId: number | null;
  parentId: number | null;
  content: string;
  status: CommentStatus;
  rejectReason: string | null;
  isPinned: boolean;
  likeCount: number;
  likedByMe: boolean;
  dislikedByMe: boolean;
  canDelete: boolean;
  ipLocation?: string;
  userAgent: string;
  createdAt: string;
  author: PublicUserProfile;
  replyTo: PublicUserProfile | null;
  replies?: CommentItem[];
}

export interface PageReactionState {
  likeCount: number;
  shareCount: number;
  likedByMe: boolean;
  dislikedByMe: boolean;
}

export interface CommentsListResponse {
  pagePath: string;
  page: number;
  pageSize: number;
  sort: CommentSortMode;
  hasMore: boolean;
  totalComments: number;
  views: number;
  pageReaction?: PageReactionState;
  comments: CommentItem[];
  myPendingComments: CommentItem[];
  viewer: PublicUserProfile | null;
}

export interface ModerationPoolSummary {
  pendingCount: number;
  readyCount: number;
  lockedCount: number;
  oldestPendingAt: string | null;
  approvedLast24h: number;
  rejectedLast24h: number;
}

export interface ModerationDrainReport {
  claimed: number;
  approved: number;
  rejected: number;
  deferred: number;
  mode: "idle" | "single" | "batch";
}

export interface AdminModerationPoolResponse {
  summary: ModerationPoolSummary;
  status: "pending" | "rejected";
  items: CommentItem[];
}

export class BlogApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message?: string) {
    super(message || translateApiErrorCode(code));
    this.name = "BlogApiError";
    this.code = code;
    this.status = status;
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: "请先通过猫猫互联登录后再操作喵~",
  SESSION_EXPIRED: "登录会话已过期，请前往猫猫互联重新登录喵~",
  FORBIDDEN: "没有权限执行该操作",
  ORIGIN_NOT_ALLOWED: "当前来源域名未获授权，请通过正式博客域名访问",
  CSRF_HEADER_REQUIRED: "请求校验未通过，请刷新页面后重试",
  INVALID_PAGE_PATH: "当前页面路径无效",
  INVALID_COMMENT_CONTENT: "评论内容不能为空，且长度不能超过 2000 字喵~",
  PARENT_COMMENT_NOT_FOUND: "所回复的评论不存在或尚未公开",
  COMMENT_NOT_FOUND: "该评论不存在或已被删除",
  RATE_LIMITED: "发言太快啦，请稍等片刻再试喵~",
  DUPLICATE_COMMENT: "刚才已经发过一条一模一样的评论啦，请勿重复提交喵~",
  AUTH_SERVICE_UNAVAILABLE: "猫猫互联鉴权服务暂时不可用，请稍后重试",
  DATABASE_UNAVAILABLE: "数据库连接暂时不可用，请检查数据库绑定配置或稍后重试",
  DATABASE_SCHEMA_NOT_READY:
    "评论数据库尚未完成建表初始化（请在 Makers SQL Editor 执行 schema.sql）",
  DATABASE_PERMISSION_DENIED:
    "数据库访问密钥或权限配置异常，请检查 Makers 控制台",
  DATABASE_ERROR: "数据库查询异常，请稍后重试喵~",
  SERVICE_MISCONFIGURED: "评论服务暂未完成配置，请联系博主",
  INTERNAL_SERVER_ERROR: "服务开小差了，请稍后再试喵~",
  NETWORK_ERROR: "网络连接异常，请检查网络后重试喵~",
};

const REJECT_REASON_MESSAGES: Record<string, string> = {
  reserved_word: "包含系统保留词或敏感称呼",
  local_keyword: "包含违规敏感词",
  policy_violation: "未通过社区内容安全规范审核",
  nsfw: "包含不当或色情低俗内容",
  politics: "包含敏感政治相关内容",
  violence: "包含暴力或血腥不适内容",
  illegal: "包含违法违规信息",
  abuse: "包含辱骂、人身攻击或不友善言论",
  spam: "疑似广告引流或无意义灌水内容",
  impersonation: "疑似冒充他人或官方身份",
  qr_ad: "包含引流广告或导流信息",
};

export function translateApiErrorCode(code?: string | null): string {
  if (!code) return ERROR_MESSAGES.INTERNAL_SERVER_ERROR;
  return ERROR_MESSAGES[code] || `操作失败（${code}）`;
}

export function translateRejectReason(reason?: string | null): string {
  if (!reason) return REJECT_REASON_MESSAGES.policy_violation;
  return (
    REJECT_REASON_MESSAGES[reason] || REJECT_REASON_MESSAGES.policy_violation
  );
}

export function normalizeClientPagePath(rawPathname: string): string {
  let cleaned = (rawPathname || "/").trim().replace(/\/{2,}/g, "/");
  if (!cleaned.startsWith("/")) cleaned = `/${cleaned}`;
  if (cleaned.length > 1) cleaned = cleaned.replace(/\/+$/, "");
  return cleaned || "/";
}

export function getConnectLoginUrl(returnUrl?: string): string {
  const loginUrl = new URL(`${MEOW_CONNECT_URL}/login`);
  const rawTarget =
    returnUrl ?? (typeof window !== "undefined" ? window.location.href : "");
  if (rawTarget) {
    try {
      const parsed = new URL(rawTarget);
      if (parsed.protocol === "https:") {
        loginUrl.searchParams.set("redirect", parsed.toString());
      }
    } catch {
      // 忽略无效 URL
    }
  }
  return loginUrl.toString();
}

export function redirectToConnectLogin(returnUrl?: string): void {
  if (typeof window === "undefined") return;
  window.location.href = getConnectLoginUrl(returnUrl);
}

export function getConnectProfileUrl(): string {
  return `${MEOW_CONNECT_URL}/profile`;
}

async function buildSignedUrl(pathWithQuery: string): Promise<string> {
  const full = `${BLOG_API_BASE_URL}${pathWithQuery.startsWith("/") ? "" : "/"}${pathWithQuery}`;
  if (!BLOG_API_SKEY) return full;
  try {
    const parsed = new URL(full);
    const sign = await gasA(parsed.pathname, BLOG_API_SKEY);
    parsed.searchParams.set("sign", sign);
    return parsed.toString();
  } catch {
    return full;
  }
}

async function apiRequest<T>(
  pathWithQuery: string,
  options: {
    method?: "GET" | "POST" | "DELETE";
    body?: Record<string, unknown>;
  } = {},
): Promise<T> {
  const method = options.method || "GET";
  const url = await buildSignedUrl(pathWithQuery);
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (method !== "GET") {
    headers["X-Requested-With"] = CSRF_HEADER_VALUE;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: "include",
      referrerPolicy: "strict-origin-when-cross-origin",
      headers,
      body:
        options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new BlogApiError("NETWORK_ERROR", 0);
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const code =
      typeof data?.code === "string"
        ? data.code
        : typeof data?.error === "string"
          ? data.error
          : "INTERNAL_SERVER_ERROR";
    throw new BlogApiError(code, res.status);
  }

  return data as T;
}

// ======================= 页面级无感登录态单例与同步 =======================

interface SessionCacheState {
  loaded: boolean;
  fetchedAt: number;
  user: PublicUserProfile | null;
}

const SESSION_CACHE_TTL_MS = 30_000;
const sessionState: SessionCacheState = {
  loaded: false,
  fetchedAt: 0,
  user: null,
};
let inFlightSessionPromise: Promise<PublicUserProfile | null> | null = null;
let focusSyncBound = false;

function broadcastSession(user: PublicUserProfile | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<PublicUserProfile | null>("meow-session-changed", {
      detail: user,
    }),
  );
}

export function setCachedMeowUser(user: PublicUserProfile | null): void {
  const prevId = sessionState.user?.userId ?? null;
  const prevNick = sessionState.user?.nickname ?? null;
  const prevAvatar = sessionState.user?.avatarUrl ?? null;
  const prevRole = sessionState.user?.role ?? null;

  sessionState.loaded = true;
  sessionState.fetchedAt = Date.now();
  sessionState.user = user;

  const changed =
    prevId !== (user?.userId ?? null) ||
    prevNick !== (user?.nickname ?? null) ||
    prevAvatar !== (user?.avatarUrl ?? null) ||
    prevRole !== (user?.role ?? null);

  if (changed) {
    broadcastSession(user);
  }
}

export function getCachedMeowUser(): PublicUserProfile | null {
  return sessionState.loaded ? sessionState.user : null;
}

export async function fetchMeowSession(
  force = false,
): Promise<PublicUserProfile | null> {
  if (
    !force &&
    sessionState.loaded &&
    Date.now() - sessionState.fetchedAt < SESSION_CACHE_TTL_MS
  ) {
    return sessionState.user;
  }
  if (inFlightSessionPromise) return inFlightSessionPromise;

  inFlightSessionPromise = (async () => {
    try {
      const res = await apiRequest<{
        loggedIn: boolean;
        user: PublicUserProfile | null;
      }>("/me");
      const nextUser = res.loggedIn ? res.user : null;
      setCachedMeowUser(nextUser);
      return nextUser;
    } catch {
      // 网络短暂波动时保留原缓存态，不强制清掉已知登录态
      if (!sessionState.loaded) {
        sessionState.loaded = true;
        sessionState.fetchedAt = Date.now();
        sessionState.user = null;
      }
      return sessionState.user;
    } finally {
      inFlightSessionPromise = null;
    }
  })();

  return inFlightSessionPromise;
}

/** 监听用户从猫猫互联标签页返回博客时，自动无感刷新登录态 */
export function ensureSessionFocusSync(): void {
  if (typeof window === "undefined" || focusSyncBound) return;
  focusSyncBound = true;

  let lastCheck = 0;
  const checkOnReturn = () => {
    const now = Date.now();
    if (now - lastCheck < 3000) return;
    lastCheck = now;
    void fetchMeowSession(true);
  };

  window.addEventListener("focus", checkOnReturn);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkOnReturn();
    }
  });
}

// ======================= 评论与统计业务接口 =======================

export async function fetchCommentsList(params: {
  pagePath: string;
  page?: number;
  pageSize?: number;
  sort?: CommentSortMode;
}): Promise<CommentsListResponse> {
  const q = new URLSearchParams({
    path: normalizeClientPagePath(params.pagePath),
    page: String(params.page ?? 1),
    pageSize: String(params.pageSize ?? 15),
    sort: params.sort ?? "newest",
  });
  const res = await apiRequest<CommentsListResponse>(
    `/comments?${q.toString()}`,
  );
  setCachedMeowUser(res.viewer);
  return res;
}

export async function submitComment(params: {
  pagePath: string;
  content: string;
  parentId?: number | null;
}): Promise<{
  comment: CommentItem;
  moderationStatus: CommentStatus;
  poolHint: { maxWaitSec: number; pollIntervalMs: number } | null;
}> {
  return await apiRequest("/comments", {
    method: "POST",
    body: {
      pagePath: normalizeClientPagePath(params.pagePath),
      content: params.content,
      ...(params.parentId ? { parentId: params.parentId } : {}),
    },
  });
}

export async function fetchReviewStatuses(ids: number[]): Promise<{
  items: Array<{
    id: number;
    status: CommentStatus;
    rejectReason: string | null;
    reviewId: string | null;
    updatedAt: string;
  }>;
}> {
  if (ids.length === 0) return { items: [] };
  return await apiRequest(`/comments/review-status?ids=${ids.join(",")}`);
}

export async function toggleCommentLike(commentId: number): Promise<{
  id: number;
  liked: boolean;
  disliked: boolean;
  likeCount: number;
}> {
  return await apiRequest(`/comments/${commentId}/like`, { method: "POST" });
}

export async function toggleCommentDislike(commentId: number): Promise<{
  id: number;
  liked: boolean;
  disliked: boolean;
  likeCount: number;
}> {
  return await apiRequest(`/comments/${commentId}/dislike`, { method: "POST" });
}

export async function togglePageReaction(
  pagePath: string,
  reaction: "like" | "dislike",
): Promise<{
  pagePath: string;
  liked: boolean;
  disliked: boolean;
  likeCount: number;
}> {
  return await apiRequest("/stats/reaction", {
    method: "POST",
    body: {
      pagePath: normalizeClientPagePath(pagePath),
      reaction,
    },
  });
}

export async function deleteComment(commentId: number): Promise<{
  deleted: boolean;
  id: number;
  affectedCount: number;
}> {
  return await apiRequest(`/comments/${commentId}`, { method: "DELETE" });
}

export async function recordPageview(pagePath: string): Promise<{
  pagePath: string;
  views: number;
  incremented: boolean;
}> {
  return await apiRequest("/stats/pageview", {
    method: "POST",
    body: { pagePath: normalizeClientPagePath(pagePath) },
  });
}

export async function recordPageShare(
  pagePath: string,
  target = "doc",
): Promise<{
  pagePath: string;
  shares: number;
  incremented: boolean;
}> {
  return await apiRequest("/stats/share", {
    method: "POST",
    body: {
      pagePath: normalizeClientPagePath(pagePath),
      target,
    },
  });
}

export async function fetchPageStats(paths: string[]): Promise<{
  stats: Record<string, { views: number; commentCount: number }>;
}> {
  const normalized = paths.map(normalizeClientPagePath);
  return await apiRequest(
    `/stats?paths=${encodeURIComponent(normalized.join(","))}`,
  );
}

// ======================= 博主管理员接口 =======================

export async function adminTogglePin(
  commentId: number,
  pinned: boolean,
): Promise<{ id: number; isPinned: boolean }> {
  return await apiRequest(`/admin/comments/${commentId}/pin`, {
    method: "POST",
    body: { pinned },
  });
}

export async function adminFetchModerationPool(
  status: "pending" | "rejected" = "pending",
  limit = 30,
): Promise<AdminModerationPoolResponse> {
  return await apiRequest(
    `/admin/moderation/pool?status=${status}&limit=${limit}`,
  );
}

export async function adminDrainModerationPool(): Promise<{
  report: ModerationDrainReport;
  summary: ModerationPoolSummary;
}> {
  return await apiRequest("/admin/moderation/drain", { method: "POST" });
}

export async function adminDecideModeration(
  commentId: number,
  decision: "approved" | "rejected",
  reason?: string,
): Promise<{ comment: CommentItem }> {
  return await apiRequest(`/admin/moderation/${commentId}/decide`, {
    method: "POST",
    body: {
      decision,
      ...(decision === "rejected" && reason ? { reason } : {}),
    },
  });
}
