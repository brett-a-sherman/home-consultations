// Home consultation booking app. Runs on Bun with a SQLite file.
// Settings (environment variables):
//   OWNER_PASSWORD  required to open /owner
//   DATA_DIR        folder for the database (default ./data; use a persistent volume when hosted)
//   RESEND_API_KEY, EMAIL_FROM, OWNER_EMAIL   optional: turn on confirmation emails
//   PUBLIC_URL      optional: the site's address, used in emails
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { createHmac, createHash, timingSafeEqual, randomBytes } from "node:crypto";
import { handle, DEFAULTS } from "./core.js";
import photos from "./photos.built.js";
import page from "./page.built.html" with { type: "text" };

const env = process.env, dir = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || "./data";
mkdirSync(dir, { recursive: true });
const db = new Database(dir + "/consult.db", { create: true });
db.exec("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)");
const kv = (k: string) => (db.query("SELECT v FROM kv WHERE k=?").get(k) as any)?.v;
const setKv = (k: string, v: string) => db.query("INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, v);
if (!kv("secret")) setKv("secret", randomBytes(32).toString("hex"));

const store = {
  settings: () => ({ ...DEFAULTS, ...JSON.parse(kv("settings") || "{}") }),
  saveSettings: (s: any) => setKv("settings", JSON.stringify(s)),
  vendors: () => JSON.parse(kv("vendors") || "[]"),
  saveVendors: (v: any) => setKv("vendors", JSON.stringify(v)),
  bookings: () => (db.query("SELECT data FROM bookings").all() as any[]).map(r => JSON.parse(r.data)),
  save: (b: any) => db.query("INSERT INTO bookings VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(b.id, JSON.stringify(b)),
  // secure_delete overwrites the row; the checkpoint clears older copies out of the write-ahead log.
  remove: (id: string) => { db.query("DELETE FROM bookings WHERE id=?").run(id); db.query("PRAGMA wal_checkpoint(TRUNCATE)").all(); },
};

// The password is part of the signing key, so changing it signs everyone out.
const sign = (v: string) => createHmac("sha256", kv("secret") + (env.OWNER_PASSWORD || "")).update(v).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
function isOwner(req: Request) {
  const [exp, sig] = (req.headers.get("cookie")?.match(/(?:^|; )owner=([^;]+)/)?.[1] || "").split(".");
  return !!env.OWNER_PASSWORD && !!sig && +exp > Date.now() && same(sig, sign(exp));
}

const hits = new Map<string, number[]>();
function limited(key: string, max: number, ms: number) {
  const now = Date.now(), a = (hits.get(key) || []).filter(t => t > now - ms);
  if (hits.size > 5000) hits.clear();
  hits.set(key, a);
  if (a.length >= max) return true;
  a.push(now); return false;
}

async function mail(to: string, subject: string, text: string, replyTo?: string) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !to) return;
  try {
    const r = await fetch((env.RESEND_URL || "https://api.resend.com") + "/emails", { method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" }, body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text, reply_to: replyTo }) });
    if (!r.ok) console.error("Email failed", r.status, await r.text());
  } catch (e) { console.error("Email failed", e); }
}
const base = env.PUBLIC_URL || (env.RAILWAY_PUBLIC_DOMAIN ? "https://" + env.RAILWAY_PUBLIC_DOMAIN : "http://localhost:" + (env.PORT || 3000));
function notify(type: string, b: any, s: any) {
  const when = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone: s.timezone }).format(b.start) + ` (${s.timezone.replace(/_/g, " ")})`;
  const how = b.meet === "phone" ? `I'll call you on ${b.phone}.` : s.meetingLink ? `Join here: ${s.meetingLink}` : "I'll send the video link before we meet.";
  const booked = type === "booked";
  mail(b.email, booked ? `You're booked: ${b.sessionName}` : `Cancelled: ${b.sessionName}`, booked
    ? `Hi ${b.name},\n\nWe're set for ${when}.\n${how}\n\nTo view or cancel: ${base}/b/${b.token}\n\n${s.name}`
    : `Hi ${b.name},\n\nYour ${b.sessionName} consultation on ${when} has been cancelled.\nYou can book another time at ${base}\n\n${s.name}`, env.OWNER_EMAIL);
  mail(env.OWNER_EMAIL || "", `${booked ? "New booking" : "Cancelled"}: ${b.name}, ${b.sessionName}`,
    `${when}\n${b.name} | ${b.email} | ${b.phone || "no phone"}\nRooms: ${b.rooms.join(", ") || "-"}\nHelp with: ${b.goals.join(", ") || "-"}\nStage: ${b.stage || "-"}\nBudget: ${b.budget || "-"}\nPhotos: ${b.link || "-"}\n\n${b.about || ""}\n\n${base}/owner`, b.email);
}

