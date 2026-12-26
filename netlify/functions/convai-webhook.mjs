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
import { createItemOnBoard, findItemByContact, updateItemColumns } from './_monday.mjs';
import {
  routeFor, readConversation, isLead, buildMondayItem, buildMondayUpdate, matchColsFor,
  buildSheetRow, buildEmail,
} from './_convai.mjs';

const HEADER = 'x-bvt-convai-token';

// A retry must not create the same lead twice. Netlify and ElevenLabs both
// retry a failed delivery, and a duplicate on a board with 3,582 rows is one
// nobody would ever spot. Same approach as submission-created.mjs.
//
// The two halves of the handoff are tracked separately, and this is the whole
// reason the record is an object rather than a flag. A chat does two things:
// it lands on a board, and it emails the transcript. If the board write
// succeeds and the email then fails, a single flag forces a choice between
// losing the email forever (mark it done) and duplicating the board row
// (don't). Recording each half means a retry redoes only the half that failed.
const seenStore = () => getStore('bvt-convai');

async function recordFor(id) {
  try {
    const r = await seenStore().get(id, { type: 'json' });
    return (r && typeof r === 'object') ? r : null;
  } catch { return null; }
}
async function mergeRecord(id, patch) {
  try {
    const existing = (await recordFor(id)) || {};
    await seenStore().setJSON(id, { ...existing, ...patch, at: new Date().toISOString() });
  } catch { /* best effort - the store being down must not stop the handoff */ }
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

// Emails the transcript. Same endpoint shape as the sheet write, and the same
// reason for reading the body rather than trusting the status line.
//
// Sent through an Apps Script web app using MailApp, not an email API, so
// there is no third-party mail key to store, rotate or leak - it sends as the
// Google account that owns the script. The trade-off is Gmail's daily send
// quota (100 a day on a personal account, 1,500 on Workspace); chat volume is
// nowhere near that, but a runaway loop would hit it, which is another reason
// the idempotency record exists.
async function sendEmail(url, mail) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(mail),
  });

  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`The mailer rejected the message: ${res.status} ${text.slice(0, 200)}`);

  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  if (parsed && typeof parsed === 'object' && (parsed.ok === false || parsed.error)) {
    throw new Error('The mailer reported a failure: '
      + String(parsed.error || parsed.message || text).slice(0, 200));
  }
  return { ok: true };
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

  // A listed agent goes where DEFAULT_ROUTES / CONVAI_ROUTES says. An unlisted
  // one is emailed only (see routeFor) - never put on a board by guesswork.
  const route = routeFor(c.agentId);
  if (!route) {
    console.warn(`Conversation ${c.conversationId} has no agent id; skipping.`);
    return new Response('', { status: 200 });
  }
  if (route.fallback) {
    console.warn(`No route for agent ${c.agentId}; emailing ${route.emailTo} only.`);
  }

  const { lead, why } = isLead(c);
  if (!lead) {
    console.log(`${route.site}: chat ${c.conversationId} is not a lead (${why}); nothing created.`);
    return new Response('', { status: 200 });
  }

  // Every chat does two things: it lands somewhere, and it emails the
  // transcript. They are attempted independently and recorded independently,
  // so a retry only redoes the half that failed.
  const done = (await recordFor(c.conversationId)) || {};
  if (done.delivered && done.emailed) {
    console.log(`${route.site}: chat ${c.conversationId} was already handed off and emailed; skipping.`);
    return new Response('', { status: 200 });
  }

  const tag = `${route.site}: chat ${c.conversationId}`;
  let failed = null;
  // Where the lead ended up, quoted in the email so nobody re-enters by hand.
  let where = done.where || '';

  // ---- half one: the board or the call log --------------------------------
  if (done.delivered) {
    console.log(`${tag} was already delivered to ${where || route.to}; not repeating it.`);
  } else {
    try {
      if (route.to === 'monday') {
        // One person, one row. Someone who chats twice - or chatted once and
        // filled the quote form before that - must not appear on the board
        // twice: on a board with thousands of rows a duplicate is never
        // spotted, and two half-filled rows for the same lead is worse than
        // one complete one.
        //
        // A search failure is swallowed on purpose. If the lookup breaks we
        // create a row, because a duplicate lead is a nuisance and a lost
        // lead is a lost sale.
        let existing = null;
        try {
          existing = await findItemByContact(route.board, matchColsFor(route),
            { email: c.email, phone: c.phone });
        } catch (err) {
          console.warn(`${tag}: could not search for an existing row, will create one:`, err.message);
        }

        if (existing) {
          const upd = await updateItemColumns(route.board, existing.id,
            buildMondayUpdate(c, route, existing));
          if (upd.skipped) {
            console.warn(`${tag}: NOT updated on monday.com - ${upd.skipped}.`);
          } else {
            where = `monday.com item ${existing.id} on ${route.site} (updated, not duplicated)`;
            await mergeRecord(c.conversationId, {
              site: route.site, to: 'monday', itemId: existing.id, where, delivered: true, updated: true,
            });
            console.log(`${tag}: updated existing monday.com item ${existing.id}`
              + ` ("${existing.name}") instead of creating a duplicate.`);
          }
        } else {
          const { name, values } = buildMondayItem(c, route);
          const out = await createItemOnBoard(route.board, route.group, name, values);
          if (out.skipped) {
            // Not an error, and not worth a retry - the token will not appear
            // between now and ElevenLabs' next attempt. Logged loudly instead,
            // and the email below still goes out, so the lead is not lost.
            console.warn(`${tag}: NOT sent to monday.com - ${out.skipped}.`);
          } else {
            where = `monday.com item ${out.id} on ${route.site}`;
            await mergeRecord(c.conversationId, {
              site: route.site, to: 'monday', itemId: out.id, where, delivered: true,
            });
            console.log(`${tag}: created monday.com item ${out.id}.`);
          }
        }
      } else if (route.to === 'email') {
        // Nothing to write anywhere: the transcript email below is the whole
        // handoff. Recorded as delivered so a retry redoes only the email.
        await mergeRecord(c.conversationId, { site: route.site, to: 'email', delivered: true });
      } else if (route.to === 'zapier') {
        const url = process.env[route.hookEnv];
        if (!url) {
          console.warn(`${tag}: ${route.hookEnv} is not set; the sheet row was not written.`);
        } else {
          await toSheet(url, buildSheetRow(c));
          where = 'the Frith Transport Call Log sheet';
          await mergeRecord(c.conversationId, { site: route.site, to: 'zapier', where, delivered: true });
          console.log(`${tag}: sent to the call log.`);
        }
      } else {
        console.warn(`${tag}: unknown destination "${route.to}"; skipping.`);
      }
    } catch (err) {
      console.error(`${tag}: could not deliver the lead:`, err);
      failed = err;
    }
  }

  // ---- half two: the transcript email ------------------------------------
  // Attempted even when the delivery above failed. An email with the full
  // transcript in it means the lead is recoverable by hand, which is the
  // entire point - it is the backstop, not a nicety, so it is not skipped
  // just because monday.com was having a bad minute.
  if (done.emailed) {
    console.log(`${tag} was already emailed; not repeating it.`);
  } else {
    const mailer = process.env.CHAT_EMAIL_HOOK_URL;
    if (!mailer) {
      console.warn(`${tag}: CHAT_EMAIL_HOOK_URL is not set; no transcript email was sent.`);
    } else {
      try {
        const { subject, body } = buildEmail(c, route, where);
        await sendEmail(mailer, {
          kind: 'chat_transcript',
          site: route.site,
          conversation_id: c.conversationId,
          subject,
          body,
          reply_to: c.email || '',
          // Only set for routes that name their own inbox. Empty means the
          // mailer's default recipient, exactly as before.
          to: route.emailTo || '',
        });
        await mergeRecord(c.conversationId, { site: route.site, emailed: true });
        console.log(`${tag}: transcript emailed.`);
      } catch (err) {
        console.error(`${tag}: could not email the transcript:`, err);
        failed = failed || err;
      }
    }
  }

  // A 500 is what makes ElevenLabs try again. Each half is recorded on its own
  // success, so the retry picks up only what is still outstanding.
  if (failed) return new Response('Handoff failed', { status: 500 });
  return new Response('', { status: 200 });
};

export const config = { path: '/api/convai-webhook' };
