<script setup lang="ts">
import { ArrowLeft, Close, Menu, Monitor, Moon, Sunny } from '@element-plus/icons-vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Content, useData, useRouter } from 'vitepress'
import AppIcon from './AppIcon.vue'
import { format, text } from './uiText'
import { HTML_LANG, locale, pick, toggleLocale, useLocalized } from './locale'
import { ANCHOR_OFFSET, headerOffset, scrollToAnchor, scrollToTop } from './tool'

import type { SidebarCategory, SkyHomeThemeConfig } from './types'

const router = useRouter()
const { site, theme, page } = useData<SkyHomeThemeConfig>()

/** 回首页 */
const goHome = () => {
  if (typeof router?.go === 'function') {
    router.go('/')
  } else {
    window.location.href = '/'
  }
}

/**
 * 分类列表: 顺序与首页渲染一致, 同源于 themeConfig.sidebar
 *
 * 每项是 { id, label }: id 取自分类目录名的中文部分, 同时充当锚点, 高亮键与 data 索引键,
 * 因此与语言无关. label 是目录名里带的 { zh, en } 显示名 - 分类名的唯一来源就是目录名.
 */
const categories = computed<SidebarCategory[]>(() => theme.value.sidebar ?? [])

/** 移动端: 侧栏是覆盖式抽屉; 桌面端: 侧栏常驻, 可折叠; */
const isMobile = ref(false)
const drawerOpen = ref(false)
const collapsed = ref(false)

/** 当前所在分类, 用于高亮侧栏项 */
const activeCategory = ref('Home')

const navItems = computed(() => [
  { id: 'Home', label: { zh: '' } },
  ...categories.value
])

/** 侧栏 / 抽屉按钮的无障碍标签, 随手机与开合状态变 */
const navToggleLabel = useLocalized(() =>
  isMobile.value ? text('openNav') : text('collapseNav')
)

/* ---------------- 语言切换 ---------------- */

/** 语言按钮上直接写目标语言 */
const langFlag = useLocalized(() => (locale.value === 'zh' ? 'EN' : '中文'))
const langTitle = useLocalized(() => text('langTitle'))
const langAria = useLocalized(() => text('langAria'))

/** 把语言状态同步到 <html lang> 与文档标题 */
function syncDocument() {
  document.documentElement.lang = HTML_LANG[locale.value]
  document.title = page.value.isNotFound
    ? `${text('notFoundTitle')} - ${site.value.title}`
    : locale.value === 'zh'
      ? site.value.title
      : `${site.value.title} | Welcome`
}

/* ---------------- 主题切换 ---------------- */

/**
 * 三态: auto / light / dark
 *
 * 持久化用的 key 是 VitePress 约定的 'vitepress-theme-appearance', config.mts 里首屏预设
 * 脚本读的也是它 - 两边必须一致, 否则首屏会先闪一下错误的主题.
 */
type Appearance = 'auto' | 'light' | 'dark'

const APPEARANCE_KEY = 'vitepress-theme-appearance'
const APPEARANCE_ORDER: Appearance[] = ['auto', 'light', 'dark']

/** 图标固定, 文案查表 */
const APPEARANCE_META: Record<
  Appearance,
  { icon: typeof Sunny; labelKey: 'themeAuto' | 'themeLight' | 'themeDark' }
> = {
  auto: { icon: Monitor, labelKey: 'themeAuto' },
  light: { icon: Sunny, labelKey: 'themeLight' },
  dark: { icon: Moon, labelKey: 'themeDark' }
}

const appearance = ref<Appearance>('auto')

/** 把偏好写进 <html> 的类名: auto 时交给 prefers-color-scheme */
function applyAppearance(mode: Appearance) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = mode === 'dark' || (mode === 'auto' && prefersDark)
  const root = document.documentElement
  root.classList.toggle('dark', isDark)
  root.classList.toggle('light', !isDark)
}

function setAppearance(mode: Appearance) {
  appearance.value = mode
  try {
    localStorage.setItem(APPEARANCE_KEY, mode)
  } catch {
    /* 隐私模式下写不了, 本次会话仍然生效 */
  }
  applyAppearance(mode)
}

