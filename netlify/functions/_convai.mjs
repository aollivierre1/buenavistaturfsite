// Turns an ElevenLabs post-call webhook into a lead, and decides where it goes.
//
// All four sites' chat agents post to the one endpoint on this site, because
// this is the only one of them with Netlify Functions already running. Routing
// is by `agent_id`, so buenavistaranch.co and vertexdigitalnow.com need no
// serverless setup of their own - the agent talks to ElevenLabs, ElevenLabs
// talks to us.
//
// The trade-off: this site is now the single point of failure for every site's
// chat leads. If this function breaks, four sites stop handing off at once.
// That is why nothing here throws on a shape it does not recognise - it logs
// and skips, so one site's odd payload cannot take the others down.
//
// The field paths below were read off a real conversation
// (conv_5801m9mydstzfv09s1tnk29j83ft), not from the docs, because the docs host
// is not reachable from a cloud session. The webhook's `data` is the same object
// the conversation endpoint returns.

// Which agent belongs to which site, and where its leads land.
//
// Overridable with CONVAI_ROUTES (a JSON object of the same shape) so a new
// site - Vertex, when its agent exists - can be added in Netlify's environment
// variables without a deploy. An unknown agent is logged and skipped, never
// guessed at: writing a lead onto the wrong board is worse than not writing it.
import { prependToLongText } from './_monday.mjs';

export const DEFAULT_ROUTES = {
  // Buena Vista Turf Farm -> Shawn Lead List, the same board and group the
  // website quote form already writes to. The Form column tells them apart.
  agent_4101m9hhreq3fjd8ctbd157jybae: {
    site: 'Buena Vista Turf Farm',
    to: 'monday',
    board: '6550831664',
    group: 'group_mm0wrgz',   // Website Leads
    columns: 'shawn',
  },

  // Buena Vista Ranch -> BVR Main Leads, group "BVR Website Leads". That board
  // already has Call Summary and Call Transcript columns, used by the "Atlas
  // Receptionist Calls" group, so a chat reuses them rather than adding more.
  agent_1801m9jvsv1mekvsmr3gz086xjrz: {
    site: 'Buena Vista Ranch',
    to: 'monday',
    board: '9661227585',
    group: 'group_mm0w98yj',  // BVR Website Leads
    columns: 'bvr',
  },

  // Frith Transport -> the "Frith Transport Call Log" sheet on Drive, via a
  // Zapier catch hook. Zapier holds the Google credential, so this site never
  // needs a Google service-account key: one less long-lived secret, and the
  // sheet's own owner can revoke it from Zapier without touching a deploy.
  agent_8401m9hcmyw3e64twzk1bx5ep170: {
    site: 'Frith Transport',
    to: 'zapier',
    hookEnv: 'ZAPIER_FRITH_HOOK_URL',
  },

  // The Sod Lot family of sites. All three are sod leads, so they land on
  // Shawn Lead List next to the turf site's own chats; `site` is written into
  // the row's notes and the email subject, which is how they are told apart.
  agent_7301ma9fv2swemns0h89ywen04ng: {
    site: 'Sod Lot',              // sodlot.com, .online, .shop, .store
    to: 'monday',
    board: '6550831664',
    group: 'group_mm0wrgz',       // Website Leads
    columns: 'shawn',
  },
  agent_1901ma9fv3x2et4t8zb3kytj3n1x: {
    site: 'Buy Sod',              // buysod.shop, buysod.store
    to: 'monday',
    board: '6550831664',
    group: 'group_mm0wrgz',
    columns: 'shawn',
  },
  agent_3501ma9fv4ysfrhtaf652g98295f: {
    site: 'Premium Sod Direct',   // premiumsoddirect.com
    to: 'monday',
    board: '6550831664',
    group: 'group_mm0wrgz',
    columns: 'shawn',
  },

  // Wedding Venues Texas (weddingvenuetx.com) -> BVR Main Leads, the same
  // "BVR Website Leads" group the ranch's own chat uses. `source` keeps a
  // directory chat from being mistaken for a ranch enquiry.
  agent_8601ma9fv66vftp9stnmbyjvtn5h: {
    site: 'Wedding Venues Texas',
    to: 'monday',
    board: '9661227585',
    group: 'group_mm0w98yj',      // BVR Website Leads
    columns: 'bvr',
    source: 'Wedding Venues Texas chat',
  },

  // The Operator's AI Room has no lead board. Its chats are emailed only.
  agent_0701ma9fv799ffd9ry1wg6gbe1zw: {
    site: "The Operator's AI Room",
    to: 'email',
    emailTo: 'info@vertexdigitalnow.com',
  },
};

