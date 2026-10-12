import fs from 'node:fs'
import path from 'node:path'

/**
 * 分类目录名的解析与列出 (仅服务端使用).
 *
 * 只被 .vitepress/config.mts 与 .vitepress/theme/sites.ts 引用, 绝不能从 Layout.vue /
 * index.md 等会被打进浏览器包的模块引用 - 否则 node:fs 会被 externalize 到客户端产物里.
 */

/** 不是条目分类的顶层条目. */
const NON_CATEGORY = new Set(['public'])

/** 条目文件的扩展名: 一个分类目录里至少要有一个, 否则这个分类是空的. */
const ENTRY_EXT = '.json'

/** 分类目录名的约定: `序号 - 中文名(English)`, 括号里的英文可省略. */
interface ParsedCategory {
  /** 与语言无关的稳定 id; 同时是锚点 id 与 data 的键. */
  id: string
  /** 磁盘上的完整目录名, 读文件时要用它. */
  folder: string
  /** 界面显示名, 中英各一份. */
  label: { zh: string; en: string }
}

/**
 * 「1 - 动画(Anime)」-> { id: '动画', label: { zh: '动画', en: 'Anime' } }
 *
 * 用「数字 - 」这个前缀定位, 中文名与英文名之间用最后一个括号切分. 三个细节都是有意的:
 *   1. 只认行尾的括号, 且括号内不能为空 - 分类名本来就带括号 (如「动画(旧)」) 时不会被误拆;
 *   2. 全角括号也认: 中文输入法下很容易打出来;
 *   3. 没有括号时英文留空, 不把中文名当成英文 - 回退逻辑 (pick) 会显示中文,
 *      这样「漏写英文」是可见的.
 */
export function parseCategoryFolder(folder: string): ParsedCategory {
  const id = folder.replace(/^\d+\s*-\s*/, '').trim()
  const match = /^(.+?)\s*[（(]\s*([^()（）]+?)\s*[)）]\s*$/.exec(id)

  const name = (match?.[1] ?? id).trim()
  const en = (match?.[2] ?? '').trim()

  if (name.length === 0) {
    throw new Error(
      `[sidebar] 分类目录名 "${folder}" 解析不出名称；` +
        `约定格式为「序号 - 中文名(English)」，例如 "1 - 动画(Anime)"`
    )
  }

  return { id: name, folder, label: { zh: name, en } }
}

/** 取「1 - 动画(Anime)」这种目录名/文件名的数字前缀; 没有前缀时排在最后. */
function orderOf(raw: string): number {
  return Number(/^\s*(\d+)/.exec(raw)?.[1] ?? Number.MAX_SAFE_INTEGER)
}

/**
 * 一个分类目录下的全部条目文件 (绝对路径), 按文件名的数字前缀排序.
 *
 * 放在这里而不是 sites.ts: 「这个目录有没有条目」与「有哪些条目」用的是同一套规则,
 * 两处各写一份迟早漂移, 于是会出现「侧栏有分类, 首页却没有卡片」这种偏差.
 */
export function listEntryFiles(docsDir: string, folder: string): string[] {
  const dir = path.join(docsDir, folder)
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(ENTRY_EXT))
    .map((entry) => path.join(dir, entry.name))
    .sort((a, b) => {
      const nameA = path.basename(a)
      const nameB = path.basename(b)
      return orderOf(nameA) - orderOf(nameB) || nameA.localeCompare(nameB)
    })
}

/**
 * 从 docs 目录读出非空的分类目录名, 按「数字 - 」前缀排序.
 *
 * 空分类目录不算分类, 默认不列出来: 里面没有任何条目文件, 界面上既没有卡片可看, 侧栏和首页
 * 却会各多出一个点进去空无一物的分类. 另外空目录在 git 里本来就留不住 - 纯手工建的目录只
 * 存在于一台机器上, 同一份代码在不同机器上会显示不同的分类数.
 *
 * 需要连同空目录一起列出时传 includeEmpty - check-data.mts 用它提示「这个目录被清空了」,
 * 其余调用方都走默认值.
 */
export function listCategoryFolders(
  docsDir: string,
  options: { includeEmpty?: boolean } = {}
): string[] {
  if (!fs.existsSync(docsDir)) {
    throw new Error(`[sidebar] 找不到文档目录：${docsDir}`)
  }

  return fs
    .readdirSync(docsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !NON_CATEGORY.has(entry.name))
    .map((entry) => entry.name)
    .filter((folder) => options.includeEmpty || listEntryFiles(docsDir, folder).length > 0)
    .sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b))
}
