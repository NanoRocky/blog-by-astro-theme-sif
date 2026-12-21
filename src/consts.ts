export const SITE_HEAD = "一只酪灰的 Blog";
export const SITE_TITLE = "NanoRocky's Blog";
export const SITE_DESCRIPTION = "你好！欢迎来到酪灰的垃圾站~";
export const SITE_AUTHOR = "NanoRocky";
export const SITE_URL = "https://blog.nanorocky.top";
export const SITE_AVATAR =
  "https://file.nanorocky.top/home/images/icon/logo.png";
export const SITE_COVER =
  "https://filep.nanorocky.top/blogdata/images/cover.avif";

export const BLOG_API_BASE_URL = (
  import.meta.env.PUBLIC_BLOG_API_URL || "https://blog.api.nanorocky.top"
).replace(/\/+$/, "");
export const MEOW_CONNECT_URL = "https://connect.nanorocky.top";

export const PAGE_SIZE = 10;

export const NAV_ITEMS = [
  { label: "首页", href: "/" },
  { label: "周刊", href: "/weekly" },
  { label: "文章", href: "/archives" },
  { label: "友链", href: "/friends" },
  { label: "关于", href: "/about" },
];

export const SOCIAL_LINKS = [
  { name: "GitHub", href: "https://github.com/NanoRocky/", icon: "github" },
  { name: "RSS", href: "/rss.xml", icon: "rss" },
];
