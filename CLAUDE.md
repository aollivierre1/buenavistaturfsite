# Working on this repo

Astro static site for Buena Vista Turf Farm, hosted on Netlify at
buenavistaturf.com. `master` is the branch that matters.

## How this site reaches the internet

**Pushing to `master` does not necessarily publish anything.** Check which of
these is true before telling anyone the site is updated:

| Setup | Does a push publish? | Do Netlify Functions ship? |
|---|---|---|
| Repo linked in Netlify | yes, automatically | yes |
| `npm run deploy` from a machine that can reach Netlify | yes, that run | yes |
| Zip of `dist/` dragged into the Netlify UI | yes, that upload | **no** |

The zip route is the trap. `netlify/functions/` is not inside `dist/`, so a zip
deploy updates every page and leaves `/admin` and `/api/openings` returning 404.
"The site updated but the dashboard is broken" is always this.

## From a cloud session (claude.ai/code), Netlify is unreachable

The sandbox's egress proxy answers 403 to every Netlify host and to
buenavistaturf.com itself. So from a cloud session you **cannot**:

- deploy, or trigger a deploy
- read or change anything in the Netlify dashboard
- fetch the live site to check whether a change is live

Don't claim the site is live from a cloud session. You can verify the build, the
markup and the behaviour locally; whether it is *published* is a separate fact
that needs Netlify. Ask for a screenshot instead of guessing.

The desktop app and Claude in Chrome have browser access and can do these.

## Verifying work without the live site

```bash
npm ci && npm run build          # what Netlify runs
npx astro preview --port 4321    # then crawl it with Playwright
```

Chromium is at `/opt/pw-browsers/chromium`. Crawling every page for HTTP status,
broken images and JS errors catches essentially everything a deploy would.

## The contributor block - resolved 2026-09-22 by going public

For two days nothing published. Six production deploys in a row failed before
anything compiled:

    Build blocked: Unrecognized Git contributor. This plan allows only
    verified account members to push to private repos

The live site silently kept serving the last good deploy while every push
still looked fine on GitHub, so it read as "my changes did nothing" rather
than as a deploy failure. **If a change does not appear, open the deploy list
first.** Nothing else is worth checking until you know the build ran.

The cause was a contributor count, not an identity. The plan allowed **one**
contributor on a private repo and this history has three author emails -
`noreply@anthropic.com`, `ollivierre.alfredo@gmail.com` and
`info@buenavistaturf.com`. Two attempts to fix it by changing the commit
author - first the name, then the email, to match the Netlify login - both
failed, because no single email was ever the problem.

**The repo is public now, and the limit only applies to private repos.** That
is the fix, and it is permanent - commit as whoever you like. Nothing
sensitive is tracked here: `ADMIN_PASSWORD` and `NETLIFY_API_TOKEN` are read
from `process.env` at runtime and exist only in Netlify.

If the repo is ever made private again, this comes straight back. The other
two ways out are linking the account under Netlify -> team settings ->
**Manage Git contributors**, or upgrading the plan.

## The chat assistant: the standard for every site

**Every Alfredo site uses the same chat assistant.** Not Chatbase, not Tawk,
not Intercom, not a new thing per site. If a site has no chat, or has a
different one, bring it to this:

| | |
|---|---|
| Product | ElevenLabs Conversational AI — voice **and** text, the visitor can type or talk |
| Embed | `<elevenlabs-convai agent-id="...">` plus the `unpkg` embed script, last thing in the body |
| Widget | `variant: compact`, `placement: bottom-right`, `expandable: never` |
| Styling | **leave `styles` empty** — the default look is what makes all the sites look like one family. Brand colours go in the legacy `avatar` / `btn_color` fields only |
| Voice | `WO6BRtitFM5DfWVsBzbJ` — the same voice on every site |
| Reference | Frith Transport, `agent_8401m9hcmyw3e64twzk1bx5ep170` — copy its shape |

On this site the agent is `agent_4101m9hhreq3fjd8ctbd157jybae`, set as
`convaiAgent` in `src/data/site.js` and rendered by `src/layouts/Base.astro`.
The agent id is **public** — it ships in the markup of every page, so it is not
a secret and belongs in `site.js` rather than a Netlify environment variable.
Setting it to `null` takes the widget off the site; that is the whole
off-switch.

