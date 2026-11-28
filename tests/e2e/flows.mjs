// Browser end-to-end check of every main user flow, against a running Productlore.
//
//   npm run test:e2e
//
// Env: E2E_BASE_URL (default http://localhost:3100), DATABASE_URL (same DB the
// app uses; the script creates short-lived sessions for the demo accounts and
// cleans up what it creates), CHROME_PATH (Chrome/Chromium executable).
// Requires the demo seed (npm run db:seed) and `npm i -D puppeteer-core`.
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import puppeteer from 'puppeteer-core'

const BASE = (process.env.E2E_BASE_URL ?? 'http://localhost:3100').replace(/\/$/, '')
const HOST = new URL(BASE).hostname
const SECURE = BASE.startsWith('https://')
const envFile = (() => { try { return readFileSync('.env', 'utf8') } catch { return '' } })()
const fromEnv = (k) => process.env[k] ?? new RegExp(`^${k}="?([^"\n]*)`, 'm').exec(envFile)?.[1]
const db = new pg.Client({ connectionString: fromEnv('DATABASE_URL') })
await db.connect()
const SECRET = fromEnv('SESSION_SECRET')
async function sessionFor(email) {
  const token = randomBytes(32).toString('base64url')
  const hash = createHash('sha256').update(SECRET).update(':').update(token).digest('hex')
  await db.query(`insert into sessions (token_hash, user_id, expires_at) select $1, id, now() + interval '1 hour' from users where email = $2`, [hash, email])
  return token
}
const ws = (await db.query(`select slug from workspaces where name = 'Analytics SaaS (Demo)' limit 1`)).rows[0]?.slug
if (!ws) throw new Error('Run npm run db:seed first (demo workspaces are missing).')
const [editorTok, ownerTok, viewerTok] = [await sessionFor('jake@analytics.example'), await sessionFor('emily@analytics.example'), await sessionFor('olivia@analytics.example')]
// PGlite serves one connection at a time; the harness retries if it races the app.
const q = async (sql, args = []) => {
  for (let i = 0; ; i++) {
    try {
      return (await db.query(sql, args)).rows
    } catch (e) {
      if (i < 5 && /prepared statement|Connection terminated/i.test(e.message)) { await new Promise((r) => setTimeout(r, 300)); continue }
      throw e
    }
  }
}
const wsId = (await q(`select id from workspaces where slug = $1`, [ws]))[0].id
const STAMP = `E2E-${Date.now().toString(36)}`
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results = []
const errs = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null

async function session(token) {
  const ctx = await browser.createBrowserContext()
  await ctx.setCookie({ name: 'productlore_session', value: token, domain: HOST, path: '/', secure: SECURE }, { name: 'productlore_ws', value: ws, domain: HOST, path: '/', secure: SECURE })
  const page = await ctx.newPage()
  await page.setViewport({ width: 1440, height: 1000 })
  page.on('pageerror', (e) => errs.push(`${page.url().slice(21, 80)}: ${e.message.slice(0, 160)}`))
  page.on('response', (r) => { if (r.url().startsWith(BASE) && r.status() >= 500) errs.push(`HTTP ${r.status()} ${r.url().slice(21, 100)}`) })
  page.on('dialog', (d) => d.accept())
  return page
}
async function step(name, fn) {
  if (only && !only.test(name)) return
  const t0 = Date.now()
  try {
    const detail = await fn()
    results.push(['PASS', name, detail ?? '', Date.now() - t0])
  } catch (e) {
    results.push(['FAIL', name, e.message.split('\n')[0].slice(0, 240), Date.now() - t0])
  }
}
const ok = (cond, msg) => { if (!cond) throw new Error(msg) }
const go = (p, path) => p.goto(BASE + path, { waitUntil: 'networkidle0', timeout: 60000 })
async function clickText(p, selector, re) {
  const h = await p.evaluateHandle((sel, src, flags) => [...document.querySelectorAll(sel)].find((b) => new RegExp(src, flags).test((b.textContent ?? '').trim()) && !b.disabled && b.offsetParent !== null), selector, re.source, re.flags)
  const el = h.asElement()
  if (!el) throw new Error(`no visible ${selector} matching ${re}`)
  await el.click()
}
const toasts = (p) => p.evaluate(() => [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.textContent?.trim()).join(' | '))
const alerts = (p) => p.evaluate(() => [...document.querySelectorAll('[role=alert]')].map((n) => n.textContent?.trim()).filter(Boolean).join(' | '))
async function waitFor(fn, ms = 20000, every = 400) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(every)
  }
  return null
}
const one = async (sql, args) => (await q(sql, args))[0]

