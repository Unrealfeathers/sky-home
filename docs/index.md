---
home: true
---

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight } from '@element-plus/icons-vue'
import { useData } from 'vitepress'
import AppIcon from '../.vitepress/theme/AppIcon.vue'
import { data } from '../.vitepress/theme/sites.data.ts'
import { locale, pick, type LocalePair } from '../.vitepress/theme/locale.ts'
import type { SkyHomeThemeConfig } from '../.vitepress/theme/types.ts'
import { format, text } from '../.vitepress/theme/uiText.ts'
// 注意: 标签词典只能从 tags.ts 引 (纯数据), 不要从 sites.ts 引 -
// sites.ts 含 node:fs / node:path, 会把 Node 内置模块拖进浏览器包.
import { toWebTags } from '../.vitepress/theme/tags.ts'

const { theme } = useData<SkyHomeThemeConfig>()

/**
 * 一个条目在卡片上要用到的字段.
 *
 * 双语字段的形状统一是 { zh, en } (由下面的 pairOf 从 JSON 的 *_cn / *_en 组装):
 * 中文必填, 英文可空, 用 pick() 取值, 英文为空时自动回退中文,
 * 因此模板里不需要再写 ?? 兜底.
 */
type Web = Record<string, unknown> & {
  name_cn: string
  name_en: string
  description_cn: string
  description_en: string
}

/** 分类: id 与语言无关 (锚点, 侧栏高亮都用它), text 是按当前语言取好的显示名. */
type Category = { id: string; text: string; items: Web[] }

/**
 * 分类顺序由 themeConfig.sidebar 保证 (目录名的数字前缀).
 * 显示名直接用目录名解析出来的 label - 与侧栏同一份数据, 不会出现
 * 「侧栏写 Anime, 标题写 动画」这种不一致.
 */
const categories = computed<Category[]>(() => {
  const source = data as Record<string, Web[]>
  return (theme.value.sidebar ?? []).map(({ id, label }) => ({
    id,
    text: pick(label),
    items: source[id] ?? []
  }))
})

const total = computed(() => categories.value.reduce((sum, c) => sum + c.items.length, 0))

const heroSub = computed(() => text('heroSub'))

/** 英文的「1 site / 2 sites」要变复数; 中文两个字没有这个问题. */
const sitesLabel = computed(() =>
  total.value === 1 ? text('heroStatSite') : text('heroStatSites')
)
const categoriesLabel = computed(() =>
  categories.value.length === 1 ? text('heroStatCategory') : text('heroStatCategories')
)

/** 标签色调按「轴」区分: 访问方式=绿, 界面语言=蓝, 账号要求=紫. */
const AXIS_CLASS: Record<string, string> = {
  access: 'tagAccess',
  language: 'tagLang',
  auth: 'tagAuth'
}

/* ---------------- 双语字段取值 ---------------- */

/** 中英双语对; JSON 里字段缺失时按空串处理, pick 会自然回退到中文. */
const pairOf = (zh: unknown, en: unknown): LocalePair => ({
  zh: typeof zh === 'string' ? zh : '',
  en: typeof en === 'string' ? en : ''
})

const webName = (item: Web): string => pick(pairOf(item.name_cn, item.name_en))
const webDesc = (item: Web): string => pick(pairOf(item.description_cn, item.description_en))

/**
 * 英文界面下该站点是否在用中文名兜底.
 *
 * 只为「给个提示」服务: 英文译文还没补时, 卡片上会出现中文名,
 * 补一句 (untranslated) 用户才知道不是站点名字本身长这样.
 */
const isUntranslated = (item: Web): boolean =>
  locale.value === 'en' && (!item.name_en || item.name_en.trim().length === 0)

/** 卡片标题的 title 提示: 有译文时补上另一语言, 方便对照. */
const webNameTitle = (item: Web): string => {
  if (locale.value === 'en') return item.name_cn || webName(item)
  return item.name_en?.trim() ? `${item.name_cn} · ${item.name_en}` : item.name_cn
}

/* ---------------- 图标 ---------------- */

/** 兜底图标: 站点没给 faviconUrl 或图片加载失败时用. */
const FALLBACK_FAVICON = '/favicon.png'

/** 没有 faviconUrl 时直接用兜底图, 不要空 src (会请求当前页面). */
const faviconOf = (item: Web): string =>
  typeof item.faviconUrl === 'string' && item.faviconUrl.length > 0
    ? item.faviconUrl
    : FALLBACK_FAVICON

