import fs from 'node:fs'
import path from 'node:path'
// 带 .ts 后缀: Vite 与 Node 的 ESM 解析器都认, 这样 sites.ts 既能被 VitePress 打包,
// 也能被 `node --experimental-strip-types` 直接跑校验脚本.
import { TAG_AXES } from './tags.ts'
import { listCategoryFolders, listEntryFiles, parseCategoryFolder } from './sidebar.ts'

/* 标签轴与分类名的实现都在别的文件里 (tags.ts 要进浏览器包, sidebar.ts 是服务端逻辑),
   config.mts 与 scripts/ 里的调用方一律直接引那两个文件 - 这里不再转发. */

/**
 * 站点条目的字段定义 (单一数据源).
 * 每个条目是 docs/<序号 - 中文名(English)>/<序号 - 名称>.json 里的一个 JSON 对象;
 * 分类目录名沿用「序号 - 中文名(English)」约定 (见 sidebar.ts 的 parseCategoryFolder).
 *
 * 命名约定: 需要显示的文本一律拆成 `*_cn` / `*_en` 两个字段; 规范语言是中文,
 * `*_cn` 必填, `*_en` 允许留空 (留空即「暂无译文」, 界面回退中文).
 * 前端取值时把这两列组装成 locale.ts 的 LocalePair ({ zh, en }) 再交给 pick().
 *
 * 枚举类字段 (卡片 TAG 的三个轴: language / access / auth) 则只写中文取值, 英文对照放在
 * tags.ts 的显示层翻译表里. 三者都可以留空, 留空或缺失即「这个轴没有信息」, 卡片上不渲染.
 */
interface WebItem {
  name_cn: string
  name_en: string
  url: string
  /**
   * 运行时始终有值. 优先级: 文件里写的 `local/...` 本地图标 > 已抓取到清单里的 >
   * 文件里写的远程地址 > 由 url 推导. 客户端拿到的永远是能直接用的地址.
   */
  faviconUrl: string
  /** 由 url 推导的主机名, 卡片上作副标题用. */
  host: string
  description_cn: string
  description_en: string
  /**
   * 卡片 TAG 的三个轴 (顺序见 tags.ts 的 TAG_AXES).
   *
   * 运行时始终有值: 文件里缺失或留空都在 parseSite 里归一成空串,
   * 空串表示「这个轴没有信息」, 卡片上不渲染这枚 TAG.
   */
  language: string
  access: string
  auth: string
}

/**
 * 一个分类及其条目.
 *
 * id 来自目录名的中文部分 (`1 - 动画(Anime)` -> `动画`), 与界面语言无关, 同时充当首页锚点
 * 与 SiteData 的键; 中英显示名不在这里 - 它们由 themeConfig.sidebar 一路带到界面.
 */
interface Category {
  id: string
  /** 磁盘上的分类目录名, 仅用于报错信息里指明来源. */
  folder: string
  items: WebItem[]
}

/** 页面渲染用的数据形状: { 分类 id: 条目数组 }. */
export type SiteData = Record<string, WebItem[]>

/**
 * 抓取脚本 (scripts/sync-favicons.mjs) 产出的清单:
 * 条目 URL -> 已存进 docs/public/favicons/ 的本地文件.
 */
interface FaviconManifest {
  items: Record<string, { file: string; source: string }>
}

/** 已抓取图标的公开路径前缀. base 不是 '/' 时需要一起改. */
const FAVICON_PUBLIC_DIR = '/favicons/'

/**
 * 数据文件里表示「这个图标由本站自己托管」的写法: `local/<docs/public 下的路径>`.
 *
 * 存在的理由: 有些站点的图标根本抓不到 - 最典型的是 vcb-s.com 挂在 Cloudflare 后面,
 * 非浏览器的请求会被质询成 403 + 一坨 HTML, 抓取脚本只能判它失败. 这种就把图标文件手工放进
 * docs/public/ 自己托管, 数据里写 `local/favicon-vcb.png`.
 *
 * 解析出来是 `/favicon-vcb.png` 这样的站内绝对路径, 不含域名: 浏览器会把它拼到当前实际访问
 * 的源上 (dev 是 localhost:5173, 线上是 skyhome.top), 换域名, 换部署环境都不必改数据.
 */
