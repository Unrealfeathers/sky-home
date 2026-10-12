/**
 * 数据层自检: 不经过 VitePress, 直接跑 toSiteData, 确认分类, 条目, 标签, 图标都正常.
 * 用法: node --experimental-strip-types scripts/check-data.mts
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { toSiteData } from '../.vitepress/theme/sites.ts'
import { TAG_AXES, toWebTags } from '../.vitepress/theme/tags.ts'
import { pick } from '../.vitepress/theme/locale.ts'
import { listCategoryFolders, parseCategoryFolder } from '../.vitepress/theme/sidebar.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const docsDir = path.join(root, 'docs')
const data = toSiteData(docsDir)

let items = 0
/** 三个 TAG 轴全空的条目: 留空是允许的 (卡片上就一枚标签都没有), 这里只统计不报错. */
let withoutTags = 0
let localIcons = 0
let missingIconFiles = 0
/** 各标签轴的填写条数: 留空合法, 但普遍没填通常意味着数据还没补全. */
const axisFilled = new Map<string, number>(TAG_AXES.map(({ key }) => [key, 0]))
/** 双语覆盖率: 只统计 *_en 是否填了内容, 不看译文质量. */
let translatedName = 0
let translatedDesc = 0
const untranslated: string[] = []
const remoteIcons: string[] = []

/**
 * 站内图标路径 -> 磁盘上的真实文件, 用来确认「清单里有」≠「文件真的在」.
 *
 * 既能查抓取产物 /favicons/<hash>.<ext>, 也能查手工放进 docs/public 的 local/ 图标
 * (例如 /favicon-vcb.png) - 后者 parseSite 已经保证文件存在, 这里再核一遍是为了在清单与
 * 实际文件不同步时也能叫出声.
 */
function localIconExists(publicPath: string): boolean {
  if (!publicPath.startsWith('/')) return false
  return fs.existsSync(path.join(docsDir, 'public', publicPath.replace(/^\//, '')))
}

/** 界面上真正会出现的分类目录: 没有任何条目的目录已被 listCategoryFolders 过滤掉. */
const visibleFolders = listCategoryFolders(docsDir)

/** 分类 id -> 目录名解析出的双语名; 用来核对「目录名 -> id」与界面是否一致. */
const categoryLabels = new Map(
  visibleFolders.map((folder) => {
    const { id, label } = parseCategoryFolder(folder)
    return [id, { folder, label }]
  })
)

/**
 * 因为没有任何条目而被界面跳过的分类目录.
 * 不是错误 (分类可以先建目录, 条目慢慢补), 但「条目被删空, 忘了删目录」长得一模一样,
 * 而空目录在 git 里根本留不住 - 本机看得见, 别人克隆下来却没有, 所以这里明确说一声.
 */
const emptyFolders = listCategoryFolders(docsDir, { includeEmpty: true }).filter(
  (folder) => !visibleFolders.includes(folder)
)

/** 目录名里漏写英文的分类, 最后单独提示 (分类名现在也走目录名, 见 sidebar.ts). */
const categoriesWithoutEn: string[] = []

for (const [category, list] of Object.entries(data)) {
  if (!Array.isArray(list)) {
    console.error(`✖ ${category} 不是数组！实际是 ${typeof list}`)
    continue
  }
  const info = categoryLabels.get(category)
  if (!info) {
    console.error(`✖ 分类 "${category}" 在 docs 下找不到对应目录（data 键与目录名不同源？）`)
  } else if (!info.label.en) {
    categoriesWithoutEn.push(`${info.folder}（id: ${category}）`)
  }
  console.log(
    `${category}: ${list.length} 条` +
      (info ? `  ← 目录 "${info.folder}"，英文名 "${info.label.en || '未填写'}"` : '')
  )
  for (const item of list) {
    items += 1
    if (!item || typeof item !== 'object') {
      console.error(`  ✖ ${category} 里有非对象条目: ${JSON.stringify(item)}`)
      continue
    }

    const tags = toWebTags(item)
    if (tags.length === 0) withoutTags += 1
    for (const tag of tags) axisFilled.set(tag.key, (axisFilled.get(tag.key) ?? 0) + 1)

    const problems: string[] = []
    if (!item.host) problems.push('缺 host')
    if (!item.faviconUrl) problems.push('缺 faviconUrl')
    if (!item.name_cn) problems.push('缺 name_cn')
    if (!item.description_cn) problems.push('缺 description_cn')

    if (item.name_en?.trim()) translatedName += 1
    if (item.description_en?.trim()) translatedDesc += 1
    if (!item.name_en?.trim() || !item.description_en?.trim()) untranslated.push(item.name_cn)

    // 以 '/' 开头的都是站内图标: 抓取产物 /favicons/<hash>.<ext>, 或 local/ 手工放的.
    if (item.faviconUrl?.startsWith('/')) {
      if (localIconExists(item.faviconUrl)) {
        localIcons += 1
      } else {
        missingIconFiles += 1
        problems.push(`本地图标文件不存在：${item.faviconUrl}`)
      }
    } else if (item.faviconUrl) {
      remoteIcons.push(item.host)
    }

    const suffix = problems.length > 0 ? `  ✖ ${problems.join('；')}` : ''
    console.log(
      `  - ${item.name_cn} | ${item.host} | [${tags.map((t) => pick(t.value)).join(' / ')}]${suffix}`
    )
  }
}

console.log(`\n合计 ${items} 条；三个 TAG 轴全空（卡片上没有标签）${withoutTags} 条。`)
console.log(
  '标签覆盖：' +
    TAG_AXES.map(({ key }) => `${key} ${axisFilled.get(key) ?? 0}/${items}`).join('，') +
    '（留空或缺失即不上标签，属预期）'
)
console.log(`图标：本地 ${localIcons} 条；仍用远程地址 ${remoteIcons.length} 条。`)
console.log(
  `双语：name_en 已填 ${translatedName}/${items} 条，description_en 已填 ${translatedDesc}/${items} 条。`
)

if (missingIconFiles > 0) {
  console.error(`✖ 有 ${missingIconFiles} 条指向的本地图标文件不存在（清单与实际文件不同步）。`)
}

if (untranslated.length > 0) {
  console.log(
    `\nℹ 以下 ${untranslated.length} 条尚未提供英文译文（字段留空，英文界面会回退显示中文）：\n` +
      `   ${untranslated.join('、')}`
  )
}

if (emptyFolders.length > 0) {
  console.log(
    `\nℹ 以下 ${emptyFolders.length} 个分类目录里没有任何条目，侧栏与首页都会跳过它们：\n` +
      `   ${emptyFolders.join('、')}\n` +
      `   （要显示就先往里放一个条目 JSON；不想保留就直接删掉目录。）`
  )
}

if (categoriesWithoutEn.length > 0) {
  console.warn(
    `⚠ 以下分类目录名里没写英文名，英文界面会显示中文（约定格式：1 - 中文名(English)）：\n` +
      `   ${categoriesWithoutEn.join('、')}`
  )
}

if (remoteIcons.length > 0) {
  console.warn(
    `⚠ 以下域名没用本地图标，卡片会向第三方发请求：${remoteIcons.join(', ')}\n` +
      `  跑一次 npm run sync:favicons:proxy 就能补上（未抓到的会自动回退远程，属预期）。`
  )
}
