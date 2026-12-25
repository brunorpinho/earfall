# Earfall website

The website for the game Earfall: [earfallpuzzles.com](https://earfallpuzzles.com).

- `site/` holds every file the website serves. `site/privacy.html` is a copy of `www/privacy.html` in the app repository: change it there first, then copy it here.
- Every push to `main` deploys `site/` to Cloudflare (`.github/workflows/deploy.yml`). It needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
- `privacy.html` at the top level only sends visitors of the old address, brunorpinho.github.io/earfall/privacy.html, to the new one.

Addresses for Google Play:

| Field | Value |
|---|---|
| Website | https://earfallpuzzles.com |
| Privacy policy | https://earfallpuzzles.com/privacy |
| Contact email | support@earfallpuzzles.com |

Mail to support@ and hello@earfallpuzzles.com is forwarded by Cloudflare Email Routing. The domain sends no mail, so its DMARC policy rejects anything that claims to come from it.