const ed = await session(editorTok)
const own = await session(ownerTok)
const view = await session(viewerTok)
let decisionId, assumptionId, expId, taskId

// ---------- Decisions ----------
await step('Decision: create (options, linked assumption)', async () => {
  await go(ed, '/decisions/new')
  await ed.type('input[name=title]', `${STAMP} Adopt a weekly pricing review`)
  await ed.type('textarea[name=context]', 'Pricing questions pile up and get decided in DMs.')
  const titles = await ed.$$('input[name=optionTitle]')
  if (titles[0]) await titles[0].type('Weekly review')
  if (titles[1]) await titles[1].type('Ad hoc')
  await ed.type('textarea[name=choice]', 'Weekly review')
  await ed.type('textarea[name=rationale]', 'Decisions get made in one place, with notes.')
  await ed.evaluate(() => {
    const s = document.querySelector('select[name=assumptionIds]')
    if (s && s.options[0]) s.options[0].selected = true
    const c = document.querySelector('input[name=assumptionIds]')
    if (c) c.click()
  })
  await clickText(ed, 'button[type=submit]', /^Log decision$/)
  await ed.waitForFunction(() => /\/decisions\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 }).catch(async () => { throw new Error(`no redirect: ${await alerts(ed)}`) })
  decisionId = ed.url().split('/').pop()
  const row = await one(`select title, jsonb_array_length(options) n, (select count(*) from decision_assumptions where decision_id = d.id)::int la from decisions d where id = $1`, [decisionId])
  ok(row?.title.includes(STAMP), 'decision not saved')
  return `${row.n} options, ${row.la} assumption linked`
})
await step('Decision: edit', async () => {
  await go(ed, `/decisions/${decisionId}/edit`)
  // Clear like a user would, with a real input event so React sees the change.
  await ed.focus('textarea[name=rationale]')
  await ed.$eval('textarea[name=rationale]', (e) => { e.select() })
  await ed.keyboard.press('Backspace')
  ok((await ed.$eval('textarea[name=rationale]', (e) => e.value)) === '', 'could not clear the field')
  await ed.type('textarea[name=rationale]', 'Edited rationale.')
  await clickText(ed, 'button[type=submit]', /^Save changes$/)
  const r = await waitFor(async () => (await one(`select rationale from decisions where id = $1`, [decisionId])).rationale === 'Edited rationale.')
  ok(r, 'rationale not updated')
})
await step('Decision: comment with @mention notifies that person', async () => {
  await go(ed, `/decisions/${decisionId}`)
  const box = await ed.waitForSelector('textarea[placeholder^="Write a comment"]')
  await box.click()
  await ed.keyboard.type('Looping in @Emi', { delay: 20 })
  await sleep(500)
  await ed.keyboard.press('Enter')
  await ed.keyboard.type(' for sign-off')
  await ed.keyboard.down('Meta')
  await ed.keyboard.press('Enter')
  await ed.keyboard.up('Meta')
  const n = await waitFor(async () => (await one(`select count(*)::int n from notifications where workspace_id = $1 and kind = 'comment.mention' and link like $2`, [wsId, `%${decisionId}%`])).n)
  ok(n, 'no mention notification')
})
await step('Decision: attach a file', async () => {
  await go(ed, `/decisions/${decisionId}`)
  const input = await ed.$('input[type=file][name=file]')
  ok(input, 'no attach input')
  await input.uploadFile('tests/e2e/fixtures/retro.md')
  await sleep(400)
  await clickText(ed, 'button[type=submit]', /^(Attach|Upload|Add file)/i)
  const n = await waitFor(async () => (await one(`select count(*)::int n from attachments where target_id = $1`, [decisionId])).n)
  ok(n, `attachment not stored ${await toasts(ed)}`)
})
await step('Decision: share link works signed out, then revoke', async () => {
  await go(ed, `/decisions/${decisionId}`)
  await clickText(ed, 'button', /^Share$/)
  await sleep(500)
  await clickText(ed, 'button', /Create link/)
  const link = await waitFor(() => ed.evaluate(() => [...document.querySelectorAll('input[readonly]')].map((i) => i.value).find((v) => v.includes('/share/'))))
  ok(link, 'no share link shown')
  const anon = await browser.createBrowserContext()
  const p = await anon.newPage()
  const res = await p.goto(link, { waitUntil: 'networkidle0' })
  const txt = await p.evaluate(() => document.body.innerText)
  ok(res.status() === 200 && txt.includes(STAMP), `share page ${res.status()}`)
  await q(`update share_links set revoked_at = now() where target_id = $1`, [decisionId])
  const res2 = await p.goto(link, { waitUntil: 'networkidle0' })
  await anon.close()
  ok(res2.status() === 404 || res2.status() === 410, `revoked link still ${res2.status()}`)
})
await step('Export: decision Markdown, decisions CSV, full JSON backup', async () => {
  const r = await ed.evaluate(async (id) => {
    const get = async (u) => { const x = await fetch(u); return [x.status, x.headers.get('content-type'), (await x.text()).slice(0, 300)] }
    return [await get(`/api/export?what=decision&id=${id}&format=md`), await get('/api/export?what=decisions&format=csv'), await get('/api/export?what=workspace&format=json')]
  }, decisionId)
  ok(r[0][0] === 200 && r[0][2].includes(STAMP), `md ${r[0][0]} ${r[0][2].slice(0, 80)}`)
  ok(r[1][0] === 200, `csv ${r[1][0]}`)
  return `md ${r[0][0]}, csv ${r[1][0]}, json ${r[2][0]}`
})