const onFaviconError = (event: Event) => {
  const image = event.target as HTMLImageElement
  if (image.dataset.fallback === '1') return
  image.dataset.fallback = '1'
  image.src = FALLBACK_FAVICON
}

/* ---------------- 长简介浮层 ---------------- */

/**
 * 卡片简介只显示两行 (见 $style.webDesc 的 line-clamp), 而中文简介往往比英文长一截,
 * 一段介绍很容易被截掉半句 - 悬停时把完整内容放进一枚浮层里显示.
 *
 * 为什么是「全页共用一枚, 挂到 body 上」, 而不是每张卡片各带一个:
 *   1. .card:hover 带 transform, 会把卡片变成层叠上下文, 卡片内部的浮层会被后面的卡片盖住;
 *   2. 上百张卡片各渲染一个默认隐藏的浮层纯属浪费, 位置计算也得各写一遍.
 */

/** 悬停多久才弹出: 鼠标扫过网格时一路闪浮层比不弹还烦, 所以留一点点延迟. */
const TIP_DELAY = 150
/** 浮层与简介之间, 与视口边缘之间保留的空隙. */
const TIP_GAP = 8
const TIP_EDGE = 12

const tipText = ref('')
const tipOpen = ref(false)
const tipStyle = ref({ top: '0px', left: '0px' })
const tipEl = ref<HTMLElement | null>(null)

/** 当前挂着的简介元素; 鼠标离开时要靠它把浮层收回去. */
let tipAnchor: HTMLElement | null = null
let tipTimer: ReturnType<typeof setTimeout> | undefined

/**
 * 每次悬停发一个号; 异步等渲染期间鼠标若已离开 (号变了) 就作废这次显示.
 * 否则「定时器已到 -> 等 nextTick -> 这期间鼠标移走」会留下一枚收不掉的浮层.
 */
let tipSeq = 0

/**
 * 简介是不是真的被截断了.
 *
 * 以当前渲染宽度为准: 先看引擎有没有把溢出算进 scrollHeight (省一次强制布局),
 * 没报溢出的再临时摘掉 line-clamp 量一次自然高度, 量完立刻恢复 -
 * 整段都在同一个任务里跑完, 浏览器不会把中间态画出来.
 *
 * 为什么不预先算好一份「哪些简介超长」的表: 一改窗口宽度就失真,
 * 除非给上百个简介各挂一个 ResizeObserver - 悬停时量一次反而更省.
 */
function isTruncated(el: HTMLElement): boolean {
  if (el.scrollHeight > el.clientHeight + 1) return true

  // 备份整条 style 属性: 量完原样写回, 比逐个 removeProperty 更不容易漏掉.
  const backup = el.getAttribute('style')
  const clamped = el.clientHeight
  // -webkit-line-clamp 与标准 line-clamp 在部分浏览器里是两个属性, 都摘掉;
  // display 还原成 block, 让高度确定地长到内容高度 (宽度不变, 换行结果不变).
  el.style.setProperty('-webkit-line-clamp', 'unset')
  el.style.setProperty('line-clamp', 'unset')
  el.style.setProperty('display', 'block')
  const full = el.clientHeight
  if (backup === null) el.removeAttribute('style')
  else el.setAttribute('style', backup)

  return full > clamped + 1
}

/**
 * 把浮层摆到简介旁边: 优先贴在下方, 下方放不下就翻到上方, 两边都放不下时贴住视口边缘;
 * 左右同样夹在视口内. 尺寸用浮层自己的实测值 - 文案多长, 换几行只有渲染完才知道.
 */
function placeTip() {
  const anchor = tipAnchor
  const tip = tipEl.value
  if (!anchor || !tip) return

  const box = anchor.getBoundingClientRect()
  const { width, height } = tip.getBoundingClientRect()
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight

  let top = box.bottom + TIP_GAP
  if (top + height > vh - TIP_EDGE) {
    const above = box.top - TIP_GAP - height
    // 上方也放不下 (简介特别长 / 视口特别矮) 就贴住上边缘, 宁可溢出也不跑到屏幕外.
    top = above >= TIP_EDGE ? above : TIP_EDGE
  }
  const left = Math.max(Math.min(box.left, vw - TIP_EDGE - width), TIP_EDGE)

  tipStyle.value = { top: `${Math.round(top)}px`, left: `${Math.round(left)}px` }
}

