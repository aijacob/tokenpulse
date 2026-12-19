# Publishing

Releases are automatic. Raise `version` in `manifest.json`, merge to `main`, and the
[Release and publish](../.github/workflows/release.yml) workflow:

1. runs the self-audit and builds every package with `scripts/pack.mjs`, plus a source archive for Firefox
2. creates the GitHub release `v<version>` with the packages attached and notes from the merged pull requests
3. submits the Chrome package to the Chrome Web Store and Microsoft Edge Add-ons, and the Firefox package to addons.mozilla.org, each for review

A push that does not change the version does nothing in this workflow. To submit the current
version again (for example after a store rejected it), run the workflow from the Actions tab with
**Submit the current version to the stores again** ticked.

Each store runs only when its secrets are set. A store without them is skipped with a note in the
run summary, so the GitHub release still goes out. Opera add-ons has no publishing API: upload
`tokenpulse-<version>.zip` from the release at addons.opera.com/developer by hand.

The stores still review every version, so a new version reaches people when each store approves it.

## One-time setup

Add each value under **Settings > Secrets and variables > Actions > New repository secret** in
this repository. Secrets are encrypted by GitHub and never shown in logs.

### Chrome Web Store

The API can only update an item that already exists, so the first version goes through the
[Developer Dashboard](https://chrome.google.com/webstore/devconsole) by hand (see
[First Chrome listing](#first-chrome-listing) below). Then:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (for example "TokenPulse publishing") and enable the **Chrome Web Store API**.
2. Choose one way to sign in:
   - **Service account (recommended, does not expire).** Under IAM & Admin > Service Accounts, create a service account with no roles, then Keys > Add key > JSON. In the Chrome Web Store Developer Dashboard, open **Account** and add the service account's email. Save the whole JSON file as the secret `CWS_SERVICE_ACCOUNT`.
   - **OAuth client.** Create an OAuth client (type Web application) with `https://developers.google.com/oauthplayground` as a redirect URI, set the OAuth consent screen to **In production** (refresh tokens from a consent screen left in Testing stop working after 7 days), then use the [OAuth Playground](https://developers.google.com/oauthplayground) with your own client and the scope `https://www.googleapis.com/auth/chromewebstore` to get a refresh token. Save `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` and `CWS_REFRESH_TOKEN`.
3. Save `CWS_PUBLISHER_ID` (Developer Dashboard > Publisher > Settings) and `CWS_ITEM_ID` (the 32-letter ID on the item's Package page).

Publishing needs 2-step verification on the Google account.

### Microsoft Edge Add-ons

1. In [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/), open **Publish API**, turn on the new experience, and click **Create API credentials**.
2. Save `EDGE_CLIENT_ID` and `EDGE_API_KEY`. API keys expire; Partner Center shows the date, and a new key goes into the same secret.
3. Save `EDGE_PRODUCT_ID`: the GUID on the extension's Overview page under Extension identity (also in the address bar between `microsoftedge/` and `/packages`). It is not the Store ID.

An update can't be submitted while an earlier version is still in review.

### Firefox Add-ons

1. Open [addons.mozilla.org/developers/addon/api/key](https://addons.mozilla.org/en-US/developers/addon/api/key/) and generate credentials.
2. Save the JWT issuer as `AMO_JWT_ISSUER` and the JWT secret as `AMO_JWT_SECRET`.

The workflow uploads the source archive with each version, because `vendor/o200k.js` is bundled
(see `scripts/vendor-build`).

## First Chrome listing

1. Open the [Developer Dashboard](https://chrome.google.com/webstore/devconsole) once your account verification shows as complete, and click **New item**.
2. Upload `tokenpulse-<version>.zip` from the latest [release](https://github.com/aijacob/tokenpulse/releases/latest) (not the unpacked or Firefox one).
3. **Store listing:** copy the name, summary, description, category and language from [store-listing.md](store-listing.md). Add the icon, screenshots and promo tiles from `docs/store/`.
4. **Privacy:** copy the single purpose, every permission justification, "No" for remote code, and the data use answers from [store-listing.md](store-listing.md). Privacy policy URL: `https://github.com/aijacob/tokenpulse/blob/main/PRIVACY.md`.
5. **Distribution:** Free, Public, all regions.
6. Click **Submit for review**.
7. Save the item ID, `mbbiehiphkomdoponnegoibdjfjkbfpm`, as the `CWS_ITEM_ID` secret. From then on, every version bump publishes itself.