function cycleAppearance() {
  const next = APPEARANCE_ORDER[(APPEARANCE_ORDER.indexOf(appearance.value) + 1) % APPEARANCE_ORDER.length]
  setAppearance(next)
}

/** 处于 auto 时, 系统主题一变就要跟着变 */
const onSystemThemeChange = () => {
  if (appearance.value === 'auto') applyAppearance('auto')
}

const themeIcon = computed(() => APPEARANCE_META[appearance.value].icon)
const themeLabel = computed(() =>
  format(text('themeLabel'), { name: text(APPEARANCE_META[appearance.value].labelKey) })
)

/* ---------------- 响应式断点 ---------------- */

let media: MediaQueryList | undefined

function applyBreakpoint(mobile: boolean) {
  isMobile.value = mobile
  // 切到桌面端时抽屉必须归位, 否则会留下一个透明的遮罩拦截点击
  drawerOpen.value = false
  document.body.classList.remove('nav-locked')
}

function onMediaChange(event: MediaQueryListEvent) {
  applyBreakpoint(event.matches)
}

/* ---------------- 抽屉 ---------------- */

function toggleNav() {
  if (isMobile.value) {
    drawerOpen.value = !drawerOpen.value
    document.body.classList.toggle('nav-locked', drawerOpen.value)
  } else {
    collapsed.value = !collapsed.value
  }
}

function closeDrawer() {
  drawerOpen.value = false
  document.body.classList.remove('nav-locked')
}

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && drawerOpen.value) closeDrawer()
}

/* ---------------- 滚动高亮 ---------------- */

/** 各锚点的文档坐标, 滚动与高亮共用 */
let offsets: { id: string; top: number }[] = []
let ticking = false

/** 末尾留白的宿主与留白本身, 见 measureTail */
const mainEl = ref<HTMLElement | null>(null)
const tailEl = ref<HTMLElement | null>(null)
const tailHeight = ref(0)

/**
 * 判定「当前分类」时在锚点偏移之上再放宽几像素
 *
 * 点击侧栏会把标题停在「顶栏 + ANCHOR_OFFSET」处, 这点余量用来吸收浏览器的取整误差,
 * 否则刚好卡在边界上时点完仍高亮上一项. 8px 远小于分类之间的间距, 不会误判成下一项.
 */
const ACTIVE_SLACK = 8

/** 量一遍所有锚点, 再按需补末尾留白 */
function measure() {
  offsets = navItems.value
    .map(({ id }) => {
      const element = document.getElementById(id)
      return element ? { id, top: element.getBoundingClientRect().top + window.scrollY } : null
    })
    .filter((entry): entry is { id: string; top: number } => entry !== null)

  measureTail()
}

/**
 * 页面末尾的透明留白
 *
 * 纯靠文档末尾收尾时, 靠底的分类永远滚不到锚点位置 - 滚动位置会被
 * 「文档高度 - 视口高度」卡住, 于是点击 Software / Navigation 只能停在半路
 * (内容露出半截, 侧栏高亮的还是上一项). 这里补一段留白, 让最靠下的分类
 * 也有足够余量顶到顶栏下方:
 *
 *   需要的留白 = 最靠下锚点的顶部 + 可用视口高度 - 留白开始的位置
 *
 * 右边三项都与「当前留白高度」无关 (留白是最后一个元素, 撑高它不会移动自己),
 * 所以重算不会自我放大. 窄屏上分类本身就比一屏高, 算出来是 0, 不会平白多出一片空白.
 */
function measureTail() {
  const tail = tailEl.value
  if (!tail || offsets.length === 0) {
    tailHeight.value = 0
    return
  }

  const tailTop = tail.getBoundingClientRect().top + window.scrollY

  // 内容本来就装得下整屏 (.main 的 min-height: 100vh 兜底) 时无需留白
  if (tailTop <= window.innerHeight) {
    tailHeight.value = 0
    return
  }

  const lowest = offsets[offsets.length - 1].top
  const reach = window.innerHeight - headerOffset() - ANCHOR_OFFSET
  const next = Math.max(0, Math.round(lowest + reach - tailTop))
  // 只在真正变了才写回: 留白变化本身会触发 ResizeObserver, 避免为 1px 抖动来回跑
  if (next !== tailHeight.value) tailHeight.value = next
}

