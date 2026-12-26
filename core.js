// Booking rules shared by the real server and the clickable preview.
// Everything goes through handle(); the caller supplies the storage.

export const DEFAULTS = {
  name: "Your Studio Name",
  headline: "Talk through your home with someone who sees the possibilities",
  intro: "Book a one-to-one consultation, tell me about your space, and leave with clear ideas for making it work better.",
  timezone: "America/New_York",
  noticeHours: 24,
  daysAhead: 30,
  bufferMinutes: 15,
  meetingLink: "",
  contactEmail: "", // shown on the privacy page
  hours: [null, [600, 1020], [600, 1020], [600, 1020], [600, 1020], [600, 1020], null], // Sunday first, minutes after midnight
  blocked: [],
  sessions: [
    { id: "quick", name: "Quick question", minutes: 30, price: "", description: "One decision you're stuck on, such as a paint color, a sofa or an awkward corner." },
    { id: "room", name: "One room", minutes: 60, price: "", description: "Layout, color, lighting and furniture ideas for a single space." },
    { id: "home", name: "Whole home", minutes: 90, price: "", description: "Walk through every room and decide what to tackle first." },
  ],
};

const fmtCache = {};
function parts(ts, tz) {
  const f = (fmtCache[tz] ||= new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }));
  const p = {};
  for (const x of f.formatToParts(ts)) p[x.type] = +x.value;
  return p;
}
const offset = (ts, tz) => { const p = parts(ts, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000; };

// Local wall-clock time to UTC. Returns null for times skipped by daylight saving.
export function toUtc(y, m, d, min, tz) {
  const wall = Date.UTC(y, m - 1, d, 0, min);
  let t = wall - offset(wall, tz);
  t = wall - offset(t, tz);
  return t + offset(t, tz) === wall ? t : null;
}

export function openSlots(s, bookings, minutes, now) {
  const out = [], today = parts(now, s.timezone), len = minutes * 6e4, buf = s.bufferMinutes * 6e4;
  const busy = bookings.filter(b => b.status !== "cancelled" && b.end > now - 864e5);
  for (let i = 0; i <= s.daysAhead; i++) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    const range = s.hours[day.getUTCDay()];
    if (!range || s.blocked.includes(day.toISOString().slice(0, 10))) continue;
    for (let m = range[0]; m + minutes <= range[1]; m += 30) {
      const t = toUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), m, s.timezone);
      if (t === null || t < now + s.noticeHours * 36e5) continue;
      if (busy.some(b => t < b.end + buf && t + len + buf > b.start)) continue;
      out.push(t);
    }
  }
  return out;
}

