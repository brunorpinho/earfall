# Earfall website

The website for the game Earfall: [earfallpuzzles.com](https://earfallpuzzles.com).

- `site/` holds every file the website serves. `site/privacy.html` is a copy of `www/privacy.html` in the app repository: change it there first, then copy it here.
- `site/icon.png`, `favicon.png`, `apple-touch-icon.png` and `banner.jpg` (the picture people see when they share a link) are copies of `art/website/` in the app repository. Change them there first too.
- Every push to `main` deploys `site/` to Cloudflare (`.github/workflows/deploy.yml`). It needs the repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `LIST_PASSWORD`.
- `privacy.html` at the top level only sends visitors of the old address, brunorpinho.github.io/earfall/privacy.html, to the new one.

## The book list

The box at the end of the home page collects the emails of people who want the printed book, and notes who offered to test the game. `src/index.js` keeps them at Cloudflare, in a Durable Object. Nothing personal is ever in this repository.

- **See, download or remove names:** https://earfallpuzzles.com/book-list/names. The browser asks for a user name (anything will do) and a password, which is the secret `LIST_PASSWORD`.
- **Try it:** `node check.mjs` runs a copy of the site on your computer and tests the whole thing. GitHub does the same on every pull request and before every deploy.
- **What people agreed to** is written beside the box and in `site/what-we-keep.html`. Write to them only about the book, and to the testers about testing.

## Addresses for Google Play

| Field | Value |
|---|---|
| Website | https://earfallpuzzles.com |
| Privacy policy | https://earfallpuzzles.com/privacy |
| Contact email | support@earfallpuzzles.com |

Mail to support@ and hello@earfallpuzzles.com is forwarded by Cloudflare Email Routing. The domain sends no mail, so its DMARC policy rejects anything that claims to come from it.
