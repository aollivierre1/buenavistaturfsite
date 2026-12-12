// The one endpoint every site's chat assistant hands its leads to.
//
// ElevenLabs calls this once a conversation is finished and analysed. What
// happens next is decided in _convai.mjs by `agent_id`: a turf chat becomes a
// lead on Shawn Lead List, a ranch chat on BVR Main Leads, a Frith chat a row
// in the Frith Transport Call Log via Zapier.
//
// Before this existed, every finished chat said so in its own metadata:
//   post_call_webhooks: { transcript: { status: 'skipped', reason: 'not_configured' } }
// and the lead stayed in the ElevenLabs dashboard where nobody looks. One real
// quote - 20,000 sq ft of Bermuda 419 to Denison, with a name, an email and a
// phone number - sat there for a day before anyone noticed.
//
// ---------------------------------------------------------------------------
// Why a shared-secret header and not HMAC
// ---------------------------------------------------------------------------
// The webhook ElevenLabs creates is HMAC-signed, and it also sends whatever
// custom request headers it was configured with. This checks the custom header
// and ignores the signature, because the exact signed string and signature
// header format are documented on elevenlabs.io, which a cloud session cannot
// reach - and signature verification written from memory either rejects
// everything or, far worse, looks like it is verifying while accepting
// anything.
//
// A long random secret in a header over HTTPS is a real check, not a stand-in:
// it is compared in constant time, and replay is already harmless because the
// conversation id makes this idempotent. To tighten it later, read the header
// names this logs on the first delivery, then verify the signature properly.
import { getStore } from '@netlify/blobs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createItemOnBoard } from './_monday.mjs';
import { routes, readConversation, isLead, buildMondayItem, buildSheetRow } from './_convai.mjs';

const HEADER = 'x-bvt-convai-token';

// A retry must not create the same lead twice. Netlify and ElevenLabs both
// retry a failed delivery, and a duplicate on a board with 3,582 rows is one
// nobody would ever spot. Same approach as submission-created.mjs.
const seenStore = () => getStore('bvt-convai');

async function alreadyHandled(id) {
  try { return Boolean(await seenStore().get(id)); } catch { return false; }
}
async function markHandled(id, info) {
  try { await seenStore().setJSON(id, { at: new Date().toISOString(), ...info }); } catch { /* best effort */ }
}

// Hashing both sides first means the comparison cannot leak the secret's length,
// and gives timingSafeEqual the equal-length buffers it insists on.
function secretMatches(given, expected) {
  if (!given || !expected) return false;
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

// Posts the row to whatever is listening on the other end. Deliberately not
// tied to Zapier: a Google Apps Script web app published on the sheet itself
// takes exactly the same POST, and the URL is the credential either way.
//
// The body check is not belt-and-braces. A Zapier catch hook answers with an
// HTTP error when it rejects a row, but an Apps Script web app can only ever
// answer 200 - ContentService cannot set a status code - so a script that
// failed to write would look like a success and the lead would be marked
// handled and never retried. Anything that says ok:false or error is treated
// as a failure whatever the status line says.
async function toSheet(url, row) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(row),
  });

  const text = await res.text().catch(() => '');
  if (!res.ok) {
    throw new Error(`The call log rejected the row: ${res.status} ${text.slice(0, 200)}`);
  }

  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  if (parsed && typeof parsed === 'object' && (parsed.ok === false || parsed.error)) {
    throw new Error('The call log reported a failure: '
      + String(parsed.error || parsed.message || text).slice(0, 200));
  }
  return { ok: true, duplicate: Boolean(parsed && parsed.duplicate) };
}

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const expected = process.env.CONVAI_WEBHOOK_SECRET;
  if (!expected) {
    // Refuse rather than run unauthenticated. An open endpoint here lets anyone
    // on the internet write rows onto the sales boards.
    console.error('CONVAI_WEBHOOK_SECRET is not set; refusing the delivery.');
    return new Response('Not configured', { status: 503 });
  }
  if (!secretMatches(req.headers.get(HEADER), expected)) {
    // Header NAMES only - never their values, one of which is the secret. This
    // is here so the real signature header can be identified from the logs and
    // verified properly later.
    console.warn('Rejected a delivery with a bad or missing token. Headers seen:',
      [...req.headers.keys()].join(', '));
    return new Response('Unauthorized', { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }

  const c = readConversation(body);
  if (!c) {
    console.warn('Ignoring a delivery with no conversation_id. type =', body?.type);
    return new Response('', { status: 200 });
  }

  const route = routes()[c.agentId];
  if (!route) {
    // Deliberately not a guess. An unrouted agent is a configuration gap to be
    // filled in CONVAI_ROUTES, not a lead to put on whichever board is nearest.
    console.warn(`No route for agent ${c.agentId} (conversation ${c.conversationId}); skipping.`);
    return new Response('', { status: 200 });
  }

  const { lead, why } = isLead(c);
  if (!lead) {
    console.log(`${route.site}: chat ${c.conversationId} is not a lead (${why}); nothing created.`);
    return new Response('', { status: 200 });
  }

  if (await alreadyHandled(c.conversationId)) {
    console.log(`${route.site}: chat ${c.conversationId} was already handed off; skipping.`);
    return new Response('', { status: 200 });
  }

  try {
    if (route.to === 'monday') {
      const { name, values } = buildMondayItem(c, route);
      const out = await createItemOnBoard(route.board, route.group, name, values);
      if (out.skipped) {
        // Not an error, and not a retry either - the token will not appear
        // between now and ElevenLabs' next attempt. Logged loudly instead.
        console.warn(`${route.site}: lead NOT sent to monday.com - ${out.skipped}.`,
          `Chat ${c.conversationId} is only in the ElevenLabs dashboard.`);
        return new Response('', { status: 200 });
      }
      await markHandled(c.conversationId, { site: route.site, to: 'monday', itemId: out.id });
      console.log(`${route.site}: created monday.com item ${out.id} from chat ${c.conversationId}.`);
      return new Response('', { status: 200 });
    }

    if (route.to === 'zapier') {
      const url = process.env[route.hookEnv];
      if (!url) {
        console.warn(`${route.site}: ${route.hookEnv} is not set; the sheet row was not written.`,
          `Chat ${c.conversationId} is only in the ElevenLabs dashboard.`);
        return new Response('', { status: 200 });
      }
      await toSheet(url, buildSheetRow(c));
      await markHandled(c.conversationId, { site: route.site, to: 'zapier' });
      console.log(`${route.site}: sent chat ${c.conversationId} to the call log.`);
      return new Response('', { status: 200 });
    }

    console.warn(`${route.site}: unknown destination "${route.to}"; skipping.`);
    return new Response('', { status: 200 });
  } catch (err) {
    // A 500 is what makes ElevenLabs try again, and the conversation is only
    // marked handled after a success, so the retry can still do the work. This
    // is the one path that should fail loudly.
    console.error(`${route.site}: could not hand off chat ${c.conversationId}:`, err);
    return new Response('Handoff failed', { status: 500 });
  }
};

export const config = { path: '/api/convai-webhook' };
