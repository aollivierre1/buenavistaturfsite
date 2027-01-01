// Pushes a website quote into the Shawn Lead List board on monday.com.
//
// Board and group ids are the live ones, overridable by environment variable so
// the board can be re-pointed without a deploy. The column ids below are not
// guessable - they were read off the board itself, and renaming a column in
// monday does not change them, so they keep working when somebody retitles
// "Type of SOD".
const API = 'https://api.monday.com/v2';

export const BOARD_ID = process.env.MONDAY_BOARD_ID || '6550831664';   // Shawn Lead List
export const GROUP_ID = process.env.MONDAY_GROUP_ID || 'group_mm0wrgz'; // Website Leads

const COL = {
  email: 'lead_email',
  phone: 'lead_phone',
  address: 'text_11__1',       // Full Address
  sqft: 'long_text__1',        // How Many Square Feet
  comments: 'long_text',       // Comments
  message: 'text_mm0wb798',    // Message
  status: 'lead_status',       // Status
  sod: 'single_select__1',     // Type of SOD
  source: 'text_mm36hmqp',     // Source
  form: 'text_mm3crrmc',       // Form
  created: 'date_mm424brz',    // Lead Created
};

// The board spells some of these differently from the website, and a status
// value that is not already a label on the board makes monday reject the whole
// item rather than just that field. Anything unmapped is left blank on purpose.
const SOD_LABELS = {
  'bermuda 419': 'Bermuda 419',
  'tahoma 31': 'Tahoma 31',
  'ironcutter': 'Iron Cutter',
  'zeon zoysia': 'Zoysia',
};

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
// The calculator sends a plain number; the board reads better with a currency
// mark. Anything non-numeric is passed through rather than mangled.
const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2 }) : String(v);
};

// A trade-account request. Only four fields are asked for, because the real
// paperwork happens in the DocuSign credit application that Shawn sends after
// this lands - the form exists to start that, not to replace it.
function contractorItem(data, createdAt) {
  // The board row is the ACCOUNT, so it is named after the business; the person
  // who filled the form goes in the comments rather than being lost.
  const name = clip(data.business_name, 120) || clip(data.name, 120)
    || clip(data.email, 120) || 'Trade account request';

  const comments = [
    data.name && `Contact: ${data.name}`,
    data.business_name && `Business: ${data.business_name}`,
    'Requested a trade / contractor account from the website.',
    'NEXT STEP: send the DocuSign credit application.',
  ].filter(Boolean).join('\n');

  const values = {
    [COL.email]: { email: clip(data.email, 160), text: clip(data.email, 160) },
    [COL.phone]: { phone: clip(data.phone, 40), countryShortName: 'US' },
    [COL.comments]: clip(comments, 1500),
    [COL.message]: clip('Trade account request - send DocuSign', 255),
    [COL.status]: { label: 'New Lead' },
    [COL.source]: 'Website form lead',
    [COL.form]: 'contractor',
    [COL.created]: { date: String(createdAt || new Date().toISOString()).slice(0, 10) },
  };
  if (!values[COL.email].email) delete values[COL.email];
  if (!values[COL.phone].phone) delete values[COL.phone];
  for (const k of Object.keys(values)) if (values[k] === '') delete values[k];
  return { name, values };
}

export function buildItem(data, createdAt, formName = 'quote') {
  if (formName === 'contractor') return contractorItem(data, createdAt);
  const name = clip(data.name, 120) || clip(data.email, 120) || 'Website quote';

  // Everything the form asks that has no column of its own, kept together so
  // none of it is lost.
  const comments = [
    data.timeline && `Timeline: ${data.timeline}`,
    data.delivery && `Delivery: ${data.delivery}`,
    data.nearest_farm && `Nearest farm: ${data.nearest_farm}`,
    data.calculated_pallets && `Pallets (calculator): ${data.calculated_pallets}`,
    data.calculated_sqft_with_waste && `Sq ft incl. waste: ${data.calculated_sqft_with_waste}`,
    // What the site's calculator quoted them - sod only, no delivery. Worth
    // carrying so the sales call starts from the number they already saw.
    data.calculated_sod_cost && `Sod cost shown on site: ${money(data.calculated_sod_cost)} (before pallet fee and drop charge)`,
    data.grass_type && `Grass asked for: ${data.grass_type}`,
  ].filter(Boolean).join('\n');

  const sqft = [data.square_feet, data.calculated_sqft_with_waste
    && `(${data.calculated_sqft_with_waste} with waste)`].filter(Boolean).join(' ');

  const values = {
    [COL.email]: { email: clip(data.email, 160), text: clip(data.email, 160) },
    [COL.phone]: { phone: clip(data.phone, 40), countryShortName: 'US' },
    [COL.address]: clip(data.job_site, 255),
    [COL.sqft]: clip(sqft, 1500),
    [COL.comments]: clip([comments, data.notes && `Notes: ${data.notes}`].filter(Boolean).join('\n\n'), 1500),
    [COL.message]: clip(data.notes, 255),
    [COL.status]: { label: 'New Lead' },
    // Something on the board rewrites Source from the group name, so this
    // often reads "Website Leads" by the time anyone looks. The Form column
    // below is the one that reliably says which form it came from.
    [COL.source]: 'Website — quote form',
    [COL.form]: 'quote',
    [COL.created]: { date: String(createdAt || new Date().toISOString()).slice(0, 10) },
  };

  const sod = SOD_LABELS[String(data.grass_type || '').trim().toLowerCase()];
  if (sod) values[COL.sod] = { label: sod };

  // An empty email or phone object is rejected; drop what the applicant left blank.
  if (!values[COL.email].email) delete values[COL.email];
  if (!values[COL.phone].phone) delete values[COL.phone];
  for (const k of Object.keys(values)) if (values[k] === '') delete values[k];

  return { name, values };
}

