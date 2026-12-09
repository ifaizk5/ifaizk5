// Renders the profile README: every SVG plate in assets/ (light and dark) and the project table in README.md,
// all from live GitHub data about pull requests to repositories I do not own. The weekly workflow runs this,
// so if a run fails the last SVGs and README stay up.
//
//   GITHUB_TOKEN=... node scripts/render.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import subsetFont from 'subset-font'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'assets')
const LOGIN = 'ifaizk5'
const NOW = new Date()

// ------------------------------------------------------------------ design system
// Four voices, used deliberately: Grotesk for names, Serif italic for asides, Pixel for labels, Mono for data.
const FONT_FILES = {
  G: 'space-grotesk/files/space-grotesk-latin-700-normal.woff2',
  g: 'space-grotesk/files/space-grotesk-latin-500-normal.woff2',
  S: 'instrument-serif/files/instrument-serif-latin-400-italic.woff2',
  P: 'silkscreen/files/silkscreen-latin-400-normal.woff2',
  M: 'space-mono/files/space-mono-latin-400-normal.woff2',
}
const FAMILY = { G: 'G', g: 'g', S: 'S', P: 'P', M: 'M' }
const fontBuf = Object.fromEntries(Object.entries(FONT_FILES).map(([k, f]) => [k, fs.readFileSync(path.join(ROOT, 'node_modules/@fontsource', f))]))

const ACCENT = { blue: '#2E5BFF', lime: '#C5F04A', pink: '#FF6BA6', amber: '#FFB21A' }
const THEMES = {
  light: { bg: '#F6F5F1', ink: '#141414', soft: '#6B6A66', line: 'rgba(20,20,20,0.13)', panel: '#ECEAE3', blue: ACCENT.blue },
  dark: { bg: '#111216', ink: '#ECEBE7', soft: '#9C9B97', line: 'rgba(236,235,231,0.15)', panel: '#1A1B20', blue: '#5B7CFF' },
}
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// Records which glyphs each font draws so every SVG embeds only what it uses.
function collector() {
  const used = { G: '', g: '', S: '', P: '', M: '' }
  const t = (f, s) => ((used[f] += s), esc(s))
  return { used, t }
}

