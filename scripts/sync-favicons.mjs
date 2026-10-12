/**
 * 构建前把站点图标抓下来, 存进静态资源目录.
 *
 * 为什么在构建期做: 卡片上的图标如果指向各站自己的域名, 访客的网络环境未必能加载,
 * 而且每次打开首页都会向几十个第三方域名发请求 (泄露浏览行为, 拖慢首屏).
 * 抓成本地文件后, 首页只从本站取图.
 *
 * 抓取来源 (每个域名依次尝试):
 *   1. 条目里显式写的 faviconUrl - 站点自己的图标最准
 *   2. 谷歌的 favicon 服务: https://www.google.com/s2/favicons?domain=<host>
 *
 * 例外: 条目写的是 `local/xxx` 时整条跳过 - 那种图标文件已经放在 docs/public/ 里由本站
 * 自己托管了 (见 sites.ts 的 LOCAL_ICON_PREFIX), 既没有可抓的远程来源, 也不该退到谷歌去
 * 把手工放的图换成占位图.
 *
 * 产物:
 *   docs/public/favicons/<hash>.<ext>      图标文件 (<ext> 按魔数嗅探, 不信任响应头)
 *   docs/public/favicons/.manifest.json    条目 URL -> 本地文件 的对照表, 供 sites.ts 读取
 *
 * 已经在清单里且文件仍在的条目会跳过, 所以重复构建几乎不发请求.
 * 任何单个域名抓不到都只是跳过: 解析器会自动退回远程地址, 构建不会失败.
 *
 * 用法: node scripts/sync-favicons.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { toSiteData } from '../.vitepress/theme/sites.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const docsDir = path.join(root, 'docs')
const iconDir = path.join(docsDir, 'public', 'favicons')
const manifestFile = path.join(iconDir, '.manifest.json')

/** 图标都是小文件, 超时给短一点, 别为一个图标拖住整个构建. */
const TIMEOUT_MS = 8_000
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/**
 * 连续失败这么多次就判定某个来源整体不可用, 本轮不再试它.
 * 例如国内网络或墙内 CI 上谷歌 favicon 服务完全不可达 -
 * 没有这个熔断就要为 30 个域名各等一次超时 (数分钟), 构建会「卡住」.
 */
const BREAKER_THRESHOLD = 4

/**
 * 谷歌兜底服务地址, 与 sites.ts 里的 FAVICON_ENDPOINT 必须一致.
 * sz=32: 卡片上图标显示为 26px, 要 64px 是浪费; 32 在高分屏下也够清晰.
 */
const googleFavicon = (host) => `https://www.google.com/s2/favicons?domain=${host}&sz=32`

/**
 * 代理 (可选).
 *
 * 部署在 GitHub Actions 上可以直连谷歌, 不需要代理;
 * 但在国内网络本地跑时谷歌不可达, 就需要挂代理 - 例如 VrayN 的 10808.
 *
 * 用法: --proxy=http://127.0.0.1:10808   或   HTTPS_PROXY=http://127.0.0.1:10808
 *
 * 注意: 必须用 undici 自己的 fetch, 不能用 Node 内置的全局 fetch -
 * 内置 fetch 不认 undici 的 ProxyAgent, 会直接抛 UND_ERR_INVALID_ARG.
 * 所以这里延迟加载 undici: 不挂代理时完全不碰它.
 */
const PROXY = (() => {
  const fromArgv = process.argv.find((arg) => arg.startsWith('--proxy='))
  const raw =
    (fromArgv ? fromArgv.slice('--proxy='.length) : '') ||
    process.env.FAVICON_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    ''
  return raw.trim() || null
})()

let fetchImpl = globalThis.fetch
let proxyDispatcher

if (PROXY) {
  const { ProxyAgent, fetch: undiciFetch } = await import('undici')
  proxyDispatcher = new ProxyAgent(PROXY)
  fetchImpl = undiciFetch
}

const hashOf = (url) => createHash('sha1').update(url).digest('hex').slice(0, 16)

/**
 * 按魔数判断图片格式.
 * 不能信 Content-Type, 也不能只看状态码: 实测 vcb-s.com 的图标地址会返回 403 +
 * 一个 5.7KB 的 HTML 页面, 只看长度会把它当图片存下来. 嗅不出来就当失败.
 */
function sniffImage(buffer) {
  if (buffer.length < 4) return null
  const ascii = buffer.subarray(0, 4).toString('latin1')

  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) return 'ico'
  if (buffer[0] === 0x89 && ascii.slice(1) === 'PNG') return 'png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  if (ascii === 'GIF8') return 'gif'
  if (ascii === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'

  // SVG 是文本, 开头可能有 BOM/声明/注释, 取前一段找 <svg
  if (/<svg[\s>]/i.test(buffer.subarray(0, 512).toString('utf8'))) return 'svg'

  return null
}

/** 每个来源的连续失败计数, 达到阈值即熔断. */
const breaker = new Map()

function recordFailure(source) {
  const next = (breaker.get(source) ?? 0) + 1
  breaker.set(source, next)
  if (next === BREAKER_THRESHOLD) {
    console.warn(`  ⚠ ${source} 连续失败 ${next} 次，本轮不再尝试该来源`)
  }
}