/** 悬停进简介: 延迟片刻后, 确认真的被截断了才弹. */
function onDescEnter(web: Web, event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const content = webDesc(web)
  const seq = (tipSeq += 1)
  clearTimeout(tipTimer)

  tipTimer = setTimeout(async () => {
    if (seq !== tipSeq || !isTruncated(anchor)) return
    tipAnchor = anchor
    tipText.value = content
    // 先渲染出内容, 量到真实尺寸, 再定坐标并显示; 否则会在错误的位置闪一帧.
    await nextTick()
    if (seq !== tipSeq) return
    placeTip()
    tipOpen.value = true
  }, TIP_DELAY)
}

/** 收起浮层, 并作废还在排队的那一次显示. */
function hideTip() {
  tipSeq += 1
  clearTimeout(tipTimer)
  tipTimer = undefined
  tipAnchor = null
  tipOpen.value = false
}

/** 浮层的坐标是相对视口的固定定位, 滚动 / 改窗口大小后就失效了, 直接收起来. */
onMounted(() => {
  window.addEventListener('scroll', hideTip, { passive: true })
  window.addEventListener('resize', hideTip)
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', hideTip)
  window.removeEventListener('resize', hideTip)
  hideTip()
})

// 切语言会换掉简介文案, 浮层里留着的旧文案必须一起收掉.
watch(locale, hideTip)
</script>

<style module>
/* ================= 页头 ================= */

.hero {
  position: relative;
  overflow: hidden;
  padding: 28px 26px;
  border-radius: var(--radius-lg);
  background: linear-gradient(120deg, var(--sky-400), var(--sky-600));
  box-shadow: var(--shadow-md);
  /* 侧栏 Home 的锚点; 走 #Home 原生跳转时同样别被固定顶栏压住 */
  scroll-margin-top: calc(var(--header-h) + 16px);
}

.heroGlow {
  position: absolute;
  top: -70px;
  right: -50px;
  width: 220px;
  height: 220px;
  background: rgba(255, 255, 255, 0.22);
  border-radius: 50%;
}

.heroTitle {
  position: relative;
  font-size: 1.6rem;
  font-weight: 800;
  line-height: 1.3;
  letter-spacing: -0.01em;
  color: #fff;
}

.heroSub {
  position: relative;
  margin-top: 8px;
  font-size: 0.95rem;
  color: rgba(255, 255, 255, 0.86);
}

.heroStats {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
}

.heroStat {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 13px;
  font-size: 0.82rem;
  font-weight: 600;
  color: #fff;
  background: rgba(255, 255, 255, 0.18);
  border: 1px solid rgba(255, 255, 255, 0.26);
  border-radius: var(--radius-pill);
}

.heroStatNumber {
  font-variant-numeric: tabular-nums;
}

/* ================= 分类 ================= */

.section {
  margin-top: 32px;
  scroll-margin-top: calc(var(--header-h) + 16px);
}

.sectionHead {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.sectionBar {
  width: 4px;
  height: 20px;
  background: var(--c-accent);
  border-radius: var(--radius-pill);
}

.sectionTitle {
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--c-text);
}

.sectionCount {
  padding: 2px 9px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--c-text-soft);
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--radius-pill);
  font-variant-numeric: tabular-nums;
}

.sectionRule {
  flex: 1;
  height: 1px;
  background: var(--c-border);
}

/* ================= 卡片网格 ================= */

.gridWrap {
  display: block;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
}

.empty {
  padding: 18px;
  font-size: 0.9rem;
  color: var(--c-text-mute);
  background: var(--c-surface);
  border: 1px dashed var(--c-border);
  border-radius: var(--radius-md);
}

/* ================= 卡片 ================= */

.card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  transition: transform 0.2s var(--ease), box-shadow 0.2s var(--ease),
    border-color 0.2s var(--ease);
}

.card:hover,
.card:focus-within {
  transform: translateY(-3px);
  border-color: var(--sky-300);
  box-shadow: var(--shadow-md);
}

