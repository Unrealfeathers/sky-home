/**
 * 客户端小工具.
 *
 * 本文件被 Layout.vue 引用, 会打进浏览器包, 因此只能放浏览器可用的代码,
 * 不得引入 node:* 模块 (服务端专用的侧边栏逻辑在 sidebar.ts 里).
 */

/** 锚点滚动后标题与顶栏之间保留的呼吸空间; Layout.vue 判定当前分类时复用同一个值. */
export const ANCHOR_OFFSET = 12

/** 读取 --header-h, 拿不到时退回一个安全值. */
export function headerOffset(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--header-h')
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : 64
}

/** 平滑滚动到文档的某个位置; 开了「减少动态效果」就直接跳. */
function scrollWindowTo(top: number) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({
    top: Math.max(top, 0),
    behavior: reduceMotion ? 'auto' : 'smooth'
  })
}

/**
 * 回到整页顶部.
 *
 * 侧栏的 Home 指向首页 Hero (id="Home"). Hero 本来就贴在文档开头, 若按锚点偏移去滚,
 * 会被顶栏吃掉一段顶部留白, 所以这里直接回到 0.
 */
export function scrollToTop() {
  scrollWindowTo(0)
}

/**
 * 平滑滚动到首页的分类锚点 (id 即分类名, Hero 的 id 是 Home).
 *
 * 顶栏是固定定位, 直接 scrollIntoView 标题会被压在栏下面, 所以自己算目标位置并减去顶栏高度,
 * 再留 ANCHOR_OFFSET 的呼吸空间. 注意: 靠底的分类能否真的停在锚点位置, 取决于页面末尾是否
 * 留了足够的滚动余量, 那份余量由 Layout.vue 的 measureTail 动态补上.
 */
export function scrollToAnchor(id: string) {
  const element = document.getElementById(id)
  if (!element) return

  scrollWindowTo(element.getBoundingClientRect().top + window.scrollY - headerOffset() - ANCHOR_OFFSET)
}