// Every chatbot that is not listed above. Alfredo's rule (2026-12-20):
// "everything else send to info@vertexdigitalnow.com". Email only - an
// unlisted agent is still never written to a board, because a lead on the
// wrong board is worse than a lead in an inbox.
export const FALLBACK_EMAIL = 'info@vertexdigitalnow.com';

export function routeFor(agentId, env = process.env) {
  const known = routes(env)[agentId];
  if (known) return known;
  if (!agentId) return null;
  return { site: `Website chat (${agentId})`, to: 'email', emailTo: FALLBACK_EMAIL, fallback: true };
}

export function routes(env = process.env) {
  if (!env.CONVAI_ROUTES) return DEFAULT_ROUTES;
  try {
    const extra = JSON.parse(env.CONVAI_ROUTES);
    // Merged, not replaced. A typo in the variable should not silently
    // unroute three working sites.
    return { ...DEFAULT_ROUTES, ...extra };
  } catch (err) {
    console.error('CONVAI_ROUTES is not valid JSON; using the built-in routes:', err.message);
    return DEFAULT_ROUTES;
  }
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n);

// A data collection field is an object: { value, rationale, name, json_schema }.
// `value` is already typed - a string for the text fields, a real boolean for
// gave_contact_details - so it is read rather than re-parsed.
//
// Two shapes are tolerated on purpose. With the workspace's `lite_payload`
// setting on, empty objects and nulls are stripped from the payload, and a
// future version could flatten these to bare values. Either way a missing
// field reads as empty, which is what "they never said" should mean.
function collected(analysis, id) {
  const r = analysis?.data_collection_results?.[id];
  if (r == null) return '';
  const v = (typeof r === 'object' && 'value' in r) ? r.value : r;
  if (v == null) return '';
  return typeof v === 'string' ? v.trim() : v;
}

// Digits only, the way the agent is told to collect them, so the same person
// reaching us twice does not read as two different numbers.
const digits = (v) => String(v ?? '').replace(/\D+/g, '');

/**
 * Pulls the parts of a post-call payload we actually act on.
 * Returns null when the payload is not a finished conversation.
 */
