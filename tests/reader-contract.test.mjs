import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import workerRuntime from "../worker.js";

const [worker, index, readerTypographyCss] = await Promise.all([
  readFile(new URL("../worker.js", import.meta.url), "utf8"),
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../reader-typography.css", import.meta.url), "utf8")
]);

test("Worker exposes a dedicated protected chapter-content route", () => {
  assert.match(worker, /chapterContentMatch\s*=\s*path\.match/);
  assert.match(worker, /chapterRow\.is_draft\s*===\s*true/);
  assert.match(worker, /Cache-Control":\s*"private, no-store"/);
});

test("Worker runtime accepts preflight only from the production Pages origin", async () => {
  const allowed = await workerRuntime.fetch(new Request("https://nocterra-api.nocterrars.workers.dev/reader/profile", {
    method: "OPTIONS",
    headers: { Origin: "https://nocterra.pages.dev" }
  }), {});
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://nocterra.pages.dev");
  assert.equal(allowed.headers.get("Access-Control-Allow-Credentials"), "true");

  const preview = await workerRuntime.fetch(new Request("https://nocterra-api.nocterrars.workers.dev/reader/profile", {
    method: "OPTIONS",
    headers: { Origin: "https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev" }
  }), {});
  assert.equal(preview.status, 403);
  assert.equal(preview.headers.get("Access-Control-Allow-Origin"), "null");
});

test("Production CORS allowlist does not trust preview or arbitrary subdomains", () => {
  assert.match(worker, /https:\/\/nocterra\.pages\.dev/);
  assert.match(worker, /https:\/\/nocterra-digital\.pages\.dev/);
  assert.doesNotMatch(worker, /https:\/\/redesign-nocterra-sanctuary\.nocterra-digital\.pages\.dev/);
  assert.doesNotMatch(worker, /https:\/\/\*\.nocterra-digital\.pages\.dev/);
});

test("Staging CORS accepts only the separately configured preview origin", async () => {
  const stagingEnv = { CORS_ALLOWED_ORIGINS: "https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev" };
  const allowed = await workerRuntime.fetch(new Request("https://nocterra-api-staging.nocterrars.workers.dev/reader/profile", { method: "OPTIONS", headers: { Origin: "https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev" } }), stagingEnv);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev");
  const rejected = await workerRuntime.fetch(new Request("https://nocterra-api-staging.nocterrars.workers.dev/reader/profile", { method: "OPTIONS", headers: { Origin: "https://other.nocterra-digital.pages.dev" } }), stagingEnv);
  assert.equal(rejected.status, 403);
  assert.equal(rejected.headers.get("Access-Control-Allow-Origin"), "null");
});

test("Worker verifies members and delegates guest limits to the database", () => {
  assert.match(worker, /authenticate\(request, env\)/);
  assert.match(worker, /findMember\(env, authUser\.id\)/);
  assert.match(worker, /nocterra_check_guest_chapter/);
  assert.match(worker, /decision\?\.allowed\s*!==\s*true/);
  assert.match(worker, /guest_limit_reached/);
});

test("Guest identity cookie is signed and restricted to secure cross-site use", () => {
  assert.match(worker, /guestSignature\(id, secret\)/);
  assert.match(worker, /HttpOnly; Secure; SameSite=None; Partitioned/);
});

test("Reader sends credentials and bearer token when available", () => {
  assert.match(index, /async function readerApi\(path, options = \{\}\)/);
  assert.match(index, /headers\.Authorization\s*=\s*`Bearer \$\{currentAuthSession\.access_token\}`/);
  assert.match(index, /credentials:\s*"include"/);
});

test("Reader loads protected chapter content from the Worker and handles guest limits", () => {
  assert.match(index, /async function ensureReaderChapterContent\(chapterId\)/);
  assert.match(index, /readerApi\(`\/chapters\/\$\{encodeURIComponent\(chapterId\)\}\/content`\)/);
  assert.match(index, /error\.reason\s*===\s*"guest_limit_reached"/);
});

test("Unified chapter paragraphs preserve editor blocks, stable IDs, blank lines, and paragraph comments", () => {
  assert.match(index, /const EDITOR_BLOCK_TAGS = new Set\(\[/);
  assert.match(index, /while \(seenParagraphIds\.has\(id\)\)/);
  assert.match(index, /const paragraphCommentCounts = new Map\(\)/);
  assert.match(index, /data-explicit-empty="true"/);
  assert.match(index, /has-explicit-empty-line/);
  assert.match(index, /data-para-block=/);
  assert.match(index, /paragraphsToEditorHtml\(editingChapter\.paragraphs\)/);
  assert.match(index, /serializeEditorCanvasToParagraphs\(canvas\)/);
  assert.match(index, /renderUnifiedChapterBody\(chap\.paragraphs/);
});

test("Chapter bodies are not persisted in browser local storage", () => {
  assert.match(index, /Chapter bodies stay in memory only/);
  assert.match(index, /const \{ paragraphs, translatorNote, contentLoaded, contentLoadError, \.\.\.metadata \}/);
  assert.match(index, /contentLoaded:\s*false/);
});


test("Member activity persists bounded reading duration on the server", () => {
  assert.match(worker, /Object\.hasOwn\(body \|\| \{\}, "readingSeconds"\)/);
  assert.match(worker, /row\.reading_seconds\s*=\s*Math\.max\(/);
  assert.match(worker, /currentReadingSeconds\s*\+\s*45/);
  assert.match(index, /state\.user\.authUserId\s*=\s*currentAuthUser\.id/);
  assert.match(index, /readingSeconds:\s*state\.user\.readingSeconds/);
});

test("Pages preview uses isolated staging Supabase and Worker endpoints", () => {
  assert.match(index, /NOCTERRA_IS_PREVIEW = window\.location\.hostname\.endsWith\("\.nocterra-digital\.pages\.dev"\)/);
  assert.match(index, /https:\/\/fyfqshhmhsprzmshqyyz\.supabase\.co/);
  assert.match(index, /https:\/\/nocterra-api-staging\.nocterrars\.workers\.dev/);
});


test("Member auth lookup restores durable reading and progression counters", () => {
  assert.match(worker, /select=id,pen_name,emblem,bookmarks,read_chapter_ids,read_count,reading_seconds,xp,xp_total,pen_name_changed_at/);
  assert.match(index, /state\.user\.readingSeconds = Math\.max\(0, Number\(currentServerMember\.reading_seconds \|\| 0\)\)/);
});

test("Auth state events use the supplied session instead of re-entering Supabase Auth", () => {
  assert.match(index, /async function refreshServerAuth\(sessionOverride, useSessionOverride = false\)/);
  assert.match(index, /refreshServerAuth\(session, true\)\.then/);
  assert.match(index, /event === "SIGNED_IN" \|\| event === "TOKEN_REFRESHED" \|\| event === "USER_UPDATED"/);
});


test("Member activity never trusts browser-supplied chapter progress", () => {
  const activityStart = worker.indexOf('if (path === "/members/activity" && request.method === "PATCH")');
  const historyStart = worker.indexOf('if (path === "/members/reading-history" && request.method === "GET")', activityStart);
  const activityHandler = worker.slice(activityStart, historyStart);
  assert.doesNotMatch(activityHandler, /body\.readChapterIds|row\.read_chapter_ids|row\.read_count/);
  assert.match(activityHandler, /maintained by the database trigger/);
  assert.match(index, /body: JSON\.stringify\(\{ bookmarks: state\.user\.bookmarks, readingSeconds: state\.user\.readingSeconds \}\)/);
  assert.doesNotMatch(index, /readChapterIds:\s*state\.user\.readChapterIds/);
});

test("Member reading history rejects missing and unpublished chapters", () => {
  const historyStart = worker.indexOf('if (path === "/members/reading-history" && request.method === "POST")');
  const commentsStart = worker.indexOf('if (path === "/reader/comments" && request.method === "GET")', historyStart);
  const historyHandler = worker.slice(historyStart, commentsStart);
  assert.match(historyHandler, /select=id,is_draft,novel_id/);
  assert.match(historyHandler, /chapter\.is_draft === true/);
  assert.match(historyHandler, /select=id,is_draft&id=eq/);
  assert.match(historyHandler, /novelRows\[0\]\.is_draft === true/);
  assert.match(historyHandler, /Bab tidak ditemukan atau belum diterbitkan/);
});

test("Member reading progression is synchronized from the durable history table", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20261204112548_nocterra_authoritative_member_read_progress.sql", import.meta.url), "utf8");
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /jsonb_agg\(chapter_id ORDER BY read_at DESC\)/i);
  assert.match(migration, /read_count\s*=\s*progress\.read_count/i);
  assert.match(migration, /read_chapter_ids\s*=\s*progress\.read_chapter_ids/i);
  assert.match(migration, /AFTER INSERT OR DELETE ON public\.member_read_chapters/i);
});


test("Public-facing terminology follows the Nocterra lore without changing route contracts", () => {
  for (const term of [
    "The Grand Reliquary",
    "The Codex",
    "The Keepers",
    "The Lexicon",
    "The First Testament",
    "The Chronicles & Foundations",
    "Relic",
    "Folio",
    "Seeker",
    "The Seeker’s Record",
    "The Seeker’s Ledger",
    "The Seeker’s Path",
    "Marginalia",
    "Sanctuary Dispatches",
    "The Curator’s Chamber"
  ]) assert.ok(index.includes(term), `Missing canonical Nocterra term: ${term}`);

  for (const obsolete of [
    "REALM_CHRONICLE_TITLES",
    "Newly Unsealed Chronicles",
    "Most Sought Chronicles",
    "Reader Milestones",
    "Upcoming Realms Management"
  ]) assert.ok(!index.includes(obsolete), `Obsolete public-facing term remains: ${obsolete}`);

  for (const routeContract of [
    'data-tab="katalog"',
    'id: "peringkat"',
    'data-tab="${item.id}"',
    'data-tab="akun"',
    'data-action="open-reader"',
    'data-action="open-novel"'
  ]) assert.ok(index.includes(routeContract), `Internal route contract changed: ${routeContract}`);
});


test("Public library fetches chapter metadata without downloading full chapter bodies", () => {
  const libraryStart = worker.indexOf('if (path === "/library" && request.method === "GET")');
  const libraryEnd = worker.indexOf('if (path.startsWith("/admin/upcoming-realms"))', libraryStart);
  const libraryHandler = worker.slice(libraryStart, libraryEnd);
  assert.match(libraryHandler, /select=id,novel_id,number,title,category,publish_date,published_at,is_draft,appreciations/);
  assert.doesNotMatch(libraryHandler, /select=\*&novel_id=in/);
  assert.match(worker, /chapterContentMatch\s*=\s*path\.match/);
});


test("Chapter publication timestamps are server-authoritative and stable after first release", () => {
  assert.match(worker, /const publishedAt = body\.isDraft === true \? null : new Date\(\)\.toISOString\(\)/);
  assert.doesNotMatch(worker.match(/function chapterToRow\(body\) \{[\s\S]*?\n\}/)?.[0] || "", /body\.publishedAt/);
  assert.match(worker, /beforeChapter\?\.is_draft === true \|\| !beforeChapter\?\.published_at/);
  assert.match(worker, /: beforeChapter\.published_at/);
  assert.match(worker, /timeZone: "Asia\/Jakarta"/);
  const patchMapper = worker.match(/function chapterPatchToRow\(body\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.doesNotMatch(patchMapper, /body\.publishedAt/);
});

test("Published chapter dates and clock labels always render in WIB", () => {
  assert.match(index, /function formatShortDate\(ts\)[\s\S]*?timeZone: "Asia\/Jakarta"/);
  assert.match(index, /function formatTimeHHMM\(ts\)[\s\S]*?timeZone: "Asia\/Jakarta"/);
  assert.match(index, /function isSameDay\(d1, d2\)[\s\S]*?timeZone: "Asia\/Jakarta"/);
});

test("Reader typography is consistent across novels and remains reader-configurable", () => {
  assert.match(index, /paragraphSpacing: 16,/);
  assert.match(index, /lineHeight: 1\.78/);
  assert.doesNotMatch(index, /novel\?\.title\?\.trim\(\)\.toLowerCase\(\) === "the laws of the hunt"/);
  assert.match(index, /Number\(state\.readerSettings\.paragraphSpacing\)/);
  assert.match(index, /Number\(state\.readerSettings\.lineHeight\)/);
  assert.match(index, /data-action="reader-paragraph-spacing"/);
  assert.match(index, /data-action="reader-line-height"/);
  assert.match(index, /case "reader-line-height"/);
  assert.match(index, /--reader-line-height/);
  assert.match(index, /data-explicit-empty="true"/);
  assert.match(index, /consecutiveBlankLines/);
  assert.match(index, /Math\.min\(3, consecutiveBlankLines\)/);
  assert.match(index, /--blank-lines:/);
  assert.match(index, /const gapAfter = paragraphSpacingPx/);
});

test("Admin chapter editor fetches protected full chapter content before populating the canvas", () => {
  const editorStart = index.indexOf('case "editor-load-chapter":');
  const editorEnd = index.indexOf('case "editor-delete-chapter":', editorStart);
  const editorHandler = index.slice(editorStart, editorEnd);
  assert.match(editorHandler, /readerApi\(\`\/chapters\/\$\{encodeURIComponent\(ch\.id\)\}\/content\`\)/);
  assert.match(editorHandler, /Array\.isArray\(result\.chapter\.paragraphs\)/);
  assert.match(editorHandler, /paragraphsToEditorHtml\(chapterForEditor\.paragraphs\)/);
  assert.match(editorHandler, /contentLoaded: true/);
});

test("Reader typography rules live in a dedicated stylesheet loaded after the page styles", () => {
  assert.match(index, /href="\/reader-typography\.css\?v=1"/);
  assert.match(readerTypographyCss, /--reader-paragraph-gap/);
  assert.match(readerTypographyCss, /\.story-empty-line\[data-explicit-empty="true"\]/);
  assert.match(readerTypographyCss, /margin: 0 0 var\(--reader-paragraph-gap, 16px\) 0 !important/);
  assert.match(readerTypographyCss, /\.story-block-item\.has-explicit-empty-line/);
});
