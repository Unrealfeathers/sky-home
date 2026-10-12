import type { LocalePair } from './locale'

/**
 * 站点自定义 themeConfig 的形状.
 *
 * 本文件会被打进浏览器包 (Layout.vue / docs/index.md 都会引用), 所以只允许出现类型:
 * 不得有 fs, path, 也不要 import sidebar.ts.
 *
 * 单独一个文件的原因: VitePress 的 defineConfig 默认按内置主题校验 themeConfig, 其中
 * sidebar 被规定为 SidebarItem[]. 本站借这个键携带分类列表 ({ id, label }), 于是改用
 * defineConfigWithTheme<SkyHomeThemeConfig>. 形状只定义这一次.
 */
export interface SkyHomeThemeConfig {
  /**
   * 分类列表, 数组顺序即界面上的顺序.
   * 沿用 sidebar 这个键名: 它驱动的正是本站侧栏 (而非 VitePress 内置侧栏).
   */
  sidebar?: SidebarCategory[]
}

/**
 * 一个分类.
 * id 与语言无关 (锚点, 侧栏高亮键, data 索引键共用同一个值, 取自分类目录名的中文部分),
 * label 是从同一份目录名解析出来的中英显示名.
 */
export interface SidebarCategory {
  id: string
  label: LocalePair
}
