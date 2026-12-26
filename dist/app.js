// @bun
// server.ts
import { Database } from "bun:sqlite";
import { mkdirSync } from "fs";
import { createHmac, createHash, timingSafeEqual, randomBytes } from "crypto";

// core.js
var DEFAULTS = {
  name: "Your Studio Name",
  headline: "Talk through your home with someone who sees the possibilities",
  intro: "Book a one-to-one consultation, tell me about your space, and leave with clear ideas for making it work better.",
  timezone: "America/New_York",
  noticeHours: 24,
  daysAhead: 30,
  bufferMinutes: 15,
  meetingLink: "",
  contactEmail: "",
  hours: [null, [600, 1020], [600, 1020], [600, 1020], [600, 1020], [600, 1020], null],
  blocked: [],
  sessions: [
    { id: "quick", name: "Quick question", minutes: 30, price: "", description: "One decision you're stuck on, such as a paint color, a sofa or an awkward corner." },
    { id: "room", name: "One room", minutes: 60, price: "", description: "Layout, color, lighting and furniture ideas for a single space." },
    { id: "home", name: "Whole home", minutes: 90, price: "", description: "Walk through every room and decide what to tackle first." }
  ]
};
var fmtCache = {};
function parts(ts, tz) {
  const f = fmtCache[tz] ||= new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  const p = {};
  for (const x of f.formatToParts(ts))
    p[x.type] = +x.value;
  return p;
}
var offset = (ts, tz) => {
  const p = parts(ts, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
};
function toUtc(y, m, d, min, tz) {
  const wall = Date.UTC(y, m - 1, d, 0, min);
  let t = wall - offset(wall, tz);
  t = wall - offset(t, tz);
  return t + offset(t, tz) === wall ? t : null;
}
function openSlots(s, bookings, minutes, now) {
  const out = [], today = parts(now, s.timezone), len = minutes * 60000, buf = s.bufferMinutes * 60000;
  const busy = bookings.filter((b) => b.status !== "cancelled" && b.end > now - 86400000);
  for (let i = 0;i <= s.daysAhead; i++) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    const range = s.hours[day.getUTCDay()];
    if (!range || s.blocked.includes(day.toISOString().slice(0, 10)))
      continue;
    for (let m = range[0];m + minutes <= range[1]; m += 30) {
      const t = toUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), m, s.timezone);
      if (t === null || t < now + s.noticeHours * 3600000)
        continue;
      if (busy.some((b) => t < b.end + buf && t + len + buf > b.start))
        continue;
      out.push(t);
    }
  }
  return out;
}
var text = (v, max) => (typeof v === "string" ? v : "").trim().slice(0, max);
var list = (v) => (Array.isArray(v) ? v : []).slice(0, 12).map((x) => text(x, 60)).filter(Boolean);
var link = (v) => {
  v = text(v, 500);
  return /^https:\/\/[^\s"'<>]+$/.test(v) ? v : "";
};
var webLink = (v) => {
  v = typeof v === "string" ? v.trim() : "";
  if (!v || v.length > 2000 || /\s/.test(v))
    return "";
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && u.hostname.includes(".") ? u.href : "";
  } catch {
    return "";
  }
};
var money = (v) => {
  v = String(v ?? "").trim().replace(/^\$\s*/, "");
  if (!v)
    return null;
  return /^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(v) && +v.replace(/,/g, "") <= 1e7 ? +v.replace(/,/g, "") : undefined;
};
var isEmail = (v) => /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(v);
var num = (v, lo, hi, d) => Number.isFinite(+v) && v !== "" && v !== null ? Math.min(hi, Math.max(lo, Math.round(+v))) : d;
var fail = (status, error) => ({ status, body: { error } });
var ok = (body) => ({ status: 200, body });
function cleanSettings(x, old) {
  let timezone = old.timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: x.timezone });
    if (x.timezone)
      timezone = x.timezone;
  } catch {}
  const sessions = (Array.isArray(x.sessions) ? x.sessions : []).slice(0, 12).map((s, i) => ({
    id: text(s.id, 40) || "s" + Date.now() + i,
    name: text(s.name, 80),
    minutes: num(s.minutes, 15, 480, 60),
    price: text(s.price, 40),
    description: text(s.description, 300)
  })).filter((s) => s.name);
  return {
    name: text(x.name, 80) || old.name,
    headline: text(x.headline, 140) || old.headline,
    intro: text(x.intro, 400),
    timezone,
    noticeHours: num(x.noticeHours, 0, 336, 24),
    daysAhead: num(x.daysAhead, 1, 120, 30),
    bufferMinutes: num(x.bufferMinutes, 0, 120, 15),
    meetingLink: link(x.meetingLink),
    contactEmail: isEmail(text(x.contactEmail, 200)) ? text(x.contactEmail, 200) : "",
    hours: Array.from({ length: 7 }, (_, i) => {
      const h = x.hours?.[i];
      if (!Array.isArray(h))
        return null;
      const a = num(h[0], 0, 1439, 600), b = num(h[1], 0, 1440, 1020);
      return b > a ? [a, b] : null;
    }),
    blocked: [...new Set(list2(x.blocked))].sort(),
    sessions: sessions.length ? sessions : old.sessions
  };
}
var list2 = (v) => (Array.isArray(v) ? v : []).slice(0, 366).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d));
function cleanVendors(x, old, id) {
  if (!Array.isArray(x))
    return { error: "Send a list of vendors." };
  const vendors = [], seen = new Set;
  for (const v of x) {
    const name = text(v?.name, 80), url = webLink(v?.url);
    if (!name)
      return { error: "Every vendor needs a name." };
    if (!url)
      return { error: `The link for ${name} needs to be a full address starting with https://` };
    const known = old.some((o) => o.id === v.id) && !seen.has(v.id), vid = known ? v.id : id();
    seen.add(vid);
    vendors.push({ id: vid, name, url, categories: list(v.categories), rooms: list(v.rooms), priceLevel: num(v.priceLevel, 1, 3, 2), description: text(v.description, 300), commission: v.commission === true, active: v.active !== false });
  }
  vendors.push(...old.filter((o) => !seen.has(o.id)));
  return vendors.length > 100 ? { error: "The list can hold up to 100 vendors." } : { vendors };
}
var visible = (b, s, vendors) => ({
  token: b.token,
  sessionName: b.sessionName,
  start: b.start,
  end: b.end,
  status: b.status,
  name: b.name,
  meet: b.meet,
  phone: b.phone,
  rooms: b.rooms,
  meetingLink: b.meet === "video" ? s.meetingLink : "",
  business: s.name,
  vendors: b.vendors.flatMap((a) => {
    const v = vendors.find((x) => x.id === a.vendorId);
    return v ? [{ id: v.id, name: v.name, url: v.url, categories: v.categories, priceLevel: v.priceLevel, description: v.description, commission: v.commission, note: a.note }] : [];
  }),
  picks: b.picks.map((p) => ({ id: p.id, vendorId: p.vendorId, vendorName: vendors.find((v) => v.id === p.vendorId)?.name || "", name: p.name, url: p.url, price: p.price, room: p.room, note: p.note, status: p.status, reply: p.reply }))
});
function handle(method, path, query, body, ctx) {
  const { store, now } = ctx, s = store.settings();
  body ||= {};
  const load = () => store.bookings().map((b) => ({ vendors: [], picks: [], ...b }));
  const show = (b) => ok(visible(b, s, store.vendors()));
  if (method === "GET" && path === "/api/config")
    return ok({ name: s.name, headline: s.headline, intro: s.intro, contactEmail: s.contactEmail, sessions: s.sessions });
  if (method === "GET" && path === "/api/slots") {
    const ses = s.sessions.find((x) => x.id === query.session);
    return ses ? ok({ slots: openSlots(s, store.bookings(), ses.minutes, now) }) : fail(404, "That session is no longer offered.");
  }
  if (method === "POST" && path === "/api/bookings") {
    const ses = s.sessions.find((x) => x.id === body.session);
    if (!ses)
      return fail(400, "Please choose a session.");
    const b = {
      name: text(body.name, 100),
      email: text(body.email, 200),
      phone: text(body.phone, 40),
      meet: body.meet === "phone" ? "phone" : "video",
      rooms: list(body.rooms),
      goals: list(body.goals),
      stage: text(body.stage, 60),
      budget: text(body.budget, 60),
      about: text(body.about, 3000),
      link: link(body.link)
    };
    if (!b.name)
      return fail(400, "Please add your name.");
    if (!isEmail(b.email))
      return fail(400, "Please check your email address.");
    if (b.meet === "phone" && b.phone.replace(/\D/g, "").length < 7)
      return fail(400, "Please add a phone number for the call.");
    if (!openSlots(s, store.bookings(), ses.minutes, now).includes(body.start))
      return fail(409, "That time was just taken. Please pick another.");
    Object.assign(b, { id: ctx.id(), token: ctx.id(), sessionName: ses.name, price: ses.price, start: body.start, end: body.start + ses.minutes * 60000, status: "booked", notes: "", created: now, vendors: [], picks: [] });
    store.save(b);
    ctx.notify?.("booked", b, s);
    return show(b);
  }
  let m;
  if (m = path.match(/^\/api\/bookings\/([\w-]+)(\/cancel)?$/)) {
    const b = load().find((x) => x.token === m[1]);
    if (!b)
      return fail(404, "We couldn't find that booking.");
    if (method === "GET" && !m[2])
      return show(b);
    if (method === "POST" && m[2]) {
      if (b.status !== "booked" || b.start < now)
        return fail(409, "This booking can no longer be cancelled here.");
      const c = { ...b, status: "cancelled" };
      store.save(c);
      ctx.notify?.("cancelled", c, s);
      return show(c);
    }
  }
  if (method === "POST" && (m = path.match(/^\/api\/bookings\/([\w-]+)\/picks(?:\/([\w-]+))?$/))) {
    const b = load().find((x) => x.token === m[1]);
    if (!b)
      return fail(404, "We couldn't find that booking.");
    if (b.status === "cancelled")
      return fail(409, "This booking is cancelled, so its picks are closed.");
    const old = m[2] && b.picks.find((p) => p.id === m[2]);
    if (m[2] && !old)
      return fail(404, "We couldn't find that pick. It may have been removed.");
    if (old && old.status !== "new")
      return fail(409, "This pick has been reviewed, so it can't be changed. You can add another.");
    let picks;
    if (old && body.remove === true)
      picks = b.picks.filter((p) => p !== old);
    else {
      if (!old && b.picks.length >= 100)
        return fail(409, "You've reached 100 picks. Remove one to add another.");
      if (!old && !b.vendors.some((v) => v.vendorId === body.vendorId))
        return fail(400, "Please choose one of your recommended vendors.");
      const p = { name: text(body.name, 150), url: webLink(body.url), price: money(body.price), room: text(body.room, 60), note: text(body.note, 1000) };
      if (!p.url)
        return fail(400, "Please paste the full product link, starting with https://");
      if (!p.name)
        return fail(400, "Please add the product's name.");
      if (p.price === undefined)
        return fail(400, "Please enter the price as a number, like 249.99.");
      picks = old ? b.picks.map((x) => x === old ? { ...old, ...p } : x) : [...b.picks, { id: ctx.id(), vendorId: body.vendorId, ...p, status: "new", reply: "", created: now }];
    }
    const c = { ...b, picks };
    store.save(c);
    return show(c);
  }
  if (path.startsWith("/api/owner/")) {
    if (!ctx.owner)
      return fail(401, "Please sign in.");
    if (method === "GET" && path === "/api/owner/all")
      return ok({ settings: s, bookings: load().sort((a, b) => a.start - b.start), vendors: store.vendors(), now });
    if (method === "POST" && path === "/api/owner/settings") {
      const n = cleanSettings(body, s);
      store.saveSettings(n);
      return ok({ settings: n });
    }
    if (method === "POST" && path === "/api/owner/vendors") {
      const r = cleanVendors(body.vendors, store.vendors(), ctx.id);
      if (r.error)
        return fail(400, r.error);
      store.saveVendors(r.vendors);
      return ok(r);
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)$/))) {
      const b = load().find((x) => x.id === m[1]);
      if (!b)
        return fail(404, "Booking not found.");
      const c = { ...b };
      if (body.notes !== undefined)
        c.notes = text(body.notes, 5000);
      if (["done", "cancelled"].includes(body.status) && b.status === "booked")
        c.status = body.status;
      store.save(c);
      if (c.status === "cancelled" && b.status !== "cancelled")
        ctx.notify?.("cancelled", c, s);
      return ok({ booking: c });
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)\/delete$/))) {
      const b = load().find((x) => x.id === m[1]);
      if (!b)
        return fail(404, "Booking not found.");
      if (b.status === "booked" && b.end > now)
        return fail(409, "This consultation is still coming up. Cancel it first, then delete it.");
      store.remove(b.id);
      return ok({});
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)\/vendors$/))) {
      const b = load().find((x) => x.id === m[1]);
      if (!b)
        return fail(404, "Booking not found.");
      if (b.status === "cancelled")
        return fail(409, "This booking is cancelled.");
      if (!Array.isArray(body.vendors))
        return fail(400, "Send a list of vendors.");
      const all = store.vendors(), chosen = new Map;
      for (const a of body.vendors) {
        const v = all.find((x) => x.id === a?.vendorId);
        if (!v || !(v.active || b.vendors.some((x) => x.vendorId === v.id)))
          return fail(400, "One of those vendors is no longer available.");
        chosen.set(v.id, { vendorId: v.id, note: text(a.note, 500) });
      }
      const c = { ...b, vendors: [...chosen.values()] };
      store.save(c);
      return ok({ booking: c });
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)\/picks\/([\w-]+)$/))) {
      const b = load().find((x) => x.id === m[1]), p = b?.picks.find((x) => x.id === m[2]);
      if (!p)
        return fail(404, "That pick is no longer there. The homeowner may have removed it.");
      if (b.status === "cancelled")
        return fail(409, "This booking is cancelled, so its picks are closed.");
      if (!["approved", "change"].includes(body.status))
        return fail(400, "Choose approve or try another.");
      if (body.url !== undefined && body.url !== p.url)
        return fail(409, "The homeowner just changed this pick. Please look at it again.");
      const c = { ...b, picks: b.picks.map((x) => x === p ? { ...p, status: body.status, reply: text(body.reply, 1000) } : x) };
      store.save(c);
      return ok({ booking: c });
    }
  }
  return fail(404, "Not found.");
}