/* 上半部分: 图标 + 标题简介 */
.cardTop {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.faviconWrap {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  overflow: hidden;
  /* 底色比卡片略深: favicon 经常是白色或透明的图形, 纯白底上会糊成一片 (例如 iwara) */
  background: var(--c-icon-tile);
  border: 1px solid var(--c-border);
  border-radius: var(--radius-md);
}

.favicon {
  width: 26px;
  height: 26px;
  object-fit: contain;
}

.cardBody {
  min-width: 0;
  /* 与 .faviconWrap 同高, 保证描述各占两行时卡片高度一致 */
  min-height: 44px;
}

.webName {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.35;
  color: var(--c-text);
  overflow: hidden;
  white-space: nowrap;
}

.webNameText {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 英文界面下没有译名时的提示, 跟在中文名后面; 比正文更轻, 不喧宾夺主 */
.webNameNote {
  flex: none;
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--c-text-mute);
}

.webHost {
  margin-top: 1px;
  font-size: 0.75rem;
  color: var(--c-text-mute);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.webDesc {
  margin-top: 5px;
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--c-text-soft);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* ================= 长简介浮层 ================= */

/*
 * 简介被截断时, 悬停弹出的完整内容. 坐标由脚本实测后写成内联的 top / left
 * (见 <script> 里的 placeTip), 这里只管长相.
 */
.tip {
  position: fixed;
  /* 顶栏 60, 抽屉 55: 浮层要盖在它们之上 */
  z-index: 80;
  top: 0;
  left: 0;
  /* 宽度必须与 left 无关: 固定定位元素的 width: auto 是「从 left 到视口右边还剩多少」
     的收缩宽度, 于是 left 一变宽度就跟着变 (量尺寸时用旧 left 会量出一个几十像素宽、
     上千像素高的怪东西, 定位算出来就是错的). max-content 让宽度只由内容决定,
     再用 max-width 收住; 少掉的 24px 与脚本里的 TIP_EDGE 呼应. */
  width: max-content;
  max-width: min(420px, calc(100vw - 24px));
  padding: 9px 12px;
  font-size: 0.85rem;
  line-height: 1.6;
  color: var(--c-text);
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  /* 长串 (无空格的长词, URL) 也要能断行, 别把浮层撑出视口 */
  overflow-wrap: anywhere;
  /* 浮层紧贴光标弹出, 绝不能接手鼠标事件: 一旦接手就会触发简介的 mouseleave,
     于是它自己一收一弹地抖起来. pointer-events: none 让它纯粹是「看」的. */
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.16s var(--ease), visibility 0.16s var(--ease);
}

/* visibility 藏起来的元素仍然参与布局, 所以浮层在显示前就能量到真实尺寸 */
.tipOpen {
  opacity: 1;
  visibility: visible;
}

/* 底部: TAG 行 + 进入按钮 */
.cardFoot {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: auto;
  padding-top: 13px;
  border-top: 1px solid var(--c-border);
}

/* 标签行独占剩余宽度; min-width: 0 让它在空间不够时收缩而不是挤走按钮 */
.tagList {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  border-radius: var(--radius-pill);
  border: 1px solid transparent;
}

.tagDot {
  width: 5px;
  height: 5px;
  flex: none;
  background: currentColor;
  border-radius: 50%;
  opacity: 0.75;
}

.tagAccess {
  color: var(--c-tag-access);
  background: var(--c-tag-access-bg);
}

.tagLang {
  color: var(--c-tag-lang);
  background: var(--c-tag-lang-bg);
}

.tagAuth {
  color: var(--c-tag-auth);
  background: var(--c-tag-auth-bg);
}

/* 进入按钮 */
.enterBtn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 14px;
  font-size: 0.84rem;
  font-weight: 650;
  white-space: nowrap;
  color: #fff;
  background: linear-gradient(120deg, var(--sky-500), var(--sky-600));
  border-radius: var(--radius-pill);
  box-shadow: 0 4px 12px -6px var(--sky-600);
  transition: transform 0.16s var(--ease), box-shadow 0.16s var(--ease),
    filter 0.16s var(--ease);
}

.card:hover .enterBtn {
  box-shadow: 0 7px 18px -7px var(--sky-600);
  filter: saturate(1.15);
}

.enterBtn:hover {
  transform: translateX(1px);
}

.enterBtn:active {
  transform: scale(0.97);
}

.enterIcon {
  transition: transform 0.16s var(--ease);
}

.card:hover .enterIcon {
  transform: translateX(3px);
}

/* ================= 响应式 ================= */

@media (max-width: 768px) {
  .hero {
    padding: 22px 18px;
    border-radius: var(--radius-md);
  }

  .heroTitle {
    font-size: 1.3rem;
  }

  .section {
    margin-top: 26px;
  }

  .grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  /* 窄屏把按钮拉成整行: 44px 更好点, 也和移动端习惯一致 */
  .cardFoot {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .enterBtn {
    justify-content: center;
    width: 100%;
    height: 42px;
    font-size: 0.9rem;
  }

  .card:hover,
  .card:focus-within {
    transform: none;
  }

  .card:hover .enterIcon {
    transform: none;
  }
}

@media (max-width: 380px) {
  .tag {
    padding: 0 8px;
    font-size: 0.72rem;
  }
}
</style>

<div>
  <header id="Home" :class="$style.hero">
    <span :class="$style.heroGlow" aria-hidden="true" />
    <h1 :class="$style.heroTitle">{{ text('heroTitle') }}</h1>
    <p :class="$style.heroSub">{{ heroSub }}</p>
    <div :class="$style.heroStats">
      <span :class="$style.heroStat">
        <span :class="$style.heroStatNumber">{{ total }}</span> {{ sitesLabel }}
      </span>
      <span :class="$style.heroStat">
        <span :class="$style.heroStatNumber">{{ categories.length }}</span> {{ categoriesLabel }}
      </span>
    </div>
  </header>
  <section
    v-for="category in categories"
    :key="category.id"
    :class="$style.section"
    :id="category.id"
    :aria-labelledby="`${category.id}-title`"
  >
    <div :class="$style.sectionHead">
      <span :class="$style.sectionBar" aria-hidden="true" />
      <h2 :class="$style.sectionTitle" :id="`${category.id}-title`">{{ category.text }}</h2>
      <span :class="$style.sectionCount">{{ category.items.length }}</span>
      <span :class="$style.sectionRule" aria-hidden="true" />
    </div>
    <!-- 分类在上游就过滤过了 (sidebar.ts 的 listCategoryFolders 跳过空目录), 所以这里的
         空状态是兜底: 万一「侧栏有这个分类、data 里却没有它的条目」, 至少显示一句说明,
         而不是一片空白让人以为页面坏了. 这层容器同时负责隔开 v-if / v-else -
         两者之间不能有空白文本节点, 统一收进一个 div 最稳. -->
    <div :class="$style.gridWrap">
      <p v-if="category.items.length === 0" :class="$style.empty">
        {{ text('emptyCategory') }}
      </p>
      <div v-else :class="$style.grid">
      <article
        v-for="(web, index) in category.items"
        :key="index"
        :class="$style.card"
      >
        <div :class="$style.cardTop">
          <span :class="$style.faviconWrap">
            <img
              :class="$style.favicon"
              :src="faviconOf(web)"
              :alt="format(text('faviconAlt'), { name: webName(web) })"
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              @error="onFaviconError"
            />
          </span>
          <div :class="$style.cardBody">
            <h3 :class="$style.webName" :title="webNameTitle(web)">
              <span :class="$style.webNameText">{{ webName(web) }}</span>
              <!-- 英文界面下没有译文时补一句提示, 免得用户以为站点名本来就这样 -->
              <span v-if="isUntranslated(web)" :class="$style.webNameNote">
                {{ text('untranslated') }}
              </span>
            </h3>
            <p v-if="web.host" :class="$style.webHost">{{ web.host }}</p>
            <!-- 被截断时的完整内容在浮层里, 见页面末尾的 Teleport -->
            <p
              :class="$style.webDesc"
              @mouseenter="onDescEnter(web, $event)"
              @mouseleave="hideTip"
            >{{ webDesc(web) }}</p>
          </div>
        </div>
        <div :class="$style.cardFoot">
          <div :class="$style.tagList">
            <span
              v-for="tag in toWebTags(web)"
              :key="tag.key"
              :class="[$style.tag, $style[AXIS_CLASS[tag.key] ?? 'tagLang']]"
              :title="`${pick(tag.label)}: ${pick(tag.value)}`"
            >
              <span :class="$style.tagDot" aria-hidden="true" />
              {{ pick(tag.value) }}
            </span>
          </div>
          <a
            :class="$style.enterBtn"
            :href="(web.url as string)"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="format(text('enterAria'), { name: webName(web) })"
          >
            <span>{{ text('enter') }}</span>
            <AppIcon :icon="ArrowRight" size="0.9em" :class="$style.enterIcon" />
          </a>
        </div>
      </article>
      </div>
    </div>
  </section>

  <!--
    长简介浮层: 全页共用一枚, 挂到 body 上 (理由见 <script> 里的说明).
    常驻 aria-hidden - 浮层里只是把简介重念一遍, 读屏软件从卡片的 <p> 已经能读到全文.
  -->
  <Teleport to="body">
    <div
      ref="tipEl"
      :class="[$style.tip, { [$style.tipOpen]: tipOpen }]"
      :style="tipStyle"
      role="tooltip"
      aria-hidden="true"
    >{{ tipText }}</div>
  </Teleport>
</div>
