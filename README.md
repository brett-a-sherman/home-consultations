# Home consultation booking

Project guide: CLAUDE.md, then docs/.

Run: `bun run build && OWNER_PASSWORD=choose-one bun run start`, then open http://localhost:3000 (your side: /owner).

`dist/app.js` is the whole app in one file. Host it anywhere that runs Bun, with one instance and a persistent folder.

| Variable | Needed | Purpose |
|---|---|---|
| OWNER_PASSWORD | yes | Unlocks /owner |
| DATA_DIR | when hosted | Persistent folder for the database |
| RESEND_API_KEY, EMAIL_FROM, OWNER_EMAIL | optional | Confirmation and cancellation emails |
| PUBLIC_URL | optional | Site address used in emails |
