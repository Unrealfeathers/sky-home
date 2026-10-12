import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { toSiteData, type SiteData } from './sites'
import type { LoaderModule } from 'vitepress'

/**
 * docs 目录的绝对路径. 本文件位于 .vitepress/theme/ 下.
 *
 * 关于 import.meta.url: VitePress 用 Vite 的 loadConfigFromFile 以 ESM 方式求值 loader 文件,
 * 因此这里没有 __dirname.
 *
 * 关于 import type: loader 文件会被 Vite 的 externalize-deps 处理, 若在此处运行时
 * import 'vitepress' (例如 defineLoader), 会退化为 require('vitepress'), 而 vitepress 是
 * ESM-only 包, 构建会直接失败. 所以只允许类型引用.
 */
const docsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs')

/**
 * 站点的唯一数据源: 读取 docs/<分类>/ 下的 .json 条目文件.
 * 卡片图标优先用 scripts/sync-favicons.mjs 抓进 docs/public/favicons/ 的本地文件,
 * 清单不存在时自动退回远程地址 (toSiteData 内部处理).
 *
 * watch 的通配符相对本文件所在目录解析 (VitePress 的 data 插件用 dirname(id) 展开),
 * 本文件在 .vitepress/theme/ 下, 所以回退两级指向 docs 目录.
 * 也监听图标清单: 跑完 sync-favicons 后 dev server 能立刻换成新图标.
 */
export default {
  watch: ['../../docs/**/*.json', '../../docs/public/favicons/.manifest.json'],
  load(): Promise<SiteData> {
    return Promise.resolve(toSiteData(docsDir))
  }
} satisfies LoaderModule

/** VitePress 会用 loader 的返回值替换本模块的 data 导出, 这里只提供客户端类型. */
declare const data: SiteData
export { data }