### How the agent must behave

Follow **Frith**. Answer the question first, then collect details while
helping:

- **Never withhold an answer to extract details**, and never open by demanding
  them.
- Work the details in conversationally, one or two at a time, never as a
  numbered list.
- Read the email address back — it may have been spoken aloud, not typed.
- If someone declines, drop it and keep helping. One more try at the end of a
  useful exchange, then stop and give them the phone number.

This site's agent was originally written the other way round: it refused to
answer anything until it had a name, email and phone. That is not the pattern
to copy — it loses people who are not ready to identify themselves.

### Rules every agent needs, whatever the business

- Only state prices that are already published on that site. Never estimate a
  delivery charge or an installed total, never offer a discount.
- Never promise availability, cut dates, delivery dates or a pickup time.
- **Never take, confirm or discuss payment details, bank details or where to
  send money** — not even when someone says they had an email about it. Send
  them to the phone number.
- Never invent facts. Say the office can answer, and give the phone number.

### Before putting one on a site

- **Check what is already there.** A second widget would sit on top of the
  first in the same corner.
- **Update the privacy policy.** The widget records what is typed, and the
  audio when someone speaks. That has to be disclosed.

Changing what the agent knows, says or refuses is done on the agent in the
ElevenLabs dashboard, not in this repo.

## Things that bite

- **`src/data/derivatives.json` dirties on every build.** `gen-thumbs.mjs`
  rewrites it with different key order and identical content. Revert it rather
  than committing churn.
- **`ADMIN_PASSWORD` is the one setting `/admin` cannot do without.** It lives in
  Netlify → Environment variables, never in the repo, which is public.
  `NETLIFY_API_TOKEN` is optional now: `submission-created.mjs` mirrors each
  submission into Netlify Blobs as it arrives, and the token only backfills
  submissions older than that function. Blobs needs no credentials inside a
  function, so don't reintroduce a token dependency — a Netlify personal access
  token is account-wide and can read every site, change DNS and delete projects.
- **Form notification emails are a Netlify UI setting**, one per form per
  recipient (`quote`, `contact`, `application`, `contractor`), and they are not
  retroactive. `contractor` needs TWO entries - Shawn as well as Alfredo -
  because Shawn is the one who sends the DocuSign credit application.
- **Quotes and trade account requests go to monday.com.** `submission-created.mjs`
  pushes the forms in its `MONDAY_FORMS` set (`quote`, `contractor`); a job
  applicant is deliberately not one, because an applicant is not a sales lead.
  It creates a lead on
  the Shawn Lead List board (`6550831664`, group `group_mm0wrgz` "Website
  Leads") for every `quote` submission. It needs `MONDAY_API_TOKEN` in Netlify;
  without it the push is skipped and logged, never fatal. Column ids live in
  `netlify/functions/_monday.mjs` and were read off the board - renaming a
  column in monday does not change its id, so they survive a retitle. A status
  label that does not already exist makes monday reject the whole item, which is
  why the grass names are mapped (`Ironcutter` -> `Iron Cutter`, `Zeon Zoysia`
  -> `Zoysia`) and anything unmapped is left blank. Something on the board
  overwrites the Source column from the group name, so do not rely on setting
  it. Pushes are recorded in the `bvt-monday` store so a Netlify retry cannot
  create the same lead twice.
- **No apex → www redirect in `netlify.toml`.** Netlify already redirects
  www → apex; a rule the other way created a redirect loop that took the site
  down during cutover.

## Where things live

| What | File |
|---|---|
| Open roles, job descriptions | `src/data/openings.js` |
| Job pages at /careers/<slug>/ | `src/pages/careers/[slug].astro` |
| Phone, nav, analytics | `src/data/site.js` |
| Farm locations | `src/data/locations.js` |
| Pallet size, waste %, zones | `src/data/pricing.js` |
| Admin dashboard | `src/pages/admin.astro` + `netlify/functions/` |

README.md has the deploy commands, the environment variables, and the DNS
history in full.