// ---------- Assumptions ----------
await step('Assumption: create', async () => {
  await go(ed, '/assumptions/new')
  await ed.type('[name=statement]', `${STAMP} Most teams review pricing monthly`)
  await clickText(ed, 'button[type=submit]', /^Create assumption$/)
  await ed.waitForFunction(() => /\/assumptions\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 }).catch(async () => { throw new Error(`no redirect: ${await alerts(ed)}`) })
  assumptionId = ed.url().split('/').pop()
})
await step('Assumption: revalidate', async () => {
  await go(ed, `/assumptions/${assumptionId}`)
  // The note field of the revalidate form (flag forms on the page have their own "note").
  const note = await ed.evaluateHandle(() => [...document.querySelectorAll('input[name=note]')].find((i) => i.form?.querySelector('input[name=confidence]')))
  await note.asElement().type('Checked with three customers.')
  await clickText(ed, 'button[type=submit]', /^Mark revalidated$/)
  const r = await waitFor(async () => (await one(`select count(*)::int n from audit_events where entity_id = $1 and action = 'assumption.revalidated'`, [assumptionId])).n)
  ok(r, 'not revalidated')
})
await step('Assumption: run the watcher (owner)', async () => {
  await go(own, '/assumptions')
  await clickText(own, 'button', /Run watcher/)
  const done = await waitFor(async () => (await toasts(own)) || null, 30000)
  return done ?? 'started'
})

