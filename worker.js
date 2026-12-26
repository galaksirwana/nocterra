const ALLOWED_ORIGINS = new Set([
  "https://nocterra.pages.dev"
]);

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

// Batasi seluruh mutasi komentar per alamat IP. Binding Cloudflare menjadi limiter utama.
const readerCommentRateBuckets = new Map();
async function allowReaderCommentMutation(request, env) {
  const key = `reader-comment:${request.headers.get("CF-Connecting-IP") || "unknown"}`;
  if (env.NOCTERRA_RATE_LIMITER && typeof env.NOCTERRA_RATE_LIMITER.limit === "function") {
    const result = await env.NOCTERRA_RATE_LIMITER.limit({ key });
    return result?.success === true;
  }
  const now = Date.now();
  const current = readerCommentRateBuckets.get(key);
  if (!current || now - current.startedAt >= 60_000) {
    if (readerCommentRateBuckets.size > 5000) {
      for (const [bucketKey, bucket] of readerCommentRateBuckets) {
        if (now - bucket.startedAt >= 60_000) readerCommentRateBuckets.delete(bucketKey);
      }
    }
    readerCommentRateBuckets.set(key, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= 8;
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

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const allowed = !origin || ALLOWED_ORIGINS.has(origin);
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

function sanitizeParagraphs(paragraphs) {
  if (!Array.isArray(paragraphs)) return [];
  return paragraphs.map((p, idx) => ({
    id: String(p?.id || `p_${Date.now()}_${idx}`).slice(0, 120),
    html: sanitizeStoryHtml(String(p?.html || ""))
  }));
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
    `/rest/v1/members?auth_user_id=eq.${encodeURIComponent(userId)}&select=id,pen_name,emblem,bookmarks,read_chapter_ids,read_count,reading_seconds,pen_name_changed_at&limit=1`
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

const REALM_DESIGNATION_CATALOGUE = ["THE VEILED ABYSS", "THE FRACTURED CROWN", "THE HOLLOW SANCTUARY", "THE SILENT ECLIPSE", "THE WEEPING THRESHOLD", "THE BLACK LANTERN", "THE STARFALL OATH", "THE IRON ASCENDANT", "THE FORGOTTEN PROMISE", "THE CLOCKWORK SECRET", "THE DYING STAR", "THE WRAITHBOUND PATH", "THE PALE OMEN", "THE HOUSE OF ECHOES", "THE LAST NIGHTFALL", "THE GRAVESIDE HOUR", "THE CANDLELESS HALL", "THE VEIL OF ASHES", "THE HAUNTED MERIDIAN", "THE WHISPERING VOID", "THE DREADFUL MASQUERADE", "THE UNBURIED SECRET", "THE MIDNIGHT CORRIDOR", "THE SABLE APPARITION", "THE CURSED REQUIEM", "THE WIDOW'S LANTERN", "THE ECHOING SEPULCHRE", "THE ECLIPSED CROWN", "THE THORNED KINGDOM", "THE MOONFORGED DOMAIN", "THE SUNDERED THRONE", "THE CRIMSON SANCTUARY", "THE VEILED WILDS", "THE JADE SOVEREIGNTY", "THE CELESTIAL BASTION", "THE FORGOTTEN DYNASTY", "THE RUNEBORN LEGACY", "THE SHATTERED HALO", "THE EVERFROST CITADEL", "THE GOLDEN EXILE", "THE WILDERNESS COVENANT", "THE FALLING CONSTELLATION", "THE EMBER CITADEL", "THE MYTHIC FRONTIER", "THE SOVEREIGN FLAME", "THE FRACTURED HOUR", "THE RIVEN BLADE", "THE LAST FRONTIER", "THE UNBROKEN VOW", "THE SHATTERED SIGIL", "THE WARBOUND LEGACY", "THE FALLEN STANDARD", "THE VERMILION STRIKE", "THE RECKONING PATH", "THE RUINED COMMAND", "THE SOVEREIGN FIST", "THE ASHEN VANGUARD", "THE FINAL ASCENSION", "THE BLOODFORGED OATH", "THE REBEL'S CROWN", "THE ETERNAL COMBATANT", "THE BROKEN FORMATION", "THE RISING PHOENIX", "THE UNYIELDING EDGE", "THE WINTER LETTER", "THE EVERLASTING EMBER", "THE SILKEN CURSE", "THE WITHERED ROSE", "THE DISTANT HEART", "THE MIDNIGHT VOW", "THE UNFINISHED WALTZ", "THE PALE BLOSSOM", "THE LAST LOVE SONG", "THE VELVET SEASON", "THE FADING CONSTELLATION", "THE SCARLET LULLABY", "THE HIDDEN AFFECTION", "THE TIMELESS FAREWELL", "THE GARDEN OF YESTERDAY", "THE LONELY ORBIT", "THE PROMISE IN BLOOM", "THE BITTERSWEET HORIZON", "THE ETERNAL AFTERGLOW", "THE VEILED TESTIMONY", "THE MISSING VERSE", "THE PALE ARCHIVE", "THE SHADOWED EVIDENCE", "THE UNANSWERED RIDDLE", "THE HIDDEN WITNESS", "THE FINAL ENIGMA", "THE SILENT ALIBI", "THE FRACTURED DOSSIER", "THE VANISHING INDEX", "THE OBSIDIAN CLUE", "THE UNKNOWN AUTHOR", "THE HOLLOW TESTAMENT", "THE LAST PUZZLE", "THE SECRET INQUEST", "THE SHROUDED VERDICT", "THE ECHO OF TRUTH", "THE FORGOTTEN CASEFILE", "THE UNSEEN HAND", "THE NULL FRONTIER", "THE ETERNAL CIRCUIT", "THE ORBITAL REMNANT", "THE FRACTURED TIMELINE", "THE SILENT PROTOCOL", "THE NEBULA VEIL", "THE LAST TRANSMISSION", "THE QUANTUM EXILE", "THE HOLLOW SINGULARITY", "THE CHROME HORIZON", "THE LOST CONSTELLATION", "THE ZERO PARADOX", "THE DORMANT MACHINE", "THE INFINITE SIGNAL", "THE CELESTIAL ENGINE", "THE SHATTERED ORBIT", "THE ECHOING STARFIELD", "THE FINAL COORDINATE", "THE FORBIDDEN TIMELINE", "THE VEILED CHRONICLE", "THE HOLLOW COVENANT", "THE SILVERED RUIN", "THE ETERNAL DUSK", "THE FORSAKEN HORIZON", "THE SHROUDED LEGACY", "THE GILDED ABYSS", "THE TWILIGHT REQUIEM", "THE CELESTIAL WOUND", "THE OBSIDIAN PATH", "THE UNWRITTEN FATE", "THE BURIED KINGDOM", "THE FRACTURED SANCTUARY", "THE LAST ECLIPSE", "THE SABLE COVENANT", "THE VEIL OF ETERNITY", "THE FALLEN MERIDIAN", "THE SILENT DOMINION", "THE CRIMSON HORIZON", "THE FORGOTTEN THRESHOLD", "THE SHATTERED LEGACY", "THE WANDERING SIGIL", "THE ASHEN VEIL", "THE ETERNAL FRONTIER", "THE HIDDEN DOMINION", "THE PALE COVENANT", "THE LAST TESTAMENT", "THE UNCHARTED SANCTUM", "THE VEILED ASCENSION", "THE ENDLESS REMNANT"];

function realmDesignationForNumber(number) {
  const n = Math.max(1, Number(number) || 1);
  const base = REALM_DESIGNATION_CATALOGUE[(n - 1) % REALM_DESIGNATION_CATALOGUE.length];
  const cycle = Math.floor((n - 1) / REALM_DESIGNATION_CATALOGUE.length);
  const roman = ["II","III","IV","V","VI","VII","VIII","IX","X"][cycle - 1];
  return cycle ? `${base} · ${roman || `(${cycle + 1})`}` : base;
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
    announcements: Array.isArray(row.announcements) ? row.announcements : [],
    archiveNumber: row.archive_number == null ? null : Number(row.archive_number),
    loreDesignation: row.archive_number == null ? (row.lore_designation || "") : realmDesignationForNumber(row.archive_number),
    createdAt: row.created_at || null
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
    return { error: "Format data tidak valid." };
  }
}

function decodeAndValidateImage(value) {
  if (typeof value !== "string") return { error: "Format gambar tidak valid." };

  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]*={0,2})$/);
  if (!match) return { error: "Gunakan gambar berformat JPEG, PNG, atau WebP." };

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
    return { error: "Isi file tidak sesuai dengan format gambar yang dipilih." };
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
  if (typeof value !== "string") return "Invalid cover format.";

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
    announcements: Array.isArray(body.announcements) ? body.announcements : [],
    lore_designation: String(body.loreDesignation || "").trim()
  };
}