// page.built.html
var page_built_default = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>Home consultation booking</title>
<meta name="claude:search" content="A booking app for one-to-one home improvement consultations. Homeowners choose a session, describe their space and book a time; the owner sees each booking with its brief and sets hours, prices and days off. Pink painted-wall look with an illustrated living room. Also: appointment scheduler, booking page.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400;500;600;700&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#210a13);--ink:light-dark(#3a0f1e,#fbe6e3);--soft:light-dark(#76505c,#d3aab2);--wall:light-dark(#f4b9b2,#5a1b2f);--panel:light-dark(#fdeeec,#33111d);--line:light-dark(#b98f96,#8a5563);--act:light-dark(#2340cf,#b9c6ff);--on:light-dark(#fff,#16205c);--bad:light-dark(#b01325,#ffa9ad)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 "Familjen Grotesk",system-ui,sans-serif;overflow-x:clip}
h1,h2,h3,p{margin:0;text-wrap:pretty}h1{font-size:clamp(34px,5vw,52px);line-height:1.05;letter-spacing:-.02em}h2{font-size:clamp(28px,3.6vw,38px);line-height:1.1;letter-spacing:-.015em}h3{font-size:20px;line-height:1.25}
.band{padding:clamp(32px,5vw,64px) max(5vw,16px)}.in{max-width:1160px;margin:auto}.row{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.stack>*+*{margin-top:16px}.soft{color:var(--soft)}
button,.btn{font-family:inherit;font-size:16px;font-weight:600;line-height:1.2;min-height:46px;padding:11px 20px;border-radius:6px;border:1.5px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.go{background:var(--act);color:var(--on);border-color:var(--act)}.plain{border-color:transparent;background:none;text-decoration:underline;padding-inline:6px}button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:3px solid var(--act);outline-offset:2px}a{color:var(--act)}
label,legend{font-weight:600;display:block;padding:0}label>span{font-weight:400;color:var(--soft)}fieldset{border:0;padding:0;margin:0}
input,select,textarea{font-family:inherit;font-size:16px;line-height:1.4;width:100%;min-height:46px;padding:10px 12px;border:1.5px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);margin-top:6px}input[type=checkbox]{width:22px;min-height:22px;margin:0;accent-color:var(--act)}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:16px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.err{color:var(--bad);font-weight:600}.trap{position:absolute;left:-9999px}
.bar{background:var(--wall)}.bar .in{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 0}.bar{padding-inline:max(5vw,16px)}.brand{font-weight:700;font-size:20px}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
.demo{background:var(--ink);color:var(--bg);padding:10px max(5vw,16px);font-size:15px}.demo button{min-height:44px;padding:8px 14px;background:none;color:inherit;border-color:currentColor}.demo .in{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between}
.hero{background:var(--wall);padding:clamp(20px,4vw,48px) max(5vw,16px) 0}.hero .in{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:32px;align-items:end}.hero .stack{padding-bottom:clamp(28px,6vw,80px)}.hero p{font-size:19px;max-width:34em}.hero svg{display:block;width:100%}
@media(max-width:640px){.hero .in{grid-template-columns:1fr;gap:0}.hero .stack{padding-bottom:16px}}
.floor{height:26px;background:light-dark(#a85a43,#7a3c33)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:16px;margin-top:20px}.times button{white-space:nowrap;padding-inline:4px}.card{background:var(--panel);border-radius:8px;padding:20px;text-align:left;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;border:2px solid transparent;font-weight:400;font-size:17px;line-height:1.45;width:100%}button.card:hover{border-color:var(--line)}.card[aria-pressed=true]{background:var(--panel);color:var(--ink);border-color:var(--act)}.card b{font-size:21px;display:block}.card .meta{font-weight:600;display:block;margin:2px 0 8px}
.steps{list-style:none;padding:0;margin:0 0 24px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.steps li{border-top:5px solid var(--panel);padding-top:8px;font-weight:600;color:var(--soft);font-size:15px}.steps .on{border-color:var(--act);color:var(--ink)}
.days{display:flex;gap:8px;overflow-x:auto;padding:4px 4px 12px}.days button{flex:none;flex-direction:column;min-width:76px;padding:10px}.days small{font-weight:400;font-size:14px}.times{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}
.form{max-width:760px}.sum{background:var(--panel);border-radius:8px;padding:18px 20px}dl{display:grid;grid-template-columns:minmax(80px,8em) 1fr;gap:6px 14px;margin:0}dt{color:var(--soft)}dd{margin:0;overflow-wrap:anywhere;white-space:pre-line}
.bk{border-top:2px solid var(--ink);padding:20px 0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2.4fr);gap:12px 28px}@media(max-width:680px){.bk{grid-template-columns:1fr}}.when{font-size:22px;font-weight:700;line-height:1.2}
.hr{display:grid;grid-template-columns:minmax(120px,1fr) 1fr 1fr;gap:10px;align-items:center;padding:5px 0}.hr label{display:flex;gap:10px;align-items:center}.hr input{margin:0}
.pick{border-top:1px solid var(--line);padding:14px 0}h4{margin:0 0 8px;font-size:17px}
.ven{border-top:2px solid var(--ink);padding:18px 0}.ven .row{gap:8px}.chips button{font-weight:500}.check{display:flex;gap:10px;align-items:center;min-height:46px}.check input{flex:none}
ul{margin:0;padding-left:1.2em}li+li{margin-top:8px}
.ses{background:var(--panel);border-radius:8px;padding:16px}
</style></head><body>
<div id="app"></div>
<script type="module">

const DEMO=false;
const $=s=>document.querySelector(s),app=$("#app"),esc=v=>String(v??"").replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
const ROOMS=["Living room","Kitchen","Bedroom","Bathroom","Dining room","Home office","Entryway","Kids' room","Outdoor space","Whole home"],GOALS=["Layout and flow","Color and paint","Furniture","Lighting","Storage","Renovation planning","Finishing touches","Not sure yet"];
const STAGES=["Just exploring","Ready to start soon","Already under way","Getting ready to sell","Just moved in"],BUDGETS=["Under $1,000","$1,000 to $5,000","$5,000 to $20,000","$20,000 to $75,000","Over $75,000","Not sure yet"],DAYS=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const tz=Intl.DateTimeFormat().resolvedOptions().timeZone,f=(t,o)=>new Intl.DateTimeFormat("en-US",o).format(t),time=t=>f(t,{hour:"numeric",minute:"2-digit"}),day=t=>f(t,{weekday:"long",month:"long",day:"numeric"}),dkey=t=>f(t,{year:"numeric",month:"numeric",day:"numeric"});
let S={view:"home",step:0,rooms:[],goals:[],form:{meet:"video"},tab:"upcoming"},cfg,own,slots=[],err="",busy=false,mine;
const LEVELS=["$","$$","$$$"],uniq=a=>[...new Set(a)],vmeta=v=>[LEVELS[v.priceLevel-1],...v.categories].filter(Boolean).join(" \xB7 ");
const hhmm=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0"),mins=v=>{const[a,b]=v.split(":");return a*60+ +b};

async function api(method,path,body){
  if(DEMO)return demoApi(method,path,body);
  let r,j={};try{r=await fetch(path,{method,headers:body?{"content-type":"application/json"}:{},body:body&&JSON.stringify(body)});j=await r.json()}catch{throw Error("Can't reach the server. Check your connection and try again.")}
  if(!r.ok){const e=Error(j.error||"Something went wrong.");e.status=r.status;throw e}return j}
const ART=\`<svg viewBox="0 0 640 430" role="img" aria-label="Illustration of a living room with a window, sofa, lamp and plant">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#8fc3f2"/><stop offset="1" stop-color="#ffe3c4"/></linearGradient><clipPath id="w"><path d="M60 250V120a85 85 0 0 1 170 0v130z"/></clipPath></defs>
<path d="M330 430 190 250H60l70 180z" fill="#fff" opacity=".2"/>
<g clip-path="url(#w)"><path fill="url(#sky)" d="M50 20h200v240H50z"/><circle cx="185" cy="120" r="24" fill="#fff6dc"/><path d="M40 215q50-50 105-14t110-22v90H40z" fill="#5f8f74"/><path d="M40 240q70-32 205 0v30H40z" fill="#3c6b56"/></g>
<path d="M60 250V120a85 85 0 0 1 170 0v130zM145 35v215M60 145h170" fill="none" stroke="#fff" stroke-width="10"/><path d="M46 248h198v14H46z" fill="#fff"/>
<g><path d="M330 62h104v132H330z" fill="#fff"/><path d="M341 73h82v110h-82z" fill="#2340cf"/><circle cx="374" cy="112" r="24" fill="#f7c948"/><path d="M341 183q0-52 42-52t40 52z" fill="#f4b9b2"/><path d="M448 92h72v92h-72z" fill="#fff"/><path d="M457 101h54v74h-54z" fill="#fdeeec"/><path d="M484 163V126m0 16q-19-3-19-21 19 1 19 21m0-7q18-3 18-22-18 2-18 22" fill="#3c6b56" stroke="#3c6b56" stroke-width="3"/></g>
<g><path d="M588 182v226" stroke="#3a0f1e" stroke-width="7"/><path d="M548 402h80v12h-80z" fill="#3a0f1e"/><path d="M558 116h60l20 74h-100z" fill="#f7c948"/><path d="M588 116h30l20 74h-50z" fill="#e0a92b"/></g>
<ellipse cx="350" cy="418" rx="270" ry="16" fill="#2340cf"/>
<g><path d="M218 392h16v26h-16zM498 392h16v26h-16z" fill="#3a0f1e"/><rect x="214" y="236" width="304" height="130" rx="26" fill="#7d1f3f"/><path d="M366 236h126q26 0 26 26v90H366z" fill="#6b1835"/><rect x="238" y="308" width="128" height="50" rx="12" fill="#a33156"/><rect x="368" y="308" width="126" height="50" rx="12" fill="#952a4e"/><rect x="186" y="286" width="56" height="110" rx="24" fill="#8f2749"/><rect x="490" y="286" width="56" height="110" rx="24" fill="#5b132c"/><path d="M210 356h312v40H210z" fill="#6b1835"/><rect x="252" y="256" width="62" height="62" rx="10" fill="#f7c948" transform="rotate(-10 283 287)"/><rect x="424" y="256" width="60" height="60" rx="10" fill="#f4b9b2" transform="rotate(9 454 286)"/></g>
<g><path d="M96 356h68l-9 62h-50z" fill="#fff"/><path d="M134 356h30l-9 62h-21z" fill="#e8d3d6"/><path d="M130 358C126 310 92 300 74 300c2 32 26 50 56 58m0 0c-6-62 4-88 26-104 16 38 4 76-26 104m0 0c4-32 30-52 58-50-2 30-26 48-58 50" fill="#3c6b56"/></g></svg>\`;
const price=s=>s.minutes+" minutes"+(s.price?" \xB7 "+s.price:""),chips=(k,a)=>\`<div class="chips">\${a.map(x=>\`<button type="button" data-chip="\${k}" data-v="\${esc(x)}" aria-pressed="\${S[k].includes(x)}">\${esc(x)}</button>\`).join("")}</div>\`;
const opt=(a,v,first)=>\`<option value="">\${first}</option>\`+a.map(x=>\`<option\${x===v?" selected":""}>\${esc(x)}</option>\`).join("");
const fld=(id,l,a="",hint="")=>\`<label for="\${id}">\${l}\${hint?\` <span>\${hint}</span>\`:""}<input id="\${id}" data-f="\${id}" value="\${esc(S.form[id])}" \${a}></label>\`;
const oops=()=>\`<p class="err" role="alert" id="err">\${esc(err)}</p>\`;
const demoBar=()=>DEMO?\`<div class="demo"><div class="in"><span>Preview with sample bookings. Nothing here is saved or sent.</span><button data-go="\${S.view==="owner"?"home":"owner"}">\${S.view==="owner"?"See the homeowner side":"See your owner side"}</button>\${S.view==="booking"?"":\`<button data-act="sample">See a homeowner's private page</button>\`}</div></div>\`:"";
const bar=r=>\`<header class="bar"><div class="in"><span class="brand">\${esc(cfg?.name)}</span>\${r}</div></header>\`;

function home(){
  const ses=cfg.sessions.find(s=>s.id===S.session);
  const steps=["Your home","Pick a time","Your details"];
  let body;
  if(S.step===0)body=\`<div class="stack form"><h2 tabindex="-1">Tell me about your home</h2>
<fieldset><legend>Which session suits you?</legend><div class="cards" style="margin-top:8px">\${cfg.sessions.map(s=>\`<button class="card" type="button" data-ses="\${esc(s.id)}" aria-pressed="\${s.id===S.session}"><b>\${esc(s.name)}</b><span class="meta">\${esc(price(s))}</span></button>\`).join("")}</div></fieldset>
<fieldset><legend>Which rooms?</legend>\${chips("rooms",ROOMS)}</fieldset><fieldset><legend>What would you like help with?</legend>\${chips("goals",GOALS)}</fieldset>
<div class="two"><label for="stage">Where are you in the process?<select id="stage" data-f="stage">\${opt(STAGES,S.form.stage,"Choose one")}</select></label><label for="budget">Rough budget <span>(optional)</span><select id="budget" data-f="budget">\${opt(BUDGETS,S.form.budget,"Prefer not to say")}</select></label></div>
<label for="about">What isn't working right now?<textarea id="about" data-f="about" rows="4" maxlength="3000" placeholder="The living room feels dark and nobody uses the far end.">\${esc(S.form.about)}</textarea></label>
\${fld("link","Link to photos or a Pinterest board",'type="url" placeholder="https://"',"(optional)")}
\${oops()}<button class="go" data-act="times">Choose a time</button></div>\`;
  else if(S.step===1){
    const g={};slots.forEach(t=>(g[dkey(t)]||=[]).push(t));const keys=Object.keys(g);if(!g[S.day])S.day=keys[0];
    body=\`<div class="stack"><h2 tabindex="-1">Pick a time</h2><p class="soft">\${esc(ses.name)}, \${esc(price(ses))}. Times are shown in your time zone, \${esc(tz.replace(/_/g," "))}.</p>
\${keys.length?\`<div class="days" role="group" aria-label="Day">\${keys.map(k=>\`<button data-day="\${k}" aria-pressed="\${k===S.day}"><small>\${f(g[k][0],{weekday:"short"})}</small>\${f(g[k][0],{month:"short",day:"numeric"})}</button>\`).join("")}</div><h3>\${day(g[S.day][0])}</h3><div class="times">\${g[S.day].map(t=>\`<button data-t="\${t}" aria-pressed="\${t===S.start}">\${time(t)}</button>\`).join("")}</div>\`:\`<p>There are no open times for this session right now. Please check back soon or try a shorter one.</p>\`}
\${oops()}<div class="row"><button data-act="back">Back</button><button class="go" data-act="details" \${S.start?"":"disabled"}>Continue</button></div></div>\`}
  else body=\`<form id="bookform" class="stack form" novalidate><h2 tabindex="-1">Your details</h2><div class="sum"><h3>\${esc(ses.name)}</h3><p>\${day(S.start)} at \${time(S.start)}, \${esc(price(ses))}</p></div>
<div class="two">\${fld("name","Your name",'autocomplete="name"')}\${fld("email","Email",'type="email" autocomplete="email"')}</div>
<fieldset><legend>How shall we talk?</legend><div class="chips">\${[["video","Video call"],["phone","Phone call"]].map(([v,l])=>\`<button type="button" data-meet="\${v}" aria-pressed="\${S.form.meet===v}">\${l}</button>\`).join("")}</div></fieldset>
\${fld("phone","Phone number",'type="tel" autocomplete="tel"',S.form.meet==="phone"?"":"(optional)")}<div class="trap" aria-hidden="true"><input id="website" tabindex="-1" autocomplete="off" aria-label="Leave empty"></div>
<p class="soft">Your answers are only used to prepare for, run and follow up on your consultation. <a href="/privacy" target="_blank" rel="noopener"\${DEMO?' data-go="privacy"':""}>How I handle your details</a></p>\${oops()}<div class="row"><button type="button" data-act="back">Back</button><button class="go" \${busy?"disabled":""}>\${busy?"Booking\u2026":"Book this time"}</button></div></form>\`;
  return bar(\`<a class="btn go" href="#book" data-act="jump">Book a time</a>\`)+\`<main><section class="hero"><div class="in"><div class="stack"><h1>\${esc(cfg.headline)}</h1><p>\${esc(cfg.intro)}</p><button class="go" data-act="jump">Book a time</button></div>\${ART}</div></section><div class="floor"></div>
<section class="band"><div class="in"><h2>Choose how much time you need</h2><div class="cards">\${cfg.sessions.map(s=>\`<button class="card" data-pick="\${esc(s.id)}"><b>\${esc(s.name)}</b><span class="meta">\${esc(price(s))}</span>\${esc(s.description)}</button>\`).join("")}</div></div></section>
<section class="band" id="book" style="padding-top:0"><div class="in"><ol class="steps">\${steps.map((s,i)=>\`<li class="\${i<=S.step?"on":""}" \${i===S.step?'aria-current="step"':""}>\${s}</li>\`).join("")}</ol>\${body}</div></section></main>
<footer class="band" style="background:var(--wall);padding-block:24px"><div class="in row" style="justify-content:space-between"><span class="brand">\${esc(cfg.name)}</span><span class="row"><a href="/privacy" data-go="privacy" style="color:inherit">Privacy</a><a href="/owner" data-go="owner" style="color:inherit">Owner sign in</a></span></div></footer>\`}

// Half-typed picks are kept on this device, so nothing is lost if the phone drops the tab while someone is shopping.
// D.key is the open form: a vendor's id for a new pick, or "edit:" and the pick's id.
let D={key:"",items:{}},Dfor;
function drafts(b){if(Dfor===b.token)return;Dfor=b.token;D={key:"",items:{}};try{const x=JSON.parse(localStorage.getItem("picks-"+b.token));if(x?.items)D=x}catch{}}
const keep=()=>{try{localStorage.setItem("picks-"+Dfor,JSON.stringify(D))}catch{}};
const openPick=(key,from)=>{D.key=key;D.items[key]||=from||{url:"",name:"",price:"",room:mine.rooms.length===1?mine.rooms[0]:"",note:""};keep()};
const toPick=()=>{const e=$("#pickform h3");e?.scrollIntoView({block:"center"});e?.focus({preventScroll:true})};
const pickOpen=b=>b.status!=="cancelled"&&(b.vendors.some(v=>v.id===D.key)||b.picks.some(p=>p.status==="new"&&"edit:"+p.id===D.key));
const usd=n=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n),STATUS={new:"Waiting for review",approved:"Approved",change:"Try another"};
const pf=(id,l,a,hint="")=>\`<label for="p-\${id}">\${l}\${hint?\` <span>\${hint}</span>\`:""}<input id="p-\${id}" value="\${esc(D.items[D.key][id])}" \${a}></label>\`;
const pickForm=(b,title)=>\`<form id="pickform" class="stack" novalidate><h3 tabindex="-1">\${esc(title)}</h3>\${pf("url","Product link",'type="url" inputmode="url" placeholder="https://" autocomplete="off"')}\${pf("name","Product name",'maxlength="150" autocomplete="off"')}
<div class="two">\${pf("price","Price",'inputmode="decimal" placeholder="249.99" autocomplete="off"',"(optional)")}<label for="p-room">Room <span>(optional)</span><select id="p-room">\${opt(uniq([...b.rooms,...ROOMS]),D.items[D.key].room,"Choose one")}</select></label></div>
<label for="p-note">Note <span>(optional)</span><textarea id="p-note" rows="2" maxlength="1000" placeholder="Would the smaller size be better?">\${esc(D.items[D.key].note)}</textarea></label>\${oops()}<div class="row"><button class="go">Save pick</button><button type="button" data-act="pickclose">Close</button></div></form>\`;
const myPicks=b=>b.picks.length?\`<h2>My picks</h2><div>\${b.picks.map(p=>\`<article class="ven stack">\${b.status!=="cancelled"&&p.status==="new"&&D.key==="edit:"+p.id?pickForm(b,"Edit this pick"):\`<div><h3 style="overflow-wrap:anywhere"><a href="\${esc(p.url)}" target="_blank" rel="noopener noreferrer">\${esc(p.name)}</a></h3><p class="soft">\${esc([p.price===null?"":usd(p.price),p.room,p.vendorName].filter(Boolean).join(" \xB7 "))}</p></div>\${p.note?\`<p style="white-space:pre-line;overflow-wrap:anywhere">\${esc(p.note)}</p>\`:""}<p><b>\${STATUS[p.status]}</b></p>\${p.reply?\`<p class="sum" style="white-space:pre-line;overflow-wrap:anywhere">\${esc(p.reply)}</p>\`:""}
\${p.status==="new"&&b.status!=="cancelled"?\`<div class="row">\${S.sure===p.id?\`<span>Remove this pick?</span><button data-pickrm="\${esc(p.id)}">Yes, remove</button><button data-act="keep">Keep it</button>\`:\`<button id="pe\${esc(p.id)}" data-pickedit="\${esc(p.id)}">Edit</button><button class="plain" data-sure="\${esc(p.id)}">Remove</button>\`}</div>\`:""}\`}</article>\`).join("")}</div>\`:"";
const recommended=b=>b.vendors.length&&b.status!=="cancelled"?\`<h2>Recommended for you</h2><p>Browse opens the store in a new tab. When you find something you like, copy its link and come back here to save it.</p>\${b.vendors.map(v=>\`<article class="sum stack"><div><h3>\${esc(v.name)}</h3><p class="soft">\${esc(vmeta(v))}</p></div>\${v.note?\`<p style="white-space:pre-line">\${esc(v.note)}</p>\`:v.description?\`<p>\${esc(v.description)}</p>\`:""}<div class="row"><a class="btn" id="br\${esc(v.id)}" href="\${esc(v.url)}" target="_blank" rel="noopener noreferrer" aria-label="Browse \${esc(v.name)}, opens a new tab" data-browse="\${esc(v.id)}">Browse</a>\${D.key===v.id?"":\`<button id="ps\${esc(v.id)}" class="plain" data-pickadd="\${esc(v.id)}">Save something I found</button>\`}</div>\${v.commission?\`<p class="soft">I may earn a commission if you buy through this link.</p>\`:""}\${D.key===v.id?pickForm(b,\`Found something at \${v.name}?\`):""}</article>\`).join("")}\`:"";
function booking(){
  const b=mine;if(!b)return bar("")+\`<main class="band"><div class="in stack"><h1>Booking not found</h1>\${oops()}<button data-go="home">Go to the booking page</button></div></main>\`;
  drafts(b);const z=t=>new Date(t).toISOString().replace(/[-:]|\\.\\d+/g,""),live=b.status==="booked",g="https://calendar.google.com/calendar/render?"+new URLSearchParams({action:"TEMPLATE",text:b.sessionName+" with "+b.business,dates:z(b.start)+"/"+z(b.end),location:b.meet==="phone"?"Phone":b.meetingLink||"Video call"});
  return bar(\`<button data-go="home">Home</button>\`)+\`<main class="band"><div class="in stack form"><h1 tabindex="-1">\${live?"You're booked":b.status==="done"?"Consultation complete":"This booking is cancelled"}</h1>
<div class="sum stack"><h3>\${esc(b.sessionName)}</h3><p class="when">\${day(b.start)}<br>\${time(b.start)} to \${time(b.end)}</p>\${live?\`<p>\${b.meet==="phone"?"I'll call you on "+esc(b.phone)+".":b.meetingLink?\`<a href="\${esc(b.meetingLink)}" target="_blank" rel="noopener">Join the video call</a>\`:"Your video link will be shared before we meet."}</p>\`:""}</div>
\${live?"":recommended(b)+myPicks(b)}
\${live?\`<div class="row"><a class="btn go" href="\${esc(g)}" target="_blank" rel="noopener">Add to Google Calendar</a>\${DEMO?"":\`<a class="btn" href="/b/\${esc(b.token)}.ics">Apple or Outlook</a>\`}</div>\${DEMO?"":\`<p>Save this page's address. You can come back to it to check or cancel your booking.</p>\`}
<h3>Before we talk</h3><p>Take a few photos in daylight, measure the main walls, and note the one thing you'd change first.</p>
\${recommended(b)}\${myPicks(b)}
\${S.sure===1?\`<p>Cancel this consultation?</p><div class="row"><button data-act="cancel">Yes, cancel it</button><button data-act="keep">Keep it</button></div>\`:\`<button class="plain" data-act="sure">Cancel this booking</button>\`}\`:""}\${pickOpen(b)?"":oops()}</div></main>\`}

// Keep this true: if the app starts collecting, sending or storing something new, change it here too.
function privacy(){
  const mail=cfg.contactEmail,to=mail?\`<a href="mailto:\${esc(encodeURIComponent(mail).replace("%40","@"))}">\${esc(mail)}</a>\`:"";
  return bar(\`<button data-go="home">Home</button>\`)+\`<main class="band"><div class="in stack form"><h1 tabindex="-1">Your privacy</h1>
<p>\${esc(cfg.name)} uses this site to run home consultations. Here is what it collects and what happens to it.</p>
<h2>What I collect</h2><ul><li><b>When you book:</b> your name, email, phone number if you give one, your session and time, and what you tell me about your home, including rooms, budget and any photo link.</li><li><b>On your private page:</b> the products you save, with their links, prices and notes.</li><li><b>From me:</b> notes about our consultation, the stores I recommend and my comments on your picks.</li></ul>
<h2>Why</h2><p>To prepare for and run your consultation, contact you about it, and help you choose products afterward. I don't sell your details or use them for advertising.</p>
<h2>Who else is involved</h2><ul><li>A hosting company stores the site and its data.</li><li>If you get a booking email from this site, an email delivery company sends it.</li><li>Google supplies the site's lettering, so it receives your internet address when a page loads. If you choose Add to Google Calendar, Google also gets the session name and time.</li><li>Stores I recommend are separate businesses with their own privacy policies. This site doesn't send them your details. If a link earns me a commission, it says so, and the store may know you came from me.</li></ul>
<h2>Your private link</h2><p>Your booking page has no password. Anyone with its address can open it, so share it only with people you trust.</p>
<h2>On your device</h2><p>This site has no ads or visitor tracking. If you start saving a product, your browser keeps the unfinished form so you don't lose it. Clearing this site's data in your browser removes it.</p>
<h2>Seeing, correcting or deleting your details</h2><p>I keep your details until I no longer need them or you ask me to delete them. Cancelling a booking doesn't delete it. Copies in backups and past emails can take longer to clear. To see, correct or delete what I hold, \${to?\`email \${to} from the address you booked with\`:"get in touch with me from the address you booked with"}.</p></div></main>\`}

function owner(){
  if(!own)return bar(\`<button data-go="home">Home</button>\`)+\`<main class="band"><form id="login" class="in form stack"><h1>Owner sign in</h1><label for="pw">Password<input id="pw" type="password" autocomplete="current-password"></label>\${oops()}<button class="go">Sign in</button></form></main>\`;
  const now=own.now,up=own.bookings.filter(b=>b.status==="booked"&&b.end>now),past=own.bookings.filter(b=>!up.includes(b)).reverse(),list=S.tab==="past"?past:up,x=own.settings;
  const o={timeZone:x.timezone},T=t=>f(t,{...o,hour:"numeric",minute:"2-digit"}),recs=b=>{const e=S["v"+b.id],id=esc(b.id),name=a=>own.vendors.find(v=>v.id===a.vendorId)?.name;
    if(!e)return\`<div><h3>Recommended vendors</h3>\${b.vendors.length?\`<dl style="margin-top:6px">\${b.vendors.map(a=>\`<dt>\${esc(name(a))}</dt><dd>\${esc(a.note||"No note")}</dd>\`).join("")}</dl>\`:\`<p class="soft">None yet.</p>\`}</div><div class="row"><button id="ro\${id}" data-rec="\${id}">\${b.vendors.length?"Change vendors":"Recommend vendors"}</button><span role="status">\${S.saved==="v"+b.id?"Saved. They're on the homeowner's page.":""}</span></div>\`;
    const can=own.vendors.filter(v=>v.active||b.vendors.some(a=>a.vendorId===v.id));
    return\`<div class="ses stack"><h3>Recommend vendors</h3>\${can.length?can.map(v=>\`<div><label class="check" for="t\${id}\${esc(v.id)}"><input type="checkbox" id="t\${id}\${esc(v.id)}" data-tick="\${esc(v.id)}" data-id="\${id}" \${e[v.id]?.on?"checked":""}><div>\${esc(v.name)} <span class="soft" style="font-weight:400">\${v.active?"":"(hidden) "}\${esc(vmeta(v))}</span></div></label><div \${e[v.id]?.on?"":"hidden"}><label for="k\${id}\${esc(v.id)}">Why this one <span>(the homeowner sees this)</span><textarea id="k\${id}\${esc(v.id)}" data-why="\${esc(v.id)}" data-id="\${id}" rows="2" maxlength="500">\${esc(e[v.id]?.note)}</textarea></label></div></div>\`).join(""):\`<p>Your vendor list is empty. Add stores in the Vendors tab first.</p>\`}<div class="row">\${can.length?\`<button class="go" data-recsave="\${id}">Save vendors</button>\`:""}<button data-recclose="\${id}">Close without saving</button></div></div>\`},
  sum=a=>a.reduce((n,p)=>n+(p.status==="change"?0:p.price||0),0),review=b=>{if(!b.picks.length)return"";const g={};b.picks.forEach(p=>(g[p.room||"No room chosen"]||=[]).push(p));const left=b.picks.some(p=>p.status==="change"),bare=b.picks.filter(p=>p.price===null&&p.status!=="change").length,extra=[left&&"leaves out Try another",bare&&\`\${bare} without a price\`].filter(Boolean).join(", ");
    return\`<div class="stack"><h3>Picks (\${b.picks.length})</h3><p><b>Total \${usd(sum(b.picks))}</b>\${extra?\` <span class="soft">(\${extra})</span>\`:""}</p>\${Object.entries(g).map(([r,a])=>\`<div><h4>\${esc(r)} <span class="soft">\${usd(sum(a))}</span></h4>\${a.map(p=>{const id=esc(p.id),ask=b.status!=="cancelled"&&(p.status==="new"||S.rv===p.id);return\`<div class="pick stack"><div><b style="overflow-wrap:anywhere"><a href="\${esc(p.url)}" target="_blank" rel="noopener noreferrer">\${esc(p.name)}</a></b><p class="soft">\${esc([p.price===null?"No price":usd(p.price),own.vendors.find(v=>v.id===p.vendorId)?.name,p.status==="new"?"":STATUS[p.status]].filter(Boolean).join(" \xB7 "))}</p>\${p.note?\`<p style="white-space:pre-line;overflow-wrap:anywhere">Their note: \${esc(p.note)}</p>\`:""}\${p.reply&&!ask?\`<p style="white-space:pre-line;overflow-wrap:anywhere">Your comment: \${esc(p.reply)}</p>\`:""}</div>
\${ask?\`<label for="c-\${id}">Comment <span>(optional, the homeowner sees this)</span><textarea id="c-\${id}" data-reply="\${id}" rows="2" maxlength="1000">\${esc(S["c"+p.id]??p.reply)}</textarea></label><div class="row">\${[["approved","Approve"],["change","Try another"]].map(([s,l])=>\`<button data-review="\${s}" data-id="\${esc(b.id)}" data-p="\${id}" aria-label="\${l}: \${esc(p.name)}">\${l}</button>\`).join("")}</div>\`:b.status==="cancelled"?"":\`<div><button class="plain" data-rereview="\${id}" aria-label="Change review of \${esc(p.name)}">Change review</button></div>\`}</div>\`}).join("")}</div>\`).join("")}</div>\`},
  todo=a=>{const n=a.reduce((n,b)=>n+(b.status==="cancelled"?0:b.picks.filter(p=>p.status==="new").length),0);return n?\`, \${n} to review\`:""},card=b=>\`<article class="bk"><div><p class="when">\${f(b.start,{...o,weekday:"short",month:"short",day:"numeric"})}<br>\${T(b.start)}</p><p>\${esc(b.sessionName)}, \${(b.end-b.start)/6e4} min\${b.price?", "+esc(b.price):""}</p><p class="soft">\${b.status==="booked"?(b.meet==="phone"?"Phone call":"Video call"):b.status==="done"?"Done":"Cancelled"}</p></div>
<div class="stack"><h3>\${esc(b.name)}</h3><p><a href="mailto:\${esc(encodeURIComponent(b.email).replace("%40","@"))}">\${esc(b.email)}</a>\${b.phone?" \xB7 "+esc(b.phone):""}</p><dl>\${[["Rooms",b.rooms.join(", ")],["Help with",b.goals.join(", ")],["Stage",b.stage],["Budget",b.budget],["Problem",b.about]].filter(r=>r[1]).map(r=>\`<dt>\${r[0]}</dt><dd>\${esc(r[1])}</dd>\`).join("")}\${b.link?\`<dt>Photos</dt><dd><a href="\${esc(b.link)}" target="_blank" rel="noopener noreferrer">\${esc(b.link)}</a></dd>\`:""}</dl>
<label for="n-\${esc(b.id)}">Private notes<textarea id="n-\${esc(b.id)}" rows="2">\${esc(S["n"+b.id]??b.notes)}</textarea></label><div class="row"><button data-note="\${esc(b.id)}">Save notes</button>\${b.status==="booked"?(S.sure===b.id?\`<span>Cancel with \${esc(b.name)}?</span><button data-st="cancelled" data-id="\${esc(b.id)}">Yes, cancel</button><button data-act="keep">Keep it</button>\`:\`<button data-st="done" data-id="\${esc(b.id)}">Mark done</button><button class="plain" data-sure="\${esc(b.id)}">Cancel booking</button>\`):""}<span role="status">\${S.saved===b.id?"Saved":""}</span></div>\${b.status==="cancelled"?"":recs(b)}\${review(b)}\${b.status==="booked"&&b.end>now?"":S.sure==="del:"+b.id?\`<div class="ses stack"><p><b>Delete \${esc(b.name)}'s booking for good?</b> Their details, your notes and their picks will be gone, and their private link will stop working. This can't be undone.</p><div class="row"><button data-del="\${esc(b.id)}">Yes, delete for good</button><button data-act="keep">Keep it</button></div></div>\`:\`<div><button class="plain" data-sure="del:\${esc(b.id)}" aria-label="Delete \${esc(b.name)}'s booking for good">Delete for good</button></div>\`}</div></article>\`;
  const E=S.edit||x,si=(id,l,v,a="",h="")=>\`<label for="s-\${id}">\${l}\${h?\` <span>\${h}</span>\`:""}<input id="s-\${id}" value="\${esc(v)}" \${a}></label>\`;
  const settings=\`<form id="settings" class="stack form" novalidate><h2>Your page</h2>\${si("name","Business name",E.name)}\${si("headline","Headline",E.headline,'maxlength="140"')}<label for="s-intro">Introduction<textarea id="s-intro" rows="3">\${esc(E.intro)}</textarea></label>\${si("link","Video meeting link",E.meetingLink,'type="url" placeholder="https://"',"(your Zoom or Google Meet room)")}\${si("contact","Contact email",E.contactEmail,'type="email"',"(public, shown on your privacy page)")}
<h2 style="margin-top:36px">Sessions</h2>\${E.sessions.map((s,i)=>\`<div class="ses stack" data-row="\${esc(s.id)}"><div class="two">\${si("sn"+i,"Name",s.name)}\${si("sm"+i,"Minutes",s.minutes,'type="number" min="15" max="480" step="15"')}\${si("sp"+i,"Price",s.price,'placeholder="$150"',"(blank hides it)")}</div>\${si("sd"+i,"Description",s.description)}\${E.sessions.length>1?\`<button type="button" class="plain" data-rm="\${i}">Remove session</button>\`:""}</div>\`).join("")}<button type="button" data-act="addses">Add a session</button>
<h2 style="margin-top:36px">When you're available</h2><div>\${DAYS.map((d,i)=>{const h=E.hours[i],a=h||[600,1020];return\`<div class="hr"><label for="h\${i}"><input type="checkbox" id="h\${i}" \${h?"checked":""}>\${d}</label><input type="time" id="ha\${i}" aria-label="\${d} from" value="\${hhmm(a[0])}"><input type="time" id="hb\${i}" aria-label="\${d} until" value="\${hhmm(Math.min(a[1],1439))}"></div>\`}).join("")}</div>
<div class="two"><label for="s-tz">Your time zone<select id="s-tz">\${[...new Set([E.timezone,...(Intl.supportedValuesOf?.("timeZone")||[])])].map(z=>\`<option \${z===E.timezone?"selected":""}>\${esc(z)}</option>\`).join("")}</select></label>\${si("notice","Notice needed",E.noticeHours,'type="number" min="0"',"(hours)")}\${si("ahead","Bookable ahead",E.daysAhead,'type="number" min="1" max="120"',"(days)")}\${si("buffer","Gap between sessions",E.bufferMinutes,'type="number" min="0"',"(minutes)")}</div>
<label for="s-block">Days off <span>(one date per line, like 2027-01-18)</span><textarea id="s-block" rows="3">\${esc(E.blocked.join("\\n"))}</textarea></label>\${oops()}<div class="row"><button class="go">Save settings</button><span role="status">\${S.saved==="settings"?"Saved. Your booking page is updated.":""}</span></div></form>\`;
  const vf=S.ven,vi=(id,l,v,a="",h="")=>\`<label for="v-\${id}">\${l}\${h?\` <span>\${h}</span>\`:""}<input id="v-\${id}" value="\${esc(v)}" \${a}></label>\`;
  const venForm=()=>\`<form id="venform" class="ses stack form" novalidate><h3 tabindex="-1">\${vf.id?"Edit vendor":"Add a vendor"}</h3><div class="two">\${vi("name","Name",vf.name,'maxlength="80"')}\${vi("url","Link",vf.url,'type="url" placeholder="https://"')}</div>
<label for="v-description">What they're good for<textarea id="v-description" rows="2" maxlength="300">\${esc(vf.description)}</textarea></label>
<div class="two">\${vi("categories","Categories",vf.categories,'placeholder="Lighting, Rugs"',"(separate with commas)")}<label for="v-priceLevel">Price level<select id="v-priceLevel">\${LEVELS.map((l,i)=>\`<option value="\${i+1}"\${vf.priceLevel==i+1?" selected":""}>\${l}</option>\`).join("")}</select></label></div>
<fieldset><legend>Rooms they suit</legend><div class="chips">\${uniq([...ROOMS,...vf.rooms]).map(x=>\`<button type="button" data-vroom="\${esc(x)}" aria-pressed="\${vf.rooms.includes(x)}">\${esc(x)}</button>\`).join("")}</div></fieldset>
<label class="check" for="v-commission"><input type="checkbox" id="v-commission" \${vf.commission?"checked":""}>They pay me a commission</label><p class="soft" style="margin-top:0">If ticked, homeowners see this beside the link.</p>
\${oops()}<div class="row"><button class="go">Save vendor</button><button type="button" data-act="venclose">Close without saving</button></div></form>\`;
  const vendors=()=>\`<div class="stack"><h2>Vendors</h2><p class="soft">Stores you can recommend on a booking. Hiding one keeps it on bookings that already use it.</p>\${vf?"":\`\${oops()}<button class="go" data-act="venadd">Add a vendor</button>\`}\${vf&&!vf.id?venForm():""}<div>\${own.vendors.map((v,i,a)=>vf?.id===v.id?venForm():\`<article class="ven stack"><div><h3>\${esc(v.name)}\${v.active?"":\` <span class="soft">(hidden)</span>\`}</h3><p class="soft">\${esc(vmeta(v))}\${v.rooms.length?\`<br>Suits: \${esc(v.rooms.join(", "))}\`:""}</p>\${v.description?\`<p>\${esc(v.description)}</p>\`:""}<p style="overflow-wrap:anywhere"><a href="\${esc(v.url)}" target="_blank" rel="noopener noreferrer">\${esc(v.url)}</a></p>\${v.commission?\`<p class="soft">Pays you a commission</p>\`:""}</div>
<div class="row"><button id="ve\${esc(v.id)}" data-ven="edit" data-i="\${i}">Edit</button><button id="vh\${esc(v.id)}" data-ven="hide" data-i="\${i}">\${v.active?"Hide":"Show"}</button><button id="vu\${esc(v.id)}" data-ven="up" data-i="\${i}" aria-label="Move \${esc(v.name)} up" \${i?"":"disabled"}>Up</button><button id="vd\${esc(v.id)}" data-ven="down" data-i="\${i}" aria-label="Move \${esc(v.name)} down" \${i<a.length-1?"":"disabled"}>Down</button></div></article>\`).join("")||(vf?"":"<p>No vendors yet. Add the first store you'd send a homeowner to.</p>")}</div></div>\`;
  return bar(\`<div class="row"><button data-go="home">Booking page</button>\${DEMO?"":\`<button data-act="logout">Sign out</button>\`}</div>\`)+\`<main class="band"><div class="in stack"><div class="row" role="group" aria-label="Section">\${[["upcoming",\`Upcoming (\${up.length}\${todo(up)})\`],["past",\`Past and cancelled (\${past.length}\${todo(past)})\`],["vendors","Vendors"],["settings","Settings"]].map(([k,l])=>\`<button data-tab="\${k}" aria-pressed="\${S.tab===k}">\${l}</button>\`).join("")}</div>
\${S.tab==="settings"?settings:S.tab==="vendors"?vendors():oops()+(S.saved==="deleted"?\`<p role="status">Booking deleted.</p>\`:"")+(list.length?\`<p class="soft">Times in \${esc(x.timezone.replace(/_/g," "))}</p>\`+list.map(card).join(""):\`<h2>\${S.tab==="past"?"Nothing here yet":"No upcoming consultations"}</h2><p>\${S.tab==="past"?"Finished and cancelled consultations will appear here.":"Share your booking page and new consultations will appear here."}</p>\`)}</div></main>\`}

function draw(focus){const a=document.activeElement,k=a?.tagName==="BUTTON"&&a.id;app.innerHTML=demoBar()+({home,booking,owner,privacy}[S.view])();if(k&&!focus)document.getElementById(k)?.focus({preventScroll:true});if(focus){const e=S.view==="home"?$("#book"):app;e.scrollIntoView();app.querySelector("[tabindex='-1']:is(h1,h2)")?.focus({preventScroll:true})}}
async function run(fn){err="";try{await fn()}catch(e){err=e.message;busy=false;draw();$("#err")?.scrollIntoView({block:"center"})}}
async function loadSlots(){slots=(await api("GET","/api/slots?session="+encodeURIComponent(S.session))).slots;if(!slots.includes(S.start))S.start=null}
async function loadOwner(){try{own=await api("GET","/api/owner/all")}catch(e){own=null;if(e.status!==401)throw e}}
async function go(v,token){S.view=v;S.sure=null;S.saved=null;err="";if(!DEMO)history.pushState(null,"",v==="home"?"/":v==="owner"||v==="privacy"?"/"+v:"/b/"+token);if(v==="owner")await loadOwner();if(v==="home")cfg=await api("GET","/api/config");draw();scrollTo(0,0)}
function readSettings(){const v=i=>$("#s-"+i).value,E=S.edit||own.settings;return{name:v("name"),headline:v("headline"),intro:v("intro"),meetingLink:v("link"),contactEmail:v("contact").trim(),timezone:v("tz"),noticeHours:v("notice"),daysAhead:v("ahead"),bufferMinutes:v("buffer"),blocked:v("block").split(/[\\s,]+/).filter(Boolean),hours:DAYS.map((_,i)=>$("#h"+i).checked?[mins($("#ha"+i).value),mins($("#hb"+i).value)]:null),sessions:E.sessions.map((s,i)=>({id:s.id,name:v("sn"+i),minutes:v("sm"+i),price:v("sp"+i),description:v("sd"+i)}))}}
async function savePick(path,body){try{mine=await api("POST","/api/bookings/"+mine.token+"/picks"+path,body)}catch(e){if(e.status===409||e.status===404)mine=await api("GET","/api/bookings/"+mine.token);throw e}}
async function saveVendors(vendors){own.vendors=(await api("POST","/api/owner/vendors",{vendors})).vendors}
const toVen=()=>{const e=$("#venform h3");e?.scrollIntoView({block:"center"});e?.focus({preventScroll:true})};
app.addEventListener("input",e=>{const t=e.target;if(t.dataset.f)S.form[t.dataset.f]=t.value;else if(t.id.startsWith("n-"))S["n"+t.id.slice(2)]=t.value;else if(t.closest("#pickform")){D.items[D.key][t.id.slice(2)]=t.value;keep()}else if(t.dataset.tick){const x=S["v"+t.dataset.id][t.dataset.tick]||={note:""};x.on=t.checked;t.closest("label").nextElementSibling.hidden=!x.on}else if(t.dataset.reply)S["c"+t.dataset.reply]=t.value;else if(t.dataset.why)S["v"+t.dataset.id][t.dataset.why].note=t.value;else if(t.closest("#venform"))S.ven[t.id.slice(2)]=t.type==="checkbox"?t.checked:t.value;else if(t.closest("#settings"))S.edit=readSettings()});
app.addEventListener("click",e=>{const b=e.target.closest("button,a");if(!b)return;const d=b.dataset;
  if(d.go){e.preventDefault();return run(()=>go(d.go))}
  if(d.chip){const a=S[d.chip],i=a.indexOf(d.v);i<0?a.push(d.v):a.splice(i,1);b.setAttribute("aria-pressed",i<0);return}
  if(d.ses){S.session=d.ses;document.querySelectorAll("[data-ses]").forEach(x=>x.setAttribute("aria-pressed",x===b));return}
  if(d.pick){S.session=d.pick;S.step=0;return draw(true)}
  if(d.day){const x=$(".days").scrollLeft;S.day=d.day;S.start=null;draw();$(".days").scrollLeft=x;return}
  if(d.t){const x=$(".days").scrollLeft;S.start=+d.t;draw();$(".days").scrollLeft=x;return}
  if(d.meet){S.form.meet=d.meet;return draw()}
  if(d.browse){openPick(d.browse);err="";setTimeout(()=>{draw();toPick()});return} // after the click, so the store still opens
  if(d.pickadd){openPick(d.pickadd);err="";draw();return toPick()}
  if(d.pickedit){const p=mine.picks.find(x=>x.id===d.pickedit);openPick("edit:"+p.id,{url:p.url,name:p.name,price:p.price===null?"":String(p.price),room:p.room,note:p.note});err="";draw();return toPick()}
  if(d.pickrm)return run(async()=>{await savePick("/"+d.pickrm,{remove:true});delete D.items["edit:"+d.pickrm];keep();S.sure=null;draw()});
  if(d.vroom){const a=S.ven.rooms,i=a.indexOf(d.vroom);i<0?a.push(d.vroom):a.splice(i,1);b.setAttribute("aria-pressed",i<0);return}
  if(d.ven){const i=+d.i,a=structuredClone(own.vendors),v=a[i];
    if(d.ven==="edit"){err="";S.ven={...v,categories:v.categories.join(", ")};draw();return toVen()}
    if(d.ven==="hide")v.active=!v.active;else a.splice(d.ven==="up"?i-1:i+1,0,a.splice(i,1)[0]);
    return run(async()=>{await saveVendors(a);draw()})}
  if(d.del)return run(async()=>{const x=own.bookings.find(b=>b.id===d.del);await api("POST","/api/owner/booking/"+d.del+"/delete",{});for(const k of["n","v"])delete S[k+d.del];x.picks.forEach(p=>delete S["c"+p.id]);S.sure=null;await loadOwner();S.saved="deleted";draw();app.querySelector("[role=status]")?.scrollIntoView({block:"center"})});
  if(d.rereview){S.rv=d.rereview;return draw()}
  if(d.review)return run(async()=>{const p=own.bookings.find(x=>x.id===d.id).picks.find(x=>x.id===d.p);
    try{await api("POST","/api/owner/booking/"+d.id+"/picks/"+d.p,{status:d.review,reply:$("#c-"+d.p).value,url:p.url})}catch(e){if(e.status===409||e.status===404)await loadOwner();throw e}
    delete S["c"+d.p];S.rv=null;await loadOwner();draw()});
  if(d.rec){S.saved=null;S["v"+d.rec]=Object.fromEntries(own.bookings.find(x=>x.id===d.rec).vendors.map(a=>[a.vendorId,{on:true,note:a.note}]));return draw()}
  if(d.recclose){delete S["v"+d.recclose];return draw()}
  if(d.recsave)return run(async()=>{const k="v"+d.recsave,e=S[k];await api("POST","/api/owner/booking/"+d.recsave+"/vendors",{vendors:own.vendors.filter(v=>e[v.id]?.on).map(v=>({vendorId:v.id,note:e[v.id].note}))});delete S[k];await loadOwner();S.saved=k;draw()});
  if(d.tab){S.tab=d.tab;S.saved=null;err="";return draw()}
  if(d.sure){S.sure=d.sure;return draw()}
  if(d.rm){S.edit=readSettings();S.edit.sessions.splice(d.rm,1);return draw()}
  if(d.note)return run(async()=>{await api("POST","/api/owner/booking/"+d.note,{notes:$("#n-"+d.note).value});delete S["n"+d.note];await loadOwner();S.saved=d.note;draw()});
  if(d.st)return run(async()=>{await api("POST","/api/owner/booking/"+d.id,{status:d.st});S.sure=null;await loadOwner();draw()});
  const act={jump(){e.preventDefault();$("#book").scrollIntoView()},back(){S.step--;err="";draw(true)},
    times:()=>run(async()=>{if(!S.session)throw Error("Please choose a session first.");if(S.form.link&&!/^https:\\/\\/\\S+$/.test(S.form.link.trim()))throw Error("Photo links need to start with https://");await loadSlots();S.step=1;draw(true)}),
    details(){S.step=2;err="";draw(true)},sure(){S.sure=1;draw()},keep(){S.sure=null;draw()},
    cancel:()=>run(async()=>{mine=await api("POST","/api/bookings/"+mine.token+"/cancel",{});S.sure=null;draw()}),
    addses(){S.edit=readSettings();S.edit.sessions.push({id:"s"+Date.now(),name:"",minutes:60,price:"",description:""});draw()},
    pickclose(){if(D.key.startsWith("edit:"))delete D.items[D.key];D.key="";keep();err="";draw()},
    sample:()=>run(async()=>{mine=await api("GET","/api/bookings/"+demoToken());await go("booking",mine.token)}),
    venadd(){err="";S.ven={name:"",url:"",categories:"",rooms:[],priceLevel:2,description:"",commission:false,active:true};draw();toVen()},venclose(){S.ven=null;err="";draw()},
    logout:()=>run(async()=>{await api("POST","/api/logout",{});own=null;draw()})}[d.act];act?.()});
app.addEventListener("submit",e=>{e.preventDefault();const id=e.target.id;
  if(id==="login")run(async()=>{await api("POST","/api/login",{password:$("#pw").value});await loadOwner();draw()});
  if(id==="pickform"&&!busy)run(async()=>{busy=true;const k=D.key,edit=k.startsWith("edit:");await savePick(edit?"/"+k.slice(5):"",{...D.items[k],vendorId:k});busy=false;delete D.items[k];if(D.key===k)D.key="";keep();draw()});
  if(id==="venform")run(async()=>{const v={...S.ven,categories:S.ven.categories.split(",")};await saveVendors(v.id?own.vendors.map(x=>x.id===v.id?v:x):[...own.vendors,v]);S.ven=null;draw()});
  if(id==="settings")run(async()=>{const r=readSettings();if(r.meetingLink&&!r.meetingLink.startsWith("https://"))throw Error("The meeting link needs to start with https://");if(r.contactEmail&&!/^\\S+@\\S+\\.\\S+$/.test(r.contactEmail))throw Error("Please check the contact email.");if(r.hours.some(h=>h&&!(h[1]>h[0])))throw Error("Each working day needs an end time after its start time.");if(r.blocked.some(x=>!/^\\d{4}-\\d\\d-\\d\\d$/.test(x)))throw Error("Days off need to look like 2027-01-18.");if(r.sessions.some(s=>!s.name.trim()))throw Error("Every session needs a name.");await api("POST","/api/owner/settings",r);S.edit=null;await loadOwner();cfg=await api("GET","/api/config");S.saved="settings";draw()});
  if(id==="bookform"&&!busy)run(async()=>{const website=$("#website").value;busy=true;draw();try{mine=await api("POST","/api/bookings",{...S.form,session:S.session,rooms:S.rooms,goals:S.goals,start:S.start,website})}catch(x){if(x.status===409){await loadSlots();S.step=1}throw x}busy=false;Object.assign(S,{step:0,rooms:[],goals:[],form:{meet:"video"},start:null,session:null});await go("booking",mine.token)})});
async function start(d){if(d?.S)S=d.S;await run(async()=>{cfg=await api("GET","/api/config");
  if(!DEMO){const p=location.pathname;S.view=p==="/owner"||p==="/privacy"?p.slice(1):p.startsWith("/b/")?"booking":"home";if(S.view==="booking")try{mine=await api("GET","/api/bookings/"+p.slice(3))}catch(e){err=e.message}}else if(S.view==="booking")S.view="home";
  if(S.step>0&&S.session)await loadSlots();if(S.step===2&&!S.start)S.step=1;if(S.view==="owner")await loadOwner();draw()})}
if(!DEMO)addEventListener("popstate",()=>{err="";start()});
window.claude?.hot?.snapshot?.(()=>({S}));window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data);
</script></body></html>
`;

// server.ts
var env = process.env;
var dir = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || "./data";
mkdirSync(dir, { recursive: true });
var db = new Database(dir + "/consult.db", { create: true });
db.exec("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)");
var kv = (k) => db.query("SELECT v FROM kv WHERE k=?").get(k)?.v;
var setKv = (k, v) => db.query("INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, v);
if (!kv("secret"))
  setKv("secret", randomBytes(32).toString("hex"));
var store = {
  settings: () => ({ ...DEFAULTS, ...JSON.parse(kv("settings") || "{}") }),
  saveSettings: (s) => setKv("settings", JSON.stringify(s)),
  vendors: () => JSON.parse(kv("vendors") || "[]"),
  saveVendors: (v) => setKv("vendors", JSON.stringify(v)),
  bookings: () => db.query("SELECT data FROM bookings").all().map((r) => JSON.parse(r.data)),
  save: (b) => db.query("INSERT INTO bookings VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(b.id, JSON.stringify(b)),
  remove: (id) => {
    db.query("DELETE FROM bookings WHERE id=?").run(id);
    db.query("PRAGMA wal_checkpoint(TRUNCATE)").all();
  }
};
var sign = (v) => createHmac("sha256", kv("secret") + (env.OWNER_PASSWORD || "")).update(v).digest("hex");
var same = (a, b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
function isOwner(req) {
  const [exp, sig] = (req.headers.get("cookie")?.match(/(?:^|; )owner=([^;]+)/)?.[1] || "").split(".");
  return !!env.OWNER_PASSWORD && !!sig && +exp > Date.now() && same(sig, sign(exp));
}
var hits = new Map;
function limited(key, max, ms) {
  const now = Date.now(), a = (hits.get(key) || []).filter((t) => t > now - ms);
  if (hits.size > 5000)
    hits.clear();
  hits.set(key, a);
  if (a.length >= max)
    return true;
  a.push(now);
  return false;
}
async function mail(to, subject, text, replyTo) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !to)
    return;
  try {
    const r = await fetch((env.RESEND_URL || "https://api.resend.com") + "/emails", { method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" }, body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text, reply_to: replyTo }) });
    if (!r.ok)
      console.error("Email failed", r.status, await r.text());
  } catch (e) {
    console.error("Email failed", e);
  }
}
var base = env.PUBLIC_URL || (env.RAILWAY_PUBLIC_DOMAIN ? "https://" + env.RAILWAY_PUBLIC_DOMAIN : "http://localhost:" + (env.PORT || 3000));
function notify(type, b, s) {
  const when = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone: s.timezone }).format(b.start) + ` (${s.timezone.replace(/_/g, " ")})`;
  const how = b.meet === "phone" ? `I'll call you on ${b.phone}.` : s.meetingLink ? `Join here: ${s.meetingLink}` : "I'll send the video link before we meet.";
  const booked = type === "booked";
  mail(b.email, booked ? `You're booked: ${b.sessionName}` : `Cancelled: ${b.sessionName}`, booked ? `Hi ${b.name},

We're set for ${when}.
${how}

To view or cancel: ${base}/b/${b.token}

${s.name}` : `Hi ${b.name},

Your ${b.sessionName} consultation on ${when} has been cancelled.
You can book another time at ${base}

${s.name}`, env.OWNER_EMAIL);
  mail(env.OWNER_EMAIL || "", `${booked ? "New booking" : "Cancelled"}: ${b.name}, ${b.sessionName}`, `${when}
${b.name} | ${b.email} | ${b.phone || "no phone"}
Rooms: ${b.rooms.join(", ") || "-"}
Help with: ${b.goals.join(", ") || "-"}
Stage: ${b.stage || "-"}
Budget: ${b.budget || "-"}
Photos: ${b.link || "-"}

${b.about || ""}

${base}/owner`, b.email);
}
var ics = (b, s) => {
  const z = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ""), e = (v) => v.replace(/([\\;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Home consultations//EN", "BEGIN:VEVENT", "UID:" + b.id, "DTSTAMP:" + z(b.created), "DTSTART:" + z(b.start), "DTEND:" + z(b.end), "SUMMARY:" + e(`${b.sessionName} with ${s.name}`), "LOCATION:" + e(b.meet === "phone" ? "Phone" : s.meetingLink || "Video call"), "END:VEVENT", "END:VCALENDAR", ""].join(`\r
`);
};
var headers = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
var json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json", ...extra } });
var server = Bun.serve({
  port: +(env.PORT || 3000),
  hostname: "0.0.0.0",
  maxRequestBodySize: 256 * 1024,
  async fetch(req, srv) {
    const url = new URL(req.url), p = url.pathname, ip = req.headers.get("x-real-ip") || srv.requestIP(req)?.address || "?";
    let m;
    if (m = p.match(/^\/b\/([\w-]+)\.ics$/)) {
      const b = store.bookings().find((x) => x.token === m[1]);
      return b ? new Response(ics(b, store.settings()), { headers: { ...headers, "content-type": "text/calendar; charset=utf-8", "content-disposition": "attachment; filename=consultation.ics" } }) : json(404, { error: "Not found." });
    }
    if (!p.startsWith("/api/"))
      return req.method === "GET" && /^\/($|owner$|privacy$|b\/[\w-]+$)/.test(p) ? new Response(page_built_default, { headers: { ...headers, "content-type": "text/html; charset=utf-8" } }) : new Response("Not found", { status: 404, headers });
    let body = {};
    if (req.method === "POST") {
      if (!req.headers.get("content-type")?.startsWith("application/json"))
        return json(415, { error: "Send JSON." });
      try {
        body = await req.json();
      } catch {
        return json(400, { error: "Invalid request." });
      }
      if (!body || typeof body !== "object")
        return json(400, { error: "Invalid request." });
    }
    const secure = req.headers.get("x-forwarded-proto") === "https" ? "; Secure" : "";
    if (p === "/api/login" && req.method === "POST") {
      if (!env.OWNER_PASSWORD)
        return json(503, { error: "Set OWNER_PASSWORD on the server first." });
      if (limited("login" + ip, 8, 900000))
        return json(429, { error: "Too many tries. Wait 15 minutes." });
      if (!same(String(body.password || ""), env.OWNER_PASSWORD))
        return json(401, { error: "That password isn't right." });
      const exp = String(Date.now() + 14 * 86400000);
      return json(200, {}, { "set-cookie": `owner=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1209600${secure}` });
    }
    if (p === "/api/logout" && req.method === "POST")
      return json(200, {}, { "set-cookie": `owner=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}` });
    if (p === "/api/bookings" && req.method === "POST") {
      if (body.website)
        return json(400, { error: "Something went wrong." });
      if (limited("book" + ip, 10, 3600000))
        return json(429, { error: "Too many bookings from here. Try again later." });
    }
    if (req.method === "POST" && /^\/api\/bookings\/[\w-]+\/picks$/.test(p) && limited("pick" + ip, 60, 3600000))
      return json(429, { error: "That's a lot of picks at once. Please try again in an hour." });
    try {
      const r = handle(req.method, p, Object.fromEntries(url.searchParams), body, { store, now: Date.now(), owner: isOwner(req), id: () => randomBytes(16).toString("hex"), notify });
      return json(r.status, r.body);
    } catch (e) {
      console.error(e);
      return json(500, { error: "Something went wrong. Please try again." });
    }
  }
});
console.log("Listening on " + server.port + (env.OWNER_PASSWORD ? "" : " (OWNER_PASSWORD not set: /owner is locked)"));