// ---------- Experiments, retro, library ----------
await step('Experiment: create with predicted vs actual metric', async () => {
  await go(ed, '/experiments/new')
  await ed.type('input[name=title]', `${STAMP} Pricing page copy test`)
  await ed.type('textarea[name=hypothesis]', 'Clearer copy lifts trial starts.')
  const n = await ed.$$('input[name=metricName]')
  if (n[0]) {
    await n[0].type('Trial starts')
    await (await ed.$$('input[name=metricPredicted]'))[0].type('120')
    const ac = await ed.$$('input[name=metricActual]')
    if (ac[0]) await ac[0].type('131')
  }
  await ed.select('select[name=status]', 'completed').catch(() => undefined)
  await clickText(ed, 'button[type=submit]', /^Create$/)
  await ed.waitForFunction(() => /\/experiments\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 }).catch(async () => { throw new Error(`no redirect: ${await alerts(ed)}`) })
  expId = ed.url().split('/').pop()
  return `${(await one(`select count(*)::int n from experiment_metrics where experiment_id = $1`, [expId])).n} metric`
})
await step('Retro: AI draft lands in the review queue (not published)', async () => {
  await go(ed, `/experiments/${expId}`)
  await clickText(ed, 'button', /Draft retro with AI/)
  const l = await waitFor(async () => one(`select id, status from learnings where experiment_id = $1`, [expId]), 120000, 2000)
  ok(l, 'no draft after 120 s')
  ok(l.status === 'draft', `status ${l.status}`)
})
await step('Retro: approve, then findable in library search', async () => {
  const lid = (await one(`select id from learnings where experiment_id = $1`, [expId])).id
  await go(ed, `/library/${lid}`)
  await clickText(ed, 'button', /^Approve/)
  ok(await waitFor(async () => (await one(`select status from learnings where id = $1`, [lid])).status === 'published'), 'not published')
  await go(ed, `/library?q=${encodeURIComponent('pricing page copy')}`)
  ok(await ed.evaluate((id) => !!document.querySelector(`a[href="/library/${id}"]`), lid), 'not in search results')
})

// ---------- Briefs ----------
await step('Context brief: generate -> draft -> approve', async () => {
  await go(ed, '/briefs')
  const before = (await one(`select count(*)::int n from briefs where workspace_id = $1`, [wsId])).n
  await clickText(ed, 'button', /Generate history brief|Regenerate brief/)
  ok(await waitFor(async () => (await one(`select count(*)::int n from briefs where workspace_id = $1`, [wsId])).n > before, 150000, 2000), 'no brief after 150 s')
  const b = await one(`select id, status from briefs where workspace_id = $1 order by created_at desc limit 1`, [wsId])
  ok(b.status === 'draft', `status ${b.status}`)
  await go(ed, `/briefs/${b.id}`)
  await clickText(ed, 'button', /^Approve/)
  ok(await waitFor(async () => (await one(`select status from briefs where id = $1`, [b.id])).status === 'published'), 'not published')
})