const text = (v, max) => (typeof v === "string" ? v : "").trim().slice(0, max);
const list = v => (Array.isArray(v) ? v : []).slice(0, 12).map(x => text(x, 60)).filter(Boolean);
const link = v => { v = text(v, 500); return /^https:\/\/[^\s"'<>]+$/.test(v) ? v : ""; };
// For links people must get right: refuses instead of shortening, so a saved link always works.
const webLink = v => {
  v = typeof v === "string" ? v.trim() : "";
  if (!v || v.length > 2000 || /\s/.test(v)) return "";
  try { const u = new URL(v); return u.protocol === "https:" && !u.username && u.hostname.includes(".") ? u.href : ""; } catch { return ""; }
};
// "$1,299.50" to 1299.5. Blank is null; anything unclear is undefined so it can be refused.
const money = v => {
  v = String(v ?? "").trim().replace(/^\$\s*/, ""); if (!v) return null;
  return /^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(v) && +v.replace(/,/g, "") <= 1e7 ? +v.replace(/,/g, "") : undefined;
};
const isEmail = v => /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(v);
const num = (v, lo, hi, d) => (Number.isFinite(+v) && v !== "" && v !== null ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
const fail = (status, error) => ({ status, body: { error } });
const ok = body => ({ status: 200, body });

export function cleanSettings(x, old) {
  let timezone = old.timezone;
  try { new Intl.DateTimeFormat("en-US", { timeZone: x.timezone }); if (x.timezone) timezone = x.timezone; } catch {}
  const sessions = (Array.isArray(x.sessions) ? x.sessions : []).slice(0, 12).map((s, i) => ({
    id: text(s.id, 40) || "s" + Date.now() + i, name: text(s.name, 80), minutes: num(s.minutes, 15, 480, 60),
    price: text(s.price, 40), description: text(s.description, 300),
  })).filter(s => s.name);
  return {
    name: text(x.name, 80) || old.name, headline: text(x.headline, 140) || old.headline, intro: text(x.intro, 400), timezone,
    noticeHours: num(x.noticeHours, 0, 336, 24), daysAhead: num(x.daysAhead, 1, 120, 30), bufferMinutes: num(x.bufferMinutes, 0, 120, 15),
    meetingLink: link(x.meetingLink), contactEmail: isEmail(text(x.contactEmail, 200)) ? text(x.contactEmail, 200) : "",
    hours: Array.from({ length: 7 }, (_, i) => {
      const h = x.hours?.[i]; if (!Array.isArray(h)) return null;
      const a = num(h[0], 0, 1439, 600), b = num(h[1], 0, 1440, 1020); return b > a ? [a, b] : null;
    }),
    blocked: [...new Set(list2(x.blocked))].sort(), sessions: sessions.length ? sessions : old.sessions,
  };
}
const list2 = v => (Array.isArray(v) ? v : []).slice(0, 366).filter(d => /^\d{4}-\d\d-\d\d$/.test(d));

// The owner's vendor list. Returns { vendors } or { error }. Vendors are hidden, never deleted,
// so one missing from the list being saved is kept as it was.
export function cleanVendors(x, old, id) {
  if (!Array.isArray(x)) return { error: "Send a list of vendors." };
  const vendors = [], seen = new Set();
  for (const v of x) {
    const name = text(v?.name, 80), url = webLink(v?.url);
    if (!name) return { error: "Every vendor needs a name." };
    if (!url) return { error: `The link for ${name} needs to be a full address starting with https://` };
    const known = old.some(o => o.id === v.id) && !seen.has(v.id), vid = known ? v.id : id();
    seen.add(vid);
    vendors.push({ id: vid, name, url, categories: list(v.categories), rooms: list(v.rooms), priceLevel: num(v.priceLevel, 1, 3, 2), description: text(v.description, 300), commission: v.commission === true, active: v.active !== false });
  }
  vendors.push(...old.filter(o => !seen.has(o.id)));
  return vendors.length > 100 ? { error: "The list can hold up to 100 vendors." } : { vendors };
}

// Everything a homeowner may see. List fields one by one; never spread the booking, it holds private notes.
const visible = (b, s, vendors) => ({ token: b.token, sessionName: b.sessionName, start: b.start, end: b.end, status: b.status, name: b.name, meet: b.meet, phone: b.phone, rooms: b.rooms, meetingLink: b.meet === "video" ? s.meetingLink : "", business: s.name,
  vendors: b.vendors.flatMap(a => {
    const v = vendors.find(x => x.id === a.vendorId);
    return v ? [{ id: v.id, name: v.name, url: v.url, categories: v.categories, priceLevel: v.priceLevel, description: v.description, commission: v.commission, note: a.note }] : [];
  }),
  picks: b.picks.map(p => ({ id: p.id, vendorId: p.vendorId, vendorName: vendors.find(v => v.id === p.vendorId)?.name || "", name: p.name, url: p.url, price: p.price, room: p.room, note: p.note, status: p.status, reply: p.reply })),
});

// ctx: { store, now, owner:boolean, id():string, notify(type, booking, settings) }
export function handle(method, path, query, body, ctx) {
  const { store, now } = ctx, s = store.settings(); body ||= {};
  const load = () => store.bookings().map(b => ({ vendors: [], picks: [], ...b })); // defaults for bookings saved by older versions
  const show = b => ok(visible(b, s, store.vendors()));
  if (method === "GET" && path === "/api/config") return ok({ name: s.name, headline: s.headline, intro: s.intro, contactEmail: s.contactEmail, sessions: s.sessions });
  if (method === "GET" && path === "/api/slots") {
    const ses = s.sessions.find(x => x.id === query.session);
    return ses ? ok({ slots: openSlots(s, store.bookings(), ses.minutes, now) }) : fail(404, "That session is no longer offered.");
  }
  if (method === "POST" && path === "/api/bookings") {
    const ses = s.sessions.find(x => x.id === body.session);
    if (!ses) return fail(400, "Please choose a session.");
    const b = {
      name: text(body.name, 100), email: text(body.email, 200), phone: text(body.phone, 40), meet: body.meet === "phone" ? "phone" : "video",
      rooms: list(body.rooms), goals: list(body.goals), stage: text(body.stage, 60), budget: text(body.budget, 60), about: text(body.about, 3000), link: link(body.link),
    };
    if (!b.name) return fail(400, "Please add your name.");
    if (!isEmail(b.email)) return fail(400, "Please check your email address.");
    if (b.meet === "phone" && b.phone.replace(/\D/g, "").length < 7) return fail(400, "Please add a phone number for the call.");
    if (!openSlots(s, store.bookings(), ses.minutes, now).includes(body.start)) return fail(409, "That time was just taken. Please pick another.");
    Object.assign(b, { id: ctx.id(), token: ctx.id(), sessionName: ses.name, price: ses.price, start: body.start, end: body.start + ses.minutes * 6e4, status: "booked", notes: "", created: now, vendors: [], picks: [] });
    store.save(b); ctx.notify?.("booked", b, s);
    return show(b);
  }
  let m;
  if ((m = path.match(/^\/api\/bookings\/([\w-]+)(\/cancel)?$/))) {
    const b = load().find(x => x.token === m[1]);
    if (!b) return fail(404, "We couldn't find that booking.");
    if (method === "GET" && !m[2]) return show(b);
    if (method === "POST" && m[2]) {
      if (b.status !== "booked" || b.start < now) return fail(409, "This booking can no longer be cancelled here.");
      const c = { ...b, status: "cancelled" }; store.save(c); ctx.notify?.("cancelled", c, s);
      return show(c);
    }
  }
  if (method === "POST" && (m = path.match(/^\/api\/bookings\/([\w-]+)\/picks(?:\/([\w-]+))?$/))) {
    const b = load().find(x => x.token === m[1]);
    if (!b) return fail(404, "We couldn't find that booking.");
    if (b.status === "cancelled") return fail(409, "This booking is cancelled, so its picks are closed.");
    const old = m[2] && b.picks.find(p => p.id === m[2]);
    if (m[2] && !old) return fail(404, "We couldn't find that pick. It may have been removed.");
    if (old && old.status !== "new") return fail(409, "This pick has been reviewed, so it can't be changed. You can add another.");
    let picks;
    if (old && body.remove === true) picks = b.picks.filter(p => p !== old);
    else {
      if (!old && b.picks.length >= 100) return fail(409, "You've reached 100 picks. Remove one to add another.");
      if (!old && !b.vendors.some(v => v.vendorId === body.vendorId)) return fail(400, "Please choose one of your recommended vendors.");
      const p = { name: text(body.name, 150), url: webLink(body.url), price: money(body.price), room: text(body.room, 60), note: text(body.note, 1000) };
      if (!p.url) return fail(400, "Please paste the full product link, starting with https://");
      if (!p.name) return fail(400, "Please add the product's name.");
      if (p.price === undefined) return fail(400, "Please enter the price as a number, like 249.99.");
      picks = old ? b.picks.map(x => (x === old ? { ...old, ...p } : x)) : [...b.picks, { id: ctx.id(), vendorId: body.vendorId, ...p, status: "new", reply: "", created: now }];
    }
    const c = { ...b, picks }; store.save(c);
    return show(c);
  }
  if (path.startsWith("/api/owner/")) {
    if (!ctx.owner) return fail(401, "Please sign in.");
    if (method === "GET" && path === "/api/owner/all") return ok({ settings: s, bookings: load().sort((a, b) => a.start - b.start), vendors: store.vendors(), now });
    if (method === "POST" && path === "/api/owner/settings") { const n = cleanSettings(body, s); store.saveSettings(n); return ok({ settings: n }); }
    if (method === "POST" && path === "/api/owner/vendors") {
      const r = cleanVendors(body.vendors, store.vendors(), ctx.id); if (r.error) return fail(400, r.error);
      store.saveVendors(r.vendors); return ok(r);
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)$/))) {
      const b = load().find(x => x.id === m[1]); if (!b) return fail(404, "Booking not found.");
      const c = { ...b };
      if (body.notes !== undefined) c.notes = text(body.notes, 5000);
      if (["done", "cancelled"].includes(body.status) && b.status === "booked") c.status = body.status;
      store.save(c); if (c.status === "cancelled" && b.status !== "cancelled") ctx.notify?.("cancelled", c, s);
      return ok({ booking: c });
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)\/delete$/))) {
      const b = load().find(x => x.id === m[1]); if (!b) return fail(404, "Booking not found.");
      // Cancelling tells the homeowner; deleting doesn't. So an upcoming booking has to be cancelled first.
      if (b.status === "booked" && b.end > now) return fail(409, "This consultation is still coming up. Cancel it first, then delete it.");
      store.remove(b.id);
      return ok({});
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)\/vendors$/))) {
      const b = load().find(x => x.id === m[1]); if (!b) return fail(404, "Booking not found.");
      if (b.status === "cancelled") return fail(409, "This booking is cancelled.");
      if (!Array.isArray(body.vendors)) return fail(400, "Send a list of vendors.");
      const all = store.vendors(), chosen = new Map();
      for (const a of body.vendors) {
        const v = all.find(x => x.id === a?.vendorId);
        if (!v || !(v.active || b.vendors.some(x => x.vendorId === v.id))) return fail(400, "One of those vendors is no longer available.");
        chosen.set(v.id, { vendorId: v.id, note: text(a.note, 500) });
      }
      const c = { ...b, vendors: [...chosen.values()] }; store.save(c);
      return ok({ booking: c });
    }
    if (method === "POST" && (m = path.match(/^\/api\/owner\/booking\/([\w-]+)\/picks\/([\w-]+)$/))) {
      const b = load().find(x => x.id === m[1]), p = b?.picks.find(x => x.id === m[2]);
      if (!p) return fail(404, "That pick is no longer there. The homeowner may have removed it.");
      if (b.status === "cancelled") return fail(409, "This booking is cancelled, so its picks are closed.");
      if (!["approved", "change"].includes(body.status)) return fail(400, "Choose approve or try another.");
      // The page sends the link it was showing, so a pick edited in the meantime isn't approved unseen.
      if (body.url !== undefined && body.url !== p.url) return fail(409, "The homeowner just changed this pick. Please look at it again.");
      const c = { ...b, picks: b.picks.map(x => (x === p ? { ...p, status: body.status, reply: text(body.reply, 1000) } : x)) }; store.save(c);
      return ok({ booking: c });
    }
  }
  return fail(404, "Not found.");
}