function updateActive() {
  ticking = false
  // 以「视口顶部(顶栏下沿)」为准: 谁已经滚过这条线, 谁就是当前分类.
  // 这样点击侧栏跳转后高亮的一定是点中的那一项; 旧的「1/3 屏」判法在分类间距
  // 小于 1/3 屏时会把高亮提前推到下一项.
  const line = window.scrollY + headerOffset() + ANCHOR_OFFSET + ACTIVE_SLACK
  let current = offsets[0]?.id ?? 'Home'
  for (const entry of offsets) {
    if (entry.top <= line) current = entry.id
  }
  activeCategory.value = current
}

function onScroll() {
  if (ticking) return
  ticking = true
  requestAnimationFrame(updateActive)
}

let resizeObserver: ResizeObserver | undefined
let systemTheme: MediaQueryList | undefined

/* ---------------- 生命周期 ---------------- */

const go = (id: string) => {
  // Home 没有对应的分类标题, 它指的是首页 Hero, 滚到 0 才连顶部留白一起露出来
  if (id === 'Home') scrollToTop()
  else scrollToAnchor(id)
  if (isMobile.value) closeDrawer()
}

onMounted(async () => {
  // <html lang> 与文档标题随语言切换刷新. 模块求值期已读过持久化偏好,
  // 这里的 immediate 会立刻用正确语言同步一次, 不产生可见闪动.
  watch(locale, syncDocument, { immediate: true })

  media = window.matchMedia('(max-width: 768px)')
  applyBreakpoint(media.matches)
  media.addEventListener('change', onMediaChange)

  // 读取已保存的主题偏好, 预设脚本已经加过类名, 这里只同步响应式状态
  let saved: Appearance = 'auto'
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'auto') saved = raw
  } catch {
    // 读不到就按 auto
  }
  appearance.value = saved
  applyAppearance(saved)

  systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
  systemTheme.addEventListener('change', onSystemThemeChange)

  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('keydown', onKeydown)

  await nextTick()
  measure()
  updateActive()

  // 卡片换行/图片加载完/末尾留白变化都会改变锚点位置, 尺寸一变就重新量.
  // 观察 .main 而不是 body: body 是 height: 100%(尺寸恒等于视口),
  // 内容变高它并不会 resize, 挂在它上面等于白监听. .main 会随内容长高, 能收到通知.
  resizeObserver = new ResizeObserver(() => {
    measure()
    updateActive()
  })
  if (mainEl.value) resizeObserver.observe(mainEl.value)
})

onUnmounted(() => {
  media?.removeEventListener('change', onMediaChange)
  systemTheme?.removeEventListener('change', onSystemThemeChange)
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('keydown', onKeydown)
  resizeObserver?.disconnect()
  document.body.classList.remove('nav-locked')
})
</script>

