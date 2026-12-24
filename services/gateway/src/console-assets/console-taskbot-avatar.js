/**
 * 参考 Orca (stablyai/orca) BotAvatar / bot-mascots 策略的纯 SVG 矢量吉祥物头像生成器。
 * 通过「角色轮廓 × 岗位配饰 × 主题色板」组合，为每个小助手生成零外部依赖、高辨识度的专属图标。
 */

export const TASKBOT_MASCOTS = [
  { id: "coral", label: "珊瑚" },
  { id: "orca", label: "虎鲸" },
  { id: "fox", label: "灵狐" },
  { id: "owl", label: "猫头鹰" },
  { id: "octo", label: "章鱼" },
  { id: "cat", label: "机甲猫" },
  { id: "bot", label: "小机宝" },
  { id: "sprout", label: "芽灵" },
];

export const TASKBOT_ACCESSORIES = [
  { id: "hardhat", label: "工程帽" },
  { id: "headset", label: "耳机" },
  { id: "visor", label: "护目镜" },
  { id: "spark", label: "星标" },
  { id: "antenna", label: "天线" },
  { id: "none", label: "无配饰" },
];

export const TASKBOT_PALETTES = [
  { id: "coral", label: "珊瑚橘", bgStart: "#FFF1EB", bgEnd: "#FFD8C9", primary: "#F06543", accent: "#C94326", cheek: "#FF9F87" },
  { id: "ocean", label: "深海蓝", bgStart: "#EAF4FF", bgEnd: "#C8E2FF", primary: "#2563EB", accent: "#1D4ED8", cheek: "#7DB3FF" },
  { id: "iris", label: "极光紫", bgStart: "#F3EEFF", bgEnd: "#DFD1FF", primary: "#7C3AED", accent: "#5B21B6", cheek: "#C4A7FF" },
  { id: "moss", label: "森林绿", bgStart: "#EBF9F0", bgEnd: "#C6F0D5", primary: "#16A34A", accent: "#15803D", cheek: "#7CE0A0" },
  { id: "amber", label: "琥珀金", bgStart: "#FFF8E6", bgEnd: "#FDE4A6", primary: "#D97706", accent: "#B45309", cheek: "#FBBF24" },
  { id: "rose", label: "玫瑰粉", bgStart: "#FFF0F5", bgEnd: "#FFD0E0", primary: "#E11D48", accent: "#BE123C", cheek: "#FB7185" },
  { id: "cyan", label: "科技青", bgStart: "#E9FAFD", bgEnd: "#C2F0F8", primary: "#0891B2", accent: "#0E7490", cheek: "#67E8F9" },
  { id: "slate", label: "石墨灰", bgStart: "#F1F5F9", bgEnd: "#CBD5E1", primary: "#475569", accent: "#334155", cheek: "#94A3B8" },
];

