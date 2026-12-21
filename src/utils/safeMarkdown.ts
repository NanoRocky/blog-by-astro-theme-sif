/**
 * ============================================================================
 * 评论区零依赖安全 Markdown 渲染器（防 XSS 纵深转义）
 * ============================================================================
 * 安全不变量：
 * 1. 所有输入字符先做完整 HTML 实体转义，绝不透传任何原始 HTML 标签或事件属性；
 * 2. 所有链接严格通过 URL 解析校验仅放行 http: / https: 协议，拒绝 javascript: / data:；
 * 3. 链接统一强制附加 target="_blank" rel="noopener noreferrer nofollow ugc"。
 */

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHref(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function renderInlineMarkdown(rawLine: string): string {
  // 1. 提取行内代码并先占位，避免代码内部被当作加粗/链接二次解析
  const codeTokens: string[] = [];
  let text = rawLine.replace(/`([^`\n]{1,300})`/g, (_m, code: string) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="mc-inline-code">${escapeHtml(code)}</code>`);
    return `\u0000CODE_${idx}\u0000`;
  });

  // 2. 提取标准 Markdown 链接 [label](https://...)
  const linkTokens: string[] = [];
  text = text.replace(
    /\[([^\]]{1,120})\]\((https?:\/\/[^\s)<>"]{1,500})\)/g,
    (_m, label: string, url: string) => {
      const safe = sanitizeHref(url);
      if (!safe) return escapeHtml(label);
      const idx = linkTokens.length;
      linkTokens.push(
        `<a class="mc-link" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow ugc">${escapeHtml(label)}</a>`,
      );
      return `\u0000LINK_${idx}\u0000`;
    },
  );

  // 3. 其余正文整体做 HTML 转义，再处理裸 URL、粗体、斜体与删除线
  text = escapeHtml(text);

  text = text.replace(
    /(^|[\s(（【])(https?:\/\/[^\s<>"')）】]{4,500})/g,
    (_m, prefix: string, url: string) => {
      const rawUrl = url.replace(/&amp;/g, "&");
      const safe = sanitizeHref(rawUrl);
      if (!safe) return `${prefix}${url}`;
      return `${prefix}<a class="mc-link" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow ugc">${escapeHtml(rawUrl)}</a>`;
    },
  );

  text = text.replace(
    /\*\*([^*\n]{1,300})\*\*/g,
    '<strong class="font-semibold">$1</strong>',
  );
  text = text.replace(
    /~~([^~\n]{1,300})~~/g,
    '<del class="opacity-70">$1</del>',
  );
  text = text.replace(/(^|[^*])\*([^*\n]{1,200})\*(?!\*)/g, "$1<em>$2</em>");

  // 4. 还原链接与行内代码占位
  text = text.replace(/\u0000LINK_(\d+)\u0000/g, (_m, i: string) => {
    return linkTokens[Number(i)] || "";
  });
  text = text.replace(/\u0000CODE_(\d+)\u0000/g, (_m, i: string) => {
    return codeTokens[Number(i)] || "";
  });

  return text;
}

/** 将评论正文安全渲染为轻量 HTML（支持代码块、引用、粗体、斜体、删除线、行内代码与安全链接） */
export function renderSafeCommentMarkdown(raw: string): string {
  const normalized = (raw || "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";

  // 按围栏代码块切分
  const segments = normalized.split(/(```[\s\S]*?```)/g);
  const blocks: string[] = [];

  for (const seg of segments) {
    if (!seg) continue;
    if (seg.startsWith("```") && seg.endsWith("```") && seg.length >= 6) {
      const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_+-]{0,20}\n/, "");
      blocks.push(
        `<pre class="mc-code-block"><code>${escapeHtml(inner.replace(/\n$/, ""))}</code></pre>`,
      );
      continue;
    }

    const lines = seg.split("\n");
    let quoteBuf: string[] = [];
    let paraBuf: string[] = [];

    const flushQuote = () => {
      if (quoteBuf.length === 0) return;
      blocks.push(
        `<blockquote class="mc-quote">${quoteBuf.map(renderInlineMarkdown).join("<br />")}</blockquote>`,
      );
      quoteBuf = [];
    };

    const flushPara = () => {
      if (paraBuf.length === 0) return;
      blocks.push(
        `<p class="mc-para">${paraBuf.map(renderInlineMarkdown).join("<br />")}</p>`,
      );
      paraBuf = [];
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        flushQuote();
        flushPara();
        continue;
      }
      if (/^>\s?/.test(trimmed)) {
        flushPara();
        quoteBuf.push(trimmed.replace(/^>\s?/, ""));
      } else {
        flushQuote();
        paraBuf.push(line);
      }
    }
    flushQuote();
    flushPara();
  }

  return blocks.join("");
}