<template>
  <!-- 404 -->
  <div v-if="page.isNotFound" class="notFound">
    <div class="notFoundCard">
      <p class="notFoundCode">404</p>
      <h1 class="notFoundTitle">{{ text('notFoundTitle') }}</h1>
      <p class="notFoundText">{{ text('notFoundText') }}</p>
      <button class="btnPrimary" type="button" @click="goHome">
        <AppIcon :icon="ArrowLeft" />
        <span>{{ text('backHome') }}</span>
      </button>
    </div>
  </div>

  <div v-else class="shell">
    <!-- 顶栏 -->
    <header class="header">
      <button
        class="navToggle"
        type="button"
        :aria-expanded="isMobile ? drawerOpen : !collapsed"
        aria-controls="site-nav"
        :aria-label="navToggleLabel"
        @click="toggleNav"
      >
        <AppIcon :icon="isMobile && drawerOpen ? Close : Menu" />
      </button>

      <a class="brand" href="/">
        <span class="brandText">{{ site.title }}</span>
      </a>

      <!-- 语言切换: 显示的是**目标语言**, 点一下就切过去 -->
      <button
        class="langToggle"
        type="button"
        :class="{ 'is-en': locale === 'en' }"
        :title="langTitle"
        :aria-label="langAria"
        :aria-pressed="locale === 'en'"
        @click="toggleLocale"
      >
        <span class="langFlag">{{ langFlag }}</span>
      </button>

      <button
        class="themeToggle"
        type="button"
        :title="themeLabel"
        :aria-label="themeLabel"
        @click="cycleAppearance"
      >
        <AppIcon :icon="themeIcon" />
      </button>
    </header>

    <!-- 分类导航: 折叠/关闭时置 inert, 否则移出屏幕的抽屉里的按钮仍可被 Tab 聚焦, 被点击 -->
    <aside
      id="site-nav"
      class="aside"
      :class="{ 'is-open': drawerOpen, 'is-collapsed': !isMobile && collapsed }"
      :inert="isMobile ? !drawerOpen : collapsed"
      :aria-hidden="isMobile ? !drawerOpen : collapsed"
    >
      <nav class="nav" :aria-label="text('navAria')">
        <button
          v-for="item in navItems"
          :key="item.id"
          class="navItem"
          type="button"
          :class="{ 'is-active': activeCategory === item.id }"
          @click="go(item.id)"
        >
          <span class="navDot" aria-hidden="true" />
          <!-- 首页没有双语名, 直接查文案表; 分类名走 label 的译文 -->
          <span class="navText">{{ item.id === 'Home' ? text('home') : pick(item.label) }}</span>
        </button>
      </nav>
    </aside>

    <!-- 内容 -->
    <main ref="mainEl" class="main">
      <Content />
      <!-- 末尾留白: 高度按最靠下的分类算(measureTail),
           让每个分类都能顶到顶栏下方, 而不是被页面高度卡在半路 -->
      <div
        ref="tailEl"
        class="scrollTail"
        :style="{ height: `${tailHeight}px` }"
        aria-hidden="true"
      />
    </main>

    <!-- 移动端遮罩: 放在最后, 它若夹在 .aside 与 .main 中间,
         `.aside.is-collapsed ~ .main` 这个兄弟选择器就会失效 -->
    <Transition name="scrim">
      <div v-if="isMobile && drawerOpen" class="scrim" @click="closeDrawer" />
    </Transition>
  </div>
</template>

<style scoped>
/* ================= 404 ================= */

.notFound {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: 24px;
  background: radial-gradient(120% 120% at 50% 0%, var(--sky-200), var(--c-bg) 60%);
}

.notFoundCard {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 40px 36px;
  max-width: 420px;
  text-align: center;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
}

.notFoundCode {
  font-size: 3.4rem;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.04em;
  color: var(--c-accent);
}

.notFoundTitle {
  font-size: 1.3rem;
  font-weight: 700;
}

.notFoundText {
  color: var(--c-text-soft);
  font-size: 0.95rem;
}

.btnPrimary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  padding: 11px 20px;
  font-weight: 600;
  color: var(--c-accent-contrast);
  background: var(--c-accent);
  border-radius: var(--radius-pill);
  transition: transform 0.16s var(--ease), box-shadow 0.16s var(--ease);
}

.btnPrimary:hover {
  transform: translateY(-1px);
  box-shadow: var(--shadow-md);
}

/* ================= 外壳 ================= */

.shell {
  min-height: 100vh;
}

/* ---- 顶栏 ---- */

.header {
  position: fixed;
  inset: 0 0 auto 0;
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 12px;
  height: var(--header-h);
  padding: 0 20px;
  color: #fff;
  background: linear-gradient(120deg, var(--sky-500), var(--sky-600) 65%);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.14) inset, 0 8px 24px -16px rgba(31, 37, 64, 0.7);
}

.navToggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 40px;
  height: 40px;
  font-size: 1.25rem;
  color: #fff;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.14);
  transition: background 0.16s var(--ease);
}

.navToggle:hover {
  background: rgba(255, 255, 255, 0.26);
}

