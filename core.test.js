import { test, expect, describe } from "bun:test";
import { handle, openSlots, toUtc, DEFAULTS } from "./core.js";

const NY = "America/New_York";
const NOW = Date.UTC(2027, 0, 4, 14, 0); // Monday 4 January 2027, 9:00 in New York

// A stand-in for the server: same handle(), storage in memory.
function app({ now = NOW, settings = {} } = {}) {
  let s = { ...structuredClone(DEFAULTS), ...settings }, v = [], n = 0;
  const bookings = new Map(), sent = [];
  const store = {
    settings: () => s, saveSettings: x => { s = x; }, vendors: () => structuredClone(v), saveVendors: x => { v = structuredClone(x); },
    bookings: () => [...bookings.values()].map(b => structuredClone(b)), save: b => { bookings.set(b.id, structuredClone(b)); }, remove: id => { bookings.delete(id); },
  };
  const a = {
    now, sent, store,
    call: (method, path, body, owner = false, query = {}) => handle(method, path, query, body, { store, now: a.now, owner, id: () => "id" + ++n, notify: (type, b) => sent.push([type, b.id]) }),
    slots: (session = "room") => a.call("GET", "/api/slots", null, false, { session }).body.slots,
    book: (extra = {}) => a.call("POST", "/api/bookings", { session: "room", name: "Dana", email: "dana@example.com", meet: "video", start: a.slots(extra.session)[0], ...extra }),
    owner: (method, path, body) => a.call(method, "/api/owner/" + path, body, true),
    raw: () => store.bookings(),
  };
  return a;
}
const local = t => new Intl.DateTimeFormat("en-US", { timeZone: NY, weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).format(t);

describe("open times", () => {
  test("start after the notice period, inside working hours, on working days only", () => {
    const s = app().slots();
    expect(local(s[0])).toBe("Tue, 1/5, 10:00");
    expect(s.every(t => !/^(Sat|Sun)/.test(local(t)))).toBe(true);
    const tue = s.filter(t => local(t).includes("1/5,")).map(local);
    expect(tue.at(-1)).toBe("Tue, 1/5, 16:00"); // a 60 minute session must end by 17:00
  });
  test("notice period can remove part of a day", () => {
    const s = app({ settings: { noticeHours: 28 } }).slots();
    expect(local(s[0])).toBe("Tue, 1/5, 13:00");
  });
  test("stop at the booking window", () => {
    const s = app({ settings: { daysAhead: 2 } }).slots();
    expect(local(s.at(-1))).toStartWith("Wed, 1/6");
  });
  test("an unknown session is refused", () => {
    expect(app().call("GET", "/api/slots", null, false, { session: "nope" }).status).toBe(404);
  });
});

test("days off have no open times", () => {
  const s = app({ settings: { blocked: ["2027-01-05"] } }).slots();
  expect(local(s[0])).toBe("Wed, 1/6, 10:00");
});

describe("daylight saving (New York, 14 March and 7 November 2027)", () => {
  test("a skipped time does not exist", () => {
    expect(toUtc(2027, 3, 14, 150, NY)).toBeNull(); // 2:30 am
    expect(toUtc(2027, 3, 14, 180, NY)).toBe(Date.UTC(2027, 2, 14, 7));
  });
  test("10:00 stays 10:00 on both sides of each change", () => {
    expect(toUtc(2027, 3, 12, 600, NY)).toBe(Date.UTC(2027, 2, 12, 15));
    expect(toUtc(2027, 3, 15, 600, NY)).toBe(Date.UTC(2027, 2, 15, 14));
    expect(toUtc(2027, 11, 5, 600, NY)).toBe(Date.UTC(2027, 10, 5, 14));
    expect(toUtc(2027, 11, 8, 600, NY)).toBe(Date.UTC(2027, 10, 8, 15));
  });
  test("open times skip the missing hour and never repeat", () => {
    const s = { ...DEFAULTS, hours: Array(7).fill([60, 300]), noticeHours: 0, daysAhead: 2 };
    const spring = openSlots(s, [], 30, Date.UTC(2027, 2, 13, 12)).map(local).filter(x => x.includes("3/14"));
    expect(spring.map(x => x.slice(-5))).toEqual(["01:00", "01:30", "03:00", "03:30", "04:00", "04:30"]);
    const fall = openSlots(s, [], 30, Date.UTC(2027, 10, 6, 12));
    expect(new Set(fall).size).toBe(fall.length);
  });
});

describe("double booking", () => {
  test("the same time cannot be booked twice", () => {
    const a = app(), start = a.slots()[0];
    expect(a.book({ start }).status).toBe(200);
    expect(a.book({ start }).status).toBe(409);
    expect(a.raw()).toHaveLength(1);
  });
  test("overlapping times and the gap between sessions are kept free", () => {
    const a = app(); a.book(); // 10:00 to 11:00, then a 15 minute gap
    expect(a.slots("quick").slice(0, 1).map(local)).toEqual(["Tue, 1/5, 11:30"]);
  });
  test("a time that was never offered is refused", () => {
    const a = app();
    expect(a.book({ start: a.slots()[0] + 6e4 }).status).toBe(409);
    expect(a.book({ start: NOW + 6e4 }).status).toBe(409);
  });
});

test("booking details are checked and trimmed", () => {
  const a = app();
  expect(a.book({ name: "  " }).status).toBe(400);
  expect(a.book({ email: "dana" }).status).toBe(400);
  expect(a.book({ meet: "phone", phone: "12" }).status).toBe(400);
  expect(a.book({ name: "  Dana  ", link: "http://example.com" }).status).toBe(200);
  expect(a.raw()[0]).toMatchObject({ name: "Dana", link: "" });
});

describe("owner-only routes", () => {
  test("a signed-out visitor is refused and changes nothing", () => {
    const a = app(); a.book(); const id = a.raw()[0].id, before = JSON.stringify([a.raw(), a.store.settings()]);
    for (const [m, p] of [["GET", "all"], ["POST", "settings"], ["POST", "vendors"], ["POST", "booking/" + id], ["GET", "anything"]])
      expect(a.call(m, "/api/owner/" + p, { name: "Hacked", notes: "x", status: "cancelled" }).status).toBe(401);
    expect(JSON.stringify([a.raw(), a.store.settings()])).toBe(before);
  });
  test("private notes never reach the homeowner", () => {
    const a = app(), { token } = a.book().body;
    a.owner("POST", "booking/" + a.raw()[0].id, { notes: "SECRET" });
    expect(a.owner("GET", "all").body.bookings[0].notes).toBe("SECRET");
    expect(JSON.stringify(a.call("GET", "/api/bookings/" + token))).not.toContain("SECRET");
  });
});

describe("cancelling", () => {
  test("frees the time and tells both sides", () => {
    const a = app(), b = a.book().body;
    expect(a.slots()).not.toContain(b.start);
    expect(a.call("POST", `/api/bookings/${b.token}/cancel`).body.status).toBe("cancelled");
    expect(a.slots()).toContain(b.start);
    expect(a.sent.map(x => x[0])).toEqual(["booked", "cancelled"]);
  });
  test("works once, and not after the start", () => {
    const a = app(), one = `/api/bookings/${a.book().body.token}/cancel`;
    a.call("POST", one); expect(a.call("POST", one).status).toBe(409);
    const late = a.book().body; a.now = late.start + 1;
    expect(a.call("POST", `/api/bookings/${late.token}/cancel`).status).toBe(409);
  });
  test("a wrong link finds nothing", () => {
    expect(app().call("POST", "/api/bookings/wrong/cancel").status).toBe(404);
  });
  test("the owner can cancel, and is not able to cancel a finished one", () => {
    const a = app(); a.book(); a.book(); const [x, y] = a.raw();
    expect(a.owner("POST", "booking/" + x.id, { status: "cancelled" }).body.booking.status).toBe("cancelled");
    a.owner("POST", "booking/" + y.id, { status: "done" });
    expect(a.owner("POST", "booking/" + y.id, { status: "cancelled" }).body.booking.status).toBe("done");
  });
});

describe("vendor list", () => {
  const lamp = { name: "Lamp Shop", url: "https://lamps.example/shop" }, sofa = { name: "Sofa House", url: "https://sofas.example/" };
  const save = (a, vendors) => a.owner("POST", "vendors", { vendors });
  test("adds, edits, hides and reorders", () => {
    const a = app();
    let v = save(a, [{ ...lamp, name: "  Lamp Shop ", priceLevel: 9, categories: ["Lighting"], rooms: ["Bedroom"] }, sofa]).body.vendors;
    expect(v[0]).toMatchObject({ name: "Lamp Shop", priceLevel: 3, categories: ["Lighting"], rooms: ["Bedroom"], commission: false, active: true });
    const ids = v.map(x => x.id);
    v = save(a, [{ ...v[1], active: false }, { ...v[0], name: "Lamps" }]).body.vendors;
    expect(v.map(x => x.id)).toEqual([ids[1], ids[0]]);
    expect(a.owner("GET", "all").body.vendors.map(x => [x.name, x.active])).toEqual([["Sofa House", false], ["Lamps", true]]);
  });
  test("refuses anything but a full https link, and saves nothing", () => {
    const a = app(); save(a, [lamp]);
    for (const url of ["http://x.example", "javascript:alert(1)", "x.example", "", null, "https://", "https://a b.example", "https://shop.example@evil.example/", "https://x.example/" + "a".repeat(2000)])
      expect(save(a, [lamp, { name: "Bad", url }]).status).toBe(400);
    expect(a.store.vendors()).toHaveLength(1);
  });
  test("a vendor left out of the list is kept, and an unknown id gets a new one", () => {
    const a = app(), [x] = save(a, [lamp]).body.vendors;
    const v = save(a, [{ ...sofa, id: "made-up" }]).body.vendors;
    expect(v.map(y => y.name)).toEqual(["Sofa House", "Lamp Shop"]);
    expect(v[1].id).toBe(x.id); expect(v[0].id).not.toBe("made-up");
  });
  test("a signed-out visitor can neither read nor change it", () => {
    const a = app(); save(a, [lamp]);
    expect(a.call("POST", "/api/owner/vendors", { vendors: [sofa] }).status).toBe(401);
    expect(a.store.vendors()[0].name).toBe("Lamp Shop");
    for (const p of ["/api/config", "/api/owner/all", "/api/owner/vendors"]) expect(JSON.stringify(a.call("GET", p))).not.toContain("Lamp Shop");
  });
  test("bad input never crashes", () => {
    for (const vendors of [undefined, "x", [null], [5]]) expect(save(app(), vendors).status).toBe(400);
  });
});

const LAMP = { name: "Lamp Shop", url: "https://lamps.example/" }, SOFA = { name: "Sofa House", url: "https://sofas.example/", commission: true };
// A booking with two vendors on the list and the first one recommended.
function recommended() {
  const a = app(), token = a.book().body.token, id = a.raw()[0].id;
  const [lamp, sofa] = a.owner("POST", "vendors", { vendors: [LAMP, SOFA] }).body.vendors;
  const assign = vendors => a.owner("POST", `booking/${id}/vendors`, { vendors });
  assign([{ vendorId: lamp.id, note: "  Good floor lamps " }]);
  return { a, token, id, lamp, sofa, assign, page: () => a.call("GET", "/api/bookings/" + token).body };
}

describe("recommending vendors", () => {
  test("the homeowner sees the vendor and the note, and nothing internal", () => {
    const { page, assign, sofa } = recommended();
    expect(page().vendors).toHaveLength(1);
    expect(page().vendors[0]).toMatchObject({ name: "Lamp Shop", note: "Good floor lamps", commission: false });
    assign([{ vendorId: sofa.id }]);
    expect(page().vendors.map(v => [v.name, v.commission])).toEqual([["Sofa House", true]]);
  });
  test("a hidden vendor stays on bookings that use it but cannot be newly added", () => {
    const { a, page, assign, lamp, sofa } = recommended();
    a.owner("POST", "vendors", { vendors: [{ ...lamp, active: false }, { ...sofa, active: false }] });
    expect(page().vendors[0].name).toBe("Lamp Shop");
    expect(assign([{ vendorId: lamp.id, note: "still fine" }]).status).toBe(200);
    expect(assign([{ vendorId: sofa.id }]).status).toBe(400);
  });
  test("bad requests are refused", () => {
    const { a, id, assign, token } = recommended();
    for (const v of [undefined, [null], [{ vendorId: "nope" }]]) expect(assign(v).status).toBe(400);
    expect(a.call("POST", `/api/owner/booking/${id}/vendors`, { vendors: [] }).status).toBe(401);
    expect(a.owner("POST", "booking/nope/vendors", { vendors: [] }).status).toBe(404);
    a.call("POST", `/api/bookings/${token}/cancel`);
    expect(assign([]).status).toBe(409);
  });
  test("bookings made before this feature still open and can be used", () => {
    const { a, id, token, lamp, assign, page } = recommended();
    const { vendors, picks, ...old } = a.raw()[0]; a.store.save(old);
    expect(page().vendors).toEqual([]);
    expect(a.owner("GET", "all").body.bookings[0].vendors).toEqual([]);
    expect(a.owner("POST", "booking/" + id, { notes: "ok" }).status).toBe(200);
    expect(assign([{ vendorId: lamp.id }]).status).toBe(200);
  });
});

describe("homeowner picks", () => {
  const setup = () => {
    const r = recommended(), url = "https://lamps.example/arc?id=1";
    const add = (extra = {}, token = r.token) => r.a.call("POST", `/api/bookings/${token}/picks`, { vendorId: r.lamp.id, url, name: "Arc lamp", ...extra });
    const change = (id, body, token = r.token) => r.a.call("POST", `/api/bookings/${token}/picks/${id}`, body);
    return { ...r, url, add, change };
  };
  test("adds, edits and removes", () => {
    const { add, change, page, url } = setup();
    const [p] = add({ price: "$1,299.50", room: "Kitchen", note: " tall " }).body.picks;
    expect(p).toMatchObject({ vendorName: "Lamp Shop", name: "Arc lamp", url, price: 1299.5, room: "Kitchen", note: "tall", status: "new", reply: "" });
    expect(change(p.id, { url, name: "Arc lamp, small", price: "" }).body.picks[0]).toMatchObject({ id: p.id, name: "Arc lamp, small", price: null, vendorName: "Lamp Shop" });
    expect(change(p.id, { remove: true }).body.picks).toEqual([]);
    expect(page().picks).toEqual([]);
  });
  test("only the link and name are required", () => {
    const { add } = setup();
    expect(add().status).toBe(200);
    for (const bad of [{ name: " " }, { url: "" }, { url: "http://lamps.example/" }, { url: "javascript:alert(1)" }, { url: "https://x.example/" + "a".repeat(2000) }]) expect(add(bad).status).toBe(400);
  });
  test("unclear prices are refused, not guessed", () => {
    const { add } = setup();
    for (const price of ["about 50", "-5", "1299,00", "1.2.3", "1e5", "12.345"]) expect([price, add({ price }).status]).toEqual([price, 400]);
    for (const [price, want] of [[0, 0], [249.99, 249.99], ["12,345", 12345]]) expect(add({ price }).body.picks.at(-1).price).toBe(want);
  });
  test("the homeowner cannot set the review or use a vendor not recommended to them", () => {
    const { add, sofa } = setup();
    expect(add({ status: "approved", reply: "yes", id: "x" }).body.picks[0]).toMatchObject({ status: "new", reply: "" });
    expect(add({ vendorId: sofa.id }).status).toBe(400);
  });
  test("one homeowner's link never shows or changes another's picks", () => {
    const { a, add, change, page, url, lamp } = setup(), [p] = add().body.picks;
    const other = a.book({ name: "Chris" }).body.token, id = a.raw().find(b => b.token === other).id;
    a.owner("POST", `booking/${id}/vendors`, { vendors: [{ vendorId: lamp.id }] });
    expect(a.call("GET", "/api/bookings/" + other).body.picks).toEqual([]);
    expect(change(p.id, { url, name: "Taken over" }, other).status).toBe(404);
    expect(change(p.id, { remove: true }, other).status).toBe(404);
    expect(add({}, "wrong").status).toBe(404);
    expect(page().picks[0].name).toBe("Arc lamp");
  });
  test("stops at 100, and closes when the booking is cancelled", () => {
    const { a, add, change, token } = setup();
    for (let i = 0; i < 100; i++) expect(add().status).toBe(200);
    expect(add().status).toBe(409);
    const id = a.raw()[0].picks[0].id;
    a.call("POST", `/api/bookings/${token}/cancel`);
    expect(change(id, { remove: true }).status).toBe(409);
    expect(add().status).toBe(409);
  });
  test("picks survive the vendor being hidden or taken off the booking", () => {
    const { a, add, assign, change, page, url, lamp } = setup(), [p] = add().body.picks;
    a.owner("POST", "vendors", { vendors: [{ ...lamp, active: false }] }); assign([]);
    expect(page().picks[0].vendorName).toBe("Lamp Shop");
    expect(change(p.id, { url, name: "Renamed" }).status).toBe(200);
  });
});

describe("owner review", () => {
  const setup = () => {
    const r = recommended(), url = "https://lamps.example/arc";
    const p = r.a.call("POST", `/api/bookings/${r.token}/picks`, { vendorId: r.lamp.id, url, name: "Arc lamp" }).body.picks[0];
    return { ...r, url, p, review: (body, id = p.id) => r.a.owner("POST", `booking/${r.id}/picks/${id}`, body), change: body => r.a.call("POST", `/api/bookings/${r.token}/picks/${p.id}`, body) };
  };
  test("the homeowner sees the result and can no longer edit or remove the pick", () => {
    const { page, review, change, url } = setup();
    expect(review({ status: "change", reply: " Too tall " }).status).toBe(200);
    expect(page().picks[0]).toMatchObject({ status: "change", reply: "Too tall" });
    expect(change({ url, name: "Swapped" }).status).toBe(409);
    expect(change({ remove: true }).status).toBe(409);
    expect(review({ status: "approved", reply: "" }).status).toBe(200); // the owner can change their mind
    expect(page().picks[0]).toMatchObject({ name: "Arc lamp", status: "approved", reply: "" });
  });
  test("a pick changed since the owner looked is not approved unseen", () => {
    const { page, review, change, url } = setup();
    change({ url: "https://lamps.example/other", name: "Other" });
    expect(review({ status: "approved", url }).status).toBe(409);
    expect(page().picks[0].status).toBe("new");
  });
  test("bad requests are refused", () => {
    const { a, id, p, review, token } = setup();
    expect(review({ status: "bought" }).status).toBe(400);
    expect(review({ status: "approved" }, "nope").status).toBe(404);
    expect(a.call("POST", `/api/owner/booking/${id}/picks/${p.id}`, { status: "approved" }).status).toBe(401);
    a.call("POST", `/api/bookings/${token}/cancel`);
    expect(review({ status: "approved" }).status).toBe(409);
  });
});

test("the privacy page's contact email is saved, public, and ignored if malformed", () => {
  const a = app(), save = contactEmail => { a.owner("POST", "settings", { ...a.store.settings(), contactEmail }); return a.call("GET", "/api/config").body.contactEmail; };
  expect(a.call("GET", "/api/config").body.contactEmail).toBe("");
  expect(save(" hi@studio.example ")).toBe("hi@studio.example");
  expect(save("not an email")).toBe("");
});

describe("deleting a booking", () => {
  test("removes it completely and leaves others alone", () => {
    const { a, id, token } = recommended(), other = a.book({ name: "Chris" }).body.token;
    a.owner("POST", "booking/" + id, { status: "done" });
    expect(a.owner("POST", `booking/${id}/delete`).status).toBe(200);
    expect(a.call("GET", "/api/bookings/" + token).status).toBe(404);
    expect(a.call("GET", "/api/bookings/" + other).status).toBe(200);
    expect(a.raw()).toHaveLength(1);
    expect(a.owner("POST", `booking/${id}/delete`).status).toBe(404);
  });
  test("an upcoming booking must be cancelled first; one that has ended can go", () => {
    const a = app(), b = a.book().body, path = `booking/${a.raw()[0].id}/delete`;
    expect(a.owner("POST", path).status).toBe(409);
    a.now = b.end; expect(a.owner("POST", path).status).toBe(200);
  });
  test("only the owner can delete", () => {
    const a = app(), { token } = a.book().body, id = a.raw()[0].id;
    a.call("POST", `/api/bookings/${token}/cancel`);
    expect(a.call("POST", `/api/owner/booking/${id}/delete`).status).toBe(401);
    expect(a.call("POST", `/api/bookings/${token}/delete`).status).toBe(404);
    expect(a.raw()).toHaveLength(1);
  });
});
