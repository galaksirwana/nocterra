const ALLOWED_ORIGINS = new Set([
  "https://nocterra.pages.dev",
  // Retain the previous production domain during the migration window.
  "https://nocterra-digital.pages.dev"
]);

// Staging deployments use the isolated wrangler.staging.jsonc configuration.
// Rate-limit fallback is isolate-local; the Cloudflare binding is preferred.
const complaintRateBuckets = new Map();
async function allowComplaintSubmission(request, env) {
  const key = `complaint:${request.headers.get("CF-Connecting-IP") || "unknown"}`;
  if (env.NOCTERRA_RATE_LIMITER && typeof env.NOCTERRA_RATE_LIMITER.limit === "function") {
    const result = await env.NOCTERRA_RATE_LIMITER.limit({ key });
    return result?.success === true;
  }
  const now = Date.now();
  const current = complaintRateBuckets.get(key);
  if (!current || now - current.startedAt >= 10 * 60 * 1000) {
    if (complaintRateBuckets.size > 5000) {
      for (const [bucketKey, bucket] of complaintRateBuckets) {
        if (now - bucket.startedAt >= 10 * 60 * 1000) complaintRateBuckets.delete(bucketKey);
      }
    }
    complaintRateBuckets.set(key, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= 5;
}

const ALLOWED_EMBLEMS = new Set([
  "quill", "lantern", "crescent", "tome",
  "teacup", "compass", "seal", "hourglass", "star", "rose", "butterfly", "fox",
  "cat", "raven", "owl", "mushroom", "crystal", "crown", "key", "flower",
  "planet", "sparkle", "ghost", "wolf"
]);

const MEDIA_BUCKET = "nocterra-media";
const MAX_NOVEL_REQUEST_BYTES = 3 * 1024 * 1024;
const MAX_COVER_BYTES = 2 * 1024 * 1024;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}

function corsHeaders(request, env = {}) {
  const origin = request.headers.get("Origin");
  const allowedOrigins = new Set(ALLOWED_ORIGINS);
  const configuredOrigins = typeof env.CORS_ALLOWED_ORIGINS === "string"
    ? env.CORS_ALLOWED_ORIGINS.split(",").map(value => value.trim()).filter(Boolean)
    : [];
  for (const candidate of configuredOrigins) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "https:" && parsed.origin === candidate) allowedOrigins.add(candidate);
    } catch {
      // Ignore malformed staging origin configuration.
    }
  }
  const allowed = !origin || allowedOrigins.has(origin);
  return {
    "Access-Control-Allow-Origin": origin && allowed ? origin : "null",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function validPenName(value) {
  if (typeof value !== "string") return false;
  const normalized = value.trim().replace(/\s+/gu, " ");
  return normalized.length >= 3 &&
    normalized.length <= 24 &&
    /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u.test(normalized);
}

function parseChapterNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 1;
}

// Sanitasi HTML dasar di sisi server untuk mencegah XSS pada naskah & sinopsis
function sanitizeStoryHtml(html) {
  if (typeof html !== "string") return "";
  return html
    .replace(/<\s*(script|iframe|object|embed|form|input|button|style|link|meta|base)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|iframe|object|embed|form|input|button|style|link|meta|base)\b[^>]*\/?>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s+(href|src|action|formaction)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*\2/gi, "");
}

function sanitizeParagraphFormat(format) {
  const source = format && typeof format === "object" ? format : {};
  const clean = {};
  if (["left", "center", "right", "justify"].includes(source.align)) clean.align = source.align;
  const lineHeight = Number(source.lineHeight);
  if ([1.4, 1.5, 1.6, 1.8, 2].includes(lineHeight)) clean.lineHeight = lineHeight;
  const fontSize = Number(source.fontSize);
  if ([13, 14, 15, 16, 18, 20].includes(fontSize)) clean.fontSize = fontSize;
  const indent = Number(source.indent);
  if ([0, 24, 40].includes(indent)) clean.indent = indent;
  const spacingAfter = Number(source.spacingAfter);
  if ([12, 24, 36].includes(spacingAfter)) clean.spacingAfter = spacingAfter;
  return clean;
}

function sanitizeParagraphs(paragraphs) {
  if (!Array.isArray(paragraphs)) return [];
  return paragraphs.map((p, idx) => {
    const format = sanitizeParagraphFormat(p?.format);
    return {
      id: String(p?.id || `p_${Date.now()}_${idx}`).slice(0, 120),
      html: sanitizeStoryHtml(String(p?.html || "")),
      ...(Object.keys(format).length ? { format } : {})
    };
  });
}

async function supabaseRequest(env, path, options = {}) {
  const base = env.SUPABASE_URL.replace(/\/+$/, "");
  return fetch(`${base}${path}`, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      ...(options.headers || {})
    }
  });
}

async function authenticate(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return null;

  const token = authorization.slice(7).trim();
  if (!token) return null;

  const base = env.SUPABASE_URL.replace(/\/+$/, "");
  const response = await fetch(`${base}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) return null;
  const user = await response.json();
  return user && user.id ? { ...user, accessToken: token } : null;
}

async function findMember(env, userId) {
  const response = await supabaseRequest(
    env,
    `/rest/v1/members?auth_user_id=eq.${encodeURIComponent(userId)}&select=id,pen_name,emblem,bookmarks,read_chapter_ids,read_count,reading_seconds,xp,xp_total,pen_name_changed_at&limit=1`
  );
  if (!response.ok) throw new Error(`member_lookup_${response.status}`);
  const rows = await response.json();
  return rows[0] || null;
}

async function isAdmin(env, userId) {
  const response = await supabaseRequest(
    env,
    `/rest/v1/admin_users?user_id=eq.${encodeURIComponent(userId)}&select=user_id&limit=1`
  );
  if (!response.ok) throw new Error(`admin_lookup_${response.status}`);
  const rows = await response.json();
  return rows.length > 0;
}

function mapNovel(row) {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    status: row.status || "",
    categories: Array.isArray(row.categories) ? row.categories : [],
    schedule: row.schedule || "",
    progressPercent: Number(row.progress_percent || 0),
    progressNote: row.progress_note || "",
    customCover: row.custom_cover || "",
    isDraft: row.is_draft === true,
    synopsis: row.synopsis || "",
    announcements: Array.isArray(row.announcements) ? row.announcements : []
  };
}

function mapChapter(row, includeContent = false) {
  const chapter = {
    id: row.id,
    novelId: row.novel_id,
    number: Number(row.number || 1),
    title: row.title,
    category: row.category || "None",
    publishDate: row.publish_date || "",
    // Waktu rilisan mengikuti timestamp saat bab benar-benar dipublikasikan.
    publishedAt: !row.is_draft && row.published_at ? new Date(row.published_at).getTime() : null,
    isDraft: row.is_draft === true,
    appreciations: Number(row.appreciations || 0),
    contentLoaded: includeContent
  };
  if (includeContent) {
    chapter.translatorNote = row.translator_note || "";
    chapter.paragraphs = Array.isArray(row.paragraphs) ? row.paragraphs : [];
  }
  return chapter;
}

async function readJsonWithLimit(request, maxBytes = MAX_NOVEL_REQUEST_BYTES) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > maxBytes) {
    return { error: "Ukuran data terlalu besar. Maksimal 3 MB per permintaan." };
  }

  if (!request.body) return { body: {} };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { error: "Ukuran data terlalu besar. Maksimal 3 MB per permintaan." };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return { body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: "Format JSON tidak valid." };
  }
}

function decodeAndValidateImage(value) {
  if (typeof value !== "string") return { error: "Format gambar tidak valid." };

  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]*={0,2})$/);
  if (!match) return { error: "Gambar harus berupa JPEG, PNG, atau WebP yang valid." };

  const base64 = match[2];
  if (!base64 || base64.length % 4 !== 0 || base64.length > Math.ceil(MAX_COVER_BYTES / 3) * 4) {
    return { error: "Ukuran gambar maksimal 2 MB." };
  }

  let binary;
  try {
    binary = atob(base64);
  } catch {
    return { error: "Data gambar tidak valid." };
  }

  if (binary.length === 0 || binary.length > MAX_COVER_BYTES) {
    return { error: "Ukuran gambar maksimal 2 MB." };
  }

  const byte = index => binary.charCodeAt(index);
  const mime = match[1];
  const isJpeg = mime === "jpeg" && binary.length >= 3 && byte(0) === 0xff && byte(1) === 0xd8 && byte(2) === 0xff;
  const isPng = mime === "png" && binary.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, idx) => byte(idx) === v);
  const isWebp = mime === "webp" && binary.length >= 12 &&
    String.fromCharCode(byte(0), byte(1), byte(2), byte(3)) === "RIFF" &&
    String.fromCharCode(byte(8), byte(9), byte(10), byte(11)) === "WEBP";

  if (!isJpeg && !isPng && !isWebp) {
    return { error: "Isi file tidak cocok dengan format gambar yang dipilih." };
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const extMap = { jpeg: "jpg", png: "png", webp: "webp" };
  return {
    bytes,
    contentType: `image/${mime}`,
    ext: extMap[mime]
  };
}

function validateCustomCover(value, env) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return "Format sampul tidak valid.";

  // Izinkan URL publik dari Supabase Storage milik proyek ini
  const base = env.SUPABASE_URL.replace(/\/+$/, "");
  if (value.startsWith(`${base}/storage/v1/object/public/${MEDIA_BUCKET}/`)) {
    return null;
  }

  // Tetap dukung Base64 untuk kompatibilitas mundur
  const decoded = decodeAndValidateImage(value);
  return decoded.error || null;
}

async function uploadToSupabaseStorage(env, folder, bytes, contentType, ext) {
  const safeFolder = folder === "chapters" ? "chapters" : "covers";
  const objectPath = `${safeFolder}/${Date.now()}_${crypto.randomUUID()}.${ext}`;
  const base = env.SUPABASE_URL.replace(/\/+$/, "");

  const uploadRes = await fetch(`${base}/storage/v1/object/${MEDIA_BUCKET}/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": contentType,
      "x-upsert": "true"
    },
    body: bytes
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`storage_upload_${uploadRes.status}: ${errText.slice(0, 250)}`);
  }

  return `${base}/storage/v1/object/public/${MEDIA_BUCKET}/${objectPath}`;
}