const LOCAL_ICON_PREFIX = 'local/'

/**
 * 把 `local/xxx` 解析成 docs/public 下的公开路径; 不是本地写法时返回 null.
 *
 * 只做纯字符串处理, 不碰磁盘: 文件是否真的存在, 有没有 `..` 都由 parseSite 统一校验,
 * 免得同一个约束散在两处.
 */
function resolveLocalIcon(value: string): string | null {
  if (!value.startsWith(LOCAL_ICON_PREFIX)) return null
  const rest = value.slice(LOCAL_ICON_PREFIX.length).replace(/^\/+/, '')
  return rest ? '/' + rest : null
}

/** 清单文件名, 与抓取脚本保持一致. */
const FAVICON_MANIFEST = '.manifest.json'

const FAVICON_ENDPOINT = 'https://www.google.com/s2/favicons?domain='

/** 与 scripts/sync-favicons.mjs 的兜底地址保持一致 (32px 足够卡片使用). */
const FAVICON_SUFFIX = '&sz=32'

/**
 * 必填字段及其最小长度.
 *
 * 双语字段分两种校验强度: `name_cn` / `description_cn` 是规范语言, 必须有内容 (min 1);
 * `name_en` / `description_en` 允许空串 (min 0), 表示「暂无译文」. 之所以要求英文字段必须
 * 存在 (而不是可省略), 是为了让每条数据都显式回答「翻译了没有」- 留空是明确的表态,
 * 字段缺失则多半是漏改.
 */
const REQUIRED_FIELDS: readonly { key: string; min: number }[] = [
  { key: 'name_cn', min: 1 },
  { key: 'name_en', min: 0 },
  { key: 'url', min: 1 },
  { key: 'description_cn', min: 1 },
  { key: 'description_en', min: 0 }
]

/** 由 url 推导默认图标地址 (谷歌 favicon 服务). */
export function deriveFaviconUrl(url: string): string {
  return FAVICON_ENDPOINT + new URL(url).hostname + FAVICON_SUFFIX
}

/**
 * 读取抓取脚本产出的本地图标清单.
 * 文件不存在 (还没跑过 sync-favicons) 或格式不对时返回 null, 调用方回退到远程地址.
 */
function readFaviconManifest(docsDir: string): FaviconManifest | null {
  const file = path.join(docsDir, 'public', 'favicons', FAVICON_MANIFEST)
  if (!fs.existsSync(file)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return parsed && typeof parsed.items === 'object' ? (parsed as FaviconManifest) : null
  } catch {
    // 清单坏了不该让整个站点构建失败, 退化成远程图标即可.
    return null
  }
}

/**
 * 决定一条记录最终用哪个图标地址.
 *
 * 优先级: `local/` 本地托管 > 已抓取到清单里的 > 条目里显式写的远程地址 > 由 url 推导.
 * 清单排在显式远程地址之前是有意的: 抓取脚本本来就是先试显式地址, 抓到了才写清单,
 * 所以清单里有文件就说明这个来源真的能加载.
 */
function resolveFavicon(
  item: Record<string, unknown>,
  url: string,
  manifest: FaviconManifest | null
): string {
  const explicit = typeof item.faviconUrl === 'string' ? item.faviconUrl.trim() : ''

  /*
   * `local/xxx` 排在清单前面: 它是作者明确指定的「就用这个文件」. 清单里很可能躺着上一轮
   * 抓下来的东西 - 抓不到的域名 (vcb-s.com 就是) 会被谷歌那张默认地球图占位, 优先级压不过
   * 它的话, 手工放进 docs/public 的图标就永远显示不出来.
   */
  const localIcon = resolveLocalIcon(explicit)
  if (localIcon) return localIcon

  const local = manifest?.items?.[url]?.file
  if (local) return FAVICON_PUBLIC_DIR + local
  if (explicit) return explicit
  return deriveFaviconUrl(url)
}

/*
 * 「什么算分类目录」与「目录里有哪些条目文件」的判断都在 sidebar.ts:
 * config.mts 生成 themeConfig.sidebar 用的是同一份代码, 两处各写一份迟早漂移.
 */