async function writeSvg(name, w, h, label, draw) {
  for (const [theme, c] of Object.entries(THEMES)) {
    const { used, t } = collector()
    const body = draw(c, t, theme)
    let faces = ''
    for (const [k, text] of Object.entries(used)) {
      if (!text) continue
      const sub = await subsetFont(fontBuf[k], text + ' ', { targetFormat: 'woff2' })
      faces += `@font-face{font-family:${FAMILY[k]};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><style>${faces}
.G{font-family:G,'Space Grotesk',Arial,sans-serif;font-weight:700}.g{font-family:g,'Space Grotesk',Arial,sans-serif;font-weight:500}
.S{font-family:S,'Instrument Serif',Georgia,serif;font-style:italic}.P{font-family:P,'Silkscreen',monospace}.M{font-family:M,'Space Mono',monospace}
.a{animation:.9s cubic-bezier(.22,1,.36,1) both}.tb{transform-box:fill-box;transform-origin:center}.tl{transform-box:fill-box;transform-origin:left center}
@keyframes up{from{opacity:0;transform:translateY(24px)}}@keyframes in{from{opacity:0}}@keyframes pop{from{opacity:0;transform:scale(.2)}}
@keyframes grow{from{transform:scaleX(0)}}@keyframes draw{from{stroke-dashoffset:1}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>
${body}</svg>`
    fs.writeFileSync(path.join(OUT, `${name}-${theme}.svg`), svg.replace(/\n\s*\n/g, '\n'))
    console.log(`${name}-${theme}.svg ${(svg.length / 1024).toFixed(1)} KB`)
  }
}
const d = (s) => `animation-delay:${s}s`

// ------------------------------------------------------------------ GitHub API
async function gh(pathOrQuery, graphql) {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('GITHUB_TOKEN is required')
  const res = graphql
    ? await fetch('https://api.github.com/graphql', { method: 'POST', headers: { Authorization: `bearer ${token}` }, body: JSON.stringify({ query: pathOrQuery }) })
    : await fetch(`https://api.github.com${pathOrQuery}`, { headers: { Authorization: `bearer ${token}`, Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${pathOrQuery.slice(0, 60)}`)
  const json = await res.json()
  if (json.errors) throw new Error(JSON.stringify(json.errors))
  return graphql ? json.data : json
}

// ------------------------------------------------------------------ live data: every pull request to a repo I don't own
// GitHub search returns up to 1000 results, far more than needed here.
const OSS_QUERY = `is:pr author:${LOGIN} -user:${LOGIN}`
const prs = []
for (let after = null; ; ) {
  const page = await gh(`{ search(query: "${OSS_QUERY}", type: ISSUE, first: 100${after ? `, after: "${after}"` : ''}) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { number title url state merged createdAt mergedAt additions deletions
      repository { nameWithOwner stargazerCount primaryLanguage { name color } } } }
  } }`, true)
  prs.push(...page.search.nodes)
  if (!page.search.pageInfo.hasNextPage) break
  after = page.search.pageInfo.endCursor
}
const { search: filedIssues } = await gh(`{ search(query: "is:issue author:${LOGIN} -user:${LOGIN}", type: ISSUE, first: 1) { issueCount } }`, true)

const DAY = 864e5
const today = NOW.toISOString().slice(0, 10)
const kilo = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : 0)
const shortDate = (date) => date.toLocaleString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toLowerCase()
const duration = (hours) => (hours < 48 ? `${Math.max(1, Math.round(hours))}h` : `${Math.round(hours / 24)}d`)
const repoName = (r) => r.nameWithOwner.split('/')[1]

const merged = prs.filter((p) => p.merged).sort((a, b) => new Date(b.mergedAt) - new Date(a.mergedAt))
const inReview = prs.filter((p) => p.state === 'OPEN')
const closedUnmerged = prs.length - merged.length - inReview.length
const projects = Object.values(
  prs.reduce((acc, p) => {
    const r = (acc[p.repository.nameWithOwner] ??= { ...p.repository, merged: [], open: 0 })
    if (p.merged) r.merged.push(p)
    if (p.state === 'OPEN') r.open++
    return acc
  }, {}),
)
  .filter((r) => r.merged.length || r.open)
  .sort((a, b) => b.merged.length - a.merged.length || b.open - a.open || b.stargazerCount - a.stargazerCount)
const mergedInto = projects.filter((r) => r.merged.length)
const waitingAt = projects.filter((r) => !r.merged.length)
const stars = mergedInto.reduce((s, r) => s + r.stargazerCount, 0)
const added = merged.reduce((s, p) => s + p.additions, 0)
const deleted = merged.reduce((s, p) => s + p.deletions, 0)
const mergeRate = merged.length / Math.max(1, merged.length + closedUnmerged)
const timeToMerge = median(merged.map((p) => (new Date(p.mergedAt) - new Date(p.createdAt)) / 36e5))
const typicalSize = median(merged.map((p) => p.additions + p.deletions))
const firstMerge = merged.at(-1) ? new Date(merged.at(-1).mergedAt) : NOW
const languages = Object.values(
  merged.reduce((acc, p) => {
    const l = p.repository.primaryLanguage ?? { name: 'Other', color: null }
    ;(acc[l.name] ??= { ...l, count: 0 }).count++
    return acc
  }, {}),
).sort((a, b) => b.count - a.count)
const summary = [
  `${inReview.length} in review`,
  `${Math.round(mergeRate * 100)}% of decided PRs merged`,
  filedIssues.issueCount ? `${plural(filedIssues.issueCount, 'issue')} filed` : '',
].filter(Boolean)

// ================================================================== 00 · header (live)
await writeSvg('header', 1200, 380, `Faiz Khan, software engineer and open source contributor: ${merged.length} pull requests merged into ${mergedInto.length} projects with ${kilo(stars)} stars between them. Pakistan, open to software engineering roles.`, (c, t, theme) => `<rect width="1200" height="380" fill="${c.bg}"/>
<text x="60" y="66" class="P" font-size="16" fill="${c.soft}">${t('P', 'IFAIZK5 · OPEN SOURCE')}</text>
<text x="1140" y="66" class="M" font-size="16" fill="${c.soft}" text-anchor="end">${t('M', 'pakistan · open to roles')}</text>
<circle cx="${1140 - 252}" cy="60" r="5" fill="${ACCENT.lime}" stroke="${c.ink}" stroke-width="1.5"/>
<rect x="56" y="140" width="330" height="62" fill="${ACCENT.lime}" opacity="${theme === 'dark' ? 0.85 : 1}" class="a tl" style="animation-name:grow;${d(0.6)}"/>
<text x="52" y="212" class="G a" font-size="150" letter-spacing="-7" fill="${c.ink}" style="animation-name:up;${d(0.1)}">${t('G', 'Faiz Khan')}</text>
<text x="60" y="276" class="S a" font-size="46" fill="${c.soft}" style="animation-name:in;${d(0.4)}">${t('S', "fixing bugs in other people's code, one PR at a time")}</text>
<line x1="60" y1="314" x2="1140" y2="314" stroke="${c.line}" stroke-width="1.5"/>
<text x="60" y="348" class="M a" font-size="17" fill="${c.ink}" style="animation-name:in;${d(0.8)}">${t('M', `${merged.length} merged · ${mergedInto.length} projects · ${kilo(stars)}★ · since ${shortDate(firstMerge)} ${firstMerge.getUTCFullYear()}`)}</text>
<text x="1140" y="348" class="M" font-size="15" fill="${c.soft}" text-anchor="end">${t('M', `updated ${today}`)}</text>`)

// ================================================================== 01 · the numbers (live)
// Running total of merges, one point per day, from the day before the first merge (or two weeks back) to today.
const firstDay = Math.min(NOW - 14 * DAY, +new Date(firstMerge.toISOString().slice(0, 10)) - DAY)
const span = Math.ceil((NOW - firstDay) / DAY)
const runningTotal = Array.from({ length: span + 1 }, (_, i) => merged.filter((p) => new Date(p.mergedAt) < firstDay + (i + 1) * DAY).length)
const topProjects = mergedInto.slice(0, 6)
await writeSvg('oss', 1200, 700, `The numbers, updated ${today}: ${merged.length} pull requests merged into ${mergedInto.length} projects with ${kilo(stars)} stars between them, ${inReview.length} more in review, +${added} and -${deleted} lines. Most merged: ${topProjects.map((r) => `${r.nameWithOwner} (${r.merged.length})`).join(', ')}.`, (c, t) => {
  const stat = (x, value, label, i) => `<g class="a" style="animation-name:up;${d(0.2 + i * 0.1)}"><text x="${x}" y="250" class="G" font-size="64" letter-spacing="-2" fill="${c.ink}">${t('G', value)}</text>
<text x="${x}" y="282" class="M" font-size="15" fill="${c.soft}">${t('M', label)}</text></g>`
  const maxRepo = Math.max(1, ...topProjects.map((r) => r.merged.length))
  const cx = (i) => 60 + (i / span) * 460
  const cy = (v) => 610 - (v / Math.max(1, merged.length)) * 180
  const line = runningTotal.map((v, i) => `${i ? 'L' : 'M'}${cx(i).toFixed(1)} ${cy(v).toFixed(1)}`).join(' ')
  return `<rect width="1200" height="700" rx="28" fill="${c.panel}"/>
<text x="60" y="74" class="P" font-size="16" fill="${c.soft}">${t('P', 'PLATE 01 · THE NUMBERS')}</text>
<text x="1140" y="74" class="M" font-size="15" fill="${c.soft}" text-anchor="end">${t('M', `live · updated ${today}`)}</text>
<text x="60" y="150" class="S a" font-size="62" fill="${c.ink}" style="animation-name:up">${t('S', 'merged upstream')}</text>
<rect x="56" y="196" width="${String(merged.length).length * 40 + 16}" height="64" fill="${ACCENT.lime}" class="a tl" style="animation-name:grow;${d(0.15)}"/>
${stat(64, String(merged.length), 'pull requests merged', 0)}
${stat(340, String(mergedInto.length), 'projects', 1)}
${stat(560, `${kilo(stars)}★`, 'stars between them', 2)}
${stat(840, `+${kilo(added)}`, `lines added, -${kilo(deleted)} removed`, 3)}
<text x="64" y="330" class="M" font-size="15" fill="${c.ink}">${t('M', [...summary, `mostly ${languages.slice(0, 3).map((l) => l.name).join(', ')}`].join(' · '))}</text>
<line x1="60" y1="360" x2="1140" y2="360" stroke="${c.line}" stroke-width="1.5"/>
<text x="60" y="404" class="P" font-size="14" fill="${c.soft}">${t('P', 'MERGED SO FAR')}</text>
<path d="${line} L${cx(span)} 610 L60 610 Z" fill="${c.blue}" opacity=".16"/>
<path d="${line}" fill="none" stroke="${c.blue}" stroke-width="3" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" class="a" style="animation-name:draw;animation-duration:1.6s;${d(0.3)}"/>
<circle cx="${cx(span)}" cy="${cy(merged.length)}" r="6" fill="${c.blue}"/>
<line x1="60" y1="610" x2="520" y2="610" stroke="${c.line}" stroke-width="1.5"/>
<text x="60" y="636" class="M" font-size="12" fill="${c.soft}">${t('M', shortDate(new Date(firstDay)))}</text>
<text x="520" y="636" class="M" font-size="12" fill="${c.soft}" text-anchor="end">${t('M', 'today')}</text>
<text x="600" y="404" class="P" font-size="14" fill="${c.soft}">${t('P', 'MOST MERGED')}</text>
${topProjects.map((r, i) => {
  const y = 446 + i * 34
  return `<g class="a" style="animation-name:in;${d(0.4 + i * 0.08)}"><text x="600" y="${y}" class="g" font-size="17" fill="${c.ink}">${t('g', repoName(r))}</text>
<rect x="790" y="${y - 13}" width="${((r.merged.length / maxRepo) * 230).toFixed(1)}" height="14" fill="${ACCENT.pink}" class="a tl" style="animation-name:grow;${d(0.5 + i * 0.08)}"/>
<text x="${(800 + (r.merged.length / maxRepo) * 230).toFixed(1)}" y="${y}" class="M" font-size="14" fill="${c.ink}">${t('M', String(r.merged.length))}</text>
<text x="1140" y="${y}" class="M" font-size="14" fill="${c.soft}" text-anchor="end">${t('M', `${kilo(r.stargazerCount)}★`)}</text></g>`
}).join('\n')}
<text x="60" y="676" class="M" font-size="13" fill="${c.soft}">${t('M', 'pull requests to repositories I do not own · recalculated weekly from the GitHub API')}</text>`
})

// ================================================================== 02 · every project (live)
const COLS = 3, CW = 340, CH = 124, GAP = 30
const rows = Math.ceil(mergedInto.length / COLS)
const waitingNames = waitingAt.map(repoName)
const waitingLines = waitingNames.length ? [waitingNames.slice(0, 6), waitingNames.slice(6)].filter((l) => l.length) : []
const wallH = 170 + rows * (CH + 24) + waitingLines.length * 26 + 50
await writeSvg('wall', 1200, wallH, `Every project with a merged pull request: ${mergedInto.map((r) => `${r.nameWithOwner}, ${r.merged.length} merged, ${kilo(r.stargazerCount)} stars`).join('; ')}.${waitingNames.length ? ` In review at ${waitingNames.join(', ')}.` : ''}`, (c, t) => `<rect width="1200" height="${wallH}" fill="${c.bg}"/>
<text x="60" y="74" class="P" font-size="16" fill="${c.soft}">${t('P', 'PLATE 02 · WHERE THEY LANDED')}</text>
<text x="60" y="140" class="S a" font-size="58" fill="${c.ink}" style="animation-name:up">${t('S', 'every project, by merges')}</text>
${mergedInto.map((r, i) => {
  const x = 60 + (i % COLS) * (CW + GAP), y = 170 + Math.floor(i / COLS) * (CH + 24)
  const name = repoName(r).length > 17 ? repoName(r).slice(0, 16) + '…' : repoName(r)
  return `<g class="a" style="animation-name:up;${d(0.15 + i * 0.05)}"><rect x="${x}" y="${y}" width="${CW}" height="${CH}" rx="18" fill="${c.panel}" stroke="${c.line}" stroke-width="1.5"/>
<circle cx="${x + 30}" cy="${y + 34}" r="7" fill="${r.primaryLanguage?.color ?? c.soft}"/>
<text x="${x + 46}" y="${y + 39}" class="M" font-size="13" fill="${c.soft}">${t('M', `${r.nameWithOwner.split('/')[0]} · ${r.primaryLanguage?.name ?? 'code'}`)}</text>
<text x="${x + 24}" y="${y + 80}" class="g" font-size="25" fill="${c.ink}">${t('g', name)}</text>
<text x="${x + 24}" y="${y + 106}" class="M" font-size="14" fill="${c.soft}">${t('M', `${kilo(r.stargazerCount)}★${r.open ? ` · ${r.open} in review` : ''}`)}</text>
<text x="${x + CW - 24}" y="${y + 104}" class="G" font-size="56" letter-spacing="-2" fill="${r.merged.length > 1 ? c.blue : c.ink}" text-anchor="end">${t('G', String(r.merged.length))}</text></g>`
}).join('\n')}
${waitingLines.map((names, i) => `<text x="60" y="${170 + rows * (CH + 24) + 22 + i * 26}" class="M" font-size="15" fill="${c.soft}">${t('M', `${i ? '' : 'in review at '}${names.join(' · ')}`)}</text>`).join('\n')}`)

// ================================================================== 03 · how they land (live)
const shownLangs = languages.slice(0, 6)
const maxLang = Math.max(1, ...shownLangs.map((l) => l.count))
await writeSvg('landing', 1200, 480, `How the pull requests land: median time to merge ${duration(timeToMerge)}, ${Math.round(mergeRate * 100)}% of decided pull requests merged, a typical merged change is ${typicalSize} lines, ${inReview.length} in review now. Merged by language: ${shownLangs.map((l) => `${l.name} ${l.count}`).join(', ')}.`, (c, t) => {
  const stat = (x, y, value, label, i) => `<g class="a" style="animation-name:up;${d(0.2 + i * 0.1)}"><text x="${x}" y="${y}" class="G" font-size="58" letter-spacing="-2" fill="${c.ink}">${t('G', value)}</text>
<text x="${x}" y="${y + 30}" class="M" font-size="15" fill="${c.soft}">${t('M', label)}</text></g>`
  return `<rect width="1200" height="480" rx="28" fill="${c.panel}"/>
<text x="60" y="74" class="P" font-size="16" fill="${c.soft}">${t('P', 'PLATE 03 · HOW THEY LAND')}</text>
<text x="60" y="140" class="S a" font-size="58" fill="${c.ink}" style="animation-name:up">${t('S', 'small, tested, reviewed')}</text>
${stat(64, 250, duration(timeToMerge), 'median time to merge', 0)}
${stat(330, 250, `${Math.round(mergeRate * 100)}%`, 'of decided PRs merged', 1)}
${stat(64, 380, String(typicalSize), 'lines in a typical change', 2)}
${stat(330, 380, String(inReview.length), 'in review right now', 3)}
<line x1="600" y1="180" x2="600" y2="420" stroke="${c.line}" stroke-width="1.5"/>
<text x="640" y="196" class="P" font-size="14" fill="${c.soft}">${t('P', 'MERGED BY LANGUAGE')}</text>
${shownLangs.map((l, i) => {
  const y = 240 + i * 36
  const w = (l.count / maxLang) * 260
  return `<g class="a" style="animation-name:in;${d(0.3 + i * 0.08)}"><circle cx="648" cy="${y - 6}" r="6" fill="${l.color ?? c.soft}"/>
<text x="664" y="${y}" class="g" font-size="17" fill="${c.ink}">${t('g', l.name)}</text>
<rect x="820" y="${y - 13}" width="${w.toFixed(1)}" height="14" fill="${c.blue}" class="a tl" style="animation-name:grow;${d(0.4 + i * 0.08)}"/>
<text x="${(830 + w).toFixed(1)}" y="${y}" class="M" font-size="14" fill="${c.ink}">${t('M', String(l.count))}</text></g>`
}).join('\n')}`
})

// ================================================================== README (live)
// The whole README is written here. Every image has the same facts as text next to it, because search engines
// and screen readers cannot read the text drawn inside an SVG.
const SITE = 'https://faizkhan.tech'
const cell = (s) => String(s).replaceAll('|', '\\|')
const short = (title) => (title.length > 70 ? title.slice(0, 69) + '…' : title)
const prLink = (p) => `[#${p.number}](${p.url}) ${cell(short(p.title))}`
const repoPrs = (repo) => `https://github.com/${repo}/pulls?q=is%3Apr+author%3A${LOGIN}`
const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join(''))
const percent = `${Math.round(mergeRate * 100)}%`
const plate = (name, alt) => `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/${name}-dark.svg">
  <img alt="${esc(alt)}" src="assets/${name}-light.svg" width="100%">
</picture>`

const readme = `<!-- Generated by scripts/render.mjs every week. Edit the script, not this file. -->

<a href="${SITE}">
${plate('header', `Faiz Khan, software engineer and open source contributor from Pakistan: ${merged.length} pull requests merged into ${mergedInto.length} open source projects with ${kilo(stars)} GitHub stars between them.`)}
</a>

<h1 align="center">Faiz Khan · Software Engineer and Open Source Contributor</h1>

<p align="center">
  <b>Faiz Khan</b> is a software engineer from Pakistan who fixes bugs in open source projects written in ${list(languages.slice(0, 4).map((l) => l.name))}.
  So far <b>${merged.length} pull requests</b> have been merged into <b>${mergedInto.length} projects</b>, including ${list(mergedInto.slice(0, 4).map(repoName))}, with ${inReview.length} more in review.
</p>

<p align="center">
  <a href="${SITE}">faizkhan.tech</a> &nbsp;·&nbsp;
  <a href="https://www.linkedin.com/in/faizk5">LinkedIn</a> &nbsp;·&nbsp;
  <a href="mailto:faizedu3@gmail.com">Email</a> &nbsp;·&nbsp;
  <a href="${SITE}/Faiz-Khan-Resume.pdf">Résumé</a>
</p>

<h2>Open source contributions in numbers</h2>

${plate('oss', `Open source contributions in numbers: ${merged.length} pull requests merged, ${mergedInto.length} projects, ${kilo(stars)} stars between them, ${added} lines added and ${deleted} removed. Most merged: ${topProjects.map((r) => `${repoName(r)} (${r.merged.length})`).join(', ')}.`)}

<p>
  <b>${merged.length}</b> pull requests merged &nbsp;·&nbsp;
  <b>${mergedInto.length}</b> projects &nbsp;·&nbsp;
  <b>${kilo(stars)}</b> stars between them &nbsp;·&nbsp;
  <b>+${added} / -${deleted}</b> lines &nbsp;·&nbsp;
  <b>${inReview.length}</b> in review &nbsp;·&nbsp;
  <b>${percent}</b> of decided pull requests merged.
  Most merges: ${topProjects.map((r) => `<a href="${repoPrs(r.nameWithOwner)}">${repoName(r)}</a> (${r.merged.length})`).join(', ')}.
</p>

<h2>Open source projects I have contributed to</h2>

${plate('wall', `Open source projects with a merged pull request from Faiz Khan: ${mergedInto.map((r) => `${r.nameWithOwner} (${r.merged.length} merged, ${kilo(r.stargazerCount)} stars)`).join(', ')}.`)}

**${merged.length} pull requests merged into ${mergedInto.length} projects** with ${kilo(stars)}★ between them, and ${inReview.length} more in review. [See every pull request on GitHub](https://github.com/search?type=pullrequests&q=${encodeURIComponent(OSS_QUERY)}).

| Project | Language | ★ | Merged | In review | Latest merged pull request |
|:--|:--|--:|--:|--:|:--|
${projects.map((r) => `| [${r.nameWithOwner}](${repoPrs(r.nameWithOwner)}) | ${r.primaryLanguage?.name ?? ''} | ${kilo(r.stargazerCount)} | ${r.merged.length || ''} | ${r.open || ''} | ${r.merged[0] ? prLink(r.merged[0]) : ''} |`).join('\n')}

<details>
<summary><b>Latest ${Math.min(15, merged.length)} merged pull requests</b></summary>

${merged.slice(0, 15).map((p) => `- \`${p.mergedAt.slice(0, 10)}\` **${p.repository.nameWithOwner}** ${prLink(p)}`).join('\n')}

</details>

<h2>How my pull requests land</h2>

${plate('landing', `How the pull requests land: median time to merge ${duration(timeToMerge)}, ${percent} of decided pull requests merged, ${typicalSize} lines in a typical change, ${inReview.length} in review. Merged by language: ${languages.map((l) => `${l.name} ${l.count}`).join(', ')}.`)}

<p>
  Median time from opening a pull request to its merge: <b>${duration(timeToMerge)}</b>.
  <b>${percent}</b> of decided pull requests were merged, and a typical change is <b>${typicalSize} lines</b>.
  Merged pull requests by language: ${languages.map((l) => `${l.name} (${l.count})`).join(', ')}.
</p>

<h2>How I work</h2>

<p>
  I pick open issues in projects I use or find interesting, reproduce the bug first, fix it with the smallest change that works,
  add a test that fails without the fix, and follow each project's own rules for style, commits and review.
  Then I stay on the pull request until it is merged.
</p>

<a href="https://github.com/erkamyaman/rust-anything/commits?author=${LOGIN}">
  <img src="https://raw.githubusercontent.com/erkamyaman/rust-anything/contributors/${LOGIN}/badge.svg" alt="Rust Anything contributor badge for Faiz Khan" width="260">
</a>

<h2>About Faiz Khan</h2>

<p>
  Software engineer from Pakistan (BS Software Engineering, SZABIST 2026) working across backend development, frontend interfaces,
  machine learning and cloud deployment, with TypeScript, Node.js, NestJS, React, the MERN stack, PostgreSQL, Rust, Go and Python.
</p>

<ul>
  <li><b>ZETSOL Technologies</b>, backend trainee engineer: 15+ REST API endpoints in NestJS, PostgreSQL and Drizzle ORM</li>
  <li><b>10Pearls</b>, MERN intern: 8+ features shipped with 83% test coverage</li>
  <li><b>Grands Digital</b>, web development intern: 6+ responsive pages</li>
  <li>Published research on Mixed Reality Compositing on Meta Quest 3 · IT Officer, IEEE SZABIST · Aspire Leaders Program · 18 certifications</li>
</ul>

<p>
  Own projects: SafeZone (NestJS incident reporting backend with JWT auth and RBAC) ·
  <a href="https://github.com/${LOGIN}/faiz-khan-mern-10pshine">Noteify</a> ·
  <a href="https://btbt.vercel.app">btbt store</a> ·
  <a href="https://github.com/${LOGIN}/portfolio">faizkhan.tech</a> ·
  <a href="https://github.com/${LOGIN}/E-portfolio-generator-dev-">E-Portfolio Generator</a>
</p>

<h2>Contact</h2>

<p>
  <b>Open to software engineering roles</b> in backend, frontend and cloud. Say hello at <a href="${SITE}">faizkhan.tech</a>,
  on <a href="https://www.linkedin.com/in/faizk5">LinkedIn</a> or by <a href="mailto:faizedu3@gmail.com">email</a>.
</p>

<sub>Updated ${today}. The images, numbers and tables are rebuilt every Monday by a GitHub Action in this repository (<code>scripts/render.mjs</code>) from the GitHub API. If a run fails, the last version stays up.</sub>
`

fs.writeFileSync(path.join(ROOT, 'README.md'), readme)
console.log(`README.md: ${merged.length} merged, ${inReview.length} in review`)