function chapterToRow(body) {
  return {
    id: String(body.id || "").trim(),
    novel_id: String(body.novelId || "").trim(),
    number: parseChapterNumber(body.number),
    title: String(body.title || "").trim(),
    category: String(body.category || "None"),
    publish_date: String(body.publishDate || ""),
    published_at: body.isDraft === true ? null : (body.publishedAt ? new Date(Number(body.publishedAt)).toISOString() : new Date().toISOString()),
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
  if (Object.hasOwn(body, "loreDesignation")) row.lore_designation = String(body.loreDesignation || "").trim();
  return row;
}

function chapterPatchToRow(body) {
  const row = {};
  if (Object.hasOwn(body, "novelId")) row.novel_id = String(body.novelId || "").trim();
  if (Object.hasOwn(body, "number")) row.number = parseChapterNumber(body.number);
  if (Object.hasOwn(body, "title")) row.title = String(body.title || "").trim();
  if (Object.hasOwn(body, "category")) row.category = String(body.category || "None");
  if (Object.hasOwn(body, "publishDate")) row.publish_date = String(body.publishDate || "");
  if (Object.hasOwn(body, "publishedAt")) row.published_at = body.publishedAt ? new Date(Number(body.publishedAt)).toISOString() : null;
  if (Object.hasOwn(body, "isDraft")) row.is_draft = body.isDraft === true;
  if (Object.hasOwn(body, "appreciations")) row.appreciations = Math.max(0, Number(body.appreciations || 0));
  if (Object.hasOwn(body, "translatorNote")) row.translator_note = String(body.translatorNote || "");
  if (Object.hasOwn(body, "paragraphs")) row.paragraphs = sanitizeParagraphs(body.paragraphs);
  return row;
}

async function requireAdmin(request, env) {
  const user = await authenticate(request, env);
  if (!user) return { error: json({ error: "Akses tidak terautentikasi." }, 401) };
  if (!(await isAdmin(env, user.id))) return { error: json({ error: "Akses ditolak." }, 403) };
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
  // Keep these thresholds aligned with the ten frontend TIERS (indices 0–9).
  if (n >= 7500) return 9; // Eternal Monarch
  if (n >= 5000) return 8; // Sovereign of Dusk
  if (n >= 3200) return 7; // Archivist of the Veil
  if (n >= 2000) return 6; // Ember Keeper
  if (n >= 1200) return 5; // Umbral Sentinel
  if (n >= 700) return 4;  // Crimson Oathkeeper
  if (n >= 350) return 3;  // Veilbound Pilgrim
  if (n >= 150) return 2;  // Gilded Seeker
  if (n >= 50) return 1;   // Hollow Seeker
  return 0;                // Ashen Wanderer
}

async function mutateReaderComment(env, payload) {
  const response = await supabaseRequest(env, "/rest/v1/rpc/nocterra_mutate_reader_comment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`reader_comment_mutation_${response.status}: ${raw.slice(0, 300)}`);
  const row = raw ? JSON.parse(raw) : null;
  return row && typeof row === "object" ? row : null;
}

async function isPublishedChapter(env, chapterId) {
  if (!chapterId) return false;
  const rows = await readRows(env, "chapters", `id=eq.${encodeURIComponent(chapterId)}&select=id,is_draft&limit=1`);
  return rows.length > 0 && rows[0].is_draft === false;
}

function findNestedReaderReply(replies, replyPath) {
  const ids = String(replyPath || "").split(".").filter(Boolean);
  if (!ids.length) return null;
  let list = Array.isArray(replies) ? replies : [];
  let found = null;
  for (const id of ids) {
    found = list.find(item => String(item?.id || "") === id) || null;
    if (!found) return null;
    list = Array.isArray(found.replies) ? found.replies : [];
  }
  return found;
}

function mapReaderComment(row, currentUserId = null) {
  const mapReply = reply => {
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
      timestamp: reply.timestamp || reply.timestamp_label || "",
      replies: (Array.isArray(reply.replies) ? reply.replies : []).map(mapReply)
    };
  };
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
    replies: (Array.isArray(row.replies) ? row.replies : []).map(mapReply)
  };
}