async function fetchIcon(url) {
  const response = await fetchImpl(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(proxyDispatcher ? { dispatcher: proxyDispatcher } : {}),
    headers: { 'user-agent': USER_AGENT, accept: 'image/*,*/*;q=0.8' }
  })

  /*
   * 容忍 404: 谷歌对「自己没缓存到」的域名会回 404 + 一张 726B 的默认地球图.
   * 放宽到「非 5xx 且确实是图片」就能把它当成通用占位图存下来 - 总比卡片上一张破图好,
   * 也比让访客去请求一个同样拿不到的远程地址好.
   * 是不是占位图由调用方按内容哈希判定, 不在这里猜.
   */
  if (!response.ok && response.status >= 500) {
    throw new Error(`HTTP ${response.status}`)
  }

  const buffer = Buffer.from(await response.arrayBuffer())
  const format = sniffImage(buffer)
  if (!format) throw new Error(`不是图片（HTTP ${response.status}，${buffer.length} 字节）`)

  return { buffer, format, placeholder: !response.ok }
}

/* ---------------- 主流程 ---------------- */

fs.mkdirSync(iconDir, { recursive: true })

const previous = fs.existsSync(manifestFile)
  ? JSON.parse(fs.readFileSync(manifestFile, 'utf-8')).items ?? {}
  : {}

// favicons: null - 忽略上一轮清单, 拿到「显式地址或推导地址」作为抓取目标.
// 否则第二次跑会把本地路径当成抓取来源.
const data = toSiteData(docsDir, { favicons: null })
const sites = Object.values(data).flat()

/**
 * 按 host 去重: 同一站点出现在多个分类时只抓一次.
 * 用 `local/xxx` 的条目在这里就被排除 - 它们的 faviconUrl 已被 sites.ts 解析成
 * `/xxx` 这样的站内路径, 抓不了; 不排掉的话会走谷歌兜底, 反而覆盖掉手工图标.
 */
const jobs = new Map()
/** 用本地图标的域名, 仅用于最后打一行日志. */
const localHosts = new Set()
for (const site of sites) {
  if (site.faviconUrl.startsWith('/')) {
    localHosts.add(site.host)
    continue
  }
  if (jobs.has(site.host)) continue
  jobs.set(site.host, {
    host: site.host,
    url: site.url,
    preferred: site.faviconUrl,
    fallback: googleFavicon(site.host)
  })
}

console.log(
  `[favicons] ${sites.length} 个条目，去重后 ${jobs.size} 个域名待抓取` +
    (localHosts.size > 0 ? `，${localHosts.size} 个用 local/ 本地图标已跳过` : '')
)
console.log(`[favicons] 网络：${PROXY ? `经代理 ${PROXY}` : '直连'}`)

const items = {}
let reused = 0
let saved = 0
const failed = []
const placeholders = []

for (const [host, job] of jobs) {
  // 已抓过且文件还在, 跳过.
  const cached = previous[job.url]
  if (cached && fs.existsSync(path.join(iconDir, cached.file))) {
    items[job.url] = cached
    reused += 1
    if (cached.placeholder) placeholders.push(host)
    continue
  }

  // 候选去重: 显式地址可能就等于兜底地址.
  const candidates = [...new Set([job.preferred, job.fallback].filter(Boolean))]
  let done = false

  for (const candidate of candidates) {
    if ((breaker.get(candidate) ?? 0) >= BREAKER_THRESHOLD) continue

    try {
      const { buffer, format, placeholder } = await fetchIcon(candidate)
      /*
       * 文件名只由内容哈希决定.
       * 不能掺域名: 多个域名拿到同一张图 (最典型的是谷歌那张默认地球图) 时,
       * 掺了域名就会各存一份 - 5 个只有占位图的域名会白存 5 个一模一样的文件.
       * 只按内容命名则天然去重, 而且同名必同内容, 不存在互相覆盖的风险.
       */
      const file = `${hashOf(buffer.toString('latin1'))}.${format}`
      const target = path.join(iconDir, file)

      if (fs.existsSync(target)) {
        reused += 1
      } else {
        fs.writeFileSync(target, buffer)
        saved += 1
      }

      items[job.url] = { file, source: candidate, ...(placeholder ? { placeholder: true } : {}) }
      breaker.set(candidate, 0)
      if (placeholder) placeholders.push(host)

      console.log(
        `  ${placeholder ? '▵' : '✓'} ${host} -> ${file} (${format}, ${buffer.length}B${placeholder ? ', 占位图' : ''})`
      )
      done = true
      break
    } catch (error) {
      recordFailure(candidate)
      console.warn(`  · ${host} 候选失败 ${candidate}：${error.message}`)
    }
  }

  if (!done) {
    failed.push(host)
    console.warn(`  ✗ ${host} 没抓到，将回退远程地址`)
  }
}

fs.writeFileSync(
  manifestFile,
  JSON.stringify({ generatedAt: new Date().toISOString(), items }, null, 2) + '\n',
  'utf-8'
)

console.log(`\n[favicons] 完成：新写 ${saved} 个文件，复用 ${reused} 次，失败 ${failed.length}。`)
console.log(`[favicons] 清单：${path.relative(root, manifestFile)}`)

if (placeholders.length > 0) {
  console.warn(
    `[favicons] 以下 ${placeholders.length} 个域名只有通用占位图（站点本身抓不到，谷歌也没收录）：\n` +
      `          ${placeholders.join(', ')}\n` +
      `          想要专属图标就把它们自己的 faviconUrl 填进条目 JSON，再重跑本脚本。`
  )
}

if (failed.length > 0) {
  console.warn(`[favicons] 未抓到的域名（不影响构建，卡片会回退远程图标）：${failed.join(', ')}`)
}
