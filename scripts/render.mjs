// Renders the profile README: every SVG plate in assets/ (light and dark) and the project table in README.md,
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

// ================================================================== header (live)
await writeSvg('header', 1200, 340, `Faiz Khan, full-stack software engineer from Pakistan who builds products with TypeScript, React and Node.js and has ${merged.length} pull requests merged into open source projects. Open to software engineering roles.`, (c, t, theme) => `<rect width="1200" height="340" fill="${c.bg}"/>
<text x="60" y="66" class="P" font-size="16" fill="${c.soft}">${t('P', 'IFAIZK5')}</text>
<text x="1140" y="66" class="M" font-size="16" fill="${c.soft}" text-anchor="end">${t('M', 'pakistan · open to roles')}</text>
<circle cx="${1140 - 252}" cy="60" r="5" fill="${ACCENT.lime}" stroke="${c.ink}" stroke-width="1.5"/>
<rect x="56" y="140" width="330" height="62" fill="${ACCENT.lime}" opacity="${theme === 'dark' ? 0.85 : 1}" class="a tl" style="animation-name:grow;${d(0.6)}"/>
<text x="52" y="212" class="G a" font-size="150" letter-spacing="-7" fill="${c.ink}" style="animation-name:up;${d(0.1)}">${t('G', 'Faiz Khan')}</text>
<text x="60" y="276" class="S a" font-size="46" fill="${c.soft}" style="animation-name:in;${d(0.4)}">${t('S', 'full-stack engineer. builds products, fixes open source.')}</text>`)

// ================================================================== open source card (live)
const topProjects = mergedInto.slice(0, 5)
await writeSvg('oss', 1200, 300, `Open source, updated ${today}: ${merged.length} pull requests merged into ${mergedInto.length} projects with ${kilo(stars)} stars between them, ${Math.round(mergeRate * 100)}% of decided pull requests merged. Most merged: ${topProjects.map((r) => `${repoName(r)} (${r.merged.length})`).join(', ')}.`, (c, t) => {
  const stat = (x, value, label, i) => `<g class="a" style="animation-name:up;${d(0.1 + i * 0.08)}"><text x="${x}" y="170" class="G" font-size="60" letter-spacing="-2" fill="${c.ink}">${t('G', value)}</text>
<text x="${x}" y="200" class="M" font-size="15" fill="${c.soft}">${t('M', label)}</text></g>`
  return `<rect width="1200" height="300" rx="24" fill="${c.panel}"/>
<text x="60" y="70" class="P" font-size="15" fill="${c.soft}">${t('P', 'OPEN SOURCE')}</text>
<text x="1140" y="70" class="M" font-size="14" fill="${c.soft}" text-anchor="end">${t('M', `live · updated ${today}`)}</text>
${stat(60, String(merged.length), 'pull requests merged', 0)}
${stat(340, String(mergedInto.length), 'projects', 1)}
${stat(580, `${kilo(stars)}★`, 'stars between them', 2)}
${stat(860, `${Math.round(mergeRate * 100)}%`, 'of decided PRs merged', 3)}
<text x="60" y="256" class="M" font-size="15" fill="${c.ink}">${t('M', `most merged: ${topProjects.map((r) => `${repoName(r)} ${r.merged.length}`).join(' · ')}`)}</text>`
})

// ================================================================== README (live)
// The whole README is written here, so the numbers in the text always match the card. Text carries the content;
// images only decorate, because search engines and screen readers cannot read text drawn inside an SVG.
const SITE = 'https://faizkhan.tech'
const LINKEDIN = 'https://www.linkedin.com/in/faizk5'
const EMAIL = 'mailto:faizedu3@gmail.com'
const RESUME = `${SITE}/Faiz-Khan-Resume.pdf`
const cell = (s) => String(s).replaceAll('|', '\\|')
const short = (title) => (title.length > 70 ? title.slice(0, 69) + '…' : title)
const prLink = (p) => `[#${p.number}](${p.url}) ${cell(short(p.title))}`
const repoPrs = (repo) => `https://github.com/${repo}/pulls?q=is%3Apr+author%3A${LOGIN}`
const percent = `${Math.round(mergeRate * 100)}%`
const plate = (name, alt) => `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/${name}-dark.svg">
  <img alt="${esc(alt)}" src="assets/${name}-light.svg" width="100%">
</picture>`

