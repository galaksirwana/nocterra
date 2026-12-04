import assert from "node:assert/strict";

const previewUrl = process.env.NOCTERRA_PREVIEW_URL;
const workerUrl = process.env.NOCTERRA_STAGING_WORKER_URL;
const supabaseUrl = process.env.NOCTERRA_STAGING_SUPABASE_URL;
const publishableKey = process.env.NOCTERRA_STAGING_SUPABASE_KEY;

for (const [name, value] of Object.entries({ previewUrl, workerUrl, supabaseUrl, publishableKey })) {
  assert.ok(value, `Missing required smoke-test setting: ${name}`);
}

async function request(url, init = {}) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(20000), redirect: "follow" });
}

console.log("1/3 Checking Pages preview...");
const page = await request(previewUrl);
assert.equal(page.status, 200, `Pages preview returned HTTP ${page.status}`);
const html = await page.text();
assert.match(html, /NOCTERRA/i, "Pages response does not contain the Nocterra app");
assert.ok(html.includes(workerUrl), "Preview HTML does not reference the staging Worker");
assert.ok(html.includes(supabaseUrl), "Preview HTML does not reference staging Supabase");
console.log("Pages preview: HTTP 200; staging endpoints selected.");

console.log("2/3 Checking staging Worker CORS...");
const allowedOrigin = new URL(previewUrl).origin;
const allowed = await request(`${workerUrl}/reader/profile`, {
  method: "OPTIONS",
  headers: {
    Origin: allowedOrigin,
    "Access-Control-Request-Method": "GET",
    "Access-Control-Request-Headers": "authorization,content-type"
  }
});
assert.equal(allowed.status, 204, `Allowed preflight returned HTTP ${allowed.status}`);
assert.equal(allowed.headers.get("access-control-allow-origin"), allowedOrigin);
assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");

const rejected = await request(`${workerUrl}/reader/profile`, {
  method: "OPTIONS",
  headers: {
    Origin: "https://untrusted-nocterra-smoke.invalid",
    "Access-Control-Request-Method": "GET"
  }
});
assert.equal(rejected.status, 403, `Untrusted preflight returned HTTP ${rejected.status}`);
console.log("Staging Worker CORS: preview origin accepted; untrusted origin rejected.");

console.log("3/4 Checking staging Google OAuth provider...");
const settingsResponse = await request(`${supabaseUrl}/auth/v1/settings`, {
  headers: { apikey: publishableKey }
});
assert.equal(
  settingsResponse.status,
  200,
  `Staging Auth settings returned HTTP ${settingsResponse.status}`
);
const authSettings = await settingsResponse.json();
assert.equal(
  authSettings.external?.google,
  true,
  "Google OAuth provider is not enabled in staging Supabase Auth."
);
console.log("Staging Google OAuth provider: enabled.");

console.log("4/4 Checking staging Supabase Auth service...");
const auth = await request(`${supabaseUrl}/auth/v1/health`, {
  headers: {
    apikey: publishableKey,
    Authorization: `Bearer ${publishableKey}`
  }
});
const authBody = await auth.text();
assert.equal(
  auth.status,
  200,
  `Staging Supabase Auth health returned HTTP ${auth.status}: ${authBody.slice(0, 300)}`
);
console.log("Staging Supabase Auth: HTTP 200.");

console.log("STAGING SMOKE TEST PASSED");