// ---------- Tasks ----------
await step('Task: create', async () => {
  await go(ed, '/tasks?new=1')
  await ed.waitForSelector('input[name=title]')
  await ed.type('input[name=title]', `${STAMP} Write pricing FAQ`)
  await clickText(ed, 'button[type=submit]', /^Create task$/)
  taskId = await waitFor(async () => (await one(`select id from tasks where title = $1`, [`${STAMP} Write pricing FAQ`]))?.id)
  ok(taskId, `not created ${await alerts(ed)}`)
})
await step('Task: blockers survive saving the task', async () => {
  const other = (await one(`select id from tasks where workspace_id = $1 and id <> $2 and status not in ('done','cancelled') limit 1`, [wsId, taskId])).id
  await q(`insert into task_links (workspace_id, task_id, blocked_by_id) values ($1, $2, $3) on conflict do nothing`, [wsId, taskId, other])
  await go(ed, `/tasks?open=${taskId}`)
  await ed.waitForSelector('input[name=title]')
  await clickText(ed, 'button[type=submit]', /^Save task$/)
  await sleep(2500)
  const n = (await one(`select count(*)::int n from task_links where task_id = $1`, [taskId])).n
  ok(n === 1, `blockers after save: ${n}`)
})
await step('Task: reschedule from the Home timeline (drag)', async () => {
  await q(`update tasks set start_date = current_date + 1, due_date = current_date + 3 where id = $1`, [taskId])
  await go(ed, '/dashboard')
  const bar = await ed.$(`a.cursor-grab[href="/tasks?open=${taskId}"]`)
  ok(bar, 'task bar not on the timeline')
  await bar.evaluate((n) => n.scrollIntoView({ block: 'center' }))
  const b = await bar.boundingBox()
  await ed.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await ed.mouse.down()
  for (let i = 1; i <= 10; i++) { await ed.mouse.move(b.x + b.width / 2 + i * 9, b.y + b.height / 2); await sleep(25) }
  await ed.mouse.up()
  const moved = await waitFor(async () => { const r = await one(`select start_date > current_date + 1 m from tasks where id = $1`, [taskId]); return r.m })
  ok(moved, 'dates unchanged')
})
await step('Task: delete', async () => {
  await go(ed, `/tasks?open=${taskId}`)
  await ed.waitForSelector('button[aria-label="Delete task"]')
  await ed.click('button[aria-label="Delete task"]')
  await sleep(800)
  const confirm = await ed.evaluateHandle(() => [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find((b) => /^Delete/.test(b.textContent?.trim() ?? '')))
  if (confirm.asElement()) await confirm.asElement().click()
  ok(await waitFor(async () => (await one(`select count(*)::int n from tasks where id = $1`, [taskId])).n === 0), 'task still exists')
})

// ---------- Cycles ----------
await step('Cycle: create, plan tasks, complete with rollover', async () => {
  await go(ed, '/cycles')
  await clickText(ed, 'button', /^New cycle$/)
  await ed.waitForSelector('[role=dialog] input[name=name]')
  await ed.type('[role=dialog] input[name=name]', `${STAMP} Cycle`)
  await ed.$eval('[role=dialog] input[name=startDate]', (e) => (e.value = '2027-05-03'))
  await ed.$eval('[role=dialog] input[name=endDate]', (e) => (e.value = '2027-05-14'))
  await clickText(ed, '[role=dialog] button[type=submit]', /^Create cycle$/)
  const cid = await waitFor(async () => (await one(`select id from cycles where name = $1`, [`${STAMP} Cycle`]))?.id)
  ok(cid, `cycle not created ${await alerts(ed)}`)
  await go(ed, `/cycles?id=${cid}`)
  await clickText(ed, 'button', /Add from backlog/)
  await sleep(600)
  const boxes = await ed.$$('[role=dialog] input[type=checkbox]')
  ok(boxes.length, 'no backlog tasks offered')
  await boxes[0].click()
  await clickText(ed, '[role=dialog] button', /Plan into cycle/)
  const planned = await waitFor(async () => (await one(`select count(*)::int n from tasks where cycle_id = $1`, [cid])).n)
  ok(planned, 'not planned')
  await go(ed, `/cycles?id=${cid}`)
  await clickText(ed, 'button', /^Complete cycle$/)
  await sleep(600)
  await ed.select('[role=dialog] select[name=rollTo]', '').catch(() => undefined)
  await clickText(ed, '[role=dialog] button[type=submit]', /^Complete cycle$/)
  ok(await waitFor(async () => (await one(`select status from cycles where id = $1`, [cid])).status === 'completed'), 'not completed')
  ok((await one(`select count(*)::int n from tasks where cycle_id = $1 and status not in ('done','cancelled')`, [cid])).n === 0, 'unfinished tasks not rolled over')
  await q(`update tasks set cycle_id = null where cycle_id = $1`, [cid])
  await q(`delete from cycles where id = $1`, [cid])
  return `planned ${planned}, rolled back to backlog`
})

// ---------- Meetings ----------
await step('Meeting: paste notes -> end -> AI proposals -> accept one', async () => {
  await go(ed, '/meetings')
  await clickText(ed, 'button', /Paste \/ upload notes/)
  await sleep(300)
  await ed.type('input[name=title]', `${STAMP} Pricing sync`)
  await ed.type('textarea[name=transcript]', 'Emily: We decided to keep the annual plan for enterprise because procurement asked for it.\nJake: I will update the pricing page copy by Friday.')
  await clickText(ed, 'button[type=submit]', /Save & open/)
  await ed.waitForFunction(() => /\/meetings\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 30000 }).catch(async () => { throw new Error(`no redirect: ${await alerts(ed)}`) })
  const mid = ed.url().split('/').pop()
  await clickText(ed, 'button', /End meeting/)
  const ended = await waitFor(async () => { const r = await one(`select status, extracted from meetings where id = $1`, [mid]); return r.status === 'ended' ? r : null }, 120000, 2000)
  ok(ended, `meeting did not end ${await toasts(ed)}`)
  const ex = ended.extracted
  const e = typeof ex === 'string' ? JSON.parse(ex) : ex
  await go(ed, `/meetings/${mid}`)
  const before = (await one(`select (select count(*) from decisions where workspace_id = $1)::int d, (select count(*) from tasks where workspace_id = $1)::int t`, [wsId]))
  const btn = await ed.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => /^(Create|Add|Accept)/.test(b.textContent?.trim() ?? '') && !b.disabled && b.offsetParent))
  if (btn.asElement()) await btn.asElement().click()
  const after = await waitFor(async () => { const r = await one(`select (select count(*) from decisions where workspace_id = $1)::int d, (select count(*) from tasks where workspace_id = $1)::int t`, [wsId]); return r.d + r.t > before.d + before.t ? r : null }, 15000)
  await q(`delete from tasks where meeting_id = $1`, [mid])
  ok((e.decisions?.length ?? 0) + (e.actionItems?.length ?? 0) > 0, 'no proposals extracted')
  ok(after, 'accepting a proposal created nothing')
  return `${e.decisions?.length ?? 0} decisions + ${(e.actionItems ?? []).length} action items proposed (via ${e.provider}); accepted one`
})

