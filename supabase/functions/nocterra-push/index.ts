import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://nocterra.pages.dev",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
function b64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc_${name}_${res.status}: ${(await res.text()).slice(0, 200)}`);
  return await res.json();
}
async function getVapidConfig() {
  let rows = await rpc("nocterra_get_webpush_config");
  const validPrivateKey = (value: unknown) =>
    typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
  if (!Array.isArray(rows) || !rows[0]?.public_key || !validPrivateKey(rows[0]?.private_key)) {
    let privateKey: string | undefined;
    let publicKey = rows?.[0]?.public_key as string | undefined;
    const stored = rows?.[0]?.private_key as string | undefined;
    if (stored?.includes("-----BEGIN PRIVATE KEY-----") && publicKey) {
      const encoded = stored.replace(/-----[^-]+-----/g, "").replace(/\\s/g, "");
      const binary = atob(encoded);
      const der = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      const imported = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
      const jwk = await crypto.subtle.exportKey("jwk", imported);
      privateKey = jwk.d;
    } else {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
      const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
      privateKey = jwk.d;
      publicKey = b64url(publicRaw);
    }
    if (!privateKey || !publicKey) throw new Error("VAPID key conversion failed");
    await rpc("nocterra_save_webpush_config", {
      p_private_key: privateKey,
      p_public_key: publicKey,
    });
    rows = await rpc("nocterra_get_webpush_config");
  }
  if (!Array.isArray(rows) || !rows[0]?.public_key || !validPrivateKey(rows[0]?.private_key)) {
    throw new Error("VAPID key initialization failed");
  }
  return { publicKey: rows[0].public_key, privateKey: rows[0].private_key };
}
async function rest(path: string, init: RequestInit = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (!SUPABASE_URL || !SERVICE_KEY) return response({ error: "Push server is not configured" }, 503);

  if (req.method === "GET") {
    try {
      const config = await getVapidConfig();
      return response({ publicKey: config.publicKey });
    } catch (error) {
      console.error("NOCTERRA VAPID initialization:", error);
      return response({ error: "Gagal menyiapkan kunci notifikasi" }, 503);
    }
  }
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? "");
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (action === "send") {
    if (!bearer || bearer !== SERVICE_KEY) return response({ error: "Forbidden" }, 403);
    try {
      const config = await getVapidConfig();
      webpush.setVapidDetails("https://nocterra.pages.dev", config.publicKey, config.privateKey);
      const n = body.notification ?? {};
      const query = n.recipient_user_id
        ? `?user_id=eq.${encodeURIComponent(n.recipient_user_id)}&select=id,endpoint,p256dh,auth`
        : "?select=id,endpoint,p256dh,auth";
      const rowsRes = await rest(`nocterra_push_subscriptions${query}`);
      if (!rowsRes.ok) return response({ error: "Gagal mengambil langganan push" }, 502);
      const rows = await rowsRes.json();
      const payload = JSON.stringify({
        title: String(n.title || "NOCTERRA").slice(0, 120),
        body: String(n.body || "Ada pembaruan baru di NOCTERRA.").slice(0, 220),
        url: String(n.activity_url || (n.chapter_id ? `/?chapter=${encodeURIComponent(n.chapter_id)}` : n.novel_id ? `/?novel=${encodeURIComponent(n.novel_id)}` : "/")).slice(0, 500),
        tag: String(n.id || "nocterra-update").slice(0, 120),
      });
      let sent = 0, expired = 0;
      await Promise.all(rows.map(async (row: any) => {
        try {
          await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload);
          sent++;
        } catch (error: any) {
          if (error?.statusCode === 404 || error?.statusCode === 410) {
            await rest(`nocterra_push_subscriptions?id=eq.${encodeURIComponent(row.id)}`, { method: "DELETE" });
            expired++;
          } else {
            console.error("NOCTERRA push delivery failed:", error?.statusCode ?? error?.message ?? error);
          }
        }
      }));
      return response({ success: true, sent, expired });
    } catch (error) {
      console.error("NOCTERRA push send failed:", error);
      return response({ error: "Pengiriman push gagal" }, 502);
    }
  }

  if (action === "subscribe" || action === "unsubscribe") {
    const sub = body.subscription;
    if (!sub?.endpoint || !String(sub.endpoint).startsWith("https://")) return response({ error: "Subscription tidak valid" }, 400);
    if (action === "unsubscribe") {
      const del = await rest(`nocterra_push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: "DELETE" });
      return del.ok ? response({ success: true }) : response({ error: "Gagal berhenti berlangganan" }, 502);
    }
    if (!sub.keys?.p256dh || !sub.keys?.auth) return response({ error: "Kunci subscription tidak lengkap" }, 400);
    let userId: string | null = null;
    if (bearer) {
      const authRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: ANON_KEY || SERVICE_KEY, Authorization: `Bearer ${bearer}` },
      });
      if (authRes.ok) userId = (await authRes.json())?.id ?? null;
    }
    const saved = await rest("nocterra_push_subscriptions?on_conflict=endpoint", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        expiration_time: sub.expirationTime ?? null,
        user_id: userId,
        updated_at: new Date().toISOString(),
      }),
    });
    return saved.ok ? response({ success: true }) : response({ error: "Gagal menyimpan subscription" }, 502);
  }
  return response({ error: "Unknown action" }, 400);
});