/** 出错信息里的可读标识: docs/1 - Anime/1 - VCB-Studio.json */
function labelOf(file: string, docsDir: string): string {
  return path.relative(path.dirname(docsDir), file).split(path.sep).join('/')
}

/**
 * 校验并归一化单条记录.
 * 出错会带上出错的相对路径与字段名, 避免「Unexpected token」这种无信息量的构建失败.
 */
function parseSite(
  file: string,
  raw: string,
  docsDir: string,
  manifest: FaviconManifest | null = null
): WebItem {
  const label = labelOf(file, docsDir)

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`[sites] ${label} 不是合法 JSON：${(error as Error).message}`)
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`[sites] ${label} 的顶层必须是 JSON 对象`)
  }

  const item = parsed as Record<string, unknown>

  // 双语字段改名后的迁移护栏: 老字段还在时给出可操作的报错, 而不是含糊的「缺少字段」.
  for (const legacy of ['name', 'description'] as const) {
    if (legacy in item) {
      throw new Error(
        `[sites] ${label} 仍在使用旧字段 "${legacy}"，请拆成 "${legacy}_cn" 与 "${legacy}_en"`
      )
    }
  }

  // 已下线的字段: 它们曾经作为「备用标签轴」留在数据文件里, 现在卡片 TAG 只有 3 个轴,
  // 再留着只会让人以为还会上卡片 - 直接报错要求删掉, 别让它们悄悄变成无人读的死数据.
  for (const removed of ['price', 'form', 'contentLang'] as const) {
    if (removed in item) {
      throw new Error(
        `[sites] ${label} 含有已下线的字段 "${removed}"，请删除（卡片 TAG 只有 ${TAG_AXES.map((axis) => axis.key).join(' / ')}）`
      )
    }
  }

  for (const { key, min } of REQUIRED_FIELDS) {
    const value = item[key]
    if (typeof value !== 'string') {
      throw new Error(`[sites] ${label} 缺少必填字段 "${key}"（应为字符串${min > 0 ? '且非空' : '，可以为空串'}）`)
    }
    if (value.length < min) {
      throw new Error(`[sites] ${label} 的 "${key}" 不能为空（规范语言的 *_cn 字段必须填写）`)
    }
  }

  const url = item.url as string
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    throw new Error(`[sites] ${label} 的 "url" 不是合法地址：${url}`)
  }

  /**
   * 卡片 TAG 的三个轴 (清单来自 tags.ts 的 TAG_AXES, 显示顺序与校验永远同源).
   *
   * 三个轴都是可选的: 缺失或留空串都归一成空串, 由 toWebTags 跳过, 卡片上不渲染这枚 TAG.
   * 但只要写了值, 就必须是登记过的中文规范值 - 写错时宁可构建失败, 也不要静默少掉一枚标签.
   */
  const tags: Record<string, string> = {}
  for (const { key, values } of TAG_AXES) {
    const value = item[key]
    if (value === undefined || value === '') {
      tags[key] = ''
      continue
    }
    if (typeof value !== 'string' || !values.includes(value)) {
      throw new Error(
        `[sites] ${label} 的 "${key}" 取值非法：${JSON.stringify(value)}，` +
          `只能是 ${values.join(' | ')}（或留空 / 删除该字段表示不显示这枚标签）`
      )
    }
    tags[key] = value
  }

  /*
   * `local/xxx` 的含义是「图标已经放进 docs/public 了, 由本站自己托管」.
   * 校验放在构建期: 写法非法或文件不在就当场报错, 别等到页面上出现一张破图才发现 -
   * 那时错误信息只会是浏览器控制台里一句拿不到上下文的 404.
   *
   * 「看起来想写本地图标」就一律按本地图标的规则严格校验, 而不是只认 `local/` 这一种拼法:
   * 否则写成 `local\favicon-vcb.png` (Windows 习惯) 会掉到下面的远程地址校验里,
   * 报一句「不是合法地址」, 看不出真正的问题在哪.
   */
  const declared = typeof item.faviconUrl === 'string' ? item.faviconUrl.trim() : ''
  if (/^local[\\/]/i.test(declared)) {
    const rest = declared.replace(/^local[\\/]+/i, '')
    if (
      !declared.startsWith(LOCAL_ICON_PREFIX) ||
      !rest ||
      rest.includes('\\') ||
      rest.split('/').includes('..')
    ) {
      throw new Error(
        `[sites] ${label} 的 "faviconUrl" 本地写法非法：${declared}` +
          `（应为 local/<docs/public 下的相对路径>，例如 local/favicon-vcb.png）`
      )
    }
    if (!fs.existsSync(path.join(docsDir, 'public', rest))) {
      throw new Error(
        `[sites] ${label} 的 "faviconUrl" 指向 /${rest}，但 docs/public/${rest} 不存在`
      )
    }
  }

  // 本地图标是相对本站的路径, 不是绝对 URL, 所以只校验远程地址.
  const faviconUrl = resolveFavicon(item, url, manifest)
  if (faviconUrl.length === 0) {
    throw new Error(`[sites] ${label} 解析不出可用的 "faviconUrl"`)
  }
  if (!faviconUrl.startsWith('/')) {
    try {
      new URL(faviconUrl)
    } catch {
      throw new Error(`[sites] ${label} 的 "faviconUrl" 不是合法地址：${faviconUrl}`)
    }
  }

  // "$schema" 只给 IDE 用, 不进客户端产物.
  // tags 放在 rest 之后: 文件里缺失的标签轴在这里补成空串,
  // 客户端拿到的形状永远齐整 (三个轴都是 string), 不必再判 undefined.
  const { $schema: _ignored, ...rest } = item
  return { ...rest, ...tags, url, host, faviconUrl } as unknown as WebItem
}

