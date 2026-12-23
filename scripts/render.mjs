// Renders the profile README: every SVG plate in assets/ (light and dark) and README.md,
// all from live GitHub data about pull requests to repositories I do not own. It also writes assets/oss.json, which
// faizkhan.tech reads so the site and this README always show the same numbers. The workflow runs this every two
// weeks, so if a run fails the last SVGs, JSON and README stay up.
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
// One typeface in two weights, one accent. The plates stay quiet so the words and the numbers do the work.
const FONT_FILES = {
  G: 'space-grotesk/files/space-grotesk-latin-700-normal.woff2',
  g: 'space-grotesk/files/space-grotesk-latin-500-normal.woff2',
}
const fontBuf = Object.fromEntries(Object.entries(FONT_FILES).map(([k, f]) => [k, fs.readFileSync(path.join(ROOT, 'node_modules/@fontsource', f))]))

const THEMES = {
  light: { bg: '#FAFAF9', ink: '#111113', soft: '#62626A', line: '#E4E4E1', track: '#EEEEEB', accent: '#2E5BFF', glow: 0.14 },
  dark: { bg: '#101014', ink: '#F2F2F0', soft: '#9A9AA3', line: '#26262D', track: '#1C1C22', accent: '#6C8BFF', glow: 0.3 },
}
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

async function writeSvg(name, w, h, label, draw) {
  for (const [theme, c] of Object.entries(THEMES)) {
    // Records which glyphs each weight draws so every SVG embeds only what it uses.
    const used = { G: '', g: '' }
    const t = (f, s) => ((used[f] += s), esc(s))
    const body = draw(c, t)
    let faces = ''
    for (const [k, text] of Object.entries(used)) {
      if (!text) continue
      const sub = await subsetFont(fontBuf[k], text + ' ', { targetFormat: 'woff2' })
      faces += `@font-face{font-family:${k}f;src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><style>${faces}
.G{font-family:Gf,'Space Grotesk',Arial,sans-serif;font-weight:700}.g{font-family:gf,'Space Grotesk',Arial,sans-serif;font-weight:500}</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="20" fill="${c.bg}" stroke="${c.line}"/>
${body}</svg>`
    fs.writeFileSync(path.join(OUT, `${name}-${theme}.svg`), svg)
    console.log(`${name}-${theme}.svg ${(svg.length / 1024).toFixed(1)} KB`)
  }
}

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
    nodes { ... on PullRequest { number title url state merged mergedAt
      repository { nameWithOwner stargazerCount primaryLanguage { name } } } }
  } }`, true)
  prs.push(...page.search.nodes)
  if (!page.search.pageInfo.hasNextPage) break
  after = page.search.pageInfo.endCursor
}

const today = NOW.toISOString().slice(0, 10)
const kilo = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))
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
const stars = mergedInto.reduce((s, r) => s + r.stargazerCount, 0)
const mergeRate = merged.length / Math.max(1, merged.length + closedUnmerged)

// ================================================================== shared numbers (live)
// faizkhan.tech fetches this file, so its open source counts and latest merges match this README exactly.
// Titles lose their conventional-commit prefix ("fix(plugin): ") so they read as plain sentences on the site.
const plainTitle = (title) => {
  const rest = title.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '')
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}
fs.writeFileSync(
  path.join(OUT, 'oss.json'),
  JSON.stringify(
    {
      updated: today,
      merged: merged.length,
      projects: mergedInto.length,
      latest: merged.slice(0, 6).map((p) => ({ repo: p.repository.nameWithOwner, number: p.number, title: plainTitle(p.title), href: p.url, mergedAt: p.mergedAt.slice(0, 10) })),
    },
    null,
    2,
  ) + '\n',
)

// ================================================================== header
await writeSvg('header', 1200, 320, 'Faiz Khan, full-stack software engineer', (c, t) => `<defs><radialGradient id="glow" cx="0.5" cy="1.1" r="0.75"><stop offset="0" stop-color="${c.accent}" stop-opacity="${c.glow}"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></radialGradient></defs>
<rect x="1" y="1" width="1198" height="318" rx="20" fill="url(#glow)"/>
<text x="600" y="180" class="G" font-size="112" letter-spacing="-4" text-anchor="middle" fill="${c.ink}">${t('G', 'Faiz Khan')}</text>
<text x="600" y="236" class="g" font-size="30" text-anchor="middle" fill="${c.soft}">${t('g', 'Full-stack software engineer')}</text>`)

// ================================================================== open source chart (live)
const topProjects = mergedInto.slice(0, 6)
const percent = `${Math.round(mergeRate * 100)}%`
const chartLabel = `Merged pull requests by project: ${topProjects.map((r) => `${repoName(r)} ${r.merged.length}`).join(', ')}.`
await writeSvg('oss', 1200, 130 + topProjects.length * 48, chartLabel, (c, t) => {
  const most = topProjects[0].merged.length
  const rows = topProjects.map((r, i) => {
    const y = 110 + i * 48
    const width = Math.round((r.merged.length / most) * 700)
    return `<text x="330" y="${y + 17}" class="g" font-size="22" text-anchor="end" fill="${c.ink}">${t('g', repoName(r))}</text>
<rect x="356" y="${y}" width="700" height="22" rx="6" fill="${c.track}"/>
<rect x="356" y="${y}" width="${width}" height="22" rx="6" fill="${c.accent}"/>
<text x="1140" y="${y + 18}" class="G" font-size="22" text-anchor="end" fill="${c.ink}">${t('G', String(r.merged.length))}</text>`
  })
  return `<text x="60" y="66" class="G" font-size="26" fill="${c.ink}">${t('G', 'Most merged pull requests')}</text>
