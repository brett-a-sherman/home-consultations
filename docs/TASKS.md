# Build order

Do one task at a time. Finish its checks before starting the next.

## 1. Tests for what exists
- [x] Add `core.test.js`, run with `bun test`
- [x] Covers: open times, days off, daylight saving, double booking, owner-only routes, cancelling

## 2. Vendor list (owner)
- [x] Vendors tab: add, edit, hide, reorder
- [x] Check: a non-https link is refused, and a signed-out visitor cannot read or change the list

## 3. Recommend vendors on a booking
- [x] Owner ticks vendors and adds a note
- [x] Homeowner sees them on their private page
- [x] Check: bookings made before this change still open

## 4. Homeowner picks
- [x] Browse opens a new tab and the "Found something?" form appears
- [x] Add, edit and remove picks
- [x] Check: on a phone, leave for a store, come back and save a pick without losing anything typed
- [x] Check: one homeowner's link never shows another's picks

## 5. Owner review
- [x] Picks by room with a total; approve, or ask for another with a comment
- [x] Homeowner sees the result
- [x] Check: a reviewed pick can no longer be edited by the homeowner

## 6. Go live
- [ ] Real name, prices, hours and first 10 vendors entered
- [ ] Persistent storage, strong OWNER_PASSWORD, backups
- [ ] A real confirmation email received
- [ ] Short privacy page: drafted at /privacy; owner to approve the wording and add a contact email in Settings
- [x] Owner can permanently delete a finished or cancelled booking
- [ ] One full run by a friend on their own phone
