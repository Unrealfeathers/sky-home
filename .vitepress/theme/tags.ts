/**
 * 卡片的词汇表: 标签轴取值, 标签轴名, 以及它们的英文对照.
 *
 * 本文件会被打进浏览器包 (docs/index.md 直接 import), 因此这里只允许纯数据与纯函数:
 * 不得出现 node:* 模块, fs, path, 也不要 import sites.ts - 方向是 sites.ts -> tags.ts.
 *
 * 双语约定 (与 locale.ts 一致): 数据文件里 language / access / auth 的取值始终写中文,
 * 中文是规范语言; 英文只存在于本文件的对照表里, 不落进 JSON. 好处是数据语义唯一, 切换语言
 * 时也不用重写 JSON.
 *
 * 分类名不在本文件: 中英名直接写在目录名里 (`1 - 动画(Anime)`), 由 sidebar.ts 解析.
 */
// 带 .ts 后缀: Vite 与 Node 的 ESM 解析器都认 - tags.ts 既要被打进浏览器包, 也会被
// scripts/check-data.mts 用 node --experimental-strip-types 直接加载, 而 Node 的原生 ESM
// 不做扩展名补全, 省略后缀会在校验脚本里直接报 MODULE_NOT_FOUND.
import { makePairGetter, type LocalePair } from './locale.ts'

/** 卡片上的一枚标签: key 为字段名, value 为该条目的取值 (中英双语). */
export interface WebTag {
  key: string
  /** 标签轴名, 如「访问方式 / Access」, 用于 title 与读屏. */
  label: LocalePair
  /** 取值, 如「直连 / Direct」. 英文缺翻译时 en 为空, 由 locale.pick 回退中文. */
  value: LocalePair
}

/** 一个标签轴: 字段名, 轴名, 以及允许的取值 (中文规范值). */
export interface TagAxis {
  key: string
  label: LocalePair
  values: readonly string[]
}

/**
 * 取值 -> 英文对照.
 *
 * 只登记有意义的翻译; 漏登记的取值会原样显示中文 (makePairGetter 的行为), 因此这里少一条
 * 不会让页面崩, 只会让界面露出中文 - 比显示空白好定位.
 */
const VALUE_EN: Record<string, Record<string, { en: string }>> = {
  access: {
    直连: { en: 'Direct' },
    代理: { en: 'Proxy' }
  },
  language: {
    中文: { en: 'Chinese' },
    英文: { en: 'English' },
    中英: { en: 'Bilingual' },
    日文: { en: 'Japanese' }
  },
  auth: {
    免注册: { en: 'No account' },
    需注册: { en: 'Sign-up' }
  }
}

/** 每个轴的取值器, 按轴 key 缓存, 避免每次渲染都重建闭包. */
const valueGetters = new Map(
  Object.entries(VALUE_EN).map(([key, table]) => [key, makePairGetter(table)])
)

/**
 * 首页卡片上展示的 3 个标签轴, 数组顺序即展示顺序.
 *
 * 这是全站唯一的标签轴清单: 卡片只认这三个轴, 其它字段已从数据文件, schema 与本文件里删掉,
 * 不再保留备用轴.
 *
 * 三个轴都是可选的: 字段缺失或留空串都表示「这个轴没有信息」, toWebTags 直接跳过.
 *
 * 显式标注 TagAxis[] 而不是 `as const`: 后者会把 values 推成只读元组,
 * 传给按 readonly string[] 接收的校验逻辑时要额外处理.
 */
export const TAG_AXES: TagAxis[] = [
  {
    key: 'access',
    label: { zh: '访问方式', en: 'Access' },
    values: ['直连', '代理']
  },
  {
    key: 'language',
    label: { zh: '界面语言', en: 'Interface language' },
    values: ['中文', '英文', '中英', '日文']
  },
  {
    key: 'auth',
    label: { zh: '账号要求', en: 'Account' },
    values: ['免注册', '需注册']
  }
]

/**
 * 取某个轴里一个取值的双语形态.
 * 轴或取值没登记时返回原文本 (zh = en = 原文本), 界面不会出现空白.
 */
export function tagValue(axisKey: string, value: string): LocalePair {
  const getter = valueGetters.get(axisKey)
  return getter ? getter(value) : { zh: value, en: value }
}

/**
 * 按 TAG_AXES 的顺序取出一个条目的标签.
 *
 * 留空 (空串) 与字段缺失是同一件事: 这个轴没有信息, 直接跳过 -
 * 三个轴全空时返回空数组, 卡片上就一枚 TAG 都不渲染.
 */
export function toWebTags(item: object): WebTag[] {
  const record = item as Record<string, unknown>
  return TAG_AXES.flatMap(({ key, label }) => {
    const value = record[key]
    return typeof value === 'string' && value.length > 0
      ? [{ key, label, value: tagValue(key, value) }]
      : []
  })
}