const readme = `<!-- Generated by scripts/render.mjs every two weeks. Edit the script, not this file. -->

${plate('header', 'Faiz Khan, full-stack software engineer: builds products, fixes open source.')}

<h1>Hey, I'm Faiz 👋 a full-stack software engineer</h1>

<p>
  I build web products end to end: React and TypeScript on the front, Node.js, NestJS and PostgreSQL on the back,
  and I like shipping them all the way to production. When I'm not building my own things, I'm fixing bugs in other
  people's: <b>${merged.length} of my pull requests</b> have been merged into <b>${mergedInto.length} open source projects</b> so far.
  I'm based in Pakistan and <b>open to software engineering roles</b>.
</p>

<p>
  <a href="${RESUME}"><b>📄 Résumé</b></a> &nbsp;·&nbsp;
  <a href="${EMAIL}">✉️ Email</a> &nbsp;·&nbsp;
  <a href="${LINKEDIN}">💼 LinkedIn</a> &nbsp;·&nbsp;
  <a href="${SITE}">🌐 faizkhan.tech</a>
</p>

<h2>🛠️ What I work with</h2>

<table>
  <tr><td><b>Languages</b></td><td>TypeScript, JavaScript, Python, Go, Rust, SQL</td></tr>
  <tr><td><b>Frontend</b></td><td>React, Vite, GSAP, responsive HTML and CSS, Figma to code</td></tr>
  <tr><td><b>Backend</b></td><td>Node.js, Express, NestJS, REST APIs, JWT auth, role-based access control, Swagger / OpenAPI</td></tr>
  <tr><td><b>Data</b></td><td>PostgreSQL, Drizzle ORM, MongoDB</td></tr>
  <tr><td><b>Testing and tooling</b></td><td>Vitest, Postman, Git, GitHub Actions, Vercel</td></tr>
</table>

<h2>⭐ Featured work</h2>

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>SafeZone</h3>
      <p>A smart incident reporting platform. I built its backend: secure REST APIs with JWT authentication and role-based access for incidents, users and roles, documented with Swagger.</p>
      <p><sub><b>NestJS · TypeScript · PostgreSQL · Drizzle ORM · JWT · RBAC · Swagger</b></sub></p>
    </td>
    <td width="50%" valign="top">
      <h3><a href="${SITE}">faizkhan.tech</a></h3>
      <p>My portfolio site, with motion design in GSAP and a CI pipeline that checks every change before it ships.</p>
      <p><sub><b>React · TypeScript · GSAP · CI</b></sub></p>
      <p><a href="https://github.com/${LOGIN}/portfolio">Source code</a> · <a href="${SITE}">Live site</a></p>
    </td>
  </tr>
</table>

<p>
  Also built: <a href="https://github.com/${LOGIN}/faiz-khan-mern-10pshine">Noteify</a> (MERN notes app) ·
  <a href="https://btbt.vercel.app">btbt store</a> (MERN storefront) ·
  <a href="https://github.com/${LOGIN}/E-portfolio-generator-dev-">E-Portfolio Generator</a> (React app that exports a portfolio as HTML)
</p>

<h2>🌍 Open source</h2>

<p>
  I pick real bugs in projects I use, reproduce them, fix them with the smallest change that works and add a test that
  proves it. Maintainers have merged <b>${merged.length} pull requests</b> from me into <b>${mergedInto.length} projects</b>
  with <b>${kilo(stars)} GitHub stars</b> between them, and <b>${percent}</b> of my decided pull requests were merged.
</p>

${plate('oss', `Open source: ${merged.length} pull requests merged into ${mergedInto.length} projects with ${kilo(stars)} stars between them. Most merged: ${topProjects.map((r) => `${repoName(r)} (${r.merged.length})`).join(', ')}.`)}

**Latest merged pull requests**

${merged.slice(0, 5).map((p) => `- **${p.repository.nameWithOwner}** ${prLink(p)}`).join('\n')}

<details>
<summary><b>Every project I've contributed to (${projects.length})</b></summary>

| Project | Language | ★ | Merged | In review |
|:--|:--|--:|--:|--:|
${projects.map((r) => `| [${r.nameWithOwner}](${repoPrs(r.nameWithOwner)}) | ${r.primaryLanguage?.name ?? ''} | ${kilo(r.stargazerCount)} | ${r.merged.length || ''} | ${r.open || ''} |`).join('\n')}

[See every pull request on GitHub](https://github.com/search?type=pullrequests&q=${encodeURIComponent(OSS_QUERY)})

</details>

<h2>💼 Experience</h2>

<ul>
  <li><b>ZETSOL Technologies</b>, backend trainee engineer: built 15+ REST API endpoints in NestJS, PostgreSQL and Drizzle ORM</li>
  <li><b>10Pearls</b>, MERN intern: shipped 8+ features with 83% test coverage</li>
  <li><b>Grands Digital</b>, web development intern: built 6+ responsive pages</li>
  <li><b>BS Software Engineering</b>, SZABIST, 2026</li>
</ul>

<h2>🎓 Research and certifications</h2>

<ul>
  <li>Published research on Mixed Reality Compositing on Meta Quest 3</li>
  <li>IT Officer, IEEE SZABIST</li>
  <li>Aspire Leaders Program</li>
  <li>18 certifications, including Stanford Online machine learning and courses from Meta, Google and the Linux Foundation</li>
</ul>

<h2>🤝 Let's work together</h2>

<p>
  Hiring for a software engineering role, frontend, backend or full-stack? I'd love to hear about it.
  The fastest way to reach me is <a href="${EMAIL}"><b>email</b></a> or <a href="${LINKEDIN}"><b>LinkedIn</b></a>,
  and my <a href="${RESUME}">résumé</a> has the details.
</p>

<sub>Open source numbers updated ${today}. A GitHub Action in this repository refreshes them every two weeks (<code>scripts/render.mjs</code>).</sub>
`

fs.writeFileSync(path.join(ROOT, 'README.md'), readme)
console.log(`README.md: ${merged.length} merged, ${inReview.length} in review`)
