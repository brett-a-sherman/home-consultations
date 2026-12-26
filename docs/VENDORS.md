# Vendor list and picks

## The constraint
An ordinary store website will not send a shopper back to this app or tell us what they chose. We cannot add a return button to a site we don't control. So the app stays open and makes coming back easy.

## Homeowner flow
1. On their booking page, "Recommended for you" lists the vendors the owner assigned, with a short note on why.
2. "Browse" opens the vendor in a new tab. The app stays open in the first tab.
3. The app then shows "Found something at {vendor}?" with a form: product link, name, price, room, note.
4. Saving adds it to "My picks". They can edit or remove a pick until the owner has reviewed it.
5. If they return later through their private link, the form and their picks are still there.

Only the link and name are required. The homeowner types the name and price; the server does not read the store's page.

## Owner flow
- **Vendors tab:** add, edit, hide and reorder vendors.
- **On a booking:** tick the vendors to recommend and add a note for each.
- **Picks:** see them grouped by room with a total, then mark each one Approved or Try another, with a comment the homeowner can see.

## Data
Vendor: `id, name, url, categories[], rooms[], priceLevel (1-3), description, commission (true/false), active`

Added to each booking (default to empty lists):
- `vendors[]`: `vendorId, note`
- `picks[]`: `id, vendorId, name, url, price, room, note, status (new, approved, change), reply, created`

Hiding a vendor must not break bookings or picks that already use it.

## Routes
| Route | Who | Does |
|---|---|---|
| GET /api/bookings/:token | Homeowner | Also returns their vendors and picks |
| POST /api/bookings/:token/picks | Homeowner | Add a pick |
| POST /api/bookings/:token/picks/:id | Homeowner | Edit or remove a pick not yet reviewed |
| POST /api/owner/vendors | Owner | Save the vendor list |
| POST /api/owner/booking/:id/vendors | Owner | Assign vendors |
| POST /api/owner/booking/:id/picks/:pickId | Owner | Review a pick |

## Limits and safety
- At most 100 picks per booking. Rate-limit adding them.
- Links must be `https://` and open with `rel="noopener noreferrer"`. If a commission program needs the referrer, relax that for that vendor only.
- Picks are closed on cancelled bookings.
- If a vendor pays commission, say so clearly beside its link.

## Later, for chosen vendors only
- **Partner return link:** if a vendor agrees to send shoppers back, give them a return address with a one-time code. Never put the booking token in it.
- **Product feed or API:** show the vendor's products inside the app, so the homeowner never leaves.
- **Browser button:** save a product from any store page in one click. Desktop first.