/**
 * 读取全部分类与条目, 顺序由目录名/文件名的数字前缀决定.
 *
 * 分类 id 统一走 sidebar.ts 的 parseCategoryFolder - 它就是 config.mts 用来生成
 * themeConfig.sidebar 的同一个函数, 所以这里的 data 键与界面上的锚点 id 必然一致,
 * 不会出现「侧栏点了跳不动」这类两边各解析一次导致的漂移.
 */
function listCategories(docsDir: string, manifest: FaviconManifest | null = null): Category[] {
  return listCategoryFolders(docsDir).map((folder) => ({
    id: parseCategoryFolder(folder).id,
    folder,
    items: listEntryFiles(docsDir, folder).map((file) =>
      parseSite(file, fs.readFileSync(file, 'utf-8'), docsDir, manifest)
    )
  }))
}

/**
 * 转为页面使用的 { 分类 id: 条目数组 }.
 * 用数组而不是 { 序号: 条目 }: 顺序天然由 loader 保证, 客户端不必再排一次,
 * 也不用担心 JSON 序列化把数字键变成字符串键.
 *
 * favicons 传 undefined 表示「自动读取本地清单」, 传 null 表示「忽略清单, 只用远程地址」
 * (抓取脚本自身需要后者, 否则会把自己的产物当成输入).
 */
export function toSiteData(
  docsDir: string,
  options: { favicons?: FaviconManifest | null } = {}
): SiteData {
  const manifest = options.favicons === undefined ? readFaviconManifest(docsDir) : options.favicons

  const data: SiteData = {}
  /** 分类 id -> 来源目录名; 用来发现「两个目录解析出同一个 id」的冲突. */
  const seen = new Map<string, string>()
  for (const category of listCategories(docsDir, manifest)) {
    const previous = seen.get(category.id)
    if (previous !== undefined) {
      // 两个目录解析出同一个中文名时, 后来的会覆盖先前的, 页面会静默少一整个分类.
      // 直接报错, 并在信息里点明冲突的两个目录名.
      throw new Error(
        `[sites] 分类 id 冲突："${category.id}" 同时来自目录 "${previous}" 与 "${category.folder}"；` +
          `请让每个分类目录的中文名唯一（约定格式：1 - 中文名(English)）`
      )
    }
    seen.set(category.id, category.folder)
    data[category.id] = category.items
  }
  return data
}