function novelToRow(body) {
  return {
    id: String(body.id || "").trim(),
    title: String(body.title || "").trim(),
    author: String(body.author || "Anonim").trim(),
    status: String(body.status || ""),
    categories: Array.isArray(body.categories) ? body.categories : [],
    schedule: String(body.schedule || ""),
    progress_percent: Math.max(0, Math.min(100, Number(body.progressPercent || 0))),
    progress_note: String(body.progressNote || ""),
    custom_cover: typeof body.customCover === "string" ? body.customCover : null,
    is_draft: body.isDraft === true,
    synopsis: sanitizeStoryHtml(String(body.synopsis || "")),
    announcements: Array.isArray(body.announcements) ? body.announcements : []
  };
}

function formatPublishDateJakarta(timestamp) {
  return new Date(timestamp).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

function chapterToRow(body) {
  const publishedAt = body.isDraft === true ? null : new Date().toISOString();
  return {
    id: String(body.id || "").trim(),
    novel_id: String(body.novelId || "").trim(),
    number: parseChapterNumber(body.number),
    title: String(body.title || "").trim(),
    category: String(body.category || "None"),
    publish_date: publishedAt ? formatPublishDateJakarta(publishedAt) : "Draf",
    published_at: publishedAt,
    is_draft: body.isDraft === true,
    appreciations: Math.max(0, Number(body.appreciations || 0)),
    translator_note: String(body.translatorNote || ""),
    paragraphs: sanitizeParagraphs(body.paragraphs)
  };
}

function novelPatchToRow(body) {
  const row = {};
  if (Object.hasOwn(body, "title")) row.title = String(body.title || "").trim();
  if (Object.hasOwn(body, "author")) row.author = String(body.author || "Anonim").trim();
  if (Object.hasOwn(body, "status")) row.status = String(body.status || "");
  if (Object.hasOwn(body, "categories")) row.categories = Array.isArray(body.categories) ? body.categories : [];
  if (Object.hasOwn(body, "schedule")) row.schedule = String(body.schedule || "");
  if (Object.hasOwn(body, "progressPercent")) row.progress_percent = Math.max(0, Math.min(100, Number(body.progressPercent || 0)));
  if (Object.hasOwn(body, "progressNote")) row.progress_note = String(body.progressNote || "");
  if (Object.hasOwn(body, "customCover")) row.custom_cover = typeof body.customCover === "string" ? body.customCover : null;
  if (Object.hasOwn(body, "isDraft")) row.is_draft = body.isDraft === true;
  if (Object.hasOwn(body, "synopsis")) row.synopsis = sanitizeStoryHtml(String(body.synopsis || ""));
  if (Object.hasOwn(body, "announcements")) row.announcements = Array.isArray(body.announcements) ? body.announcements : [];
  return row;
}

function chapterPatchToRow(body) {
  const row = {};
  if (Object.hasOwn(body, "novelId")) row.novel_id = String(body.novelId || "").trim();
  if (Object.hasOwn(body, "number")) row.number = parseChapterNumber(body.number);
  if (Object.hasOwn(body, "title")) row.title = String(body.title || "").trim();
  if (Object.hasOwn(body, "category")) row.category = String(body.category || "None");
  if (Object.hasOwn(body, "publishDate")) row.publish_date = String(body.publishDate || "");
  // published_at is server-owned and intentionally ignored from browser PATCH payloads.
  if (Object.hasOwn(body, "isDraft")) row.is_draft = body.isDraft === true;
  if (Object.hasOwn(body, "appreciations")) row.appreciations = Math.max(0, Number(body.appreciations || 0));
  if (Object.hasOwn(body, "translatorNote")) row.translator_note = String(body.translatorNote || "");
  if (Object.hasOwn(body, "paragraphs")) row.paragraphs = sanitizeParagraphs(body.paragraphs);
  return row;
}

async function requireAdmin(request, env) {
  const user = await authenticate(request, env);
  if (!user) return { error: json({ error: "Unauthorized" }, 401) };
  if (!(await isAdmin(env, user.id))) return { error: json({ error: "Forbidden" }, 403) };
  return { user };
}

async function requireMember(request, env) {
  const user = await authenticate(request, env);
  if (!user) {
    return { error: json({ error: "Login member diperlukan." }, 401) };
  }
  const member = await findMember(env, user.id);
  if (!member) {
    return { error: json({ error: "Daftarkan nama pena terlebih dahulu." }, 403) };
  }
  return { user, member };
}

function tierFromReadCount(count) {
  const n = Math.max(0, Number(count || 0));
  if (n >= 800) return 5; // Eternal Monarch
  if (n >= 400) return 4; // Sovereign of Dusk
  if (n >= 175) return 3; // Crimson Oathkeeper
  if (n >= 75) return 2;  // Gilded Seeker
  if (n >= 25) return 1;  // Hollow Seeker
  return 0;               // Ashen Wanderer
}

function mapReaderComment(row, currentUserId = null) {
  const rootLikes = Array.isArray(row.likes) ? row.likes : [];
  return {
    id: row.id,
    novelId: row.novel_id,
    chapterId: row.chapter_id,
    paragraphId: row.paragraph_id || null,
    authorName: row.author_name || "Pembaca_Anonim",
    authorEmblem: row.author_emblem || "quill",
    authorTier: Number(row.author_tier || 0),
    text: row.text || "",
    isSpoiler: row.is_spoiler === true,
    isPinned: row.is_pinned === true,
    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
    timestamp: row.timestamp_label || "",
    isMine: !!currentUserId && row.author_user_id === currentUserId,
    likesCount: rootLikes.length,
    isLiked: !!currentUserId && rootLikes.includes(currentUserId),
    replies: (Array.isArray(row.replies) ? row.replies : []).map(reply => {
      const replyLikes = Array.isArray(reply.likes) ? reply.likes : [];
      const ownerId = reply.authorUserId || reply.author_user_id || null;
      return {
        id: reply.id,
        authorName: reply.authorName || "Pembaca_Anonim",
        authorEmblem: reply.authorEmblem || "quill",
        authorTier: Number(reply.authorTier || 0),
        authorUserId: ownerId,
        text: reply.text || "",
        isMine: !!currentUserId && ownerId === currentUserId,
        isSpoiler: reply.isSpoiler === true || reply.is_spoiler === true,
        likesCount: replyLikes.length,
        isLiked: !!currentUserId && replyLikes.includes(currentUserId),
        createdAt: Number(reply.createdAt || (reply.created_at ? new Date(reply.created_at).getTime() : 0)) || Date.now(),
        timestamp: reply.timestamp || reply.timestamp_label || ""
      };
    })
  };
}

function mapReaderNotification(row) {
  return {
    id: row.id,
    type: row.type || "release",
    title: row.title || "Rilis Baru",
    body: row.body || "",
    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
    time: row.timestamp_label || "",
    unread: true,
    novelId: row.novel_id || null,
    chapterId: row.chapter_id || null,
    paragraphId: row.paragraph_id || null
  };
}

async function readRows(env, table, query) {
  const response = await supabaseRequest(env, `/rest/v1/${table}?${query}`);
  const raw = await response.text();
  if (!response.ok) throw new Error(`${table}_${response.status}: ${raw.slice(0, 300)}`);
  return raw ? JSON.parse(raw) : [];
}

async function readRowsPaged(env, table, query, pageSize = 1000, maxPages = 200) {
  const allRows = [];
  for (let page = 0; page < maxPages; page++) {
    const offset = page * pageSize;
    const pageQuery = `${query}${query ? "&" : ""}limit=${pageSize}`;
    const response = await supabaseRequest(env, `/rest/v1/${table}?${pageQuery}`, {
      headers: { Range: `${offset}-${offset + pageSize - 1}` }
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`${table}_page_${page + 1}_${response.status}: ${raw.slice(0, 300)}`);
    const rows = raw ? JSON.parse(raw) : [];
    allRows.push(...rows);
    if (rows.length < pageSize) return allRows;
  }
  throw new Error(`${table} melebihi batas pagination aman (${maxPages * pageSize} baris).`);
}

async function writeRow(env, table, method, row, id) {
  const query = id ? `?id=eq.${encodeURIComponent(id)}` : "";
  const response = await supabaseRequest(env, `/rest/v1/${table}${query}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify(row)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`${table}_${response.status}: ${raw.slice(0, 400)}`);
  return raw ? JSON.parse(raw) : [];
}

async function createPublicNotification(env, { type, title, body, novelId = null, chapterId = null }) {
  const row = {
    id: "rn_" + crypto.randomUUID(),
    type,
    title: String(title || "Pembaruan NOCTERRA").slice(0, 120),
    body: String(body || "").slice(0, 1000),
    novel_id: novelId,
    chapter_id: chapterId,
    recipient_user_id: null,
    created_at: new Date().toISOString(),
    timestamp_label: "Baru saja"
  };
  try {
    await writeRow(env, "reader_notifications", "POST", row);
  } catch (error) {
    // Keep publishing resilient, but expose the reason in Worker logs for diagnosis.
    console.warn("NOCTERRA notification insert failed:", type, String(error?.message || error));
  }
}

function withCors(response, headers) {
  const merged = new Headers(response.headers);
  for (const [k, v] of Object.entries(headers)) {
    merged.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged
  });
}

const GUEST_COOKIE_NAME = "nocterra_guest";
const GUEST_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function readCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return "";
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function guestSignature(id, secret) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(id));
  return bytesToBase64Url(new Uint8Array(signature));
}

async function getOrCreateGuestIdentity(request, env) {
  const secret = env.NOCTERRA_GUEST_SIGNING_SECRET;
  if (!secret || String(secret).length < 32) {
    throw new Error("NOCTERRA_GUEST_SIGNING_SECRET harus diatur dengan minimal 32 karakter.");
  }

  const existing = readCookie(request, GUEST_COOKIE_NAME);
  if (existing) {
    const [id, signature, extra] = existing.split(".");
    if (id && signature && !extra && /^[a-f0-9-]{36}$/i.test(id)) {
      const expected = await guestSignature(id, secret);
      if (signature === expected) return { id, cookie: null };
    }
  }

  const id = crypto.randomUUID();
  const signature = await guestSignature(id, secret);
  const cookie = `${GUEST_COOKIE_NAME}=${encodeURIComponent(`${id}.${signature}`)}; Path=/; Max-Age=${GUEST_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=None; Partitioned`;
  return { id, cookie };
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.headers.get("Origin") && headers["Access-Control-Allow-Origin"] === "null") {
      return json({ error: "Origin not allowed" }, 403, headers);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return json({ error: "Server configuration missing" }, 500, headers);
    }

    const path = url.pathname.replace(/\/+$/, "") || "/";

    // ==========================================
    // UPLOAD MEDIA KE SUPABASE STORAGE (ADMIN)
    // ==========================================
    if (path === "/admin/upload-media" && request.method === "POST") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);

      try {
        const parsed = await readJsonWithLimit(request, MAX_NOVEL_REQUEST_BYTES);
        if (parsed.error) return json({ error: parsed.error }, 413, headers);
        const body = parsed.body && typeof parsed.body === "object" ? parsed.body : {};
        const decoded = decodeAndValidateImage(body.dataUrl);
        if (decoded.error) return json({ error: decoded.error }, 400, headers);

        const publicUrl = await uploadToSupabaseStorage(
          env,
          body.folder,
          decoded.bytes,
          decoded.contentType,
          decoded.ext
        );
        return json({ url: publicUrl }, 201, headers);
      } catch (error) {
        return json({ error: "Gagal mengunggah gambar.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/site-settings" && request.method === "GET") {
      try {
        const rows = await readRows(env, "site_settings", "id=eq.true&select=tagline,site_notice,updated_at&limit=1");
        const row = rows[0] || {};
        return json({
          settings: {
            tagline: row.tagline || "Where Forgotten Words Find Eternity.",
            siteNotice: row.site_notice || "Setiap karya memiliki hak untuk dikenang. Nocterra menjaga asal-usulnya, memahami maknanya, dan membuka jalan agar dapat diwariskan.",
            updatedAt: row.updated_at || null
          }
        }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat pengaturan situs." }, 502, headers);
      }
    }

    if (path === "/admin/site-settings" && request.method === "PATCH") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const parsed = await readJsonWithLimit(request, 12 * 1024);
        if (parsed.error) return json({ error: parsed.error }, 413, headers);
        const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
        const tagline = typeof body.tagline === "string" ? body.tagline.trim() : "";
        const siteNotice = typeof body.siteNotice === "string" ? body.siteNotice.trim() : "";
        if (!tagline || tagline.length > 180) return json({ error: "Tagline wajib diisi dan maksimal 180 karakter." }, 400, headers);
        if (!siteNotice || siteNotice.length > 5000) return json({ error: "Pengumuman wajib diisi dan maksimal 5.000 karakter." }, 400, headers);
        const rows = await writeRow(env, "site_settings", "PATCH", {
          tagline,
          site_notice: siteNotice,
          updated_at: new Date().toISOString()
        }, "true");
        if (!rows.length) return json({ error: "Pengaturan situs belum tersedia." }, 404, headers);
        return json({ success: true, settings: { tagline: rows[0].tagline, siteNotice: rows[0].site_notice, updatedAt: rows[0].updated_at } }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan pengaturan situs.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/complaints" && request.method === "POST") {
      try {
        const parsed = await readJsonWithLimit(request, 16 * 1024);
        if (parsed.error) return json({ error: parsed.error }, 413, headers);
        const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
        const name = typeof body.name === "string" ? body.name.trim() : "Pembaca NOCTERRA";
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const subject = typeof body.subject === "string" ? body.subject.trim() : "";
        const message = typeof body.message === "string" ? body.message.trim() : "";
        if (!subject || subject.length > 160) {
          return json({ error: "Subjek wajib diisi dan maksimal 160 karakter." }, 400, headers);
        }
        if (!message || message.length > 5000) {
          return json({ error: "Pesan wajib diisi dan maksimal 5.000 karakter." }, 400, headers);
        }
        if (name.length > 80) {
          return json({ error: "Nama maksimal 80 karakter." }, 400, headers);
        }
        if (email.length > 254 || (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))) {
          return json({ error: "Alamat email tidak valid." }, 400, headers);
        }
        if (!(await allowComplaintSubmission(request, env))) {
          return json({ error: "Terlalu banyak pengaduan. Coba lagi nanti." }, 429, headers);
        }
        const rows = await writeRow(env, "complaints", "POST", {
          name: name || "Pembaca NOCTERRA",
          email,
          subject,
          message
        });
        return json({ success: true, complaintId: rows[0]?.id ?? null }, 201, headers);
      } catch (error) {
        return json({ error: "Pengaduan gagal disimpan." }, 502, headers);
      }
    }

    if (path === "/admin/complaints" && request.method === "GET") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const rows = await readRows(env, "complaints", "select=id,name,email,subject,message,created_at&order=created_at.desc&limit=200");
        const complaints = rows.map(row => ({
          id: row.id,
          sender: row.name || "Pembaca NOCTERRA",
          email: row.email || "",
          subject: row.subject || "",
          message: row.message || "",
          createdAt: row.created_at ? new Date(row.created_at).getTime() : null,
          time: row.created_at ? new Date(row.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : ""
        }));
        return json({ complaints }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat pengaduan." }, 502, headers);
      }
    }

    if (path.startsWith("/admin/complaints/") && request.method === "DELETE") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const id = decodeURIComponent(path.slice("/admin/complaints/".length));
      if (!/^\d+$/.test(id)) return json({ error: "ID pengaduan tidak valid." }, 400, headers);
      try {
        const response = await supabaseRequest(env, `/rest/v1/complaints?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!response.ok) throw new Error(`complaint_delete_${response.status}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menghapus pengaduan." }, 502, headers);
      }
    }

    if (path === "/auth/me" && request.method === "GET") {
      try {
        const user = await authenticate(request, env);
        if (!user) return json({ error: "Unauthorized" }, 401, headers);

        const [member, admin] = await Promise.all([
          findMember(env, user.id),
          isAdmin(env, user.id)
        ]);

        return json({
          authenticated: true,
          user: { id: user.id, email: user.email },
          member,
          isAdmin: admin
        }, 200, headers);
      } catch (error) {
        return json({ error: "Account verification failed", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/profile" && request.method === "POST") {
      try {
        const user = await authenticate(request, env);
        if (!user) return json({ error: "Unauthorized" }, 401, headers);

        if (await isAdmin(env, user.id)) {
          return json({ error: "Akun administrator tidak dapat didaftarkan sebagai anggota." }, 403, headers);
        }

        const body = await request.json().catch(() => null);
        const penName = typeof body?.pen_name === "string"
          ? body.pen_name.trim().replace(/\s+/gu, " ")
          : "";
        const emblem = typeof body?.emblem === "string" ? body.emblem.trim() : "quill";

        if (!validPenName(penName)) {
          return json({ error: "Nama pena harus 3–24 karakter dan hanya boleh berisi huruf, angka, serta spasi." }, 400, headers);
        }

        if (!ALLOWED_EMBLEMS.has(emblem)) {
          return json({ error: "Lambang profil tidak valid." }, 400, headers);
        }

        const existing = await findMember(env, user.id);
        if (existing) return json({ error: "Profil anggota sudah terdaftar", member: existing }, 409, headers);

        const duplicateResponse = await supabaseRequest(
          env,
          `/rest/v1/members?pen_name=ilike.${encodeURIComponent(penName)}&select=id&limit=1`
        );
        if (!duplicateResponse.ok) {
          return json({ error: "Gagal memeriksa nama pena", httpStatus: duplicateResponse.status }, 502, headers);
        }
        if ((await duplicateResponse.json()).length > 0) {
          return json({ error: "Nama pena sudah digunakan" }, 409, headers);
        }

        const insertResponse = await supabaseRequest(env, "/rest/v1/members", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: "return=representation"
          },
          body: JSON.stringify({
            id: crypto.randomUUID(),
            auth_user_id: user.id,
            pen_name: penName,
            emblem,
            bookmarks: [],
            read_chapter_ids: [],
            read_count: 0
          })
        });

        const resultText = await insertResponse.text();
        if (!insertResponse.ok) {
          let databaseError = null;
          try { databaseError = JSON.parse(resultText); } catch {}
          if (insertResponse.status === 409 || databaseError?.code === "23505") {
            return json({ error: "Nama pena sudah digunakan." }, 409, headers);
          }
          return json({ error: "Gagal membuat profil anggota", httpStatus: insertResponse.status, detail: resultText.slice(0, 400) }, 502, headers);
        }

        const rows = resultText ? JSON.parse(resultText) : [];
        return json({ success: true, member: rows[0] || null }, 201, headers);
      } catch (error) {
        return json({ error: "Profile creation failed", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/profile" && request.method === "PATCH") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return auth.error;
        const body = await request.json().catch(() => null);
        const penName = typeof body?.pen_name === "string" ? body.pen_name.trim().replace(/\s+/gu, " ") : auth.member.pen_name;
        const emblem = typeof body?.emblem === "string" ? body.emblem.trim() : (auth.member.emblem || "quill");
        if (!validPenName(penName)) return json({ error: "Nama pena harus 3–24 karakter dan hanya boleh berisi huruf, angka, serta spasi." }, 400, headers);
        if (!ALLOWED_EMBLEMS.has(emblem)) return json({ error: "Lambang profil tidak valid." }, 400, headers);

        const nameChanged = penName.toLocaleLowerCase() !== String(auth.member.pen_name || "").toLocaleLowerCase();
        if (nameChanged) {
          const lastChanged = auth.member.pen_name_changed_at ? Date.parse(auth.member.pen_name_changed_at) : 0;
          const nextAllowed = lastChanged + 30 * 24 * 60 * 60 * 1000;
          if (lastChanged && Date.now() < nextAllowed) {
            return json({ error: `Nama pena hanya dapat diganti sekali setiap 30 hari. Kamu dapat menggantinya lagi pada ${new Date(nextAllowed).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "long", timeStyle: "short" })}.`, next_change_at: new Date(nextAllowed).toISOString() }, 429, headers);
          }
          const duplicateResponse = await supabaseRequest(env, `/rest/v1/members?pen_name=ilike.${encodeURIComponent(penName)}&id=neq.${encodeURIComponent(auth.member.id)}&select=id&limit=1`);
          if (!duplicateResponse.ok) return json({ error: "Gagal memeriksa nama pena", httpStatus: duplicateResponse.status }, 502, headers);
          if ((await duplicateResponse.json()).length) return json({ error: "Nama pena sudah digunakan." }, 409, headers);
        }

        const update = { emblem };
        if (nameChanged) {
          update.pen_name = penName;
          update.pen_name_changed_at = new Date().toISOString();
        }
        const saved = await supabaseRequest(env, `/rest/v1/members?id=eq.${encodeURIComponent(auth.member.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify(update)
        });
        const savedText = await saved.text();
        if (!saved.ok) return json({ error: "Gagal menyimpan perubahan profil", httpStatus: saved.status, detail: savedText.slice(0, 300) }, 502, headers);
        const rows = savedText ? JSON.parse(savedText) : [];
        return json({ success: true, member: rows[0] || null }, 200, headers);
      } catch (error) {
        return json({ error: "Profile update failed", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/public-profile" && request.method === "GET") {
      try {
        const penName = (url.searchParams.get("pen_name") || "").trim().replace(/\s+/gu, " ");
        if (!penName || penName.length > 24) return json({ error: "Nama member tidak valid." }, 400, headers);
        const matches = await readRows(env, "members", `select=id,auth_user_id,pen_name,emblem,read_count&pen_name=ilike.${encodeURIComponent(penName)}&limit=1`);
        const member = matches[0];
        if (!member) return json({ error: "Profil member tidak ditemukan." }, 404, headers);

        const count = Number.isFinite(Number(member.read_count))
          ? Number(member.read_count)
          : (Array.isArray(member.read_chapter_ids) ? member.read_chapter_ids.length : 0);

        const adminRows = await readRows(env, "admin_users", "select=user_id");
        const adminUserIds = adminRows.map(row => String(row.user_id || "")).filter(Boolean);
        const isRankedMember = !adminUserIds.includes(String(member.auth_user_id || "")) &&
          String(member.id) !== "5add7b26-5687-4bbc-8c23-c8d94151dc4e";
        let rank = null;
        if (isRankedMember) {
          const adminFilter = adminUserIds.length ? `&auth_user_id=not.in.(${adminUserIds.join(",")})` : "";
          const higherRes = await supabaseRequest(
            env,
            `/rest/v1/members?select=id&read_count=gt.${count}&id=neq.5add7b26-5687-4bbc-8c23-c8d94151dc4e${adminFilter}`,
            { headers: { Prefer: "count=exact", Range: "0-0" } }
          );
          if (!higherRes.ok) throw new Error(`profile_rank_${higherRes.status}`);
          const contentRange = higherRes.headers.get("Content-Range") || "";
          rank = Number(contentRange.split("/")[1] || 0) + 1;
        }

        const now = new Date();
        const weekStart = new Date(now);
        const utcDay = weekStart.getUTCDay();
        weekStart.setUTCHours(0, 0, 0, 0);
        weekStart.setUTCDate(weekStart.getUTCDate() - ((utcDay + 6) % 7));
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const userFilter = `user_id=eq.${encodeURIComponent(member.auth_user_id)}`;
        const [weeklyRes, monthlyRes] = await Promise.all([
          supabaseRequest(env, `/rest/v1/member_read_chapters?select=id&${userFilter}&read_at=gte.${encodeURIComponent(weekStart.toISOString())}`, {
            headers: { Prefer: "count=exact", Range: "0-0" }
          }),
          supabaseRequest(env, `/rest/v1/member_read_chapters?select=id&${userFilter}&read_at=gte.${encodeURIComponent(monthStart.toISOString())}`, {
            headers: { Prefer: "count=exact", Range: "0-0" }
          })
        ]);
        if (!weeklyRes.ok || !monthlyRes.ok) throw new Error("profile_period_counts_failed");
        const weeklyReadCount = Number((weeklyRes.headers.get("Content-Range") || "").split("/")[1] || 0);
        const monthlyReadCount = Number((monthlyRes.headers.get("Content-Range") || "").split("/")[1] || 0);

        return json({
          profile: {
            penName: member.pen_name,
            emblem: member.emblem || "quill",
            readCount: count,
            rank,
            weeklyReadCount,
            monthlyReadCount
          }
        }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat profil member.", detail: String(error.message || "") }, 502, headers);
      }
    }

    // ==========================================
    // LEADERBOARD PUBLIK (DIURUTKAN DI DATABASE)
    // ==========================================
    if (path === "/leaderboard" && request.method === "GET") {
      try {
        const now = new Date();
        const weekStart = new Date(now);
        const utcDay = weekStart.getUTCDay();
        weekStart.setUTCHours(0, 0, 0, 0);
        weekStart.setUTCDate(weekStart.getUTCDate() - ((utcDay + 6) % 7));
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const [rows, adminRows, readEvents, chapterRows, novelRows] = await Promise.all([
          readRowsPaged(
            env,
            "members",
            "select=id,auth_user_id,pen_name,emblem,read_count&order=read_count.desc,pen_name.asc,id.asc"
          ),
          readRows(env, "admin_users", "select=user_id"),
          readRowsPaged(
            env,
            "member_read_chapters",
            `select=id,user_id,chapter_id,read_at&read_at=gte.${encodeURIComponent(monthStart.toISOString())}&order=read_at.desc,id.asc`
          ),
          readRowsPaged(env, "chapters", "select=id,novel_id&is_draft=eq.false&order=id.asc"),
          readRowsPaged(env, "novels", "select=id&is_draft=eq.false&order=id.asc")
        ]);
        // admin_users menyimpan auth.users.id; cocokkan dengan members.auth_user_id.
        const adminUserIds = new Set(adminRows.map(row => String(row.user_id || "")).filter(Boolean));
        // Pengecualian permanen akun member pemilik NOCTERRA dari ranking pembaca.
        // Tetap dikecualikan meskipun akun tersebut memperoleh XP atau hak admin berubah.
        const rankingExcludedMemberIds = new Set([
          "5add7b26-5687-4bbc-8c23-c8d94151dc4e"
        ]);
        const readerRows = rows.filter(row =>
          !adminUserIds.has(String(row.auth_user_id || "")) &&
          !rankingExcludedMemberIds.has(String(row.id))
        );
        const weeklyCounts = new Map();
        const monthlyCounts = new Map();
        const weekStartMs = weekStart.getTime();
        const monthStartMs = monthStart.getTime();
        for (const event of readEvents) {
          const userId = String(event.user_id || "");
          const readAt = event.read_at ? new Date(event.read_at).getTime() : 0;
          if (!userId || !readAt || readAt < monthStartMs) continue;
          monthlyCounts.set(userId, (monthlyCounts.get(userId) || 0) + 1);
          if (readAt >= weekStartMs) weeklyCounts.set(userId, (weeklyCounts.get(userId) || 0) + 1);
        }
        const entries = readerRows.map(r => ({
          id: r.id,
          penName: r.pen_name,
          emblem: r.emblem || "quill",
          readCount: Math.max(0, Number(r.read_count || 0)),
          weeklyReadCount: weeklyCounts.get(String(r.auth_user_id || "")) || 0,
          monthlyReadCount: monthlyCounts.get(String(r.auth_user_id || "")) || 0
        }));

        const chapterToNovel = new Map(chapterRows.map(row => [String(row.id), String(row.novel_id || "")]));
        const publishedNovelIds = new Set(novelRows.map(row => String(row.id)));
        const excludedReaderUserIds = new Set([
          ...adminUserIds,
          ...rows
            .filter(row => rankingExcludedMemberIds.has(String(row.id)))
            .map(row => String(row.auth_user_id || ""))
        ]);
        const relicCounts = new Map();
        for (const event of readEvents) {
          const novelId = chapterToNovel.get(String(event.chapter_id || ""));
          const userId = String(event.user_id || "");
          const readAt = event.read_at ? new Date(event.read_at).getTime() : 0;
          if (!novelId || !publishedNovelIds.has(novelId) || excludedReaderUserIds.has(userId) || !readAt || readAt < monthStartMs) continue;
          const count = relicCounts.get(novelId) || { novelId, weeklyReadCount: 0, monthlyReadCount: 0 };
          count.monthlyReadCount += 1;
          if (readAt >= weekStartMs) count.weeklyReadCount += 1;
          relicCounts.set(novelId, count);
        }
        const relics = [...relicCounts.values()];

        return json({ leaderboard: entries, relics }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat peringkat", detail: String(error.message || "") }, 502, headers);
      }
    }

    // ==========================================
    // CHAPTER ACCESS
    // ==========================================
    // ==========================================
    // PROTECTED CHAPTER CONTENT
    // ==========================================
    const chapterContentMatch = path.match(/^\/chapters\/([^/]+)\/content$/);
    if (chapterContentMatch && request.method === "GET") {
      let setCookie = null;
      try {
        const chapterId = decodeURIComponent(chapterContentMatch[1]);
        if (!chapterId || chapterId.length > 200) {
          return json({ error: "ID bab tidak valid." }, 400, headers);
        }

        let authorized = false;
        let adminAccess = false;
        const authUser = request.headers.get("Authorization") ? await authenticate(request, env) : null;
        if (authUser) {
          adminAccess = await isAdmin(env, authUser.id);
          if (adminAccess) {
            authorized = true;
          } else {
            const member = await findMember(env, authUser.id);
            authorized = !!member;
          }
        }

        const chapterRows = await readRows(
          env,
          "chapters",
          `id=eq.${encodeURIComponent(chapterId)}&select=id,novel_id,number,title,category,publish_date,published_at,is_draft,appreciations,translator_note,paragraphs&limit=1`
        );
        const chapterRow = chapterRows[0];
        if (!chapterRow || (chapterRow.is_draft === true && !adminAccess)) {
          return json({ error: "Bab tidak ditemukan atau belum diterbitkan." }, 404, headers);
        }

        let guestCount = null;
        if (!authorized) {
          const guest = await getOrCreateGuestIdentity(request, env);
          setCookie = guest.cookie;
          const guestHash = await sha256Hex(guest.id);
          const rpcResponse = await supabaseRequest(env, "/rest/v1/rpc/nocterra_check_guest_chapter", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ p_guest_hash: guestHash, p_chapter_id: chapterId })
          });
          const rpcText = await rpcResponse.text();
          if (!rpcResponse.ok) throw new Error(`guest_access_rpc_${rpcResponse.status}: ${rpcText.slice(0, 300)}`);
          const rpcData = JSON.parse(rpcText);
          const decision = Array.isArray(rpcData) ? rpcData[0] : rpcData;
          guestCount = Number(decision?.read_count || 0);
          if (decision?.allowed !== true) {
            const responseHeaders = { ...headers, "Cache-Control": "private, no-store" };
            if (setCookie) responseHeaders["Set-Cookie"] = setCookie;
            return json({
              error: "Batas 5 bab gratis telah tercapai. Masuk atau daftar sebagai Member untuk melanjutkan membaca.",
              reason: decision?.reason || "guest_limit_reached",
              readCount: guestCount,
              limit: 5
            }, 403, responseHeaders);
          }
        }

        const responseHeaders = { ...headers, "Cache-Control": "private, no-store" };
        if (setCookie) responseHeaders["Set-Cookie"] = setCookie;
        return json({
          chapter: mapChapter(chapterRow, true),
          access: authorized ? "member" : "guest",
          readCount: guestCount,
          limit: authorized ? null : 5
        }, 200, responseHeaders);
      } catch (error) {
        const responseHeaders = { ...headers, "Cache-Control": "no-store" };
        if (setCookie) responseHeaders["Set-Cookie"] = setCookie;
        return json({ error: "Gagal memverifikasi akses bab.", detail: String(error.message || "") }, 502, responseHeaders);
      }
    }

    // ==========================================
    // PUBLIC COMMUNITY READING TOTAL
    // ==========================================
    if (path === "/public/reading-stats" && request.method === "GET") {
      try {
        const [reads, chapters, novels] = await Promise.all([
          readRowsPaged(env, "member_read_chapters", "select=user_id,chapter_id"),
          readRowsPaged(env, "chapters", "select=id,novel_id,is_draft"),
          readRowsPaged(env, "novels", "select=id,is_draft")
        ]);
        const publishedNovelIds = new Set(
          novels.filter(row => row.is_draft !== true).map(row => String(row.id))
        );
        const publishedChapterToNovel = new Map(
          chapters
            .filter(row => row.is_draft !== true && publishedNovelIds.has(String(row.novel_id)))
            .map(row => [String(row.id), String(row.novel_id)])
        );
        // Count one novel-read per member and novel. The same title read by
        // different members contributes once for each member, not once globally.
        const memberNovelReads = new Set();
        for (const row of reads) {
          const novelId = publishedChapterToNovel.get(String(row.chapter_id));
          const userId = String(row.user_id || "");
          if (novelId && userId) memberNovelReads.add(userId + ":" + novelId);
        }
        return json(
          { novelsRead: memberNovelReads.size },
          200,
          { ...headers, "Cache-Control": "public, max-age=60, s-maxage=60" }
        );
      } catch (error) {
        return json({ error: "Gagal memuat statistik bacaan komunitas." }, 502, { ...headers, "Cache-Control": "no-store" });
      }
    }

    // ==========================================
    // LIBRARY (NOVELS & CHAPTERS)
    // ==========================================
    if (path === "/library" && request.method === "GET") {
      try {
        let admin = false;

        if (request.headers.get("Authorization")) {
          const auth = await requireAdmin(request, env);
          if (!auth.error) admin = true;
        }

        const novelFilter = admin ? "select=*" : "select=*&is_draft=eq.false";
        const novelRows = await readRows(
          env,
          "novels",
          `${novelFilter}&order=created_at.asc`
        );

        const visibleNovelIds = novelRows.map(n => n.id);
        let chapterRows = [];

        if (visibleNovelIds.length) {
          const ids = visibleNovelIds
            .map(id => `"${String(id).replace(/"/g, "")}"`)
            .join(",");

          const chapterFilter = admin ? "" : "&is_draft=eq.false";

          // The library only needs chapter metadata. Fetching paragraphs for hundreds
          // of chapters here needlessly inflates the Worker subrequest and CPU cost;
          // full chapter bodies are fetched on demand by /chapters/:id/content.
          chapterRows = await readRows(
            env,
            "chapters",
            `select=id,novel_id,number,title,category,publish_date,published_at,is_draft,appreciations&novel_id=in.(${encodeURIComponent(ids)})${chapterFilter}&order=number.asc`
          );
        }

        const upcomingRows = await readRows(env, "upcoming_realms", "select=id,title,description,image,status,created_at,updated_at&order=created_at.asc").catch(() => []);
        return json({
          novels: novelRows.map(mapNovel),
          // Library responses contain metadata only for every role. Chapter bodies
          // are loaded on demand through /chapters/:id/content, including for admins.
          chapters: chapterRows.map(row => mapChapter(row, false)),
          upcomingRealms: upcomingRows.map(row => ({ id: row.id, title: row.title, description: row.description || "", image: row.image || "", status: row.status || "Coming Soon", createdAt: row.created_at || null, updatedAt: row.updated_at || null }))
        }, 200, headers);
      } catch (error) {
        return json({
          error: "Gagal memuat pustaka",
          detail: String(error.message || "")
        }, 502, headers);
      }
    }

    if (path.startsWith("/admin/upcoming-realms")) {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        if (path === "/admin/upcoming-realms" && request.method === "POST") {
          const parsed = await readJsonWithLimit(request, 20000);
          if (parsed.error) return json({ error: parsed.error }, 413, headers);
          const body = parsed.body || {};
          const title = String(body.title || "").trim();
          if (!title) return json({ error: "Nama proyek wajib diisi." }, 400, headers);
          const status = ["Planned", "In Development", "Coming Soon"].includes(body.status) ? body.status : "Coming Soon";
          const image = String(body.image || "").trim();
          if (image && !/^https:\/\//i.test(image)) return json({ error: "URL gambar harus menggunakan HTTPS." }, 400, headers);
          const rows = await writeRow(env, "upcoming_realms", "POST", { id: crypto.randomUUID(), title: title.slice(0,100), description: String(body.description || "").slice(0,500), image: image.slice(0,2000), status });
          const row = rows[0];
          return json({ realm: { id: row.id, title: row.title, description: row.description || "", image: row.image || "", status: row.status } }, 201, headers);
        }
        const id = decodeURIComponent(path.slice("/admin/upcoming-realms/".length));
        if (id && request.method === "PATCH") {
          const parsed = await readJsonWithLimit(request, 20000);
          if (parsed.error) return json({ error: parsed.error }, 413, headers);
          const body = parsed.body || {}; const row = {};
          if (Object.hasOwn(body, "title")) row.title = String(body.title || "").trim().slice(0,100);
          if (Object.hasOwn(body, "description")) row.description = String(body.description || "").slice(0,500);
          if (Object.hasOwn(body, "image")) {
            const image = String(body.image || "").trim();
            if (image && !/^https:\/\//i.test(image)) return json({ error: "URL gambar harus menggunakan HTTPS." }, 400, headers);
            row.image = image.slice(0,2000);
          }
          if (Object.hasOwn(body, "status")) row.status = ["Planned", "In Development", "Coming Soon"].includes(body.status) ? body.status : "Coming Soon";
          if (!Object.keys(row).length) return json({ error: "Tidak ada perubahan." }, 400, headers);
          row.updated_at = new Date().toISOString();
          const rows = await writeRow(env, "upcoming_realms", "PATCH", row, id);
          if (!rows.length) return json({ error: "Proyek tidak ditemukan." }, 404, headers);
          const item = rows[0]; return json({ realm: { id: item.id, title: item.title, description: item.description || "", image: item.image || "", status: item.status } }, 200, headers);
        }
        if (id && request.method === "DELETE") {
          const response = await supabaseRequest(env, `/rest/v1/upcoming_realms?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
          if (!response.ok) throw new Error(`upcoming_realms_delete_${response.status}`);
          return json({ success: true }, 200, headers);
        }
        return json({ error: "Method not allowed" }, 405, headers);
      } catch (error) {
        return json({ error: "Pengelolaan Upcoming Realms gagal", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/admin/stats" && request.method === "GET") {
      try {
        const auth = await requireAdmin(request, env);
        if (auth.error) return withCors(auth.error, headers);

        const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400000).toISOString();

        const [members, novels, chapters, recentReads, comments] = await Promise.all([
          readRows(env, "members", "select=id,auth_user_id,pen_name&limit=10000"),
          readRows(env, "novels", "select=id,title,is_draft&limit=500"),
          readRows(env, "chapters", "select=id,novel_id,is_draft&limit=5000"),
          readRows(env, "member_read_chapters", `select=user_id,chapter_id,read_at&read_at=gte.${encodeURIComponent(sevenDaysAgoIso)}&order=read_at.desc&limit=5000`),
          readRows(env, "reader_comments", "select=id&limit=10000")
        ]);

        const now = Date.now();
        const dayMs = 86400000;
        const publishedNovels = novels.filter(row => row.is_draft !== true);
        const publishedChapters = chapters.filter(row => row.is_draft !== true);
        const memberByAuthId = new Map(members.map(row => [row.auth_user_id, row]));
        const novelById = new Map(novels.map(row => [String(row.id), row]));
        const chapterToNovel = new Map(chapters.map(row => [String(row.id), String(row.novel_id)]));

        const last7 = Array.from({ length: 7 }, (_, index) => {
          const date = new Date(now - (6 - index) * dayMs);
          date.setHours(0, 0, 0, 0);
          return { date, label: date.toLocaleDateString("id-ID", { day: "2-digit", month: "short" }), reads: 0, activeUsers: new Set() };
        });
        const dayMap = new Map(last7.map(day => [day.date.toISOString().slice(0, 10), day]));
        const topNovelReads = new Map();
        const active7 = new Set();
        const recentActivity = [];

        for (const row of recentReads) {
          const ts = row.read_at ? new Date(row.read_at).getTime() : 0;
          const dayKey = ts ? new Date(ts).toISOString().slice(0, 10) : "";
          const day = dayMap.get(dayKey);
          if (day) { day.reads += 1; if (row.user_id) day.activeUsers.add(row.user_id); }
          if (row.user_id) active7.add(row.user_id);
          const novelId = chapterToNovel.get(String(row.chapter_id));
          if (novelId) topNovelReads.set(novelId, (topNovelReads.get(novelId) || 0) + 1);
          if (recentActivity.length < 12 && ts) {
            const member = memberByAuthId.get(row.user_id);
            recentActivity.push({ penName: member?.pen_name || "Member", readAt: row.read_at, chapterId: row.chapter_id, novelTitle: novelById.get(novelId)?.title || "Novel" });
          }
        }

        const topNovels = [...topNovelReads.entries()]
          .map(([id, count]) => ({ id, title: novelById.get(id)?.title || "Novel", reads: count }))
          .sort((a, b) => b.reads - a.reads).slice(0, 5);

        return json({
          generatedAt: new Date(now).toISOString(),
          totals: {
            members: members.length,
            activeMembers7d: active7.size,
            novels: publishedNovels.length,
            chapters: publishedChapters.length,
            readingEvents: recentReads.length,
            comments: comments.length
          },
          daily: last7.map(day => ({ date: day.label, reads: day.reads, activeMembers: day.activeUsers.size })),
          topNovels,
          recentActivity
        }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat statistik admin", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path.startsWith("/admin/novels")) {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);

      try {
        if (path === "/admin/novels" && request.method === "POST") {
          const parsed = await readJsonWithLimit(request);
          if (parsed.error) return json({ error: parsed.error }, 413, headers);
          const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
          const coverError = validateCustomCover(body.customCover, env);
          if (coverError) return json({ error: coverError }, 400, headers);
          const row = novelToRow(body);

          if (!row.id || !row.title || !row.author) {
            return json({ error: "ID, judul, dan penulis wajib diisi." }, 400, headers);
          }

          const rows = await writeRow(env, "novels", "POST", row);
          if (!row.is_draft) {
            await createPublicNotification(env, {
              type: "novel",
              title: `Novel Baru: ${row.title}`,
              body: `${row.title} telah ditambahkan ke katalog NOCTERRA.`,
              novelId: row.id
            });
          }
          return json({ novel: mapNovel(rows[0]) }, 201, headers);
        }

        const id = decodeURIComponent(path.slice("/admin/novels/".length));

        if (id && request.method === "PATCH") {
          const parsed = await readJsonWithLimit(request);
          if (parsed.error) return json({ error: parsed.error }, 413, headers);
          const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
          if (Object.hasOwn(body, "customCover")) {
            const coverError = validateCustomCover(body.customCover, env);
            if (coverError) return json({ error: coverError }, 400, headers);
          }
          const beforeRows = await readRows(env, "novels", `id=eq.${encodeURIComponent(id)}&select=id,title,is_draft,announcements&limit=1`);
          const beforeNovel = beforeRows[0] || null;
          const row = novelPatchToRow(body);

          if (!Object.keys(row).length) {
            return json({ error: "Tidak ada perubahan yang dikirim." }, 400, headers);
          }

          const rows = await writeRow(env, "novels", "PATCH", row, id);
          if (!rows.length) return json({ error: "Novel tidak ditemukan." }, 404, headers);

          const updatedNovel = rows[0];
          if (beforeNovel?.is_draft === true && updatedNovel.is_draft === false) {
            await createPublicNotification(env, {
              type: "novel",
              title: `Novel Baru: ${updatedNovel.title}`,
              body: `${updatedNovel.title} telah diterbitkan di katalog NOCTERRA.`,
              novelId: updatedNovel.id
            });
          }
          if (Object.hasOwn(body, "announcements") && Array.isArray(body.announcements)) {
            const oldIds = new Set((Array.isArray(beforeNovel?.announcements) ? beforeNovel.announcements : []).map(item => String(item?.id || "")));
            const added = body.announcements.filter(item => item && !oldIds.has(String(item.id || "")));
            for (const announcement of added.slice(0, 5)) {
              await createPublicNotification(env, {
                type: "novel_info",
                title: `Info Novel: ${updatedNovel.title}`,
                body: `${String(announcement.title || "Pembaruan novel").slice(0, 120)} — ${String(announcement.content || "").slice(0, 800)}`,
                novelId: updatedNovel.id
              });
            }
          }

          return json({ novel: mapNovel(updatedNovel) }, 200, headers);
        }

        if (id && request.method === "DELETE") {
          const chapters = await supabaseRequest(
            env,
            `/rest/v1/chapters?novel_id=eq.${encodeURIComponent(id)}`,
            { method: "DELETE" }
          );
          if (!chapters.ok) throw new Error(`chapters_delete_${chapters.status}`);

          const response = await supabaseRequest(
            env,
            `/rest/v1/novels?id=eq.${encodeURIComponent(id)}`,
            { method: "DELETE" }
          );
          if (!response.ok) throw new Error(`novels_delete_${response.status}`);

          return json({ success: true }, 200, headers);
        }
      } catch (error) {
        return json({
          error: "Operasi novel gagal",
          detail: String(error.message || "")
        }, 502, headers);
      }
    }

    if (path === "/admin/chapters" && request.method === "POST") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);

      try {
        const body = await request.json().catch(() => null);
        const row = chapterToRow(body || {});

        if (!row.id || !row.novel_id || !row.title) {
          return json({ error: "ID, novel, dan judul bab wajib diisi." }, 400, headers);
        }

        const rows = await writeRow(env, "chapters", "POST", row);
        if (!row.is_draft) {
          const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(row.novel_id)}&select=id,title&limit=1`).catch(() => []);
          const novelTitle = novels[0]?.title || "Novel";
          await createPublicNotification(env, {
            type: "release",
            title: `Bab Baru: ${novelTitle}`,
            body: `${row.title} telah diterbitkan.`,
            novelId: row.novel_id,
            chapterId: row.id
          });
        }
        return json({ chapter: mapChapter(rows[0]) }, 201, headers);
      } catch (error) {
        return json({
          error: "Gagal menyimpan bab",
          detail: String(error.message || "")
        }, 502, headers);
      }
    }

    if (path.startsWith("/admin/chapters/") && request.method === "PATCH") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);

      try {
        const id = decodeURIComponent(path.slice("/admin/chapters/".length));
        const body = await request.json().catch(() => null);
        const beforeRows = await readRows(env, "chapters", `id=eq.${encodeURIComponent(id)}&select=id,novel_id,title,is_draft,published_at,created_at&limit=1`);
        const beforeChapter = beforeRows[0] || null;
        const row = chapterPatchToRow(body || {});
        if (Object.hasOwn(row, "is_draft")) {
          if (row.is_draft === true) {
            row.published_at = null;
          } else {
            // Gunakan waktu server hanya saat pertama kali terbit; edit bab terbit
            // tidak boleh menggeser tanggal/waktu rilis aslinya.
            row.published_at = beforeChapter?.is_draft === true || !beforeChapter?.published_at
              ? new Date().toISOString()
              : beforeChapter.published_at;
            row.publish_date = formatPublishDateJakarta(row.published_at);
          }
        }

        if (!Object.keys(row).length) {
          return json({ error: "Tidak ada perubahan yang dikirim." }, 400, headers);
        }

        const rows = await writeRow(env, "chapters", "PATCH", row, id);
        if (!rows.length) return json({ error: "Bab tidak ditemukan." }, 404, headers);

        const updatedChapter = rows[0];
        if (beforeChapter?.is_draft === true && updatedChapter.is_draft === false) {
          const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(updatedChapter.novel_id)}&select=id,title&limit=1`).catch(() => []);
          await createPublicNotification(env, {
            type: "release",
            title: `Bab Baru: ${novels[0]?.title || "Novel"}`,
            body: `${updatedChapter.title} telah diterbitkan.`,
            novelId: updatedChapter.novel_id,
            chapterId: updatedChapter.id
          });
        }

        return json({ chapter: mapChapter(updatedChapter) }, 200, headers);
      } catch (error) {
        return json({
          error: "Gagal memperbarui bab",
          detail: String(error.message || "")
        }, 502, headers);
      }
    }

    if (path.startsWith("/admin/chapters/") && request.method === "DELETE") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);

      try {
        const id = decodeURIComponent(path.slice("/admin/chapters/".length));
        const response = await supabaseRequest(
          env,
          `/rest/v1/chapters?id=eq.${encodeURIComponent(id)}`,
          { method: "DELETE" }
        );
        if (!response.ok) throw new Error(`chapters_delete_${response.status}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({
          error: "Gagal menghapus bab",
          detail: String(error.message || "")
        }, 502, headers);
      }
    }

    // ==========================================
    // READER DATA (ACTIVITY, COMMENTS, NOTIFICATIONS, APPRECIATIONS)
    // ==========================================
    if (path === "/members/activity" && request.method === "PATCH") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const body = await request.json().catch(() => null);
        const row = {};
        if (Object.hasOwn(body || {}, "bookmarks")) {
          row.bookmarks = Array.isArray(body.bookmarks) ? [...new Set(body.bookmarks.map(String))] : [];
        }
        // read_count and read_chapter_ids are maintained by the database trigger
        // from member_read_chapters; never accept client-supplied progression.
        if (Object.hasOwn(body || {}, "readingSeconds")) {
          const requestedReadingSeconds = Number(body.readingSeconds);
          if (!Number.isFinite(requestedReadingSeconds) || requestedReadingSeconds < 0 || requestedReadingSeconds > Number.MAX_SAFE_INTEGER) {
            return json({ error: "Durasi membaca tidak valid." }, 400, headers);
          }
          const currentReadingSeconds = Math.max(0, Number(auth.member.reading_seconds || 0));
          // Batasi kenaikan per request agar klien tidak dapat mengirim lonjakan durasi yang tidak masuk akal.
          row.reading_seconds = Math.max(
            currentReadingSeconds,
            Math.min(Math.floor(requestedReadingSeconds), currentReadingSeconds + 45)
          );
        }
        if (!Object.keys(row).length) return json({ error: "Tidak ada aktivitas yang dikirim." }, 400, headers);
        const saved = await supabaseRequest(env, `/rest/v1/members?id=eq.${encodeURIComponent(auth.member.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify(row)
        });
        const raw = await saved.text();
        if (!saved.ok) throw new Error(`member_activity_${saved.status}: ${raw.slice(0, 300)}`);
        const rows = raw ? JSON.parse(raw) : [];
        return json({ success: true, member: rows[0] || null }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan aktivitas member", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/reading-history" && request.method === "GET") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const rows = await readRows(
          env,
          "member_read_chapters",
          `select=id,chapter_id,read_at,paragraph_id&user_id=eq.${encodeURIComponent(auth.user.id)}&order=read_at.desc&limit=25`
        );
        return json({ history: rows }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat riwayat membaca", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/reading-history" && request.method === "DELETE") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const body = await request.json().catch(() => null);
        const deleteAll = body?.all === true;
        const chapterId = String(body?.chapterId || "").trim();
        if (!deleteAll && (!chapterId || chapterId.length > 200)) {
          return json({ error: "ID bab tidak valid." }, 400, headers);
        }
        const chapterFilter = deleteAll ? "" : `&chapter_id=eq.${encodeURIComponent(chapterId)}`;
        const response = await supabaseRequest(
          env,
          `/rest/v1/member_read_chapters?user_id=eq.${encodeURIComponent(auth.user.id)}${chapterFilter}`,
          { method: "DELETE", headers: { Prefer: "return=minimal" } }
        );
        if (!response.ok) throw new Error(`reading_history_delete_${response.status}: ${(await response.text()).slice(0, 300)}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menghapus riwayat membaca", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/reading-history" && request.method === "POST") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const body = await request.json().catch(() => null);
        const chapterId = String(body?.chapterId || "").trim();
        if (!chapterId || chapterId.length > 200) {
          return json({ error: "ID bab tidak valid." }, 400, headers);
        }

        // Riwayat dan progres hanya boleh mencatat bab yang sudah diterbitkan.
        const chapterRows = await readRows(
          env,
          "chapters",
          `select=id,is_draft,novel_id&id=eq.${encodeURIComponent(chapterId)}&limit=1`
        );
        const chapter = chapterRows[0];
        if (!chapter || chapter.is_draft === true || !chapter.novel_id) {
          return json({ error: "Bab tidak ditemukan atau belum diterbitkan." }, 404, headers);
        }

        // Bab dalam novel draf juga tidak boleh menambah progres pembaca.
        const novelRows = await readRows(
          env,
          "novels",
          `select=id,is_draft&id=eq.${encodeURIComponent(chapter.novel_id)}&limit=1`
        );
        if (!novelRows.length || novelRows[0].is_draft === true) {
          return json({ error: "Bab tidak ditemukan atau belum diterbitkan." }, 404, headers);
        }

        const row = {
          user_id: auth.user.id,
          chapter_id: chapterId,
          read_at: new Date().toISOString()
        };
        if (Object.hasOwn(body || {}, "paragraphId")) {
          const paragraphId = body.paragraphId == null ? "" : String(body.paragraphId).trim();
          if (paragraphId.length > 200) return json({ error: "ID paragraf tidak valid." }, 400, headers);
          if (paragraphId) row.paragraph_id = paragraphId;
        }

        const response = await supabaseRequest(
          env,
          "/rest/v1/member_read_chapters?on_conflict=user_id,chapter_id",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Prefer: "resolution=merge-duplicates,return=representation"
            },
            body: JSON.stringify(row)
          }
        );
        const raw = await response.text();
        if (!response.ok) throw new Error(`reading_history_${response.status}: ${raw.slice(0, 300)}`);
        const saved = raw ? JSON.parse(raw) : [];
        return json({ success: true, history: saved[0] || null }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan riwayat membaca", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/comments" && request.method === "GET") {
      try {
        const chapterId = url.searchParams.get("chapter_id");
        const filter = chapterId ? `&chapter_id=eq.${encodeURIComponent(chapterId)}` : "";
        const rows = await readRows(env, "reader_comments", `select=*&order=created_at.asc${filter}`);
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
        const viewer = token ? await authenticate(request, env) : null;
        return json({ comments: rows.map(row => mapReaderComment(row, viewer?.id || null)) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat komentar", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/comments" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => null);
        const text = String(body?.text || "").trim();
        const chapterId = String(body?.chapterId || "").trim();
        if (!text || text.length > 3000 || !chapterId) return json({ error: "Bab dan komentar (maksimal 3000 karakter) wajib diisi." }, 400, headers);
        let user = null, member = null, admin = false;
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
        if (token) {
          user = await authenticate(request, env);
          if (!user) return json({ error: "Sesi login tidak valid." }, 401, headers);
          admin = await isAdmin(env, user.id);
          if (!admin) member = await findMember(env, user.id);
        }
        const chapterRows = await readRows(env, "chapters", `id=eq.${encodeURIComponent(chapterId)}&select=id,novel_id&limit=1`);
        if (!chapterRows.length) return json({ error: "Bab tidak ditemukan." }, 404, headers);
        const now = new Date().toISOString();
        const memberReadCount = Number(member?.read_count ?? (Array.isArray(member?.read_chapter_ids) ? member.read_chapter_ids.length : 0));
        const row = {
          id: "rc_" + crypto.randomUUID(),
          novel_id: chapterRows[0].novel_id,
          chapter_id: chapterId,
          paragraph_id: body?.paragraphId ? String(body.paragraphId).slice(0, 120) : null,
          author_name: admin ? "Nocterra Kurator" : (member?.pen_name || "Pembaca_Anonim"),
          author_emblem: admin ? "quill" : (member?.emblem || "quill"),
          author_tier: admin ? 7 : tierFromReadCount(memberReadCount),
          text,
          is_spoiler: body?.isSpoiler === true,
          is_pinned: false,
          replies: [],
          likes: [],
          created_at: now,
          timestamp_label: "Baru saja",
          author_user_id: user?.id || null
        };
        const saved = await writeRow(env, "reader_comments", "POST", row);

        if (!admin) {
          try {
            const adminRows = await readRows(env, "admin_users", "select=user_id");
            const authorName = row.author_name;
            await Promise.all(adminRows
              .map(adminRow => adminRow.user_id)
              .filter(Boolean)
              .map(recipientUserId => writeRow(env, "reader_notifications", "POST", {
                id: "rn_" + crypto.randomUUID(),
                type: "comment",
                title: "Komentar baru dari pembaca",
                body: `${authorName} menulis komentar: ${text.slice(0, 240)}`,
                novel_id: row.novel_id,
                chapter_id: row.chapter_id,
                paragraph_id: row.paragraph_id,
                recipient_user_id: recipientUserId,
                created_at: now,
                timestamp_label: "Baru saja"
              })));
          } catch (notificationError) {}
        }

        return json({ comment: mapReaderComment(saved[0] || row, user?.id || null) }, 201, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan komentar", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path.startsWith("/reader/comments/") && request.method === "POST" && path.endsWith("/reply")) {
      try {
        const commentId = decodeURIComponent(path.slice("/reader/comments/".length, -"/reply".length));
        const body = await request.json().catch(() => null);
        const text = String(body?.text || "").trim();
        if (!text || text.length > 2000) return json({ error: "Balasan wajib diisi (maksimal 2000 karakter)." }, 400, headers);
        let user = null, member = null, admin = false;
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
        if (token) {
          user = await authenticate(request, env);
          if (!user) return json({ error: "Sesi login tidak valid." }, 401, headers);
          admin = await isAdmin(env, user.id);
          if (!admin) member = await findMember(env, user.id);
        }
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length) return json({ error: "Komentar tidak ditemukan." }, 404, headers);
        const replies = Array.isArray(rows[0].replies) ? rows[0].replies : [];
        const memberReadCount = Number(member?.read_count ?? (Array.isArray(member?.read_chapter_ids) ? member.read_chapter_ids.length : 0));
        replies.push({
          id: "rep_" + crypto.randomUUID(),
          authorName: admin ? "Nocterra Kurator" : (member?.pen_name || "Pembaca_Anonim"),
          authorEmblem: admin ? "quill" : (member?.emblem || "quill"),
          authorTier: admin ? 7 : tierFromReadCount(memberReadCount),
          authorUserId: user?.id || null,
          text,
          isSpoiler: body?.isSpoiler === true,
          likes: [],
          createdAt: Date.now(),
          timestamp: "Baru saja"
        });
        const updated = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify({ replies })
        });
        const raw = await updated.text();
        if (!updated.ok) throw new Error(`comment_reply_${updated.status}: ${raw.slice(0, 300)}`);

        const commentOwnerId = rows[0].author_user_id || null;
        if (commentOwnerId && commentOwnerId !== (user?.id || null)) {
          const notification = {
            id: "rn_" + crypto.randomUUID(),
            type: "reply",
            title: "Komentarmu mendapat balasan",
            body: `${admin ? "Nocterra Kurator" : (member?.pen_name || "Pembaca_Anonim")} membalas: ${text.slice(0, 240)}`,
            novel_id: rows[0].novel_id || null,
            chapter_id: rows[0].chapter_id || null,
            paragraph_id: rows[0].paragraph_id || null,
            recipient_user_id: commentOwnerId,
            created_at: new Date().toISOString(),
            timestamp_label: "Baru saja"
          };
          try {
            await writeRow(env, "reader_notifications", "POST", notification);
          } catch (notificationError) {}
        }

        return json({ comment: mapReaderComment(JSON.parse(raw)[0], user?.id || null) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal mengirim balasan", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path.startsWith("/reader/comments/") && path.endsWith("/like") && request.method === "POST") {
      const likeUser = await authenticate(request, env);
      if (!likeUser) return json({ error: "Login diperlukan untuk menyukai komentar." }, 401, headers);
      const auth = { user: likeUser };
      const commentId = decodeURIComponent(path.slice("/reader/comments/".length, -"/like".length));
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length) return json({ error: "Komentar tidak ditemukan." }, 404, headers);
        const likes = Array.isArray(rows[0].likes) ? rows[0].likes : [];
        const liked = likes.includes(auth.user.id);
        const nextLikes = liked ? likes.filter(id => id !== auth.user.id) : [...likes, auth.user.id];
        const updated = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ likes: nextLikes }) });
        const raw = await updated.text();
        if (!updated.ok) throw new Error(`comment_like_${updated.status}: ${raw.slice(0, 250)}`);
        return json({ comment: mapReaderComment(JSON.parse(raw)[0], auth.user.id), liked: !liked }, 200, headers);
      } catch (error) { return json({ error: "Gagal memperbarui suka komentar.", detail: String(error.message || "") }, 502, headers); }
    }

    const replyActionMatch = path.match(/^\/reader\/comments\/([^/]+)\/replies\/([^/+]+)(?:\/(like))?$/);
    if (replyActionMatch) {
      let auth;
      if (replyActionMatch[3] === "like" && request.method === "POST") {
        const likeUser = await authenticate(request, env);
        if (!likeUser) return json({ error: "Login diperlukan untuk menyukai balasan." }, 401, headers);
        auth = { user: likeUser };
      } else {
        auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
      }
      const commentId = decodeURIComponent(replyActionMatch[1]);
      const replyId = decodeURIComponent(replyActionMatch[2]);
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length) return json({ error: "Komentar induk tidak ditemukan." }, 404, headers);
        const replies = Array.isArray(rows[0].replies) ? rows[0].replies : [];
        const index = replies.findIndex(reply => String(reply.id) === replyId);
        if (index < 0) return json({ error: "Balasan tidak ditemukan." }, 404, headers);
        const reply = replies[index];
        if (replyActionMatch[3] === "like" && request.method !== "POST") return json({ error: "Method not allowed." }, 405, headers);
        if (replyActionMatch[3] === "like" && request.method === "POST") {
          const likes = Array.isArray(reply.likes) ? reply.likes : [];
          const liked = likes.includes(auth.user.id);
          replies[index] = { ...reply, authorUserId: reply.authorUserId || reply.author_user_id || null, likes: liked ? likes.filter(id => id !== auth.user.id) : [...likes, auth.user.id] };
        } else {
          if ((reply.authorUserId || reply.author_user_id || null) !== auth.user.id) return json({ error: "Anda hanya dapat mengubah balasan sendiri." }, 403, headers);
          if (request.method === "PATCH") {
            const body = await request.json().catch(() => null);
            const next = { ...reply, authorUserId: auth.user.id };
            if (Object.prototype.hasOwnProperty.call(body || {}, "text")) {
              const text = String(body?.text || "").trim();
              if (!text || text.length > 2000) return json({ error: "Balasan wajib diisi (maksimal 2000 karakter)." }, 400, headers);
              next.text = text;
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, "isSpoiler")) next.isSpoiler = body.isSpoiler === true;
            replies[index] = next;
          } else if (request.method === "DELETE") {
            replies.splice(index, 1);
          } else return json({ error: "Method not allowed." }, 405, headers);
        }
        const updated = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ replies }) });
        const raw = await updated.text();
        if (!updated.ok) throw new Error(`reply_update_${updated.status}: ${raw.slice(0, 250)}`);
        return json({ comment: mapReaderComment(JSON.parse(raw)[0], auth.user.id), ...(replyActionMatch[3] === "like" ? { liked: !((Array.isArray(reply.likes) ? reply.likes : []).includes(auth.user.id)) } : {}) }, 200, headers);
      } catch (error) { return json({ error: "Operasi balasan gagal.", detail: String(error.message || "") }, 502, headers); }
    }

    if (path.startsWith("/reader/comments/") && !path.endsWith("/reply")) {
      const auth = await requireMember(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const commentId = decodeURIComponent(path.slice("/reader/comments/".length));
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length) return json({ error: "Komentar tidak ditemukan" }, 404, headers);
        if (rows[0].author_user_id !== auth.user.id) return json({ error: "Anda hanya dapat mengubah komentar sendiri." }, 403, headers);
        if (request.method === "PATCH") {
          const body = await request.json().catch(() => null);
          const patch = {};
          if (Object.prototype.hasOwnProperty.call(body || {}, "text")) {
            const text = String(body?.text || "").trim();
            if (!text || text.length > 3000) return json({ error: "Komentar wajib diisi (maksimal 3000 karakter)." }, 400, headers);
            patch.text = text;
          }
          if (Object.prototype.hasOwnProperty.call(body || {}, "isSpoiler")) patch.is_spoiler = body.isSpoiler === true;
          if (!Object.keys(patch).length) return json({ error: "Tidak ada perubahan yang dikirim." }, 400, headers);
          const updated = await writeRow(env, "reader_comments", "PATCH", patch, commentId);
          return updated.length ? json({ comment: mapReaderComment(updated[0], auth.user.id) }, 200, headers) : json({ error: "Komentar tidak ditemukan" }, 404, headers);
        }
        if (request.method === "DELETE") {
          const res = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, { method: "DELETE" });
          if (!res.ok) throw new Error(`comment_delete_${res.status}`);
          return json({ success: true }, 200, headers);
        }
        return json({ error: "Method not allowed" }, 405, headers);
      } catch (error) {
        return json({ error: "Operasi komentar gagal", detail: String(error.message || "") }, 502, headers);
      }
    }

    const adminReplyMatch = path.match(/^\/admin\/reader\/comments\/([^/]+)\/replies\/([^/]+)$/);
    if (adminReplyMatch) {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const commentId = decodeURIComponent(adminReplyMatch[1]);
      const replyId = decodeURIComponent(adminReplyMatch[2]);
      if (request.method !== "DELETE") return json({ error: "Method not allowed." }, 405, headers);
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length) return json({ error: "Komentar induk tidak ditemukan." }, 404, headers);
        const replies = Array.isArray(rows[0].replies) ? rows[0].replies : [];
        const nextReplies = replies.filter(reply => String(reply.id) !== replyId);
        if (nextReplies.length === replies.length) return json({ error: "Balasan tidak ditemukan." }, 404, headers);
        const updated = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify({ replies: nextReplies })
        });
        const raw = await updated.text();
        if (!updated.ok) throw new Error(`admin_reply_delete_${updated.status}: ${raw.slice(0, 250)}`);
        return json({ comment: mapReaderComment(JSON.parse(raw)[0], auth.user.id) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menghapus balasan.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path.startsWith("/admin/reader/comments/")) {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const commentId = decodeURIComponent(path.slice("/admin/reader/comments/".length));
      try {
        if (request.method === "PATCH") {
          const body = await request.json().catch(() => null);
          const row = {};
          if (Object.hasOwn(body || {}, "isPinned")) row.is_pinned = body.isPinned === true;
          if (Object.hasOwn(body || {}, "text")) row.text = String(body.text || "").trim().slice(0, 3000);
          if (!Object.keys(row).length) return json({ error: "Tidak ada perubahan" }, 400, headers);
          const rows = await writeRow(env, "reader_comments", "PATCH", row, commentId);
          return rows.length ? json({ comment: mapReaderComment(rows[0]) }, 200, headers) : json({ error: "Komentar tidak ditemukan" }, 404, headers);
        }
        if (request.method === "DELETE") {
          const res = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, { method: "DELETE" });
          if (!res.ok) throw new Error(`comment_delete_${res.status}`);
          return json({ success: true }, 200, headers);
        }
      } catch (error) {
        return json({ error: "Operasi komentar gagal", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/admin/notifications" && request.method === "GET") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const rows = await readRows(env, "reader_notifications", "select=*&order=created_at.desc&limit=1000");
        return json({ notifications: rows.map(mapReaderNotification) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat notifikasi admin." }, 502, headers);
      }
    }

    if (path === "/notifications" && request.method === "GET") {
      try {
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
        let user = null;
        if (token) {
          user = await authenticate(request, env);
          if (!user) return json({ error: "Sesi login tidak valid." }, 401, headers);
        }
        const visibility = user
          ? `&or=(recipient_user_id.is.null,recipient_user_id.eq.${encodeURIComponent(user.id)})`
          : "&recipient_user_id=is.null";
        const rows = await readRows(env, "reader_notifications", `select=*&order=created_at.desc&limit=100${visibility}`);
        let readIds = new Set();
        if (user && rows.length) {
          const reads = await readRows(env, "reader_notification_reads", `user_id=eq.${encodeURIComponent(user.id)}&select=notification_id&limit=1000`);
          readIds = new Set(reads.map(item => String(item.notification_id)));
        }
        return json({ notifications: rows.map(row => ({ ...mapReaderNotification(row), unread: user ? !readIds.has(String(row.id)) : true })) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat notifikasi." }, 502, headers);
      }
    }

    if (path.startsWith("/notifications/") && path.endsWith("/read") && request.method === "POST") {
      const user = await authenticate(request, env);
      if (!user) return json({ error: "Login diperlukan untuk menyimpan status baca." }, 401, headers);
      const id = decodeURIComponent(path.slice("/notifications/".length, -"/read".length));
      try {
        const rows = await readRows(env, "reader_notifications", `id=eq.${encodeURIComponent(id)}&select=id,recipient_user_id&limit=1`);
        if (!rows.length || (rows[0].recipient_user_id && rows[0].recipient_user_id !== user.id)) {
          return json({ error: "Notifikasi tidak ditemukan." }, 404, headers);
        }
        const response = await supabaseRequest(env, "/rest/v1/reader_notification_reads?on_conflict=user_id,notification_id", {
          method: "POST",
          headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ user_id: user.id, notification_id: id })
        });
        if (!response.ok) throw new Error(`notification_read_${response.status}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan status baca." }, 502, headers);
      }
    }

    if (path === "/notifications/read-all" && request.method === "POST") {
      const user = await authenticate(request, env);
      if (!user) return json({ error: "Login diperlukan untuk menyimpan status baca." }, 401, headers);
      try {
        const rows = await readRows(env, "reader_notifications", `select=id&or=(recipient_user_id.is.null,recipient_user_id.eq.${encodeURIComponent(user.id)})&limit=300`);
        if (rows.length) {
          const payload = rows.map(row => ({ user_id: user.id, notification_id: row.id }));
          const response = await supabaseRequest(env, "/rest/v1/reader_notification_reads?on_conflict=user_id,notification_id", {
            method: "POST",
            headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(payload)
          });
          if (!response.ok) throw new Error(`notification_read_all_${response.status}`);
        }
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menandai notifikasi." }, 502, headers);
      }
    }

    if (path.startsWith("/admin/notifications/") && request.method === "DELETE") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const id = decodeURIComponent(path.slice("/admin/notifications/".length));
      try {
        const res = await supabaseRequest(env, `/rest/v1/reader_notifications?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!res.ok) throw new Error(`notif_delete_${res.status}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menghapus notifikasi." }, 502, headers);
      }
    }

    if (path === "/reader/appreciations/mine" && request.method === "GET") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const rows = await readRows(env, "chapter_appreciations", `member_id=eq.${encodeURIComponent(auth.member.id)}&select=chapter_id`);
        return json({ chapterIds: rows.map(r => r.chapter_id) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat apresiasi member", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/appreciate" && request.method === "POST") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const body = await request.json().catch(() => null);
        const chapterId = String(body?.chapterId || "").trim();
        if (!chapterId) return json({ error: "ID bab wajib" }, 400, headers);
        const row = {
          id: "ca_" + crypto.randomUUID(),
          chapter_id: chapterId,
          member_id: auth.member.id,
          auth_user_id: auth.user.id
        };
        const res = await supabaseRequest(env, "/rest/v1/chapter_appreciations", {
          method: "POST",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify(row)
        });
        const raw = await res.text();
        if (!res.ok) {
          if (res.status === 409) return json({ error: "Apresiasi sudah pernah diberikan." }, 409, headers);
          throw new Error(`appreciation_${res.status}: ${raw.slice(0, 300)}`);
        }
        const countRows = await readRows(env, "chapters", `id=eq.${encodeURIComponent(chapterId)}&select=appreciations&limit=1`);
        return json({ success: true, appreciations: Number(countRows[0]?.appreciations || 0) }, 201, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan apresiasi", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/admin/reader/comments" && request.method === "GET") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const rows = await readRows(env, "reader_comments", "select=*&order=created_at.desc&limit=500");
        return json({ comments: rows.map(mapReaderComment) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat komentar admin", detail: String(error.message || "") }, 502, headers);
      }
    }

    return json({ error: "Not found" }, 404, headers);
  }
};

// Deployment trigger: sync staging Worker with the latest staging configuration.
// Trigger staging deployment after registering the workflow on the default branch.
// Trigger staging deployment after workflow registration.