function stableHash(seed) {
  let h = 2166136261;
  for (const ch of String(seed || "taskbot")) {
    h ^= ch.codePointAt(0) || 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

const SAFE_AVATAR_MEDIA_URL_RE = /^\/taskbots\/avatars\/[a-z0-9][a-z0-9._-]{3,80}\.(png|jpg|webp|gif|mp4|webm)$/;
export const TASKBOT_AVATAR_ACCEPT_ATTR = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";
const MAX_STATIC_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_ANIMATED_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
const MAX_AVATAR_BLOB_CACHE_ENTRIES = 64;

/** 已鉴权头像媒体 Blob URL 缓存（按受管路径去重，LRU 上限 64 条，避免重复拉取与内存无限增长）。 */
const avatarObjectUrlCache = new Map();
const inFlightAvatarLoads = new Map();

function escapeAttr(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function getCachedAvatarObjectUrl(mediaUrl) {
  if (typeof mediaUrl !== "string" || !mediaUrl) return "";
  const hit = avatarObjectUrlCache.get(mediaUrl);
  if (!hit) return "";
  // 刷新 LRU 顺序
  avatarObjectUrlCache.delete(mediaUrl);
  avatarObjectUrlCache.set(mediaUrl, hit);
  return hit;
}

/** 写入头像媒体 Blob URL 缓存；超出上限时淘汰最旧条目并释放 ObjectURL。 */
export function seedTaskBotAvatarMediaCache(mediaUrl, blob) {
  if (typeof mediaUrl !== "string" || !SAFE_AVATAR_MEDIA_URL_RE.test(mediaUrl.trim())) return "";
  if (!blob || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return "";
  const key = mediaUrl.trim();
  const existing = avatarObjectUrlCache.get(key);
  if (existing) {
    avatarObjectUrlCache.delete(key);
    avatarObjectUrlCache.set(key, existing);
    return existing;
  }
  const objectUrl = URL.createObjectURL(blob);
  avatarObjectUrlCache.set(key, objectUrl);
  while (avatarObjectUrlCache.size > MAX_AVATAR_BLOB_CACHE_ENTRIES) {
    const oldestKey = avatarObjectUrlCache.keys().next().value;
    const oldestUrl = avatarObjectUrlCache.get(oldestKey);
    avatarObjectUrlCache.delete(oldestKey);
    try {
      URL.revokeObjectURL(oldestUrl);
    } catch {}
  }
  return objectUrl;
}

/** 清空头像 Blob 缓存（主要用于登出切换或单测隔离）。 */
export function clearTaskBotAvatarMediaCache() {
  for (const objectUrl of avatarObjectUrlCache.values()) {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {}
  }
  avatarObjectUrlCache.clear();
  inFlightAvatarLoads.clear();
}

function loadAvatarObjectUrl(mediaUrl, requestBlob) {
  const key = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  if (!SAFE_AVATAR_MEDIA_URL_RE.test(key)) return Promise.resolve("");
  const cached = getCachedAvatarObjectUrl(key);
  if (cached) return Promise.resolve(cached);
  const pending = inFlightAvatarLoads.get(key);
  if (pending) return pending;
  if (typeof requestBlob !== "function") return Promise.resolve("");
  const accept = /\.(mp4|webm)$/.test(key) ? "video/*" : "image/*";
  const promise = Promise.resolve()
    .then(() => requestBlob(key, { accept }))
    .then((blob) => seedTaskBotAvatarMediaCache(key, blob))
    .catch(() => "")
    .finally(() => {
      inFlightAvatarLoads.delete(key);
    });
  inFlightAvatarLoads.set(key, promise);
  return promise;
}

function ensureAvatarVideoPlayback(videoEl) {
  if (!videoEl || String(videoEl.tagName || "").toUpperCase() !== "VIDEO") return;
  // 动态插入的 <video> 必须显式同步 muted/defaultMuted 属性，避免 Chrome 自动播放策略拦截。
  videoEl.muted = true;
  videoEl.defaultMuted = true;
  videoEl.loop = true;
  videoEl.playsInline = true;
  videoEl.autoplay = true;
  if (typeof videoEl.play === "function") {
    try {
      const p = videoEl.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {}
  }
}

function markAvatarMediaLoaded(el) {
  el.classList?.add("is-loaded");
  el.closest?.(".taskbot-avatar")?.classList?.add("has-loaded-media");
}

function markAvatarMediaFailed(el) {
  el.classList?.remove("is-loaded");
  el.closest?.(".taskbot-avatar")?.classList?.remove("has-loaded-media");
}

/**
 * 为容器内的小助手自定义头像（图片 / GIF / MP4 / WebM）补齐带鉴权的 Blob URL 并触发视频静音循环播放。
 * 通过 requestBlob 统一复用 Gateway Bearer Token 与 Relay E2EE 传输，避免直接 <img>/<video> 401。
 */
export function hydrateTaskBotAvatarMedia(root, requestBlob) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  const nodes = root.querySelectorAll("[data-avatar-media-url]");
  for (const el of nodes) {
    const mediaUrl = el.getAttribute?.("data-avatar-media-url") || "";
    const posterUrl = el.getAttribute?.("data-avatar-poster-url") || "";
    const isVideo = String(el.tagName || "").toUpperCase() === "VIDEO";

    if (posterUrl && isVideo && !el.getAttribute?.("poster")) {
      const cachedPoster = getCachedAvatarObjectUrl(posterUrl);
      if (cachedPoster) {
        el.setAttribute("poster", cachedPoster);
      } else {
        loadAvatarObjectUrl(posterUrl, requestBlob).then((posterObjUrl) => {
          if (posterObjUrl && el.isConnected !== false) {
            el.setAttribute("poster", posterObjUrl);
          }
        });
      }
    }

    const currentSrc = el.getAttribute?.("src") || "";
    if (currentSrc.startsWith("blob:")) {
      if (isVideo) {
        ensureAvatarVideoPlayback(el);
        if (el.readyState >= 2) {
          markAvatarMediaLoaded(el);
        } else {
          el.addEventListener?.("loadeddata", () => {
            markAvatarMediaLoaded(el);
            ensureAvatarVideoPlayback(el);
          }, { once: true });
          el.addEventListener?.("error", () => markAvatarMediaFailed(el), { once: true });
        }
      } else if (el.complete && el.naturalWidth > 0) {
        markAvatarMediaLoaded(el);
      } else {
        el.addEventListener?.("load", () => markAvatarMediaLoaded(el), { once: true });
        el.addEventListener?.("error", () => markAvatarMediaFailed(el), { once: true });
      }
      continue;
    }

    if (!mediaUrl || el.dataset?.avatarHydrating === "1") continue;
    if (el.dataset) el.dataset.avatarHydrating = "1";
    loadAvatarObjectUrl(mediaUrl, requestBlob).then((objectUrl) => {
      if (el.dataset) delete el.dataset.avatarHydrating;
      if (!objectUrl || el.isConnected === false) return;
      if (isVideo) {
        el.addEventListener?.("loadeddata", () => {
          markAvatarMediaLoaded(el);
          ensureAvatarVideoPlayback(el);
        }, { once: true });
        el.addEventListener?.("canplay", () => {
          markAvatarMediaLoaded(el);
          ensureAvatarVideoPlayback(el);
        }, { once: true });
        el.addEventListener?.("error", () => markAvatarMediaFailed(el), { once: true });
        ensureAvatarVideoPlayback(el);
        el.setAttribute("src", objectUrl);
        if (typeof el.load === "function") {
          try {
            el.load();
          } catch {}
        }
        ensureAvatarVideoPlayback(el);
      } else {
        el.addEventListener?.("load", () => markAvatarMediaLoaded(el), { once: true });
        el.addEventListener?.("error", () => markAvatarMediaFailed(el), { once: true });
        el.setAttribute("src", objectUrl);
        if (el.complete && el.naturalWidth > 0) {
          markAvatarMediaLoaded(el);
        }
      }
    });
  }
}

/** 适配直接访问与 /g/<gatewayId>/ 中继访问两种 Console 路径前缀。 */
export function resolveTaskBotAvatarMediaHref(mediaUrl, locationObj = typeof window !== "undefined" ? window.location : null) {
  if (typeof mediaUrl !== "string") return "";
  const trimmed = mediaUrl.trim();
  if (!SAFE_AVATAR_MEDIA_URL_RE.test(trimmed)) return "";
  const pathname = String(locationObj?.pathname || "");
  const gwMatch = pathname.match(/^(\/g\/[^/]+)(?:\/|$)/);
  if (gwMatch) {
    return `${gwMatch[1]}${trimmed}`;
  }
  return trimmed;
}

export function resolveTaskBotAvatar(avatar, seed = "taskbot") {
  const hash = stableHash(seed);
  const defaultMascot = TASKBOT_MASCOTS[hash % TASKBOT_MASCOTS.length].id;
  const defaultAcc = TASKBOT_ACCESSORIES[(hash >>> 4) % TASKBOT_ACCESSORIES.length].id;
  const defaultPalette = TASKBOT_PALETTES[(hash >>> 8) % TASKBOT_PALETTES.length].id;
  const mascot = TASKBOT_MASCOTS.some((item) => item.id === avatar?.mascot) ? avatar.mascot : defaultMascot;
  const accessory = TASKBOT_ACCESSORIES.some((item) => item.id === avatar?.accessory) ? avatar.accessory : defaultAcc;
  const palette = TASKBOT_PALETTES.some((item) => item.id === avatar?.palette) ? avatar.palette : defaultPalette;
  const mediaUrl = typeof avatar?.mediaUrl === "string" && SAFE_AVATAR_MEDIA_URL_RE.test(avatar.mediaUrl.trim())
    ? avatar.mediaUrl.trim()
    : undefined;
  const mediaKind = mediaUrl
    ? (avatar?.mediaKind === "video" || /\.(mp4|webm)$/.test(mediaUrl) ? "video" : "image")
    : undefined;
  const posterUrl = mediaUrl && mediaKind === "video"
    && typeof avatar?.posterUrl === "string"
    && SAFE_AVATAR_MEDIA_URL_RE.test(avatar.posterUrl.trim())
    ? avatar.posterUrl.trim()
    : undefined;
  return {
    mascot,
    accessory,
    palette,
    ...(mediaUrl ? { mediaUrl, mediaKind } : {}),
    ...(posterUrl ? { posterUrl } : {}),
  };
}

export function randomTaskBotAvatar() {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)].id;
  return {
    mascot: pick(TASKBOT_MASCOTS),
    accessory: pick(TASKBOT_ACCESSORIES),
    palette: pick(TASKBOT_PALETTES),
  };
}

function renderMascotBody(mascot, p) {
  switch (mascot) {
    case "orca":
      return `
        <path d="M14 38 C14 23 23 16 33 16 C44 16 51 24 51 37 C51 47 44 52 32 52 C20 52 14 47 14 38 Z" fill="#1E293B"/>
        <path d="M18 42 C22 36 28 34 33 34 C40 34 45 37 47 43 C44 49 39 51 32 51 C24 51 19 48 18 42 Z" fill="#FFFFFF"/>
        <ellipse cx="22" cy="30" rx="4.2" ry="2.4" transform="rotate(-18 22 30)" fill="#FFFFFF"/>
        <ellipse cx="42" cy="30" rx="4.2" ry="2.4" transform="rotate(18 42 30)" fill="#FFFFFF"/>
        <circle cx="25.5" cy="34.5" r="2.1" fill="#0F172A"/>
        <circle cx="38.5" cy="34.5" r="2.1" fill="#0F172A"/>
        <circle cx="26.2" cy="33.8" r="0.7" fill="#FFFFFF"/>
        <circle cx="39.2" cy="33.8" r="0.7" fill="#FFFFFF"/>
        <path d="M29 40 Q32 42.8 35 40" fill="none" stroke="#1E293B" stroke-width="1.8" stroke-linecap="round"/>
      `;
    case "fox":
      return `
        <path d="M16 18 L26 24 L18 32 Z" fill="${p.primary}"/>
        <path d="M48 18 L38 24 L46 32 Z" fill="${p.primary}"/>
        <path d="M18 21 L24 25 L19.5 29 Z" fill="#FFF7ED"/>
        <path d="M46 21 L40 25 L44.5 29 Z" fill="#FFF7ED"/>
        <path d="M16 36 C16 25 23 21 32 21 C41 21 48 25 48 36 C48 46 40 52 32 52 C24 52 16 46 16 36 Z" fill="${p.primary}"/>
        <path d="M19 41 C22 36 27 35 32 39 C37 35 42 36 45 41 C42 48 37 51 32 51 C27 51 22 48 19 41 Z" fill="#FFFFFF"/>
        <circle cx="25.5" cy="35" r="2.2" fill="#1E293B"/>
        <circle cx="38.5" cy="35" r="2.2" fill="#1E293B"/>
        <path d="M30 40 L34 40 L32 42.5 Z" fill="#1E293B"/>
      `;
    case "owl":
      return `
        <path d="M18 22 L24 26 L20 30 Z" fill="${p.accent}"/>
        <path d="M46 22 L40 26 L44 30 Z" fill="${p.accent}"/>
        <rect x="16" y="21" width="32" height="31" rx="15" fill="${p.primary}"/>
        <circle cx="25.5" cy="34" r="6.2" fill="#FFFFFF"/>
        <circle cx="38.5" cy="34" r="6.2" fill="#FFFFFF"/>
        <circle cx="25.5" cy="34" r="2.8" fill="#1E293B"/>
        <circle cx="38.5" cy="34" r="2.8" fill="#1E293B"/>
        <circle cx="26.5" cy="33" r="0.9" fill="#FFFFFF"/>
        <circle cx="39.5" cy="33" r="0.9" fill="#FFFFFF"/>
        <path d="M29.5 39 L34.5 39 L32 43.5 Z" fill="#F59E0B"/>
      `;
    case "octo":
      return `
        <path d="M17 34 C17 22 23 18 32 18 C41 18 47 22 47 34 C47 41 44 45 40 46 L42 52 C38 52 36 49 35 47 L32 52 L29 47 C28 49 26 52 22 52 L24 46 C20 45 17 41 17 34 Z" fill="${p.primary}"/>
        <circle cx="25.5" cy="33" r="2.4" fill="#1E293B"/>
        <circle cx="38.5" cy="33" r="2.4" fill="#1E293B"/>
        <circle cx="26.3" cy="32.2" r="0.8" fill="#FFFFFF"/>
        <circle cx="39.3" cy="32.2" r="0.8" fill="#FFFFFF"/>
        <ellipse cx="21" cy="37.5" rx="2.6" ry="1.5" fill="${p.cheek}"/>
        <ellipse cx="43" cy="37.5" rx="2.6" ry="1.5" fill="${p.cheek}"/>
        <path d="M29 38.5 Q32 41.5 35 38.5" fill="none" stroke="#1E293B" stroke-width="1.8" stroke-linecap="round"/>
      `;
    case "cat":
      return `
        <path d="M18 19 L26 24 L18 30 Z" fill="${p.primary}"/>
        <path d="M46 19 L38 24 L46 30 Z" fill="${p.primary}"/>
        <rect x="16" y="23" width="32" height="28" rx="13" fill="${p.primary}"/>
        <rect x="21" y="29" width="22" height="13" rx="6.5" fill="#1E293B"/>
        <circle cx="27" cy="35.5" r="2.2" fill="#38BDF8"/>
        <circle cx="37" cy="35.5" r="2.2" fill="#38BDF8"/>
        <path d="M30 44.5 Q32 46.5 34 44.5" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/>
      `;
    case "bot":
      return `
        <rect x="15" y="22" width="34" height="28" rx="10" fill="${p.primary}"/>
        <rect x="11" y="31" width="4" height="10" rx="2" fill="${p.accent}"/>
        <rect x="49" y="31" width="4" height="10" rx="2" fill="${p.accent}"/>
        <rect x="20" y="28" width="24" height="14" rx="5" fill="#0F172A"/>
        <rect x="24" y="33" width="5" height="4" rx="1.5" fill="#7DD3FC"/>
        <rect x="35" y="33" width="5" height="4" rx="1.5" fill="#7DD3FC"/>
        <rect x="27" y="45" width="10" height="2.2" rx="1.1" fill="#FFFFFF" opacity="0.85"/>
      `;
    case "sprout":
      return `
        <path d="M32 22 C32 14 25 11 21 15 C24 19 28 21 32 22 Z" fill="#16A34A"/>
        <path d="M32 22 C33 13 40 11 43 15 C40 19 36 21 32 22 Z" fill="#22C55E"/>
        <circle cx="32" cy="37" r="15" fill="${p.primary}"/>
        <circle cx="26.5" cy="35.5" r="2.2" fill="#1E293B"/>
        <circle cx="37.5" cy="35.5" r="2.2" fill="#1E293B"/>
        <ellipse cx="22" cy="39.5" rx="2.5" ry="1.5" fill="${p.cheek}"/>
        <ellipse cx="42" cy="39.5" rx="2.5" ry="1.5" fill="${p.cheek}"/>
        <path d="M29 40.5 Q32 43.2 35 40.5" fill="none" stroke="#1E293B" stroke-width="1.8" stroke-linecap="round"/>
      `;
    case "coral":
    default:
      // Orca 标志性珊瑚吉祥物圆润轮廓
      return `
        <path d="M18 35 C18 24 23 19 32 19 C41 19 46 24 46 35 C46 46 41 51 32 51 C23 51 18 46 18 35 Z" fill="${p.primary}"/>
        <circle cx="17.5" cy="32" r="4.2" fill="${p.primary}"/>
        <circle cx="46.5" cy="32" r="4.2" fill="${p.primary}"/>
        <circle cx="26" cy="35" r="2.3" fill="#1E293B"/>
        <circle cx="38" cy="35" r="2.3" fill="#1E293B"/>
        <circle cx="26.8" cy="34.2" r="0.8" fill="#FFFFFF"/>
        <circle cx="38.8" cy="34.2" r="0.8" fill="#FFFFFF"/>
        <ellipse cx="22" cy="39" rx="2.7" ry="1.5" fill="${p.cheek}"/>
        <ellipse cx="42" cy="39" rx="2.7" ry="1.5" fill="${p.cheek}"/>
        <path d="M29 40.2 Q32 43.2 35 40.2" fill="none" stroke="#1E293B" stroke-width="1.8" stroke-linecap="round"/>
      `;
  }
}

function renderAccessory(accessory) {
  switch (accessory) {
    case "hardhat":
      // 参考 Orca 居中工程安全帽（研发小助手默认）
      return `
        <path d="M18 22 C18 13.5 24 9.5 32 9.5 C40 9.5 46 13.5 46 22 Z" fill="#FACC15" stroke="#CA8A04" stroke-width="1.4"/>
        <rect x="29.5" y="9.5" width="5" height="11.5" rx="2" fill="#FEF08A"/>
        <rect x="15" y="20.5" width="34" height="3.6" rx="1.8" fill="#EAB308" stroke="#CA8A04" stroke-width="1.1"/>
      `;
    case "headset":
      return `
        <path d="M15 33 C15 17 22 12 32 12 C42 12 49 17 49 33" fill="none" stroke="#334155" stroke-width="3" stroke-linecap="round"/>
        <rect x="11.5" y="29" width="5" height="10" rx="2.5" fill="#0F172A"/>
        <rect x="47.5" y="29" width="5" height="10" rx="2.5" fill="#0F172A"/>
        <path d="M49 38 Q48 45 38 45" fill="none" stroke="#334155" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="37" cy="45" r="2" fill="#38BDF8"/>
      `;
    case "visor":
      return `
        <rect x="18" y="30" width="28" height="9" rx="4.5" fill="#0EA5E9" fill-opacity="0.32" stroke="#0284C7" stroke-width="1.6"/>
        <line x1="22" y1="33" x2="29" y2="33" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" opacity="0.8"/>
      `;
    case "spark":
      return `
        <path d="M48 9 L49.8 13.2 L54 15 L49.8 16.8 L48 21 L46.2 16.8 L42 15 L46.2 13.2 Z" fill="#F59E0B"/>
        <circle cx="15" cy="14" r="2.2" fill="#F59E0B" opacity="0.85"/>
      `;
    case "antenna":
      return `
        <line x1="32" y1="19" x2="32" y2="10" stroke="#475569" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="32" cy="9" r="3.4" fill="#38BDF8" stroke="#0284C7" stroke-width="1.2"/>
      `;
    case "none":
    default:
      return "";
  }
}

export function renderTaskBotAvatarSvg(
  avatar,
  { seed = "taskbot", sizeClass = "md", preferStatic = false } = {},
) {
  const resolved = resolveTaskBotAvatar(avatar, seed);
  const palette = TASKBOT_PALETTES.find((item) => item.id === resolved.palette) || TASKBOT_PALETTES[0];
  // 渐变底色直接挂在容器 CSS background 上：避免多视图/隐藏页签重复 <linearGradient id> 触发 Chromium 透明失效，
  // 同时铺满整个容器圆角区域，消除旧版 <rect x="2" y="2"> 带来的 2px 白边外圈。
  const bgStyle = `background:linear-gradient(135deg,${palette.bgStart},${palette.bgEnd})`;
  const fallbackSvg = `
    <svg viewBox="0 0 64 64" width="64" height="64" focusable="false">
      ${renderMascotBody(resolved.mascot, palette)}
      ${renderAccessory(resolved.accessory)}
    </svg>
  `.trim();

  let mediaHtml = "";
  let hasCachedLoaded = false;
  if (resolved.mediaUrl) {
    const mediaPath = resolved.mediaUrl;
    const posterPath = resolved.posterUrl || "";
    if (resolved.mediaKind === "video") {
      // 长消息流中优先使用视频首帧封面，避免同时解码几十个视频实例拖慢页面。
      if (preferStatic && posterPath) {
        const cachedPoster = getCachedAvatarObjectUrl(posterPath);
        hasCachedLoaded = Boolean(cachedPoster);
        const srcAttr = cachedPoster ? ` src="${escapeAttr(cachedPoster)}"` : "";
        mediaHtml = `<img class="taskbot-avatar-media${cachedPoster ? " is-loaded" : ""}" data-avatar-media-url="${escapeAttr(posterPath)}"${srcAttr} alt="" decoding="async">`;
      } else {
        const cachedVideo = getCachedAvatarObjectUrl(mediaPath);
        const cachedPoster = posterPath ? getCachedAvatarObjectUrl(posterPath) : "";
        hasCachedLoaded = Boolean(cachedVideo);
        const srcAttr = cachedVideo ? ` src="${escapeAttr(cachedVideo)}"` : "";
        const posterAttr = cachedPoster ? ` poster="${escapeAttr(cachedPoster)}"` : "";
        const posterDataAttr = posterPath ? ` data-avatar-poster-url="${escapeAttr(posterPath)}"` : "";
        mediaHtml = `<video class="taskbot-avatar-media${cachedVideo ? " is-loaded" : ""}" data-avatar-media-url="${escapeAttr(mediaPath)}"${posterDataAttr}${srcAttr}${posterAttr} autoplay loop muted playsinline preload="auto"></video>`;
      }
    } else {
      const cachedImg = getCachedAvatarObjectUrl(mediaPath);
      hasCachedLoaded = Boolean(cachedImg);
      const srcAttr = cachedImg ? ` src="${escapeAttr(cachedImg)}"` : "";
      mediaHtml = `<img class="taskbot-avatar-media${cachedImg ? " is-loaded" : ""}" data-avatar-media-url="${escapeAttr(mediaPath)}"${srcAttr} alt="" decoding="async">`;
    }
  }

  return `
    <span class="taskbot-avatar taskbot-avatar-${sizeClass}${mediaHtml ? " has-custom-media" : ""}${hasCachedLoaded ? " has-loaded-media" : ""}" style="${bgStyle}" aria-hidden="true">
      ${fallbackSvg}
      ${mediaHtml}
    </span>
  `.trim();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取本地文件失败"));
    reader.readAsDataURL(file);
  });
}