export function readConversation(body) {
  const data = body?.data ?? body;
  const id = clip(data?.conversation_id, 120);
  if (!id) return null;

  const analysis = data.analysis || {};
  const meta = data.metadata || {};

  // A transcript turn is { role: 'agent' | 'user', message }. Tool calls and
  // metrics are on each turn too and are deliberately dropped - nobody reading
  // a lead needs the token counts.
  const turns = Array.isArray(data.transcript) ? data.transcript : [];
  const transcript = turns
    .filter((t) => t && typeof t.message === 'string' && t.message.trim())
    .map((t) => `${t.role === 'user' ? 'Visitor' : 'Assistant'}: ${t.message.trim()}`)
    .join('\n');

  const startedUnix = Number(meta.start_time_unix_secs);
  const started = Number.isFinite(startedUnix) && startedUnix > 0
    ? new Date(startedUnix * 1000).toISOString()
    : new Date().toISOString();

  const name = clip(collected(analysis, 'visitor_name'), 120);
  const email = clip(collected(analysis, 'visitor_email'), 160).toLowerCase();
  const phone = digits(collected(analysis, 'visitor_phone')).slice(0, 20);

  return {
    conversationId: id,
    agentId: clip(data.agent_id, 120),
    status: clip(data.status, 40),
    eventType: clip(body?.type, 80),
    started,
    durationSecs: Number(meta.call_duration_secs) || 0,
    source: clip(meta.conversation_initiation_source, 40),
    textOnly: Boolean(meta.text_only),
    name,
    email,
    phone,
    // The agent sets this itself, and it is the gate. Trusting the agent's own
    // judgement here rather than re-deriving it from the three fields means a
    // visitor who gave a name and a phone but no email still counts, which is
    // how a real sales call works.
    gaveContact: collected(analysis, 'gave_contact_details') === true,
    enquiry: clip(collected(analysis, 'enquiry_summary'), 2000),
    summary: clip(analysis.transcript_summary, 4000),
    title: clip(analysis.call_summary_title, 200),
    successful: clip(analysis.call_successful, 40),
    transcript,
  };
}

/**
 * Should this conversation become a lead?
 *
 * Only when the visitor actually left contact details. A chat that was "what
 * are your hours" and a closed tab creates nothing - the whole point of the
 * boards is that every row on them is someone to ring back.
 *
 * `gave_contact_details` is the agent's own answer, but it is not trusted on
 * its own: a model that says true while leaving all three fields empty would
 * put a nameless row on the board. At least one real contact field is needed.
 */
export function isLead(c) {
  if (!c) return { lead: false, why: 'unreadable payload' };
  // "done" is the finished state. "processing" fires nothing yet; a failed call
  // has no analysis worth reading.
  if (c.status && c.status !== 'done') return { lead: false, why: `status is ${c.status}` };
  const reachable = Boolean(c.email || c.phone);
  if (!reachable) return { lead: false, why: 'no email and no phone' };
  if (!c.gaveContact) return { lead: false, why: 'agent did not confirm contact details' };
  return { lead: true, why: '' };
}

// ---------------------------------------------------------------------------
// Column mapping, per board.
//
// Column ids are not guessable - they were read off each board. Renaming a
// column in monday does not change its id, so these survive a retitle.
// ---------------------------------------------------------------------------

const SHAWN = {
  email: 'lead_email',
  phone: 'lead_phone',
  comments: 'long_text',
  message: 'text_mm0wb798',
  status: 'lead_status',
  source: 'text_mm36hmqp',
  form: 'text_mm3crrmc',
  created: 'date_mm424brz',
};

const BVR = {
  first: 'text_mkt5ggcv',
  last: 'text_mkt5byhk',
  email: 'email_mkt5jr76',
  phone: 'phone_mkt5cy50',
  status: 'status',
  source: 'text_mm38nn0x',
  date: 'date4',
  callSummary: 'long_text_mm6my6w7',
  callTranscript: 'long_text_mm6my3zp',
};

// Both boards have a "New Lead" status label. A label that is not already on
// the board makes monday reject the whole item rather than just that field,
// which is why nothing here invents one.
const NEW_LEAD = 'New Lead';

const splitName = (full) => {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: '', last: '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
};

// What a human needs to pick the call up, in the order they need it.
function notes(c, site) {
  return [
    c.enquiry && `What they wanted: ${c.enquiry}`,
    c.summary && `Summary: ${c.summary}`,
    '',
    `Came from the chat assistant on ${site}.`,
    `Chat started ${c.started} and lasted ${c.durationSecs}s (${c.textOnly ? 'typed' : 'spoken'}).`,
    `ElevenLabs conversation ${c.conversationId}`,
  ].filter((l) => l !== undefined && l !== null).join('\n').trim();
}