// ---------- Ask ----------
await step('Ask: cited answer with confidence', async () => {
  await go(ed, `/ask?q=${encodeURIComponent('Why did we move to usage-based pricing?')}&run=1`)
  const n = await waitFor(() => ed.evaluate(() => document.querySelectorAll('[id^="cite-"]').length), 90000, 1000)
  ok(n, 'no citations within 90 s')
  return `${n} citations`
})
await step('Ask: "not enough evidence" for an unanswerable question', async () => {
  await go(ed, `/ask?q=${encodeURIComponent('Why did we pick a purple office carpet?')}&run=1`)
  ok(await waitFor(() => ed.evaluate(() => /not enough evidence/i.test(document.querySelector('main')?.innerText ?? '')), 90000, 1000), 'no "not enough evidence"')
})

// ---------- Search, roles, settings, inbox, activity ----------
await step('Search (Cmd+K) finds the new decision', async () => {
  await go(ed, '/dashboard')
  await ed.keyboard.down('Meta')
  await ed.keyboard.press('KeyK')
  await ed.keyboard.up('Meta')
  await sleep(500)
  await ed.keyboard.type('weekly pricing review', { delay: 15 })
  ok(await waitFor(() => ed.evaluate((s) => [...document.querySelectorAll('[cmdk-item]')].some((n) => n.textContent?.includes(s)), STAMP), 12000), 'not found')
})
await step('Viewer: write pages 403, no Edit button, can comment', async () => {
  const r = await go(view, '/decisions/new')
  ok(r.status() === 403, `decisions/new returned ${r.status()}`)
  await go(view, `/decisions/${decisionId}`)
  ok(!(await view.evaluate(() => [...document.querySelectorAll('a,button')].some((b) => /^Edit$/.test(b.textContent?.trim() ?? '')))), 'viewer sees Edit')
  ok(await view.$('textarea[placeholder^="Write a comment"]'), 'viewer cannot comment')
})
await step('Settings: invite a teammate (owner)', async () => {
  await go(own, '/settings#members')
  const email = `invitee.${Date.now().toString(36)}@test.example`
  await own.type('input[name=email][placeholder="name@company.com"]', email)
  await clickText(own, 'button[type=submit]', /^Send invite$/)
  ok(await waitFor(async () => (await one(`select count(*)::int n from invitations where email = $1`, [email])).n), `no invitation ${await alerts(own)}`)
  await q(`delete from invitations where email = $1`, [email])
})
await step('Settings: create and delete a product area', async () => {
  await go(own, '/settings#areas')
  const name = `${STAMP} Area`
  const inp = await own.$('input[name=name][placeholder]')
  ok(inp, 'no area form')
  await inp.type(name)
  await inp.press('Enter')
  const id = await waitFor(async () => (await one(`select id from product_areas where name = $1`, [name]))?.id)
  ok(id, 'area not created')
  await q(`delete from product_areas where id = $1`, [id])
})
await step('Profile: upload a photo', async () => {
  await go(ed, '/settings#account')
  const input = await ed.$('input[type=file][accept*="image"]')
  await input.uploadFile('tests/e2e/fixtures/photo.jpg')
  ok(await waitFor(async () => (await one(`select avatar like 'data:image/%' p from users where email = 'jake@analytics.example'`)).p), `photo not saved ${await toasts(ed)}`)
  await q(`update users set avatar = 'style:professional:Jake Morgan-6', avatar_updated_at = now() where email = 'jake@analytics.example'`)
})
await step('Inbox: mention is listed, mark all read', async () => {
  await go(own, '/notifications')
  ok(await own.evaluate(() => /mentioned you/.test(document.querySelector('main')?.innerText ?? '')), 'mention not in inbox')
  await clickText(own, 'button', /Mark all read/)
  await sleep(1500)
  const n = (await one(`select count(*)::int n from notifications n join users u on u.id = n.user_id where u.email = 'emily@analytics.example' and n.workspace_id = $1 and read_at is null`, [wsId])).n
  ok(n === 0, `${n} unread`)
})
await step('Activity: today\'s actions are listed with the actor', async () => {
  await go(own, '/activity?days=7')
  ok(await own.evaluate((s) => (document.querySelector('main')?.innerText ?? '').includes(s), STAMP), 'not listed')
})