/** 浏览器内离屏截取小视频首帧作为 256×256 居中封面图（失败或超时自动跳过，不阻塞上传）。 */
async function captureVideoPosterDataUrl(file) {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return undefined;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      const video = document.createElement("video");
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          video.pause();
          video.removeAttribute("src");
          video.load();
        } catch {}
        resolve(val);
      };
      const timer = setTimeout(() => done(undefined), 4000);
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.onerror = () => done(undefined);
      video.onloadeddata = () => {
        try {
          const vw = video.videoWidth || 0;
          const vh = video.videoHeight || 0;
          if (!vw || !vh) {
            done(undefined);
            return;
          }
          const size = 256;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            done(undefined);
            return;
          }
          const side = Math.min(vw, vh);
          const sx = Math.floor((vw - side) / 2);
          const sy = Math.floor((vh - side) / 2);
          ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
          const webp = canvas.toDataURL("image/webp", 0.82);
          done(webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.84));
        } catch {
          done(undefined);
        }
      };
      video.src = objectUrl;
    });
  } finally {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {}
  }
}

/** 校验用户选择的自定义头像文件并构造上传载荷（视频自动附带首帧封面）。 */
export async function prepareTaskBotAvatarUpload(file) {
  if (!file) throw new Error("请先选择一个头像文件");
  const mime = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();

  const isVideo = mime === "video/mp4" || mime === "video/webm" || /\.(mp4|webm)$/.test(name);
  const isAnimatedImage = mime === "image/gif" || mime === "image/webp" || /\.(gif|webp)$/.test(name);
  const isStaticImage = mime === "image/png" || mime === "image/jpeg" || /\.(png|jpe?g)$/.test(name);

  if (!isVideo && !isAnimatedImage && !isStaticImage) {
    throw new Error("仅支持 PNG、JPG、WebP、GIF 图片或 MP4、WebM 小视频");
  }
  const maxBytes = isVideo
    ? MAX_VIDEO_BYTES
    : isAnimatedImage
      ? MAX_ANIMATED_IMAGE_BYTES
      : MAX_STATIC_IMAGE_BYTES;
  if (file.size > maxBytes) {
    const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new Error(`文件过大，当前格式头像请控制在 ${limitMb} MB 以内`);
  }

  const dataBase64 = await readFileAsDataUrl(file);
  const posterBase64 = isVideo ? await captureVideoPosterDataUrl(file) : undefined;
  return {
    dataBase64,
    ...(posterBase64 ? { posterBase64 } : {}),
  };
}
