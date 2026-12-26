# Home consultation app

Homeowners book a consultation, then choose products from a vendor list the owner curates. The owner sees the booking, the brief and the picks in one place.

Read before changing behavior: `docs/PRODUCT.md` (who and why), `docs/VENDORS.md` (vendor feature spec), `docs/TASKS.md` (build order).

## Commands
- Build: `bun run build`
- Test: `bun test`
- Run: `OWNER_PASSWORD=dev bun run start`, then http://localhost:3000 and /owner
- Preview with sample data: open `preview/index.html` after a build

## Files
- `core.js`: all booking rules, validation and API routes, in `handle()`. Used by both the server and the preview, so no Bun or Node imports here.
- `core.test.js`: tests for `core.js`, with in-memory storage.
- `server.ts`: storage (SQLite), owner sign-in, rate limits, emails, calendar files.
- `page.html`: the whole interface, homeowner and owner.
- `img/`: the home page photos (`hero`, `process`, `book`), from Unsplash. To change one, replace the file under the same name and build.
- `build.js`: makes `page.built.html`, `photos.built.js` and the preview.
- Never edit `page.built.html`, `photos.built.js`, `dist/` or `preview/` by hand. They are generated.

## Rules
- New API routes go in `core.js`. Anything only the owner may see sits under `/api/owner/`.
- Validate and trim every input in `core.js`, even if the page already checks it.
- Escape every stored value with `esc()` before it goes into HTML.
- Accept only `https://` links from people.
- A homeowner reaches their booking by its secret token. Never return another booking's data, or the owner's private notes, on a token route.
- Do not fetch homeowner-supplied links from the server.
- Bookings are saved as JSON. Give new fields a default so older bookings still load.
- Run one server instance only. The double-booking check depends on it.
- Keep it to one page and no new packages unless a task truly needs one.
- Plain, friendly wording. US spelling. Must work at 375px wide and in dark mode.

## Done means
The build passes, tests pass, and the changed flow has been clicked through as both homeowner and owner.
Ask before deploying, deleting data or changing how sign-in works.