/**
 * Creates one item on any board in the account.
 *
 * Split out from createLead because the chat handoff writes to two different
 * boards - Shawn Lead List for turf, BVR Main Leads for the ranch - with
 * entirely different column ids. The transport, the error handling and the
 * "monday answers 200 with an errors array" trap are the same for both, so
 * they live here once rather than being copied per board.
 */
export async function createItemOnBoard(boardId, groupId, name, values, fetchImpl = fetch) {
  const token = process.env.MONDAY_API_TOKEN;
  if (!token) return { skipped: 'MONDAY_API_TOKEN is not set' };

  const query = `mutation ($board: ID!, $group: String!, $name: String!, $cols: JSON!) {
    create_item (board_id: $board, group_id: $group, item_name: $name,
                 column_values: $cols, create_labels_if_missing: false) { id }
  }`;

  const res = await fetchImpl(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: token, 'API-Version': '2024-10' },
    body: JSON.stringify({
      query,
      variables: { board: String(boardId), group: String(groupId), name, cols: JSON.stringify(values) },
    }),
  });

  const body = await res.json().catch(() => ({}));
  // monday answers 200 with an errors array rather than an HTTP error, so a
  // status check alone would call a rejected mutation a success.
  if (!res.ok || body.errors) {
    throw new Error('monday.com rejected the item: '
      + (body.errors ? JSON.stringify(body.errors).slice(0, 400) : res.status));
  }
  return { id: body?.data?.create_item?.id };
}

async function gql(query, variables, fetchImpl = fetch) {
  const token = process.env.MONDAY_API_TOKEN;
  if (!token) return { skipped: 'MONDAY_API_TOKEN is not set' };

  const res = await fetchImpl(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: token, 'API-Version': '2024-10' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) {
    throw new Error('monday.com rejected the request: '
      + (body.errors ? JSON.stringify(body.errors).slice(0, 400) : res.status));
  }
  return { data: body.data };
}

/**
 * Finds an existing row for this person on a board, by email or phone.
 *
 * Email and phone are the only things worth matching on. Names are not
 * unique and are mistyped constantly - the live chat that prompted all this
 * had the visitor type "Alfreod" - so matching on a name would both miss
 * real repeats and merge different people.
 *
 * `or` across the two rules on purpose: someone who rang in with a phone
 * number and later chats with an email is the same lead, and either match is
 * enough to find them.
 *
 * Returns the first match with its current column text, or null. A search
 * failure is NOT fatal and must not be made fatal: the caller falls back to
 * creating a row, because a duplicate lead is a nuisance and a lost lead is
 * a lost sale.
 */
export async function findItemByContact(boardId, cols, { email, phone }, fetchImpl = fetch) {
  const rules = [];
  if (email) rules.push({ column_id: cols.email, compare_value: [email], operator: 'contains_text' });
  if (phone) rules.push({ column_id: cols.phone, compare_value: [phone], operator: 'contains_text' });
  if (!rules.length) return null;

  const query = `query ($board: ID!, $rules: [ItemsQueryRule!]) {
    boards (ids: [$board]) {
      items_page (limit: 10, query_params: { operator: or, rules: $rules }) {
        items { id name column_values { id text } }
      }
    }
  }`;

  const out = await gql(query, { board: String(boardId), rules }, fetchImpl);
  if (out.skipped) return null;

  const items = out.data?.boards?.[0]?.items_page?.items || [];
  if (!items.length) return null;

  const first = items[0];
  const text = {};
  for (const cv of (first.column_values || [])) text[cv.id] = cv.text || '';
  return { id: first.id, name: first.name, text, matched: items.length };
}

/** Writes column values onto an existing row. */
export async function updateItemColumns(boardId, itemId, values, fetchImpl = fetch) {
  const query = `mutation ($board: ID!, $item: ID!, $cols: JSON!) {
    change_multiple_column_values (board_id: $board, item_id: $item,
                                   column_values: $cols, create_labels_if_missing: false) { id }
  }`;
  const out = await gql(query, {
    board: String(boardId), item: String(itemId), cols: JSON.stringify(values),
  }, fetchImpl);
  if (out.skipped) return { skipped: out.skipped };
  return { id: out.data?.change_multiple_column_values?.id };
}

/**
 * Puts the newest chat at the TOP of a transcript column, keeping what fits
 * of the older ones underneath.
 *
 * Newest-first because these columns have a hard character limit and the
 * current conversation is the one someone is about to ring about. Appending
 * to the end would mean the newest chat is the first thing truncated away -
 * exactly backwards.
 */
export function prependToLongText(existing, addition, limit) {
  const old = String(existing || '').trim();
  const next = String(addition || '').trim();
  if (!next) return old.slice(0, limit);
  if (!old) return next.slice(0, limit);

  const joined = `${next}\n\n----- earlier -----\n\n${old}`;
  if (joined.length <= limit) return joined;

  // Never truncate the new chat to keep old history. If the new one alone
  // does not fit, it is still the thing to keep.
  if (next.length >= limit) return next.slice(0, limit);
  return joined.slice(0, limit);
}

export async function createLead(data, createdAt, formName = 'quote', fetchImpl = fetch) {
  const { name, values } = buildItem(data, createdAt, formName);
  return createItemOnBoard(BOARD_ID, GROUP_ID, name, values, fetchImpl);
}