// ---------- Cleanup (through the UI) ----------
await step('Decision: delete (and it is logged)', async () => {
  await go(ed, `/decisions/${decisionId}`)
  await clickText(ed, 'button', /^Delete decision$/)
  await sleep(800)
  const confirm = await ed.evaluateHandle(() => [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].find((b) => /^Delete/.test(b.textContent?.trim() ?? '')))
  if (confirm.asElement()) await confirm.asElement().click()
  ok(await waitFor(async () => (await one(`select count(*)::int n from decisions where id = $1`, [decisionId])).n === 0), 'still exists')
  ok((await one(`select count(*)::int n from audit_events where entity_id = $1 and action like '%deleted%'`, [decisionId])).n, 'deletion not logged')
})
await q(`delete from assumptions where id = $1`, [assumptionId]).catch(() => undefined)
if (expId) {
  await q(`delete from learnings where experiment_id = $1`, [expId]).catch(() => undefined)
  await q(`delete from experiments where id = $1`, [expId]).catch(() => undefined)
}

for (const [s, n, d, ms] of results) console.log(`${s}  ${n}${d ? ` - ${d}` : ''} (${(ms / 1000).toFixed(1)}s)`)
console.log(`\n${results.filter((r) => r[0] === 'PASS').length}/${results.length} passed`)
console.log('Page errors:', errs.length ? '\n  ' + [...new Set(errs)].slice(0, 12).join('\n  ') : 'none')
// Remove what this run created, and its sessions.
await q(`delete from comments where body like 'Looping in%'`).catch(() => undefined)
await q(`delete from meetings where title like $1`, [`${STAMP}%`]).catch(() => undefined)
await q(`delete from documents where title like $1`, [`Meeting: ${STAMP}%`]).catch(() => undefined)
await q(`delete from share_links where title like $1`, [`${STAMP}%`]).catch(() => undefined)
await q(`delete from sessions where expires_at < now() + interval '61 minutes' and expires_at > now() + interval '50 minutes'`).catch(() => undefined)
await browser.close()
await db.end()
process.exit(results.every((r) => r[0] === 'PASS') ? 0 : 1)