export function buildMondayItem(c, route) {
  const site = route.site || 'the website';

  if (route.columns === 'bvr') {
    const { first, last } = splitName(c.name);
    const values = {
      [BVR.first]: clip(first, 120),
      [BVR.last]: clip(last, 120),
      [BVR.email]: { email: c.email, text: c.email },
      [BVR.phone]: { phone: c.phone, countryShortName: 'US' },
      [BVR.status]: { label: NEW_LEAD },
      [BVR.source]: route.source || 'Website chat',
      [BVR.date]: { date: c.started.slice(0, 10) },
      [BVR.callSummary]: clip(notes(c, site), 2000),
      [BVR.callTranscript]: clip(c.transcript, 2000),
    };
    return prune({
      name: clip(c.name, 120) || c.email || c.phone || 'Website chat',
      values,
    });
  }

  // Shawn Lead List, the default.
  const values = {
    [SHAWN.email]: { email: c.email, text: c.email },
    [SHAWN.phone]: { phone: c.phone, countryShortName: 'US' },
    [SHAWN.comments]: clip([notes(c, site), c.transcript && `\nTranscript:\n${c.transcript}`]
      .filter(Boolean).join('\n'), 1500),
    [SHAWN.message]: clip(c.enquiry || c.title, 255),
    [SHAWN.status]: { label: NEW_LEAD },
    // Something on this board rewrites Source from the group name, so the Form
    // column below is the one that reliably says a chat produced this.
    [SHAWN.source]: 'Website — chat assistant',
    [SHAWN.form]: 'chat',
    [SHAWN.created]: { date: c.started.slice(0, 10) },
  };
  return prune({
    name: clip(c.name, 120) || c.email || c.phone || 'Website chat',
    values,
  });
}

// An empty email or phone object is rejected outright by monday, and an empty
// string on a text column just makes the row noisier. Drop both.
function prune({ name, values }) {
  for (const k of Object.keys(values)) {
    const v = values[k];
    if (v === '' || v == null) { delete values[k]; continue; }
    if (typeof v === 'object' && 'email' in v && !v.email) { delete values[k]; continue; }
    if (typeof v === 'object' && 'phone' in v && !v.phone) { delete values[k]; continue; }
  }
  return { name, values };
}

/**
 * The flat row the Frith sheet wants, keyed to its own column headers.
 *
 * The sheet's columns A-K are: Call Started, Call ID, Caller Name, Caller
 * Number, Caller Email, Duration (sec), Summary, Full Transcript, Recording
 * URL, Texts Sent To, Email Sent To.
 *
 * Recording URL is sent empty: an audio URL only arrives if the workspace's
 * `audio` webhook event is switched on, and these are typed chats with no
 * recording to link. Texts Sent To and Email Sent To are left empty too -
 * something else on that sheet owns those columns, and overwriting them with
 * blanks we invented would be worse than leaving them alone.
 *
 * `month_tab` is the YYYY-MM tab name, matching the sheet's existing "2026-12".
 * The Zap uses it to put the row in the right monthly tab.
 */
/** The email and phone columns to match an existing row on, per board. */
export function matchColsFor(route) {
  return route.columns === 'bvr'
    ? { email: BVR.email, phone: BVR.phone }
    : { email: SHAWN.email, phone: SHAWN.phone };
}

/**
 * What to write onto a row that already exists for this person.
 *
 * Three rules, and all three are about not destroying work:
 *
 * 1. Status is never touched. If Shawn has moved someone to "Book Tour" or
 *    "follow-up", a second chat must not drag them back to "New Lead" - that
 *    would silently undo a human's triage on a 3,582-row board.
 * 2. Contact fields are only filled in where the row is BLANK. A number
 *    someone corrected by hand beats one a model heard over a chat widget.
 * 3. The transcript and summary get the new chat put at the top, keeping
 *    what fits of the earlier ones. Newest first, because that is the one
 *    they are about to ring about.
 *
 * `existing.text` is the row's current column text, as monday renders it.
 */