function mapReaderNotification(row) {
  return {
    id: row.id,
    type: row.type || "release",
    title: row.title || "New Release",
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

async function readRowsPaged(env, table, query, pageSize = 1000) {
  const rows = [];
  for (let offset = 0; offset < 250000; offset += pageSize) {
    const response = await supabaseRequest(env, `/rest/v1/${table}?${query}`, {
      headers: { "Range-Unit": "items", Range: `${offset}-${offset + pageSize - 1}` }
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`${table}_${response.status}: ${raw.slice(0, 300)}`);
    const page = raw ? JSON.parse(raw) : [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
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
  const result = raw ? JSON.parse(raw) : [];
  if (table === "reader_notifications" && method === "POST" && env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      await fetch(`${env.SUPABASE_URL}/functions/v1/nocterra-push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        },
        body: JSON.stringify({ action: "send", notification: Array.isArray(result) ? (result[0] || row) : row })
      });
    } catch (pushError) {
      console.warn("NOCTERRA web push dispatch failed:", pushError);
    }
  }
  return result;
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
  try { await writeRow(env, "reader_notifications", "POST", row); }
  catch (error) { /* Publishing must not fail because notification delivery failed. */ }
}

async function createAdminActivityNotification(env, { type, title, body }) {
  try {
    const admins = await readRows(env, "admin_users", "select=user_id");
    const now = new Date().toISOString();
    await Promise.all(admins.map(admin => admin.user_id).filter(Boolean).map(recipientUserId =>
      writeRow(env, "reader_notifications", "POST", {
        id: "rn_" + crypto.randomUUID(),
        type,
        title: String(title || "Aktivitas NOCTERRA").slice(0, 120),
        body: String(body || "").slice(0, 240),
        recipient_user_id: recipientUserId,
        created_at: now,
        timestamp_label: "Baru saja",
      })
    ));
  } catch (error) {
    console.warn("NOCTERRA admin activity notification failed:", error);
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
    throw new Error("NOCTERRA_GUEST_SIGNING_SECRET must be set with at least 32 characters.");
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


async function updateReleaseSchedule(env, id, expectedStatus, patch) {
  const response = await supabaseRequest(env,
    `/rest/v1/chapter_release_schedules?id=eq.${encodeURIComponent(id)}&status=eq.${encodeURIComponent(expectedStatus)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(patch)
    });
  const raw = await response.text();
  if (!response.ok) throw new Error(`release_schedule_update_${response.status}: ${raw.slice(0, 300)}`);
  return raw ? JSON.parse(raw) : [];
}

async function processScheduledReleases(env, now = new Date()) {
  const nowIso = now.toISOString();
  const claimedRulesResponse = await supabaseRequest(env, "/rest/v1/rpc/nocterra_claim_due_novel_release_schedules", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ p_now: nowIso })
  });
  const claimedRulesText = await claimedRulesResponse.text();
  if (!claimedRulesResponse.ok) throw new Error(`weekly_release_claim_${claimedRulesResponse.status}: ${claimedRulesText.slice(0, 300)}`);
  const claimedRules = claimedRulesText ? JSON.parse(claimedRulesText) : [];

  for (const rule of claimedRules) {
    try {
      const drafts = await readRows(env, "chapters",
        `novel_id=eq.${encodeURIComponent(rule.novel_id)}&is_draft=eq.true&select=id&order=number.asc,created_at.asc&limit=100`);
      if (!drafts.length) continue;
      const chapterIds = drafts.map(row => String(row.id));
      const existing = await readRows(env, "chapter_release_schedules",
        `chapter_id=in.(${chapterIds.map(id => encodeURIComponent(id)).join(",")})&select=chapter_id&limit=100`);
      const alreadyScheduled = new Set(existing.map(row => String(row.chapter_id)));
      const nextDraft = drafts.find(row => !alreadyScheduled.has(String(row.id)));
      if (!nextDraft) continue;
      await writeRow(env, "chapter_release_schedules", "POST", {
        chapter_id: nextDraft.id,
        scheduled_at: nowIso,
        status: "pending"
      });
    } catch (error) {
      await supabaseRequest(env,
        `/rest/v1/novel_release_schedules?novel_id=eq.${encodeURIComponent(rule.novel_id)}&last_scheduled_at=eq.${encodeURIComponent(nowIso)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ last_scheduled_at: null })
        }).catch(() => {});
      console.error("NOCTERRA weekly release enqueue failed:", rule.novel_id, error);
    }
  }

  const stale = await readRows(env, "chapter_release_schedules",
    `select=id&status=eq.processing&started_at=lt.${encodeURIComponent(new Date(now.getTime() - 5 * 60 * 1000).toISOString())}&limit=25`);
  for (const item of stale) {
    await updateReleaseSchedule(env, item.id, "processing", {
      status: "pending", started_at: null, last_error: "Proses sebelumnya terhenti; jadwal dimasukkan kembali ke antrean."
    });
  }

  const due = await readRows(env, "chapter_release_schedules",
    `select=id,chapter_id,scheduled_at,attempts&status=eq.pending&scheduled_at=lte.${encodeURIComponent(nowIso)}&order=scheduled_at.asc&limit=25`);
  // Resolve chapter metadata before processing so equal-time releases are still queued by episode number.
  const dueChapterIds = [...new Set(due.map(item => String(item.chapter_id)))];
  const dueChapters = dueChapterIds.length ? await readRows(env, "chapters",
    `id=in.(${dueChapterIds.map(id => encodeURIComponent(id)).join(",")})&select=id,novel_id,number,title,is_draft,published_at`) : [];
  const dueChapterById = new Map(dueChapters.map(chapter => [String(chapter.id), chapter]));
  due.sort((a, b) => {
    const timeDiff = new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime();
    if (timeDiff) return timeDiff;
    const chapterA = dueChapterById.get(String(a.chapter_id));
    const chapterB = dueChapterById.get(String(b.chapter_id));
    if (String(chapterA?.novel_id || "") === String(chapterB?.novel_id || "")) {
      return (Number(chapterA?.number) || 0) - (Number(chapterB?.number) || 0);
    }
    return String(chapterA?.novel_id || "").localeCompare(String(chapterB?.novel_id || ""));
  });
  let published = 0, failed = 0;
  for (const item of due) {
    const attempts = Number(item.attempts || 0) + 1;
    const claimed = await updateReleaseSchedule(env, item.id, "pending", {
      status: "processing", attempts, started_at: nowIso, last_error: null
    });
    if (!claimed.length) continue;

    try {
      const chapter = dueChapterById.get(String(item.chapter_id));
      if (!chapter) throw new Error("Chapter not found.");
      let releaseAtIso = chapter.published_at || item.scheduled_at || nowIso;
      if (chapter.is_draft === true) {
        const scheduledTime = new Date(item.scheduled_at || nowIso).getTime();
        if (!Number.isFinite(scheduledTime)) throw new Error("Invalid scheduled release timestamp.");
        // Never give a later episode an earlier/equal publication timestamp than a preceding episode.
        const previous = await readRows(env, "chapters",
          `novel_id=eq.${encodeURIComponent(chapter.novel_id)}&number=lt.${encodeURIComponent(chapter.number)}&is_draft=eq.false&select=published_at&order=number.desc&limit=1`);
        const previousTime = previous[0]?.published_at ? new Date(previous[0].published_at).getTime() : 0;
        const releaseTime = Math.max(scheduledTime, Number.isFinite(previousTime) ? previousTime + 1 : 0);
        releaseAtIso = new Date(releaseTime).toISOString();
        const publishDate = new Date(releaseTime).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
        const updated = await supabaseRequest(env, `/rest/v1/chapters?id=eq.${encodeURIComponent(chapter.id)}&is_draft=eq.true`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Prefer: "return=representation" },
          body: JSON.stringify({ is_draft: false, published_at: releaseAtIso, publish_date: publishDate })
        });
        const raw = await updated.text();
        if (!updated.ok) throw new Error(`chapter_publish_${updated.status}: ${raw.slice(0, 300)}`);
        const rows = raw ? JSON.parse(raw) : [];
        if (!rows.length) throw new Error("Chapter status changed during publication.");
        const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(chapter.novel_id)}&select=id,title&limit=1`).catch(() => []);
        await createPublicNotification(env, {
          type: "release",
          title: `New Chapter: ${novels[0]?.title || "Novel"}`,
          body: `${chapter.title || "New chapter"} telah diterbitkan.`,
          novelId: chapter.novel_id,
          chapterId: chapter.id
        });
      }
      const completed = await updateReleaseSchedule(env, item.id, "processing", {
        status: "published", published_at: releaseAtIso, last_error: null
      });
      if (completed.length) published++;
    } catch (error) {
      const message = String(error?.message || error).slice(0, 1000);
      const nextStatus = attempts >= 5 ? "failed" : "pending";
      await updateReleaseSchedule(env, item.id, "processing", {
        status: nextStatus, started_at: null, last_error: message
      }).catch(() => {});
      failed++;
    }
  }
  return { claimedWeeklyRules: claimedRules.length, checked: due.length, published, failed };
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request);
    const url = new URL(request.url);

    if (request.headers.get("Origin") && headers["Access-Control-Allow-Origin"] === "null") {
      return json({ error: "Asal permintaan tidak diizinkan." }, 403, headers);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return json({ error: "Konfigurasi server belum lengkap." }, 500, headers);
    }

    const path = url.pathname.replace(/\/+$/, "") || "/";

    // Public website identity and administrator announcement.
    if (path === "/site-info" && request.method === "GET") {
      try {
        const rows = await readRows(env, "site_settings", "id=eq.true&select=tagline,site_notice,updated_at&limit=1");
        const row = rows[0] || {};
        return json({ settings: { tagline: row.tagline || "", siteNotice: row.site_notice || "", updatedAt: row.updated_at || null } }, 200,
          { ...headers, "Cache-Control": "public, max-age=60, stale-while-revalidate=300" });
      } catch (error) {
        return json({ error: "Gagal memuat informasi situs." }, 502, headers);
      }
    }

    if (path === "/admin/site-info" && request.method === "PATCH") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const parsed = await readJsonWithLimit(request, 12000);
        if (parsed.error) return json({ error: parsed.error }, 413, headers);
        const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
        const patch = {};
        if (Object.hasOwn(body, "tagline")) {
          const tagline = String(body.tagline || "").trim();
          if (tagline.length > 160) return json({ error: "Tagline maksimal 160 karakter." }, 400, headers);
          patch.tagline = tagline;
        }
        if (Object.hasOwn(body, "siteNotice")) {
          const siteNotice = String(body.siteNotice || "").trim();
          if (siteNotice.length > 4000) return json({ error: "Pengumuman maksimal 4.000 karakter." }, 400, headers);
          patch.site_notice = siteNotice;
        }
        if (!Object.keys(patch).length) return json({ error: "Tidak ada perubahan." }, 400, headers);
        patch.updated_at = new Date().toISOString();
        const rows = await writeRow(env, "site_settings", "PATCH", patch, "true");
        const row = rows[0];
        if (!row) return json({ error: "Pengaturan situs tidak ditemukan." }, 404, headers);
        return json({ settings: { tagline: row.tagline || "", siteNotice: row.site_notice || "", updatedAt: row.updated_at || null } }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan informasi situs.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if ((path === "/reader/comments" || path.startsWith("/reader/comments/")) && request.method !== "GET") {
      try {
        if (!(await allowReaderCommentMutation(request, env))) {
          return json({ error: "Terlalu banyak aktivitas komentar. Coba lagi sebentar." }, 429, { ...headers, "Retry-After": "60" });
        }
      } catch (error) {
        console.error("Reader comment rate limiter:", error);
        return json({ error: "Pembatasan aktivitas komentar sedang bermasalah. Coba lagi sebentar." }, 503, headers);
      }
    }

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

    if (path === "/complaints" && request.method === "POST") {
      try {
        const parsed = await readJsonWithLimit(request, 16 * 1024);
        if (parsed.error) return json({ error: parsed.error }, 413, headers);
        const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
        const name = typeof body.name === "string" ? body.name.trim() : "Pembaca NOCTERRA";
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
        if (!(await allowComplaintSubmission(request, env))) {
          return json({ error: "Terlalu banyak pengaduan. Coba lagi nanti." }, 429, headers);
        }
        const rows = await writeRow(env, "complaints", "POST", {
          name: name || "Pembaca NOCTERRA",
          subject,
          message
        });
        await createAdminActivityNotification(env, {
          type: "complaint",
          title: "Pesan baru masuk",
          body: `${name || "Pembaca NOCTERRA"} mengirim pesan: ${subject}`,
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
        const rows = await readRows(env, "complaints", "select=id,name,subject,message,created_at&order=created_at.desc&limit=200");
        const complaints = rows.map(row => ({
          id: row.id,
          sender: row.name || "Pembaca NOCTERRA",
          subject: row.subject || "",
          message: row.message || "",
          date: row.created_at ? new Date(row.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : ""
        }));
        return json({ complaints }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat laporan." }, 502, headers);
      }
    }

    if (path.startsWith("/admin/complaints/") && request.method === "DELETE") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const id = decodeURIComponent(path.slice("/admin/complaints/".length));
      if (!/^\d+$/.test(id)) return json({ error: "ID laporan tidak valid." }, 400, headers);
      try {
        const response = await supabaseRequest(env, `/rest/v1/complaints?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!response.ok) throw new Error(`complaint_delete_${response.status}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menghapus laporan." }, 502, headers);
      }
    }

    if (path === "/health-supabase" && request.method === "GET") {
      try {
        const response = await supabaseRequest(
          env,
          "/rest/v1/novels?select=id&limit=1"
        );
        if (!response.ok) {
          return json({ status: "error", httpStatus: response.status }, 502, headers);
        }
        return json({ status: "connected", service: "NOCTERRA API" }, 200, headers);
      } catch {
        return json({ status: "error", message: "Koneksi database gagal." }, 502, headers);
      }
    }

    if (path === "/auth/me" && request.method === "GET") {
      try {
        const user = await authenticate(request, env);
        if (!user) return json({ error: "Akses tidak terautentikasi." }, 401, headers);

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
        return json({ error: "Verifikasi akun gagal.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/profile" && request.method === "POST") {
      try {
        const user = await authenticate(request, env);
        if (!user) return json({ error: "Akses tidak terautentikasi." }, 401, headers);

        if (await isAdmin(env, user.id)) {
          return json({ error: "Akun administrator tidak dapat didaftarkan sebagai member." }, 403, headers);
        }

        const body = await request.json().catch(() => null);
        const penName = typeof body?.pen_name === "string"
          ? body.pen_name.trim().replace(/\s+/gu, " ")
          : "";
        const emblem = typeof body?.emblem === "string" ? body.emblem.trim() : "quill";

        if (!validPenName(penName)) {
          return json({ error: "Pen Name harus terdiri dari 3–24 karakter dan hanya boleh berisi huruf, angka, serta spasi." }, 400, headers);
        }

        if (!ALLOWED_EMBLEMS.has(emblem)) {
          return json({ error: "Profile Sigil tidak valid." }, 400, headers);
        }

        const existing = await findMember(env, user.id);
        if (existing) return json({ error: "Profil anggota sudah terdaftar", member: existing }, 409, headers);

        const duplicateResponse = await supabaseRequest(
          env,
          `/rest/v1/members?pen_name=ilike.${encodeURIComponent(penName)}&select=id&limit=1`
        );
        if (!duplicateResponse.ok) {
          return json({ error: "Gagal memeriksa ketersediaan Pen Name.", httpStatus: duplicateResponse.status }, 502, headers);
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
          return json({ error: "Gagal membuat profil member.", httpStatus: insertResponse.status, detail: resultText.slice(0, 400) }, 502, headers);
        }

        const rows = resultText ? JSON.parse(resultText) : [];
        await createAdminActivityNotification(env, {
          type: "member",
          title: "Wanderer baru bergabung",
          body: `${penName} baru saja mendaftarkan akun NOCTERRA.`,
        });
        return json({ success: true, member: rows[0] || null }, 201, headers);
      } catch (error) {
        return json({ error: "Pembuatan profil gagal.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/profile" && request.method === "PATCH") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return auth.error;
        const body = await request.json().catch(() => null);
        const penName = typeof body?.pen_name === "string" ? body.pen_name.trim().replace(/\s+/gu, " ") : auth.member.pen_name;
        const emblem = typeof body?.emblem === "string" ? body.emblem.trim() : (auth.member.emblem || "quill");
        if (!validPenName(penName)) return json({ error: "Pen Name harus terdiri dari 3–24 karakter dan hanya boleh berisi huruf, angka, serta spasi." }, 400, headers);
        if (!ALLOWED_EMBLEMS.has(emblem)) return json({ error: "Profile Sigil tidak valid." }, 400, headers);

        const nameChanged = penName.toLocaleLowerCase() !== String(auth.member.pen_name || "").toLocaleLowerCase();
        if (nameChanged) {
          const lastChanged = auth.member.pen_name_changed_at ? Date.parse(auth.member.pen_name_changed_at) : 0;
          const nextAllowed = lastChanged + 30 * 24 * 60 * 60 * 1000;
          if (lastChanged && Date.now() < nextAllowed) {
            return json({ error: `Nama pena hanya dapat diganti sekali setiap 30 hari. Kamu dapat menggantinya lagi pada ${new Date(nextAllowed).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "long", timeStyle: "short" })}.`, next_change_at: new Date(nextAllowed).toISOString() }, 429, headers);
          }
          const duplicateResponse = await supabaseRequest(env, `/rest/v1/members?pen_name=ilike.${encodeURIComponent(penName)}&id=neq.${encodeURIComponent(auth.member.id)}&select=id&limit=1`);
          if (!duplicateResponse.ok) return json({ error: "Gagal memeriksa ketersediaan Pen Name.", httpStatus: duplicateResponse.status }, 502, headers);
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
        if (!saved.ok) return json({ error: "Gagal menyimpan perubahan profil.", httpStatus: saved.status, detail: savedText.slice(0, 300) }, 502, headers);
        const rows = savedText ? JSON.parse(savedText) : [];
        return json({ success: true, member: rows[0] || null }, 200, headers);
      } catch (error) {
        return json({ error: "Pembaruan profil gagal.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/public-profile" && request.method === "GET") {
      try {
        const penName = (url.searchParams.get("pen_name") || "").trim().replace(/\s+/gu, " ");
        if (!penName || penName.length > 24) return json({ error: "Nama member tidak valid." }, 400, headers);
        const matches = await readRows(env, "members", `select=id,pen_name,emblem,read_count,read_chapter_ids&pen_name=ilike.${encodeURIComponent(penName)}&limit=1`);
        const member = matches[0];
        if (!member) return json({ error: "Profil member tidak ditemukan." }, 404, headers);

        const count = Number.isFinite(Number(member.read_count))
          ? Number(member.read_count)
          : (Array.isArray(member.read_chapter_ids) ? member.read_chapter_ids.length : 0);

        // Hitung peringkat langsung via Count header dari PostgREST
        const higherRes = await supabaseRequest(
          env,
          `/rest/v1/members?select=id&read_count=gt.${count}`,
          { headers: { Prefer: "count=exact", Range: "0-0" } }
        );
        const contentRange = higherRes.headers.get("Content-Range") || "";
        const totalHigher = Number(contentRange.split("/")[1] || 0);
        const rank = totalHigher + 1;

        return json({ profile: { penName: member.pen_name, emblem: member.emblem || "quill", readCount: count, rank } }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat profil member.", detail: String(error.message || "") }, 502, headers);
      }
    }

    // ==========================================
    // LEADERBOARD PUBLIK (DIURUTKAN DI DATABASE)
    // ==========================================
    if (path === "/leaderboard" && request.method === "GET") {
      const requestedPeriod = url.searchParams.get("period") || "realtime";
      if (requestedPeriod === "weekly" || requestedPeriod === "monthly") {
        try {
          // Periode leaderboard mengikuti kalender WIB (UTC+7), bukan rolling window.
          const now = new Date();
          const wibParts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Jakarta",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
          }).formatToParts(now);
          const part = type => wibParts.find(item => item.type === type)?.value;
          const year = Number(part("year"));
          const month = Number(part("month"));
          const day = Number(part("day"));
          const localDate = new Date(Date.UTC(year, month - 1, day));
          const mondayOffset = (localDate.getUTCDay() + 6) % 7;
          const startDate = requestedPeriod === "weekly"
            ? new Date(Date.UTC(year, month - 1, day - mondayOffset))
            : new Date(Date.UTC(year, month - 1, 1));
          // WIB adalah UTC+7; simpan batas periode sebagai timestamp UTC.
          const since = new Date(startDate.getTime() - 7 * 60 * 60 * 1000).toISOString();
          const [reads, members, adminRows] = await Promise.all([
            readRows(env, "member_read_chapters", `select=user_id,chapter_id,read_at&read_at=gte.${encodeURIComponent(since)}&order=read_at.desc&limit=20000`),
            readRows(env, "members", "select=id,auth_user_id,pen_name,emblem&limit=10000"),
            readRows(env, "admin_users", "select=user_id")
          ]);
          const adminAuthIds = new Set(adminRows.map(row => String(row.user_id || "")));
          const excludedMemberIds = new Set(["5add7b26-5687-4bbc-8c23-c8d94151dc4e"]);
          const memberByAuthId = new Map(members.map(member => [String(member.auth_user_id || ""), member]));
          const chapterSets = new Map();
          for (const read of reads) {
            const authId = String(read.user_id || "");
            const member = memberByAuthId.get(authId);
            if (!member || adminAuthIds.has(authId) || excludedMemberIds.has(String(member.id)) || !read.chapter_id) continue;
            if (!chapterSets.has(authId)) chapterSets.set(authId, new Set());
            chapterSets.get(authId).add(String(read.chapter_id));
          }
          const leaderboard = [...chapterSets.entries()].map(([authId, chapters]) => {
            const member = memberByAuthId.get(authId);
            return { id: member.id, penName: member.pen_name || "Wanderer", emblem: member.emblem || "quill", readCount: chapters.size };
          }).sort((a,b) => b.readCount - a.readCount || a.penName.localeCompare(b.penName, "id")).slice(0,100);
          return json({ period: requestedPeriod, periodStart: since, timezone: "Asia/Jakarta", leaderboard }, 200, { ...headers, "Cache-Control": "no-store" });
        } catch (error) {
          return json({ error: "Gagal memuat leaderboard berkala.", detail: String(error.message || "") }, 502, headers);
        }
      }
      try {
        const [rows, adminRows] = await Promise.all([
          readRows(
            env,
            "members",
            "select=id,auth_user_id,pen_name,emblem,read_count&order=read_count.desc,pen_name.asc&limit=100"
          ),
          readRows(env, "admin_users", "select=user_id")
        ]);
        // admin_users menyimpan auth user ID, bukan members.id.
        const adminAuthUserIds = new Set(adminRows.map(row => String(row.user_id || "")).filter(Boolean));
        // Pengecualian permanen akun member pemilik NOCTERRA dari ranking pembaca.
        // Tetap dikecualikan meskipun akun tersebut memperoleh XP atau hak admin berubah.
        const rankingExcludedMemberIds = new Set([
          "5add7b26-5687-4bbc-8c23-c8d94151dc4e"
        ]);
        const readerRows = rows.filter(row =>
          !adminAuthUserIds.has(String(row.auth_user_id || "")) &&
          !rankingExcludedMemberIds.has(String(row.id))
        );
        const entries = readerRows.map(r => ({
          id: r.id,
          penName: r.pen_name,
          emblem: r.emblem || "quill",
          readCount: Math.max(0, Number(r.read_count || 0))
        }));

        return json({ leaderboard: entries }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat leaderboard.", detail: String(error.message || "") }, 502, headers);
      }
    }

    // ==========================================
    // PROTECTED CHAPTER CONTENT
    // ==========================================
    const chapterContentMatch = path.match(/^\/chapters\/([^/]+)\/content$/);
    if (chapterContentMatch && request.method === "GET") {
      let setCookie = null;
      try {
        const chapterId = decodeURIComponent(chapterContentMatch[1]);
        if (!chapterId || chapterId.length > 200) {
          return json({ error: "Invalid chapter ID." }, 400, headers);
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
          return json({ error: "Chapter not found or not yet published." }, 404, headers);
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
              error: "The limit of 5 free chapters has been reached. Masuk atau daftar sebagai member untuk melanjutkan membaca.",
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
        return json({ error: "Gagal memverifikasi akses chapter.", detail: String(error.message || "") }, 502, responseHeaders);
      }
    }

    if (path === "/novel-read-events" && request.method === "POST") {
      try {
        if (env.NOCTERRA_RATE_LIMITER && typeof env.NOCTERRA_RATE_LIMITER.limit === "function") {
          const rateKey = `novel-read-event:${request.headers.get("CF-Connecting-IP") || "unknown"}`;
          const rate = await env.NOCTERRA_RATE_LIMITER.limit({ key: rateKey });
          if (rate?.success !== true) return json({ error: "Terlalu banyak aktivitas dalam waktu singkat. Coba lagi sebentar." }, 429, headers);
        }
        const parsed = await readJsonWithLimit(request, 8192);
        if (parsed.error) return json({ error: parsed.error }, 413, headers);
        const body = parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body) ? parsed.body : {};
        const novelId = String(body.novelId || "").trim();
        const eventType = String(body.eventType || "");
        const chapterId = body.chapterId ? String(body.chapterId).trim() : null;
        const sessionKey = String(body.sessionKey || "").trim();
        if (!novelId || novelId.length > 160 || !["visit", "read"].includes(eventType) ||
            !/^[a-f0-9]{36,128}$/i.test(sessionKey) || (eventType === "read" && !chapterId)) {
          return json({ error: "Data aktivitas baca tidak valid." }, 400, headers);
        }

        const novels = await readRows(env, "novels",
          `id=eq.${encodeURIComponent(novelId)}&select=id,is_draft&limit=1`);
        if (!novels.length || novels[0].is_draft === true) return json({ error: "Novel tidak ditemukan." }, 404, headers);
        if (chapterId) {
          const chapters = await readRows(env, "chapters",
            `id=eq.${encodeURIComponent(chapterId)}&novel_id=eq.${encodeURIComponent(novelId)}&select=id,is_draft&limit=1`);
          if (!chapters.length || chapters[0].is_draft === true) return json({ error: "Chapter not found." }, 404, headers);
        }

        let userId = null;
        if (request.headers.get("Authorization")) {
          const user = await authenticate(request, env);
          if (!user) return json({ error: "Sesi login tidak valid." }, 401, headers);
          userId = user.id;
        }
        const identity = userId ? `user:${userId}` : `session:${sessionKey}`;
        const dedupeKey = await sha256Hex([eventType, novelId, chapterId || "", identity].join("|"));
        const response = await supabaseRequest(env,
          "/rest/v1/novel_read_events?on_conflict=dedupe_key", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Prefer: "resolution=ignore-duplicates,return=representation"
            },
            body: JSON.stringify({
              novel_id: novelId, chapter_id: chapterId, event_type: eventType,
              session_key: sessionKey, user_id: userId, dedupe_key: dedupeKey
            })
          });
        const raw = await response.text();
        if (!response.ok) throw new Error(`novel_read_event_${response.status}: ${raw.slice(0, 300)}`);
        const rows = raw ? JSON.parse(raw) : [];
        return json({ success: true, recorded: rows.length > 0 }, rows.length ? 201 : 200, headers);
      } catch (error) {
        return json({ error: "Gagal mencatat aktivitas baca.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/novel-reader-counts" && request.method === "GET") {
      try {
        const events = await readRowsPaged(env, "novel_read_events",
          "select=novel_id,event_type,user_id,session_key&order=id.asc");
        const counts = {};
        for (const event of events) {
          const id = String(event.novel_id || "");
          if (!id) continue;
          if (!counts[id]) counts[id] = { reads: 0, visits: 0, uniqueReaders: 0, _readers: new Set() };
          if (event.event_type === "read") counts[id].reads++;
          if (event.event_type === "visit") counts[id].visits++;
          const identity = event.user_id ? `user:${event.user_id}` : (event.session_key ? `session:${event.session_key}` : "");
          if (identity) counts[id]._readers.add(identity);
        }
        for (const metric of Object.values(counts)) {
          metric.uniqueReaders = metric._readers.size;
          delete metric._readers;
        }
        return json({ counts }, 200, { ...headers, "Cache-Control": "no-store, no-cache, must-revalidate" });
      } catch (error) {
        return json({ error: "Gagal memuat jumlah pembaca novel.", detail: String(error.message || "") }, 502, headers);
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

          // Admin must see the complete chapter catalogue, including drafts.
          // Use explicit Range pagination so Supabase/PostgREST max_rows settings
          // cannot silently truncate the admin editor to the first few chapters.
          chapterRows = await readRowsPaged(
            env,
            "chapters",
            `select=id,novel_id,number,title,category,publish_date,published_at,is_draft,appreciations,created_at&novel_id=in.(${encodeURIComponent(ids)})${chapterFilter}&order=number.asc`,
            1000
          );
        }

        const upcomingRows = await readRows(env, "upcoming_realms", "select=id,title,description,image,status,created_at,updated_at&order=created_at.asc").catch(() => []);
        return json({
          novels: novelRows.map(mapNovel),
          chapters: chapterRows.map(row => mapChapter(row, false)),
          upcomingRealms: upcomingRows.map(row => ({ id: row.id, title: row.title, description: row.description || "", image: row.image || "", status: row.status || "Coming Soon", createdAt: row.created_at || null, updatedAt: row.updated_at || null }))
        }, 200, headers);
      } catch (error) {
        return json({
          error: "Gagal memuat pustaka.",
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
        return json({ error: "Metode permintaan tidak diizinkan." }, 405, headers);
      } catch (error) {
        return json({ error: "Gagal mengelola Upcoming Realms.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/admin/stats" && request.method === "GET") {
      try {
        const auth = await requireAdmin(request, env);
        if (auth.error) return withCors(auth.error, headers);

        const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400000).toISOString();
        const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86400000).toISOString();

        const [members, novels, chapters, recentReads, comments, readEvents30d, appreciations30d] = await Promise.all([
          readRows(env, "members", "select=id,auth_user_id,pen_name&limit=10000"),
          readRows(env, "novels", "select=id,title,is_draft&limit=500"),
          readRows(env, "chapters", "select=id,novel_id,is_draft&limit=5000"),
          readRows(env, "member_read_chapters", `select=user_id,chapter_id,read_at&read_at=gte.${encodeURIComponent(sevenDaysAgoIso)}&order=read_at.desc&limit=5000`),
          readRows(env, "reader_comments", "select=id&limit=10000"),
          readRows(env, "novel_read_events", `select=event_type,user_id,session_key,novel_id,chapter_id,created_at&created_at=gte.${encodeURIComponent(thirtyDaysAgoIso)}&order=created_at.desc&limit=10000`),
          readRows(env, "chapter_appreciations", `select=member_id,created_at&created_at=gte.${encodeURIComponent(thirtyDaysAgoIso)}&order=created_at.desc&limit=10000`)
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

        const readerActivity = new Map();
        const dailyRetention = Array.from({ length: 30 }, (_, index) => {
          const date = new Date(now - (29 - index) * dayMs);
          date.setUTCHours(0, 0, 0, 0);
          return { date: date.toISOString().slice(0, 10), reads: 0, readers: new Set() };
        });
        const retentionDayMap = new Map(dailyRetention.map(day => [day.date, day]));
        const memberReaders30d = new Set();
        for (const event of readEvents30d) {
          if (event.event_type !== "read") continue;
          const identity = event.user_id ? `member:${event.user_id}` : (event.session_key ? `guest:${event.session_key}` : "");
          if (!identity) continue;
          const ts = event.created_at ? new Date(event.created_at).getTime() : 0;
          const dayKey = ts ? new Date(ts).toISOString().slice(0, 10) : "";
          const day = retentionDayMap.get(dayKey);
          if (day) { day.reads += 1; day.readers.add(identity); }
          if (event.user_id) {
            // Read events store the Supabase auth user ID, while
            // chapter_appreciations.member_id references members.id.
            const member = memberByAuthId.get(event.user_id);
            if (member?.id) memberReaders30d.add(member.id);
          }
          if (!readerActivity.has(identity)) readerActivity.set(identity, new Set());
          if (dayKey) readerActivity.get(identity).add(dayKey);
        }
        const returningReaders30d = [...readerActivity.values()].filter(days => days.size >= 2).length;
        const identifiedReaders30d = readerActivity.size;
        const appreciatedMembers30d = new Set(appreciations30d.map(row => row.member_id).filter(memberId => memberId && memberReaders30d.has(memberId)));
        const memberAppreciationRate30d = memberReaders30d.size
          ? Math.round((appreciatedMembers30d.size / memberReaders30d.size) * 1000) / 10
          : 0;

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
          retention: {
            periodDays: 30,
            identifiedReaders: identifiedReaders30d,
            returningReaders: returningReaders30d,
            returningRate: identifiedReaders30d ? Math.round((returningReaders30d / identifiedReaders30d) * 1000) / 10 : 0,
            memberReaders: memberReaders30d.size,
            appreciatedMembers: appreciatedMembers30d.size,
            appreciationActions: appreciations30d.length,
            appreciationRate: memberAppreciationRate30d,
            daily: dailyRetention.map(day => ({ date: day.date, reads: day.reads, readers: day.readers.size }))
          },
          topNovels,
          recentActivity
        }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat statistik admin.", detail: String(error.message || "") }, 502, headers);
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
            return json({ error: "ID, judul, dan author wajib diisi." }, 400, headers);
          }

          const archiveNumberResponse = await supabaseRequest(env, "/rest/v1/rpc/nocterra_next_archive_number", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}"
          });
          if (!archiveNumberResponse.ok) {
            throw new Error(`realm_number_sequence_${archiveNumberResponse.status}; apply supabase_realm_sequence.sql first`);
          }
          const archiveNumberValue = await archiveNumberResponse.json();
          const archiveNumber = Number(archiveNumberValue);
          if (!Number.isSafeInteger(archiveNumber) || archiveNumber < 1) {
            throw new Error("Invalid Realm archive number returned by Supabase sequence.");
          }
          row.archive_number = archiveNumber;
          row.lore_designation = realmDesignationForNumber(archiveNumber);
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
          const beforeRows = await readRows(env, "novels", `id=eq.${encodeURIComponent(id)}&select=id,title,is_draft,announcements,archive_number&limit=1`);
          const beforeNovel = beforeRows[0] || null;
          const row = novelPatchToRow(body);
          if (beforeNovel?.archive_number != null) row.lore_designation = realmDesignationForNumber(beforeNovel.archive_number);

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
          error: "Operasi novel gagal.",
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
          return json({ error: "ID, novel, and chapter title are required." }, 400, headers);
        }

        const rows = await writeRow(env, "chapters", "POST", row);
        if (!row.is_draft) {
          const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(row.novel_id)}&select=id,title&limit=1`).catch(() => []);
          const novelTitle = novels[0]?.title || "Novel";
          await createPublicNotification(env, {
            type: "release",
            title: `New Chapter: ${novelTitle}`,
            body: `${row.title} telah diterbitkan.`,
            novelId: row.novel_id,
            chapterId: row.id
          });
        }
        return json({ chapter: mapChapter(rows[0]) }, 201, headers);
      } catch (error) {
        return json({
          error: "Gagal menyimpan chapter.",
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
            // Mengubah bab terbit menjadi draf memang melepas status publikasinya.
            row.published_at = null;
            row.publish_date = "Draf";
          } else if (beforeChapter?.is_draft === true) {
            // Timestamp baru hanya diberikan saat draf pertama kali diterbitkan.
            row.published_at = new Date().toISOString();
            row.publish_date = new Date(row.published_at).toLocaleDateString("id-ID", {
              day: "numeric", month: "short", year: "numeric"
            });
          } else {
            // Revisi bab yang sudah terbit bukan rilisan baru: pertahankan tanggal publikasi asli.
            delete row.published_at;
            delete row.publish_date;
          }
        }

        if (!Object.keys(row).length) {
          return json({ error: "Tidak ada perubahan yang dikirim." }, 400, headers);
        }

        const rows = await writeRow(env, "chapters", "PATCH", row, id);
        if (!rows.length) return json({ error: "Chapter tidak ditemukan." }, 404, headers);

        const updatedChapter = rows[0];
        if (beforeChapter?.is_draft === true && updatedChapter.is_draft === false) {
          const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(updatedChapter.novel_id)}&select=id,title&limit=1`).catch(() => []);
          await createPublicNotification(env, {
            type: "release",
            title: `New Chapter: ${novels[0]?.title || "Novel"}`,
            body: `${updatedChapter.title} telah diterbitkan.`,
            novelId: updatedChapter.novel_id,
            chapterId: updatedChapter.id
          });
        }

        return json({ chapter: mapChapter(updatedChapter) }, 200, headers);
      } catch (error) {
        return json({
          error: "Gagal memperbarui chapter.",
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
          error: "Gagal menghapus chapter.",
          detail: String(error.message || "")
        }, 502, headers);
      }
    }

    // ==========================================
    // MEMBER HONOURS (SERVER-VERIFIED DEEDS & EPITHETS)
    // ==========================================
    if (path === "/members/honours" && request.method === "GET") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);

        const [history, comments] = await Promise.all([
          readRows(env, "member_read_chapters", `select=chapter_id&user_id=eq.${encodeURIComponent(auth.user.id)}&limit=10000`),
          readRows(env, "reader_comments", "select=author_user_id,replies&limit=10000")
        ]);
        const chapterCount = new Set(history.map(row => String(row.chapter_id || "")).filter(Boolean)).size;
        const novelRows = await readRows(env, "novels", "select=id&limit=10000");
        const validNovelIds = new Set(novelRows.map(row => String(row.id)));
        const savedCount = Array.isArray(auth.member.bookmarks)
          ? new Set(auth.member.bookmarks.map(String).filter(id => validNovelIds.has(id))).size
          : 0;
        let commentCount = 0;
        let replyCount = 0;
        for (const comment of comments) {
          if (comment.author_user_id === auth.user.id) commentCount += 1;
          for (const reply of (Array.isArray(comment.replies) ? comment.replies : [])) {
            if ((reply.authorUserId || reply.author_user_id || null) === auth.user.id) replyCount += 1;
          }
        }
        const metrics = { chapters: chapterCount, saved: savedCount, comments: commentCount, replies: replyCount };
        const deedRules = [
          ["first-leaf", "deed", "chapters", 1], ["steady-reader", "deed", "chapters", 50],
          ["deep-chronicle", "deed", "chapters", 250], ["realm-keeper", "deed", "saved", 5],
          ["first-voice", "deed", "comments", 1]
        ];
        const epithetRules = [
          ["page-turner", "epithet", "chapters", 100], ["realm-walker", "epithet", "saved", 10],
          ["archive-voice", "epithet", "comments", 25], ["steadfast-witness", "epithet", "chapters", 1000],
        ];
        const rules = [...deedRules, ...epithetRules];
        const earned = rules.filter(([id, type, metric, goal]) => metrics[metric] >= goal).map(([id, type]) => ({ id, honour_type: type }));
        if (earned.length) {
          const upsert = await supabaseRequest(env, "/rest/v1/member_honours?on_conflict=user_id,honour_type,honour_id", {
            method: "POST",
            headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" },
            body: JSON.stringify(earned.map(item => ({ user_id: auth.user.id, honour_type: item.honour_type, honour_id: item.id })))
          });
          if (!upsert.ok) throw new Error(`member_honours_upsert_${upsert.status}: ${(await upsert.text()).slice(0, 250)}`);
        }
        const records = await readRows(env, "member_honours", `select=honour_type,honour_id,earned_at&user_id=eq.${encodeURIComponent(auth.user.id)}&order=earned_at.asc&limit=100`);
        return json({ success: true, metrics, honours: records }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat penghargaan Wanderer.", detail: String(error.message || "") }, 502, headers);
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
          const requestedBookmarks = Array.isArray(body.bookmarks) ? [...new Set(body.bookmarks.map(String))] : [];
          const novelRows = await readRows(env, "novels", "select=id&limit=10000");
          const validNovelIds = new Set(novelRows.map(novel => String(novel.id)));
          row.bookmarks = requestedBookmarks.filter(id => validNovelIds.has(id));
        }
        // Reading progress is canonical in member_read_chapters. Its database trigger
        // owns members.read_chapter_ids and members.read_count; never overwrite
        // those derived fields from a potentially stale browser snapshot.
        if (Object.hasOwn(body || {}, "readingSeconds")) {
          const seconds = Number(body.readingSeconds);
          if (!Number.isFinite(seconds) || seconds < 0) {
            return json({ error: "Durasi membaca tidak valid." }, 400, headers);
          }
          row.reading_seconds = Math.min(Math.floor(seconds), 2147483647);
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
        return json({ error: "Gagal menyimpan aktivitas member.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/reading-history" && request.method === "GET") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const url = new URL(request.url);
        const rawOffset = Number(url.searchParams.get("offset") || 0);
        const rawLimit = Number(url.searchParams.get("limit") || 25);
        const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
        const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 25;
        const rows = await readRows(
          env,
          "member_read_chapters",
          `select=id,chapter_id,read_at,paragraph_id&user_id=eq.${encodeURIComponent(auth.user.id)}&order=read_at.desc&limit=${limit}&offset=${offset}`
        );
        return json({ history: rows }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat riwayat membaca.", detail: String(error.message || "") }, 502, headers);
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
          return json({ error: "Invalid chapter ID." }, 400, headers);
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
        return json({ error: "Gagal menghapus riwayat membaca.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/members/reading-history" && request.method === "POST") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const body = await request.json().catch(() => null);
        const chapterId = String(body?.chapterId || "").trim();
        if (!chapterId || chapterId.length > 200) {
          return json({ error: "Invalid chapter ID." }, 400, headers);
        }

        const validChapter = await readRows(
          env,
          "chapters",
          `select=id,is_draft&id=eq.${encodeURIComponent(chapterId)}&limit=1`
        );
        if (!validChapter.length || validChapter[0].is_draft === true) {
          return json({ error: "Chapter tidak ditemukan atau belum dipublikasikan." }, 404, headers);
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
        return json({ error: "Gagal menyimpan riwayat membaca.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/comments" && request.method === "GET") {
      try {
        const chapterId = url.searchParams.get("chapter_id");
        const filter = chapterId ? `&chapter_id=eq.${encodeURIComponent(chapterId)}` : "";
        let publishedChapterIds;
        if (chapterId) {
          publishedChapterIds = await isPublishedChapter(env, chapterId) ? new Set([String(chapterId)]) : new Set();
        } else {
          const chapters = await readRowsPaged(env, "chapters", "select=id&is_draft=eq.false", 1000);
          publishedChapterIds = new Set(chapters.map(chapter => String(chapter.id)));
        }
        const rows = await readRows(env, "reader_comments", `select=*&order=created_at.asc${filter}`);
        const visibleRows = rows.filter(row => publishedChapterIds.has(String(row.chapter_id)));
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "").trim();
        const viewer = token ? await authenticate(request, env) : null;
        return json({ comments: visibleRows.map(row => mapReaderComment(row, viewer?.id || null)) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat komentar.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/comments" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => null);
        const text = String(body?.text || "").trim();
        const chapterId = String(body?.chapterId || "").trim();
        if (!text || text.length > 3000 || !chapterId) return json({ error: "Chapter dan komentar wajib diisi (maksimal 3.000 karakter)." }, 400, headers);
        let user = null, member = null, admin = false;
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
        if (token) {
          user = await authenticate(request, env);
          if (!user) return json({ error: "Sesi login tidak valid." }, 401, headers);
          admin = await isAdmin(env, user.id);
          if (!admin) member = await findMember(env, user.id);
        }
        const chapterRows = await readRows(env, "chapters", `id=eq.${encodeURIComponent(chapterId)}&select=id,novel_id,is_draft&limit=1`);
        if (!chapterRows.length || chapterRows[0].is_draft !== false) return json({ error: "Chapter tidak ditemukan." }, 404, headers);
        const now = new Date().toISOString();
        const memberReadCount = Number(member?.read_count ?? (Array.isArray(member?.read_chapter_ids) ? member.read_chapter_ids.length : 0));
        const row = {
          id: "rc_" + crypto.randomUUID(),
          novel_id: chapterRows[0].novel_id,
          chapter_id: chapterId,
          paragraph_id: body?.paragraphId ? String(body.paragraphId).slice(0, 120) : null,
          author_name: admin ? "Nocterra Kurator" : (member?.pen_name || "Pembaca_Anonim"),
          author_emblem: admin ? "quill" : (member?.emblem || "quill"),
          author_tier: admin ? 9 : tierFromReadCount(memberReadCount),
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
                title: "New comment from a reader",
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
        return json({ error: "Gagal menyimpan komentar.", detail: String(error.message || "") }, 502, headers);
      }
    }

    const nestedReplyCreateMatch = path.match(/^\/reader\/comments\/([^/]+)\/replies\/([^/]+)\/reply$/);
    if (nestedReplyCreateMatch && request.method === "POST") {
      const auth = await requireMember(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const commentId = decodeURIComponent(nestedReplyCreateMatch[1]);
        const replyPath = decodeURIComponent(nestedReplyCreateMatch[2]);
        const body = await request.json().catch(() => null);
        const text = String(body?.text || "").trim();
        if (!text || text.length > 2000) return json({ error: "Balasan wajib diisi (maksimal 2000 karakter)." }, 400, headers);
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length || !(await isPublishedChapter(env, rows[0].chapter_id))) return json({ error: "Komentar utama tidak ditemukan." }, 404, headers);
        if (!findNestedReaderReply(rows[0].replies, replyPath)) return json({ error: "Balasan tujuan tidak ditemukan." }, 404, headers);
        const member = await findMember(env, auth.user.id);
        const reply = {
          id: "rep_" + crypto.randomUUID(),
          authorName: member?.pen_name || "Pembaca_Anonim",
          authorEmblem: member?.emblem || "quill",
          authorTier: tierFromReadCount(Number(member?.read_count || 0)),
          authorUserId: auth.user.id,
          text,
          isSpoiler: body?.isSpoiler === true,
          likes: [],
          replies: [],
          createdAt: Date.now(),
          timestamp: "Baru saja"
        };
        const updatedRow = await mutateReaderComment(env, {
          p_comment_id: commentId, p_action: "add_nested_reply", p_actor_id: auth.user.id,
          p_reply: reply, p_reply_id: replyPath, p_text: null, p_is_spoiler: null
        });
        if (!updatedRow) return json({ error: "Balasan tujuan tidak ditemukan." }, 404, headers);
        return json({ comment: mapReaderComment(updatedRow, auth.user.id) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal mengirim balasan.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path.match(/^\/reader\/comments\/[^/]+\/reply$/) && request.method === "POST") {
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
        if (!rows.length || !(await isPublishedChapter(env, rows[0].chapter_id))) return json({ error: "Komentar tidak ditemukan." }, 404, headers);
        const memberReadCount = Number(member?.read_count ?? (Array.isArray(member?.read_chapter_ids) ? member.read_chapter_ids.length : 0));
        const reply = {
          id: "rep_" + crypto.randomUUID(),
          authorName: admin ? "Nocterra Kurator" : (member?.pen_name || "Pembaca_Anonim"),
          authorEmblem: admin ? "quill" : (member?.emblem || "quill"),
          authorTier: admin ? 9 : tierFromReadCount(memberReadCount),
          authorUserId: user?.id || null,
          text,
          isSpoiler: body?.isSpoiler === true,
          likes: [],
          createdAt: Date.now(),
          timestamp: "Baru saja"
        };
        const updatedRow = await mutateReaderComment(env, {
          p_comment_id: commentId, p_action: "add_reply", p_actor_id: user?.id || null,
          p_reply: reply, p_reply_id: null, p_text: null, p_is_spoiler: null
        });
        if (!updatedRow) return json({ error: "Komentar tidak ditemukan." }, 404, headers);

        const commentOwnerId = rows[0].author_user_id || null;
        if (commentOwnerId && commentOwnerId !== (user?.id || null)) {
          const notification = {
            id: "rn_" + crypto.randomUUID(),
            type: "reply",
            title: "Your comment received a reply",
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

        return json({ comment: mapReaderComment(updatedRow, user?.id || null) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal mengirim balasan.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (/^\/reader\/comments\/[^/]+\/like$/.test(path) && request.method === "POST") {
      const likeUser = await authenticate(request, env);
      if (!likeUser) return json({ error: "Sign-in is required to like a comment." }, 401, headers);
      const auth = { user: likeUser };
      const commentId = decodeURIComponent(path.slice("/reader/comments/".length, -"/like".length));
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length || !(await isPublishedChapter(env, rows[0].chapter_id))) return json({ error: "Komentar tidak ditemukan." }, 404, headers);
        const wasLiked = (Array.isArray(rows[0].likes) ? rows[0].likes : []).includes(auth.user.id);
        const updatedRow = await mutateReaderComment(env, {
          p_comment_id: commentId, p_action: "toggle_comment_like", p_actor_id: auth.user.id,
          p_reply: null, p_reply_id: null, p_text: null, p_is_spoiler: null
        });
        if (!updatedRow) return json({ error: "Komentar tidak ditemukan." }, 404, headers);
        const isLiked = (Array.isArray(updatedRow.likes) ? updatedRow.likes : []).includes(auth.user.id);
        return json({ comment: mapReaderComment(updatedRow, auth.user.id), liked: isLiked }, 200, headers);
      } catch (error) { return json({ error: "Gagal memperbarui apresiasi komentar.", detail: String(error.message || "") }, 502, headers); }
    }

    const replyActionMatch = path.match(/^\/reader\/comments\/([^/]+)\/replies\/([^/+]+)(?:\/(like))?$/);
    if (replyActionMatch) {
      let auth;
      if (replyActionMatch[3] === "like" && request.method === "POST") {
        const likeUser = await authenticate(request, env);
        if (!likeUser) return json({ error: "Sign-in is required to like a reply." }, 401, headers);
        auth = { user: likeUser };
      } else {
        auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
      }
      const commentId = decodeURIComponent(replyActionMatch[1]);
      const replyId = decodeURIComponent(replyActionMatch[2]);
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length || !(await isPublishedChapter(env, rows[0].chapter_id))) return json({ error: "Komentar utama tidak ditemukan." }, 404, headers);
        const replies = Array.isArray(rows[0].replies) ? rows[0].replies : [];
        const existingReply = findNestedReaderReply(replies, replyId);
        if (!existingReply) return json({ error: "Balasan tidak ditemukan." }, 404, headers);
        let action, nextText = null, nextSpoiler = null;
        if (replyActionMatch[3] === "like") {
          if (request.method !== "POST") return json({ error: "Metode permintaan tidak diizinkan." }, 405, headers);
          action = "toggle_reply_like";
        } else {
          if ((existingReply.authorUserId || existingReply.author_user_id || null) !== auth.user.id) return json({ error: "Kamu hanya dapat mengubah balasan milikmu sendiri." }, 403, headers);
          if (request.method === "PATCH") {
            action = "edit_reply";
            const body = await request.json().catch(() => null);
            if (Object.prototype.hasOwnProperty.call(body || {}, "text")) {
              nextText = String(body?.text || "").trim();
              if (!nextText || nextText.length > 2000) return json({ error: "Balasan wajib diisi (maksimal 2000 karakter)." }, 400, headers);
            }
            if (Object.prototype.hasOwnProperty.call(body || {}, "isSpoiler")) nextSpoiler = body.isSpoiler === true;
          } else if (request.method === "DELETE") action = "delete_reply";
          else return json({ error: "Metode permintaan tidak diizinkan." }, 405, headers);
        }
        const updatedRow = await mutateReaderComment(env, {
          p_comment_id: commentId, p_action: action, p_actor_id: auth.user.id,
          p_reply: null, p_reply_id: replyId, p_text: nextText, p_is_spoiler: nextSpoiler
        });
        if (!updatedRow) return json({ error: "Balasan tidak ditemukan." }, 404, headers);
        const updatedReply = findNestedReaderReply(updatedRow.replies, replyId);
        const liked = action === "toggle_reply_like" && (Array.isArray(updatedReply?.likes) ? updatedReply.likes : []).includes(auth.user.id);
        return json({ comment: mapReaderComment(updatedRow, auth.user.id), ...(action === "toggle_reply_like" ? { liked } : {}) }, 200, headers);
      } catch (error) { return json({ error: "Operasi balasan gagal.", detail: String(error.message || "") }, 502, headers); }
    }

    if (path.startsWith("/reader/comments/") && !path.endsWith("/reply")) {
      const auth = await requireMember(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const commentId = decodeURIComponent(path.slice("/reader/comments/".length));
      try {
        const rows = await readRows(env, "reader_comments", `id=eq.${encodeURIComponent(commentId)}&select=*&limit=1`);
        if (!rows.length || !(await isPublishedChapter(env, rows[0].chapter_id))) return json({ error: "Komentar tidak ditemukan." }, 404, headers);
        if (rows[0].author_user_id !== auth.user.id) return json({ error: "Kamu hanya dapat mengubah komentar milikmu sendiri." }, 403, headers);
        if (request.method === "PATCH") {
          const body = await request.json().catch(() => null);
          const patch = {};
          if (Object.prototype.hasOwnProperty.call(body || {}, "text")) {
            const text = String(body?.text || "").trim();
            if (!text || text.length > 3000) return json({ error: "Komentar wajib diisi (maksimal 3.000 karakter)." }, 400, headers);
            patch.text = text;
          }
          if (Object.prototype.hasOwnProperty.call(body || {}, "isSpoiler")) patch.is_spoiler = body.isSpoiler === true;
          if (!Object.keys(patch).length) return json({ error: "Tidak ada perubahan yang dikirim." }, 400, headers);
          const updated = await writeRow(env, "reader_comments", "PATCH", patch, commentId);
          return updated.length ? json({ comment: mapReaderComment(updated[0], auth.user.id) }, 200, headers) : json({ error: "Komentar tidak ditemukan." }, 404, headers);
        }
        if (request.method === "DELETE") {
          const res = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, { method: "DELETE" });
          if (!res.ok) throw new Error(`comment_delete_${res.status}`);
          return json({ success: true }, 200, headers);
        }
        return json({ error: "Metode permintaan tidak diizinkan." }, 405, headers);
      } catch (error) {
        return json({ error: "Operasi komentar gagal.", detail: String(error.message || "") }, 502, headers);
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
          if (!Object.keys(row).length) return json({ error: "Tidak ada perubahan." }, 400, headers);
          const rows = await writeRow(env, "reader_comments", "PATCH", row, commentId);
          return rows.length ? json({ comment: mapReaderComment(rows[0]) }, 200, headers) : json({ error: "Komentar tidak ditemukan." }, 404, headers);
        }
        if (request.method === "DELETE") {
          const res = await supabaseRequest(env, `/rest/v1/reader_comments?id=eq.${encodeURIComponent(commentId)}`, { method: "DELETE" });
          if (!res.ok) throw new Error(`comment_delete_${res.status}`);
          return json({ success: true }, 200, headers);
        }
      } catch (error) {
        return json({ error: "Operasi komentar gagal.", detail: String(error.message || "") }, 502, headers);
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

    // Per-user read state for novel announcements (separate from shared novel data).
    if (path === "/reader/announcement-reads" && request.method === "GET") {
      const user = await authenticate(request, env);
      if (!user) return json({ error: "Login diperlukan." }, 401, headers);
      try {
        const rows = await readRows(env, "reader_announcement_reads", `user_id=eq.${encodeURIComponent(user.id)}&select=announcement_id,novel_id&limit=5000`);
        return json({ reads: rows.map(row => ({ announcementId: String(row.announcement_id), novelId: String(row.novel_id) })) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat status baca pengumuman.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/announcements/read" && request.method === "POST") {
      const user = await authenticate(request, env);
      if (!user) return json({ error: "Login diperlukan." }, 401, headers);
      try {
        const body = await request.json().catch(() => null);
        const novelId = String(body?.novelId || "").trim();
        const announcementId = String(body?.announcementId || "").trim();
        if (!novelId || !announcementId) return json({ error: "ID novel dan pengumuman wajib diisi." }, 400, headers);
        const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(novelId)}&select=id,announcements&limit=1`);
        if (!novels.length || !(Array.isArray(novels[0].announcements) && novels[0].announcements.some(item => String(item?.id) === announcementId))) {
          return json({ error: "Pengumuman tidak ditemukan." }, 404, headers);
        }
        const response = await supabaseRequest(env, "/rest/v1/reader_announcement_reads?on_conflict=user_id,announcement_id", {
          method: "POST",
          headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ user_id: user.id, announcement_id: announcementId, novel_id: novelId })
        });
        if (!response.ok) throw new Error(`announcement_read_${response.status}: ${(await response.text()).slice(0, 300)}`);
        return json({ success: true }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan status baca pengumuman.", detail: String(error.message || "") }, 502, headers);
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
        return json({ error: "Gagal memuat apresiasi Wanderer.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/reader/appreciate" && request.method === "POST") {
      try {
        const auth = await requireMember(request, env);
        if (auth.error) return withCors(auth.error, headers);
        const body = await request.json().catch(() => null);
        const chapterId = String(body?.chapterId || "").trim();
        if (!chapterId) return json({ error: "ID chapter wajib diisi." }, 400, headers);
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
        const countRows = await readRows(env, "chapters", `id=eq.${encodeURIComponent(chapterId)}&select=appreciations,number,title,novel_id&limit=1`);
        const chapter = countRows[0] || {};
        await createAdminActivityNotification(env, {
          type: "appreciation",
          title: "Apresiasi baru diterima",
          body: `${auth.member.pen_name || "Seorang Wanderer"} memberi apresiasi pada ${chapter.title || "sebuah chapter"}.`,
        });
        return json({ success: true, appreciations: Number(chapter.appreciations || 0) }, 201, headers);
      } catch (error) {
        return json({ error: "Gagal menyimpan apresiasi.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path === "/admin/reader/comments" && request.method === "GET") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const rows = await readRows(env, "reader_comments", "select=*&order=created_at.desc&limit=500");
        return json({ comments: rows.map(mapReaderComment) }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat komentar untuk admin.", detail: String(error.message || "") }, 502, headers);
      }
    }

    // Admin release scheduling API.
    if (path === "/admin/release-schedules" && request.method === "GET") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const rows = await readRows(env, "chapter_release_schedules",
          "select=id,chapter_id,scheduled_at,status,attempts,last_error,published_at,chapters(id,novel_id,number,title,is_draft,novels(id,title,custom_cover))&order=scheduled_at.asc&limit=1000");
        const schedules = rows.filter(row => row.chapters).map(row => {
          const c = row.chapters, n = c.novels || null;
          return { id: row.id, chapterId: row.chapter_id, scheduledAt: row.scheduled_at,
            status: row.status || "pending", timezone: "Asia/Jakarta", attempts: Number(row.attempts || 0),
            lastError: row.last_error || "", publishedAt: row.published_at || null,
            chapter: { id: c.id, novelId: c.novel_id, number: Number(c.number || 1), title: c.title || "" },
            novel: n ? { id: n.id, title: n.title || "Unknown Realm", customCover: n.custom_cover || "" } : null };
        });
        const rules = await readRows(env, "novel_release_schedules",
          "select=novel_id,weekdays,release_time,timezone,is_active,novels(id,title)&order=updated_at.desc&limit=1000");
        const novelSchedules = rules.map(r => ({ novelId: r.novel_id,
          weekdays: Array.isArray(r.weekdays) ? r.weekdays.map(Number) : [],
          releaseTime: String(r.release_time || "08:00").slice(0, 5), timezone: r.timezone || "Asia/Jakarta",
          isActive: r.is_active === true, novel: r.novels ? { id: r.novels.id, title: r.novels.title || "Novel" } : null }));
        return json({ schedules, novelSchedules }, 200, headers);
      } catch (error) { return json({ error: "Gagal memuat jadwal admin.", detail: String(error.message || "") }, 502, headers); }
    }

    if (path === "/admin/release-schedules" && request.method === "POST") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const body = await request.json().catch(() => null), chapterId = String(body?.chapterId || "").trim();
        const scheduledAt = new Date(body?.scheduledAt || "");
        if (!chapterId || !Number.isFinite(scheduledAt.getTime())) return json({ error: "Chapter dan waktu rilis wajib valid." }, 400, headers);
        if (scheduledAt.getTime() <= Date.now()) return json({ error: "Waktu rilis harus di masa depan." }, 400, headers);
        const chapters = await readRows(env, "chapters", `id=eq.${encodeURIComponent(chapterId)}&select=id,novel_id,is_draft&limit=1`);
        if (!chapters.length || chapters[0].is_draft !== true) return json({ error: "Hanya chapter draft yang dapat dijadwalkan." }, 400, headers);
        const existing = await readRows(env, "chapter_release_schedules", `chapter_id=eq.${encodeURIComponent(chapterId)}&status=in.(pending,processing)&select=id&limit=1`);
        if (existing.length) return json({ error: "Chapter ini sudah ada di antrean aktif." }, 409, headers);
        const rows = await writeRow(env, "chapter_release_schedules", "POST", { chapter_id: chapterId, scheduled_at: scheduledAt.toISOString(), status: "pending" });
        return json({ scheduleId: rows[0]?.id || null }, 201, headers);
      } catch (error) { return json({ error: "Gagal menjadwalkan chapter.", detail: String(error.message || "") }, 502, headers); }
    }

    if (path.startsWith("/admin/release-schedules/") && ["PATCH", "DELETE"].includes(request.method)) {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const id = decodeURIComponent(path.slice("/admin/release-schedules/".length));
      if (!id || id.includes("/")) return json({ error: "ID jadwal tidak valid." }, 400, headers);
      try {
        if (request.method === "DELETE") {
          const existing = await readRows(env, "chapter_release_schedules",
            `id=eq.${encodeURIComponent(id)}&select=id,status&limit=1`);
          if (!existing.length) return json({ error: "Entri jadwal tidak ditemukan." }, 404, headers);
          if (existing[0].status === "processing") return json({ error: "Jadwal sedang diproses dan tidak dapat dihapus." }, 409, headers);
          const res = await supabaseRequest(env, `/rest/v1/chapter_release_schedules?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
          if (!res.ok) throw new Error(`schedule_delete_${res.status}`);
          return json({ success: true }, 200, headers);
        }
        const body = await request.json().catch(() => null), patch = {};
        if (Object.hasOwn(body || {}, "scheduledAt")) {
          const date = new Date(body.scheduledAt);
          if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) return json({ error: "Waktu rilis harus valid dan di masa depan." }, 400, headers);
          patch.scheduled_at = date.toISOString();
        }
        if (Object.hasOwn(body || {}, "status")) {
          const status = String(body.status || "");
          if (!["pending", "delayed", "cancelled"].includes(status)) return json({ error: "Status jadwal tidak valid." }, 400, headers);
          patch.status = status;
        }
        if (!Object.keys(patch).length) return json({ error: "Tidak ada perubahan jadwal." }, 400, headers);
        const res = await supabaseRequest(env, `/rest/v1/chapter_release_schedules?id=eq.${encodeURIComponent(id)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(patch) });
        const raw = await res.text();
        if (!res.ok) throw new Error(`schedule_update_${res.status}: ${raw.slice(0, 250)}`);
        const rows = raw ? JSON.parse(raw) : [];
        return rows.length ? json({ success: true }, 200, headers) : json({ error: "Jadwal tidak ditemukan." }, 404, headers);
      } catch (error) { return json({ error: "Gagal memperbarui jadwal.", detail: String(error.message || "") }, 502, headers); }
    }

    if (path === "/admin/novel-release-schedules" && request.method === "POST") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      try {
        const body = await request.json().catch(() => null), novelId = String(body?.novelId || "").trim();
        const weekdays = Array.isArray(body?.weekdays) ? [...new Set(body.weekdays.map(Number))] : [];
        const releaseTime = String(body?.releaseTime || ""), timezone = String(body?.timezone || "Asia/Jakarta");
        if (!novelId || !weekdays.length || weekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6) ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(releaseTime) ||
            !["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"].includes(timezone))
          return json({ error: "Novel, hari, jam, atau zona waktu tidak valid." }, 400, headers);
        const novels = await readRows(env, "novels", `id=eq.${encodeURIComponent(novelId)}&select=id,is_draft&limit=1`);
        if (!novels.length || novels[0].is_draft === true) return json({ error: "Novel tidak ditemukan atau masih draft." }, 404, headers);
        const rows = await writeRow(env, "novel_release_schedules", "POST",
          { novel_id: novelId, weekdays, release_time: releaseTime, timezone, is_active: true });
        return json({ success: true, novelId: rows[0]?.novel_id || novelId }, 201, headers);
      } catch (error) {
        if (String(error.message || "").includes("23505")) return json({ error: "Novel ini sudah memiliki jadwal mingguan." }, 409, headers);
        return json({ error: "Gagal menyimpan jadwal mingguan.", detail: String(error.message || "") }, 502, headers);
      }
    }

    if (path.startsWith("/admin/novel-release-schedules/") && request.method === "DELETE") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return withCors(auth.error, headers);
      const novelId = decodeURIComponent(path.slice("/admin/novel-release-schedules/".length));
      try {
        const res = await supabaseRequest(env, `/rest/v1/novel_release_schedules?novel_id=eq.${encodeURIComponent(novelId)}`, { method: "DELETE" });
        if (!res.ok) throw new Error(`novel_schedule_delete_${res.status}`);
        return json({ success: true }, 200, headers);
      } catch (error) { return json({ error: "Gagal menghapus jadwal mingguan.", detail: String(error.message || "") }, 502, headers); }
    }

    // Public release calendar used by the homepage and Release Schedule page.
    if (path === "/release-schedule" && request.method === "GET") {
      try {
        const rows = await readRows(env, "chapter_release_schedules",
          "select=id,chapter_id,scheduled_at,status,chapters(id,novel_id,number,title,is_draft,novels(id,title,custom_cover))&order=scheduled_at.asc&limit=1000");
        const schedules = rows.filter(row => row.chapters).map(row => {
          const chapter = row.chapters;
          const novel = chapter.novels || null;
          return {
            id: row.id, chapterId: row.chapter_id, scheduledAt: row.scheduled_at,
            status: row.status || "pending", timezone: "Asia/Jakarta",
            chapter: { id: chapter.id, novelId: chapter.novel_id, number: Number(chapter.number || 1), title: chapter.title || "" },
            novel: novel ? { id: novel.id, title: novel.title || "Unknown Realm", customCover: novel.custom_cover || "" } : null
          };
        });
        const rules = await readRows(env, "novel_release_schedules",
          "select=novel_id,weekdays,release_time,timezone,is_active,novels(id,title)&order=updated_at.desc&limit=1000");
        const novelSchedules = rules.map(rule => ({
          novelId: rule.novel_id,
          weekdays: Array.isArray(rule.weekdays) ? rule.weekdays.map(Number) : [],
          releaseTime: String(rule.release_time || "08:00").slice(0, 5),
          timezone: rule.timezone || "Asia/Jakarta",
          isActive: rule.is_active === true,
          novel: rule.novels ? { id: rule.novels.id, title: rule.novels.title || "Novel" } : null
        }));
        return json({ schedules, novelSchedules }, 200, headers);
      } catch (error) {
        return json({ error: "Gagal memuat jadwal rilis.", detail: String(error.message || "") }, 502, headers);
      }
    }

    return json({ error: "Endpoint tidak ditemukan." }, 404, headers);
  },

  async scheduled(controller, env, ctx) {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return;
    ctx.waitUntil(processScheduledReleases(env).catch(error => {
      console.error("NOCTERRA scheduled release processing failed:", error);
    }));
  }
};
