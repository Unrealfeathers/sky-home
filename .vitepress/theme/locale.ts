/**
 * 站点的中英双语切换
 *
 * 本文件会被打进浏览器包 (Layout.vue / docs/index.md 都会引用), 因此这里只允许纯数据与
 * 纯函数: 不得出现 node:* 模块, fs, path, 也不要 import sites.ts.
 */
import { computed, ref, type ComputedRef } from 'vue'

/**
 * 界面语言, 同时也是持久化 key 的后缀来源.
 *
 * 与 config.mts 里首屏预设脚本读的 localStorage key 必须保持一致:
 *   zh -> 'sk-home-lang'
 *   en -> 'sk-home-lang-en'
 * 两边一旦漂移, 英文用户会先看到一帧中文界面.
 *
 * 不变式: 最多只有一条记录存在 (只记「用户显式选过哪一种语言」, 见 setLocale).
 * 两条都在 (旧版本留下的) 时按浏览器语言处理 - 这份判定规则在 config.mts 的预设脚本里
 * 原样重写了一遍, 改一处就得改两处.
 */
export type Locale = 'zh' | 'en'

/** 语言偏好的持久化 key 前缀, 由当前语言决定(见 Locale 注释) */
const LOCALE_KEY_PREFIX = 'sk-home-lang'

export const localeKeyOf = (locale: Locale): string =>
  `${LOCALE_KEY_PREFIX}${locale === 'zh' ? '' : `-${locale}`}`

/** 双语取值 */
export interface LocalePair {
  /** 中文, 规范语言; normalize 之后必有值 */
  zh: string
  /** 英文, 允许为空; 为空时显示回退到 zh */
  en?: string
}

/** <html lang> 属性的取值. */
export const HTML_LANG: Record<Locale, string> = { zh: 'zh-CN', en: 'en' }

/**
 * 当前界面语言
 *
 * 模块级单例: 同一个页面里所有组件 (Layout.vue, index.md) 必须共用这一份状态, 否则点了
 * 顶栏按钮只有顶栏变色, 卡片不动. 初始值固定为中文 - SSR 也按中文出 HTML, 客户端挂载后
 * 再由下面的模块级代码纠正.
 */
export const locale = ref<Locale>('zh')

/** 从任意双语对里按当前语言取值, 英文缺失/空白时回退中文 */
export function pick(pair: LocalePair): string {
  return locale.value === 'en' ? pair.en?.trim() || pair.zh : pair.zh
}

/**
 * 把「中文 -> { en }」这种扁平翻译表包成 pick 可用的取值器.
 *
 * 表里没登记的 key 直接原样返回 - 数据里出现新取值时界面先显示中文原文,
 * 而不是渲染成空白或 undefined.
 */
export function makePairGetter(
  table: Record<string, { en: string }>
): (key: string | undefined) => LocalePair {
  return (key) => {
    if (!key) return { zh: '' }
    const entry = table[key]
    return entry ? { zh: key, en: entry.en } : { zh: key }
  }
}

/**
 * 切换界面语言, 写不动 localStorage(隐私模式) 时本次会话内仍然生效.
 *
 * 写自己的 key 的同时必须清掉另一个, 保证任何时刻最多只留一条记录 -
 * 这是下面 readStoredLocale (以及 config.mts 里那份预设脚本) 能一眼判断语言的依据.
 */
export function setLocale(next: Locale) {
  locale.value = next
  try {
    localStorage.setItem(localeKeyOf(next), '1')
    localStorage.removeItem(localeKeyOf(next === 'zh' ? 'en' : 'zh'))
  } catch {
    /* 隐私模式下写不了, 忽略 */
  }
}

/** 在两种语言之间来回切, 给顶栏按钮用 */
export function toggleLocale() {
  setLocale(locale.value === 'zh' ? 'en' : 'zh')
}

/** 读一次持久化的偏好, 没有记录时跟随浏览器语言 */
export function readStoredLocale(): Locale {
  try {
    const zh = localStorage.getItem(localeKeyOf('zh')) === '1'
    const en = localStorage.getItem(localeKeyOf('en')) === '1'
    if (zh !== en) return en ? 'en' : 'zh'
  } catch {
    /* 读不到就按浏览器语言猜 */
  }
  return typeof navigator !== 'undefined' && !navigator.language.toLowerCase().startsWith('zh')
    ? 'en'
    : 'zh'
}

/*
 * 首帧就把语言定下来
 *
 * 这段代码在浏览器里是模块求值期执行的, 早于 Vue 挂载,
 * 所以不会出现「先用中文渲染, 再跳成英文」的闪动.
 * Node 侧跳过, SSR 因此固定输出中文 HTML, 与客户端水合不冲突.
 */
if (typeof window !== 'undefined') locale.value = readStoredLocale()

/**
 * 响应式地读取一个由语言决定的值
 *
 * 用法: `const label = useLocalized(() => text('enter'))`
 */
export function useLocalized<T>(getter: () => T): ComputedRef<T> {
  return computed(getter)
}