export function buildMondayUpdate(c, route, existing) {
  const site = route.site || 'the website';
  const have = (existing && existing.text) || {};
  const blank = (id) => !String(have[id] || '').trim();

  const stamp = `[${c.started.slice(0, 16).replace('T', ' ')}] ${site} chat`;
  const chat = [stamp, c.enquiry && `What they wanted: ${c.enquiry}`, '', c.transcript]
    .filter(Boolean).join('\n');

  if (route.columns === 'bvr') {
    const { first, last } = splitName(c.name);
    const values = {
      [BVR.callTranscript]: prependToLongText(have[BVR.callTranscript], chat, 2000),
      [BVR.callSummary]: prependToLongText(have[BVR.callSummary], `${stamp}\n${notes(c, site)}`, 2000),
    };
    if (c.email && blank(BVR.email)) values[BVR.email] = { email: c.email, text: c.email };
    if (c.phone && blank(BVR.phone)) values[BVR.phone] = { phone: c.phone, countryShortName: 'US' };
    if (first && blank(BVR.first)) values[BVR.first] = clip(first, 120);
    if (last && blank(BVR.last)) values[BVR.last] = clip(last, 120);
    return values;
  }

  const values = {
    [SHAWN.comments]: prependToLongText(have[SHAWN.comments], `${stamp}\n${notes(c, site)}\n\n${c.transcript}`, 1500),
  };
  if (c.enquiry) values[SHAWN.message] = clip(c.enquiry, 255);
  if (c.email && blank(SHAWN.email)) values[SHAWN.email] = { email: c.email, text: c.email };
  if (c.phone && blank(SHAWN.phone)) values[SHAWN.phone] = { phone: c.phone, countryShortName: 'US' };
  return values;
}

/**
 * The transcript email sent on every chat that produces a lead.
 *
 * Subject and body are built here rather than in the Apps Script that sends
 * them, so the wording is versioned with the rest of the repo and covered by
 * the tests. The script's only job is to put it in an inbox.
 *
 * Plain text, not HTML. This gets read on a phone between deliveries, and the
 * transcript is the point - the contact details sit at the top so they can be
 * copied without scrolling, and `where` says which board the lead already
 * landed on so nobody re-enters it by hand.
 */
export function buildEmail(c, route, where) {
  const site = route.site || 'the website';
  const who = c.name || c.email || c.phone || 'someone';

  const subject = `${site} chat — ${who}`
    + (c.title ? ` — ${c.title}` : '');

  const body = [
    `${site} — website chat`,
    '',
    `Name:   ${c.name || '(not given)'}`,
    `Email:  ${c.email || '(not given)'}`,
    `Phone:  ${c.phone || '(not given)'}`,
    '',
    c.enquiry ? `What they wanted:\n${c.enquiry}` : null,
    '',
    c.summary ? `Summary:\n${c.summary}` : null,
    '',
    where ? `Already on: ${where}` : null,
    `Chat started ${c.started}, lasted ${c.durationSecs}s (${c.textOnly ? 'typed' : 'spoken'}).`,
    `ElevenLabs conversation ${c.conversationId}`,
    '',
    '--- full transcript ---',
    '',
    c.transcript || '(no messages)',
  ].filter((l) => l !== null).join('\n');

  return { subject, body };
}

export function buildSheetRow(c) {
  return {
    call_started: c.started,
    call_id: c.conversationId,
    caller_name: c.name,
    caller_number: c.phone,
    caller_email: c.email,
    duration_secs: c.durationSecs,
    summary: [c.enquiry, c.summary].filter(Boolean).join(' — '),
    full_transcript: c.transcript,
    recording_url: '',
    texts_sent_to: '',
    email_sent_to: '',
    month_tab: c.started.slice(0, 7),
    source: c.source || 'widget',
    site: 'Frith Transport',
  };
}
