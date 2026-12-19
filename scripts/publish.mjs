// Uploads a built package to a store and submits it for review. Used by .github/workflows/release.yml.
//
//   node scripts/publish.mjs chrome <zip>   Chrome Web Store API v2
//   node scripts/publish.mjs edge <zip>     Microsoft Edge Add-ons API v1.1
//
// Each store reads its credentials from environment variables (GitHub secrets). When a store's
// credentials are not set, it is skipped with a note instead of failing the release.
// Firefox goes through web-ext in the workflow; Opera has no publishing API.
//
// Endpoints:
//   developer.chrome.com/docs/webstore/using-api
//   learn.microsoft.com/microsoft-edge/extensions/update/api/using-addons-api

import { readFileSync } from 'node:fs';
import { sign } from 'node:crypto';

const [store, zip] = process.argv.slice(2);
const env = (k) => (process.env[k] || '').trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const notice = (msg) => console.log(`::notice title=${store}::${msg}`);

async function call(url, init, okStatuses = [200]) {
  const res = await fetch(url, init);
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!okStatuses.includes(res.status)) throw new Error(`${init?.method || 'GET'} ${url.replace(/\?.*$/, '')} returned ${res.status}: ${text.slice(0, 800)}`);
  return { res, json };
}

// An access token for the Chrome Web Store, from a service account key (preferred: it does not
// expire) or from an OAuth client and refresh token.
async function chromeToken() {
  const form = (o) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
  if (env('CWS_SERVICE_ACCOUNT')) {
    const key = JSON.parse(env('CWS_SERVICE_ACCOUNT'));
    const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/chromewebstore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const assertion = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), key.private_key).toString('base64url')}`;
    return (await call('https://oauth2.googleapis.com/token', form({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }))).json.access_token;
  }
  return (await call('https://oauth2.googleapis.com/token', form({ client_id: env('CWS_CLIENT_ID'), client_secret: env('CWS_CLIENT_SECRET'), refresh_token: env('CWS_REFRESH_TOKEN'), grant_type: 'refresh_token' }))).json.access_token;
}

async function chrome() {
  const login = env('CWS_SERVICE_ACCOUNT') || (env('CWS_CLIENT_ID') && env('CWS_CLIENT_SECRET') && env('CWS_REFRESH_TOKEN'));
  if (!login || !env('CWS_PUBLISHER_ID') || !env('CWS_ITEM_ID')) return notice('Chrome Web Store secrets are not set, so this store was skipped. See docs/publishing.md.');
  const tok = { access_token: await chromeToken() };
  const auth = { authorization: `Bearer ${tok.access_token}` };
  const item = `publishers/${env('CWS_PUBLISHER_ID')}/items/${env('CWS_ITEM_ID')}`;

  const { json: up } = await call(`https://chromewebstore.googleapis.com/upload/v2/${item}:upload`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/zip' }, body: readFileSync(zip),
  });
  let state = up?.uploadState;
  console.log(`Upload: ${state}${up?.crxVersion ? `, version ${up.crxVersion}` : ''}`);
  for (let i = 0; i < 40 && /IN_PROGRESS/.test(state || ''); i++) {
    await wait(5000);
    const { json: st } = await call(`https://chromewebstore.googleapis.com/v2/${item}:fetchStatus`, { headers: auth });
    state = st?.lastAsyncUploadState;
    console.log(`Upload: ${state}`);
  }
  if (state !== 'SUCCEEDED') throw new Error(`Chrome Web Store upload ended as ${state}`);

  const { json: pub } = await call(`https://chromewebstore.googleapis.com/v2/${item}:publish`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}',
  });
  console.log(`Submitted for review: ${pub?.state || 'ok'}`);
  if (pub?.warningInfo) console.log(JSON.stringify(pub.warningInfo));
}

async function edge() {
  const need = ['EDGE_CLIENT_ID', 'EDGE_API_KEY', 'EDGE_PRODUCT_ID'];
  if (need.some((k) => !env(k))) return notice('Microsoft Edge Add-ons secrets are not set, so this store was skipped. See docs/publishing.md.');
  const base = `https://api.addons.microsoftedge.microsoft.com/v1/products/${env('EDGE_PRODUCT_ID')}/submissions`;
  const auth = { authorization: `ApiKey ${env('EDGE_API_KEY')}`, 'x-clientid': env('EDGE_CLIENT_ID') };
  const opId = (res) => (res.headers.get('location') || '').split('/').filter(Boolean).pop();

  async function poll(url, what) {
    for (let i = 0; i < 60; i++) {
      await wait(5000);
      const { json } = await call(url, { headers: auth });
      if (json?.status !== 'InProgress') {
        if (json?.status !== 'Succeeded') throw new Error(`${what} ended as ${json?.status}: ${JSON.stringify(json).slice(0, 800)}`);
        return json;
      }
    }
    throw new Error(`${what} was still in progress after 5 minutes`);
  }

  const { res: up } = await call(`${base}/draft/package`, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/zip' }, body: readFileSync(zip),
  }, [202]);
  await poll(`${base}/draft/package/operations/${opId(up)}`, 'Edge upload');
  console.log('Upload: Succeeded');

  const version = JSON.parse(readFileSync('manifest.json', 'utf8')).version;
  const { res: pub } = await call(base, {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ notes: `TokenPulse ${version}. What changed: https://github.com/aijacob/tokenpulse/releases/tag/v${version}` }),
  }, [202]);
  await poll(`${base}/operations/${opId(pub)}`, 'Edge submission');
  console.log('Submitted for review: Succeeded');
}

const run = { chrome, edge }[store];
if (!run || !zip) {
  console.error('Usage: node scripts/publish.mjs <chrome|edge> <zip>');
  process.exit(2);
}
run().catch((e) => { console.error(`::error title=${store}::${e.message}`); process.exit(1); });