<text x="1140" y="66" class="g" font-size="20" text-anchor="end" fill="${c.soft}">${t('g', `updated ${today}`)}</text>
${rows.join('\n')}`
})

// ================================================================== README (live)
// The whole README is written here, so the numbers in the text always match the chart. Text carries the content;
// images only decorate, because search engines and screen readers cannot read text drawn inside an SVG.
const SITE = 'https://faizkhan.tech'
const LINKEDIN = 'https://www.linkedin.com/in/faizk5'
const EMAIL = 'mailto:faizedu3@gmail.com'
const RESUME = `${SITE}/Faiz-Khan-Resume.pdf`
const cell = (s) => String(s).replaceAll('|', '\\|')
const short = (title) => (title.length > 70 ? title.slice(0, 69) + '…' : title)
const prLink = (p) => `[${p.repository.nameWithOwner}#${p.number}](${p.url}) ${cell(short(plainTitle(p.title).replace(/\s*\(#\d+\)$/, '')))}`
const repoPrs = (repo) => `https://github.com/${repo}/pulls?q=is%3Apr+author%3A${LOGIN}`
const repo = (name) => `https://github.com/${LOGIN}/${name}`
const plate = (name, alt) => `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/${name}-dark.svg">
  <img alt="${esc(alt)}" src="assets/${name}-light.svg" width="100%">
</picture>`

const readme = `<!-- Generated by scripts/render.mjs every two weeks. Edit the script, not this file. -->

${plate('header', 'Faiz Khan, full-stack software engineer')}

<p align="center">
  I build web products end to end and fix bugs in open source.<br>
  Based in Pakistan and <b>open to software engineering roles</b>.
</p>

<p align="center">
  <a href="${SITE}">Portfolio</a> ·
  <a href="${RESUME}">Résumé</a> ·
  <a href="${LINKEDIN}">LinkedIn</a> ·
  <a href="${EMAIL}">Email</a>
</p>

## Projects

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="${repo('GlassTab')}"><img src="https://raw.githubusercontent.com/${LOGIN}/GlassTab/HEAD/brand/png/banner-readme-1600x400.png" alt="GlassTab" width="100%"></a>
      <p><b><a href="${repo('GlassTab')}">GlassTab</a></b><br>Float videos and websites over your game, controlled by hotkeys. A small Windows app.</p>
      <p><sub>Rust · WebView2</sub></p>
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/${LOGIN}/inboxtruth/HEAD/brand/banner-dark.svg"><img src="https://raw.githubusercontent.com/${LOGIN}/inboxtruth/HEAD/brand/banner-light.svg" alt="InboxTruth" width="100%"></picture>
      <p><b><a href="${repo('inboxtruth')}">InboxTruth</a></b><br>Check whether an email address exists without sending an email. Command line and desktop.</p>
      <p><sub>Go</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <p><b><a href="${SITE}">faizkhan.tech</a></b> · <a href="${repo('portfolio')}">source</a><br>My portfolio, with motion design and a CI pipeline that checks every change.</p>
      <p><sub>React · TypeScript · GSAP</sub></p>
    </td>
    <td width="50%" valign="top">
      <p><b>SafeZone</b><br>Incident reporting platform. I built its backend: REST APIs with JWT auth and role-based access.</p>
      <p><sub>NestJS · PostgreSQL · Drizzle ORM</sub></p>
    </td>
  </tr>
</table>

## Open source

**${merged.length}** pull requests merged into **${mergedInto.length}** projects with **${kilo(stars)}** stars between them. **${percent}** of my decided pull requests were merged.

${plate('oss', chartLabel)}

**Recently merged**

${merged.slice(0, 3).map((p) => `- ${prLink(p)}`).join('\n')}

<details>
<summary>All ${projects.length} projects</summary>

| Project | Language | ★ | Merged | In review |
|:--|:--|--:|--:|--:|
${projects.map((r) => `| [${r.nameWithOwner}](${repoPrs(r.nameWithOwner)}) | ${r.primaryLanguage?.name ?? ''} | ${kilo(r.stargazerCount)} | ${r.merged.length || ''} | ${r.open || ''} |`).join('\n')}

[See every pull request on GitHub](https://github.com/search?type=pullrequests&q=${encodeURIComponent(OSS_QUERY)})

</details>

## Stack

**Languages** · TypeScript, JavaScript, Python, Go, Rust, SQL<br>
**Frontend** · React, Vite, GSAP, HTML and CSS, Figma to code<br>
**Backend** · Node.js, Express, NestJS, REST, JWT, role-based access, OpenAPI<br>
**Data and tooling** · PostgreSQL, Drizzle ORM, MongoDB, Vitest, GitHub Actions, Vercel

## Experience

- **ZETSOL Technologies**, backend trainee engineer: built 15+ REST API endpoints in NestJS, PostgreSQL and Drizzle ORM
- **10Pearls**, MERN intern: shipped 8+ features with 83% test coverage
- **Grands Digital**, web development intern: built 6+ responsive pages
- **BS Software Engineering**, SZABIST, 2026

<details>
<summary>Research and certifications</summary>

- Published research on Mixed Reality Compositing on Meta Quest 3
- IT Officer, IEEE SZABIST
- Aspire Leaders Program
- 18 certifications, including Stanford Online machine learning and courses from Meta, Google and the Linux Foundation

</details>

<sub>Open source numbers updated ${today}, refreshed every two weeks by <code>scripts/render.mjs</code>.</sub>
`

fs.writeFileSync(path.join(ROOT, 'README.md'), readme)
console.log(`README.md: ${merged.length} merged, ${inReview.length} in review`)