const ics = (b: any, s: any) => {
  const z = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ""), e = (v: string) => v.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Home consultations//EN", "BEGIN:VEVENT", "UID:" + b.id, "DTSTAMP:" + z(b.created), "DTSTART:" + z(b.start), "DTEND:" + z(b.end), "SUMMARY:" + e(`${b.sessionName} with ${s.name}`), "LOCATION:" + e(b.meet === "phone" ? "Phone" : s.meetingLink || "Video call"), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
};

const headers = {
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const json = (status: number, body: any, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json", ...extra } });

const server = Bun.serve({
  port: +(env.PORT || 3000), hostname: "0.0.0.0", maxRequestBodySize: 256 * 1024,
  async fetch(req, srv) {
    const url = new URL(req.url), p = url.pathname, ip = req.headers.get("x-real-ip") || srv.requestIP(req)?.address || "?";
    let m;
    if ((m = p.match(/^\/b\/([\w-]+)\.ics$/))) {
      const b = store.bookings().find(x => x.token === m[1]);
      return b ? new Response(ics(b, store.settings()), { headers: { ...headers, "content-type": "text/calendar; charset=utf-8", "content-disposition": "attachment; filename=consultation.ics" } }) : json(404, { error: "Not found." });
    }
    if ((m = p.match(/^\/img\/(hero|process|book)\.jpg$/)) && req.method === "GET") return new Response(Buffer.from((photos as any)[m[1]], "base64"), { headers: { ...headers, "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } });
    if (!p.startsWith("/api/")) return req.method === "GET" && /^\/($|owner$|privacy$|b\/[\w-]+$)/.test(p) ? new Response(page as any, { headers: { ...headers, "content-type": "text/html; charset=utf-8" } }) : new Response("Not found", { status: 404, headers });
    let body: any = {};
    if (req.method === "POST") {
      if (!req.headers.get("content-type")?.startsWith("application/json")) return json(415, { error: "Send JSON." });
      try { body = await req.json(); } catch { return json(400, { error: "Invalid request." }); }
      if (!body || typeof body !== "object") return json(400, { error: "Invalid request." });
    }
    const secure = req.headers.get("x-forwarded-proto") === "https" ? "; Secure" : "";
    if (p === "/api/login" && req.method === "POST") {
      if (!env.OWNER_PASSWORD) return json(503, { error: "Set OWNER_PASSWORD on the server first." });
      if (limited("login" + ip, 8, 9e5)) return json(429, { error: "Too many tries. Wait 15 minutes." });
      if (!same(String(body.password || ""), env.OWNER_PASSWORD)) return json(401, { error: "That password isn't right." });
      const exp = String(Date.now() + 14 * 864e5);
      return json(200, {}, { "set-cookie": `owner=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1209600${secure}` });
    }
    if (p === "/api/logout" && req.method === "POST") return json(200, {}, { "set-cookie": `owner=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}` });
    if (p === "/api/bookings" && req.method === "POST") {
      if (body.website) return json(400, { error: "Something went wrong." }); // hidden field only bots fill in
      if (limited("book" + ip, 10, 36e5)) return json(429, { error: "Too many bookings from here. Try again later." });
    }
    if (req.method === "POST" && /^\/api\/bookings\/[\w-]+\/picks$/.test(p) && limited("pick" + ip, 60, 36e5)) return json(429, { error: "That's a lot of picks at once. Please try again in an hour." });
    try {
      const r = handle(req.method, p, Object.fromEntries(url.searchParams), body, { store, now: Date.now(), owner: isOwner(req), id: () => randomBytes(16).toString("hex"), notify });
      return json(r.status, r.body);
    } catch (e) { console.error(e); return json(500, { error: "Something went wrong. Please try again." }); }
  },
});
console.log("Listening on " + server.port + (env.OWNER_PASSWORD ? "" : " (OWNER_PASSWORD not set: /owner is locked)"));
