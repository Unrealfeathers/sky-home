/**
 * 界面文案表 (中英双语).
 *
 * 所有写死在模板/脚本里的可见文字都必须登记在这里, 模板里不要再出现裸字符串 -
 * 否则加一种语言时一定会漏掉几处. 图标名, 颜色类名之类的非文案不受此约束.
 *
 * 本文件会被打进浏览器包, 只允许纯数据 (同 locale.ts).
 */
import { locale } from './locale.ts'

/**
 * 每条文案都以语言代码为键 (zh / en), 不要写成 { cn, en }.
 *
 * 踩过的坑: 曾经用 { cn, en } 存, 却用 entry[locale.value] (即 entry['zh']) 取,
 * 结果整站文案全部 undefined. 键名必须与 Locale 取值一致.
 */
export const UI_TEXT = {
  /* ---- 顶栏 / 侧栏 ---- */
  openNav: { zh: '打开分类导航', en: 'Open category navigation' },
  collapseNav: { zh: '折叠分类导航', en: 'Collapse category navigation' },
  navAria: { zh: '分类导航', en: 'Category navigation' },
  home: { zh: '首页', en: 'Home' },

  /* ---- 语言切换按钮 ---- */
  langTitle: {
    zh: '语言：中文（点击切换为 English）',
    en: 'Language: English (click for 中文)'
  },
  langAria: {
    zh: '切换界面语言：当前中文',
    en: 'Switch interface language: currently English'
  },

  /* ---- 主题切换按钮 ---- */
  themeAuto: { zh: '跟随系统', en: 'Follow system' },
  themeLight: { zh: '浅色', en: 'Light' },
  themeDark: { zh: '深色', en: 'Dark' },
  themeLabel: { zh: '主题：{name}（点击切换）', en: 'Theme: {name} (click to switch)' },

  /* ---- 404 ---- */
  notFoundTitle: { zh: '页面走丢了', en: 'Page not found' },
  /*
   * 踩过的坑: zh 这一条曾经直接抄了英文, 于是中文界面下的 404 卡片永远挂着一句英文.
   * check-i18n.mts 会检查文案表里所有中文条目里的汉字, 就是防这一类漏翻.
   */
  notFoundText: {
    zh: '抱歉，你访问的页面不存在。',
    en: 'Sorry, the page you are looking for could not be found.'
  },
  backHome: { zh: '返回首页', en: 'Back to home' },

  /* ---- 首页 Hero ---- */
  heroTitle: { zh: 'SkyHome', en: 'SkyHome' },
  heroSub: {
    zh: '资源导航 · 收藏、直达、免踩坑',
    en: 'Resource navigation · curated, direct, painless'
  },
  heroStatSites: { zh: '个站点', en: 'sites' },
  heroStatSite: { zh: '个站点', en: 'site' },
  heroStatCategories: { zh: '个分类', en: 'categories' },
  heroStatCategory: { zh: '个分类', en: 'category' },

  /* ---- 分类区 ---- */
  emptyCategory: { zh: '这个分类还没有收录站点。', en: 'No sites in this category yet.' },

  /* ---- 卡片 ---- */
  faviconAlt: { zh: '{name} 图标', en: 'Icon of {name}' },
  enter: { zh: '进入', en: 'Enter' },
  enterAria: { zh: '访问 {name}（新窗口打开）', en: 'Visit {name} (opens in a new tab)' },
  /** 英文缺失, 回退显示中文时补一句提示, 避免用户以为站点名本来就这样. */
  untranslated: { zh: '', en: '(untranslated)' }

  /*
   * 标签轴的名字 (访问方式 / 界面语言 / 账号要求) 不在这里: 它们是数据词汇, 单一来源是
   * tags.ts 的 TAG_AXES[].label, 卡片直接 pick 那个 label 渲染.
   */
} as const satisfies Record<string, Record<LocaleCode, string>>

/** 与 locale.ts 的 Locale 对应; 这里单独取一个名字, 避免为类型再引一次模块. */
type LocaleCode = 'zh' | 'en'

/** 文案键; 由 keyof typeof UI_TEXT 派生, 拼错键名时类型检查就会报错. */
export type TextKey = keyof typeof UI_TEXT

/**
 * 当前语言下某个键的文案.
 *
 * 模板里用 text('enter') 而不是 t.enter: 后者要把每条文案包成 computed 再铺成响应式对象,
 * 类型和运行时都要额外照顾; text() 直接读 locale.value, 同样是响应式的, 而且键名是编译期
 * 检查的 (TextKey 联合类型).
 */
export function text(key: TextKey): string {
  const entry = UI_TEXT[key]
  if (!entry) throw new Error(`[i18n] 文案表里没有这个键：${String(key)}`)
  const value = entry[locale.value]
  if (value === undefined) throw new Error(`[i18n] 文案 "${key}" 缺少 ${locale.value} 文案`)
  return value
}

/**
 * 带占位符的文案: `format(text('faviconAlt'), { name: 'Pixiv' })`.
 *
 * 只做最朴素的 {key} 替换 - 全站用到的占位符总共就这几个, 不值得为它引入 vue-i18n.
 */
export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  )
}