.brand {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  font-size: 1.3rem;
  font-weight: 750;
  letter-spacing: 0.01em;
}

.brandText {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.langToggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  min-width: 40px;
  height: 40px;
  margin-left: auto;
  padding: 0 11px;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #fff;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.14);
  transition: background 0.16s var(--ease), transform 0.16s var(--ease);
}

.langToggle:hover {
  background: rgba(255, 255, 255, 0.26);
}

.langToggle:active {
  transform: scale(0.94);
}

.langToggle.is-en {
  font-size: 0.78rem;
}

.langFlag {
  line-height: 1;
}

.themeToggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 40px;
  height: 40px;
  font-size: 1.15rem;
  color: #fff;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.14);
  transition: background 0.16s var(--ease), transform 0.16s var(--ease);
}

.themeToggle:hover {
  background: rgba(255, 255, 255, 0.26);
}

.themeToggle:active {
  transform: scale(0.94);
}

/* ---- 侧栏 ---- */

.aside {
  position: fixed;
  top: var(--header-h);
  left: 0;
  z-index: 55;
  width: var(--sidebar-w);
  height: calc(100vh - var(--header-h));
  padding: 16px 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--c-surface);
  border-right: 1px solid var(--c-border);
  transition: transform 0.26s var(--ease), width 0.26s var(--ease), padding 0.26s var(--ease);
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.navItem {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  font-size: 0.94rem;
  font-weight: 500;
  color: var(--c-text-soft);
  border-radius: var(--radius-md);
  transition: background 0.16s var(--ease), color 0.16s var(--ease);
}

.navItem:hover {
  color: var(--c-text);
  background: var(--c-surface-2);
}

.navItem.is-active {
  font-weight: 650;
  color: var(--c-accent);
  background: var(--c-accent-soft);
}

.navDot {
  flex: none;
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
  opacity: 0.35;
  transition: opacity 0.16s var(--ease), transform 0.16s var(--ease);
}

.navItem.is-active .navDot {
  opacity: 1;
  transform: scale(1.35);
}

.navText {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aside.is-collapsed {
  width: 0;
  padding-left: 0;
  padding-right: 0;
  overflow: hidden;
  visibility: hidden;
  border-right-color: transparent;
}

/* ---- 内容 ---- */

.main {
  min-height: 100vh;
  margin-left: var(--sidebar-w);
  padding: calc(var(--header-h) + var(--content-gap-top)) var(--content-gap-x) 0;
  background: var(--c-bg);
  transition: margin-left 0.26s var(--ease);
}

.aside.is-collapsed ~ .main {
  margin-left: 0;
}

.scrollTail {
  pointer-events: none;
}

/* ---- 遮罩 ---- */

.scrim {
  position: fixed;
  inset: var(--header-h) 0 0 0;
  z-index: 50;
  background: rgba(16, 20, 35, 0.42);
  backdrop-filter: blur(2px);
}

.scrim-enter-active,
.scrim-leave-active {
  transition: opacity 0.2s var(--ease);
}

.scrim-enter-from,
.scrim-leave-to {
  opacity: 0;
}

/* ================= 移动端 ================= */

@media (max-width: 768px) {
  .header {
    padding: 0 14px;
    gap: 10px;
  }

  .aside {
    width: min(78vw, 280px);
    padding: 12px 10px;
    transform: translateX(-102%);
    visibility: hidden;
    pointer-events: none;
    box-shadow: var(--shadow-lg);
    border-right-color: transparent;
    transition: transform 0.26s var(--ease), visibility 0.26s var(--ease);
  }

  .aside.is-open {
    transform: translateX(0);
    visibility: visible;
    pointer-events: auto;
  }

  .navItem {
    padding: 12px 14px;
    font-size: 1rem;
  }

  .main {
    margin-left: 0;
  }
}

@media (max-width: 380px) {
  .brandText {
    font-size: 1.05rem;
  }

  .header {
    gap: 8px;
  }

  .navToggle,
  .themeToggle {
    width: 36px;
    height: 36px;
  }

  .langToggle {
    height: 36px;
    min-width: 36px;
    padding: 0 9px;
  }
}
</style>
