/**
 * 双语界面的自检: 真正跑一遍 Vue 渲染, 确认语言切换会改到界面上.
 *
 * 为什么值得单独写: check-data.mts 只验证数据层 (字段, 标签, 图标), 而「切语言」是纯客户端
 * 的响应式行为 - 文案查表, pick 回退, 标签翻译任何一环漏了响应式依赖, 构建都不会报错,
 * 只有用户点按钮时才会发现文字没变. 这里用 SSR 渲染出模板字符串, 等于把 index.md /
 * Layout.vue 的取值方式 (text() / pick() / format()) 在两种语言下各断言一遍.
 *
 * 用法: node --experimental-strip-types scripts/check-i18n.mts
 */
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { locale, pick, setLocale, type LocalePair } from '../.vitepress/theme/locale.ts'
import { tagValue, toWebTags } from '../.vitepress/theme/tags.ts'
import { format, text, UI_TEXT, type TextKey } from '../.vitepress/theme/uiText.ts'
import { parseCategoryFolder } from '../.vitepress/theme/sidebar.ts'

/** 断言失败要能让 CI 红掉, 所以自己记账而不是用 node:assert 的默认报错. */
let failures = 0

function check(label: string, actual: unknown, expected: unknown) {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? '✓' : '✖'} ${label}\n    actual: ${JSON.stringify(actual)}${ok ? '' : `\n    expect: ${JSON.stringify(expected)}`}`)
}

/** 一个条目: 中文规范值 + 空英文 (模拟当前数据文件的实际状态). */
const item = {
  name_cn: '蜜柑计划',
  name_en: '',
  description_cn: '蜜柑计划：新一代的动漫下载站',
  description_en: '',
  access: '代理',
  language: '中文',
  auth: '免注册'
}

/**
 * 留空 / 缺失的标签轴: 两者都不该渲染出 TAG.
 * access 留空串, auth 整段缺失, 只有 language 有值, 因此应当只剩一枚标签.
 */
const sparseItem = {
  name_cn: '占位',
  access: '',
  language: '英文'
}

/** 三个轴全空: 卡片上应当一枚 TAG 都没有, 而不是渲染出空白的胶囊. */
const bareItem = { name_cn: '占位', access: '', language: '', auth: '' }

/** 界面取值方式与 docs/index.md 完全一致: 把 *_cn / *_en 组装成 LocalePair 再 pick. */
const pairOf = (zh: unknown, en: unknown): LocalePair => ({
  zh: typeof zh === 'string' ? zh : '',
  en: typeof en === 'string' ? en : ''
})

/** 分类名的唯一来源是目录名, 这里就用真实目录名的解析结果. */
const illustration = parseCategoryFolder('4 - 插画(Illustration)')

/** 用一个组件把「模板里会渲染的东西」全部串起来. */
const App = {
  setup() {
    return () =>
      h('div', [
        h('span', { id: 'enter' }, text('enter')),
        h('span', { id: 'heroSub' }, text('heroSub')),
        h('span', { id: 'category' }, pick(illustration.label)),
        h('span', { id: 'categoryPlain' }, pick(parseCategoryFolder('3 - 美少女游戏').label)),
        h('span', { id: 'name' }, pick(pairOf(item.name_cn, item.name_en))),
        h('span', { id: 'desc' }, pick(pairOf(item.description_cn, item.description_en))),
        h('span', { id: 'enterAria' }, format(text('enterAria'), { name: pick(pairOf(item.name_cn, item.name_en)) })),
        h(
          'span',
          { id: 'tags' },
          toWebTags(item).map((tag) => `${pick(tag.label)}:${pick(tag.value)}`).join('|')
        ),
        // 留空 / 缺失的轴必须被跳过: 只剩一枚 language 标签
        h(
          'span',
          { id: 'sparseTags' },
          toWebTags(sparseItem).map((tag) => `${pick(tag.label)}:${pick(tag.value)}`).join('|')
        ),
        // 三个轴全空 -> 零枚标签 (渲染出空串, 而不是一个空胶囊)
        h(
          'span',
          { id: 'noTags' },
          toWebTags(bareItem).map((tag) => `${pick(tag.label)}:${pick(tag.value)}`).join('|')
        ),
        h('span', { id: 'untagged' }, pick(tagValue('access', '未登记的取值'))),
        // 英文有译文时要用英文, 验证「有则用, 无则回退」的两条分支都存在
        h('span', { id: 'translated' }, pick(pairOf('DeepSeek', 'DeepSeek AI'))),
        // 404 页 (整页加载, 没有顶栏, 所以文案必须自己随语言变)
        h('span', { id: 'notFoundTitle' }, text('notFoundTitle')),
        h('span', { id: 'notFoundText' }, text('notFoundText')),
        h('span', { id: 'backHome' }, text('backHome'))
      ])
  }
}

/** 从渲染结果里抠出一个 id 对应的文本. */
function extract(html: string, id: string): string {
  const match = new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)
  return match ? match[1] : ''
}

async function render(): Promise<string> {
  return renderToString(createSSRApp(App))
}

/* ---------------- 中文界面 ---------------- */

setLocale('zh')
console.log(`\n=== 界面语言：${locale.value} ===`)
const zh = await render()
check('按钮文案', extract(zh, 'enter'), '进入')
check('Hero 副标题', extract(zh, 'heroSub'), '资源导航 · 收藏、直达、免踩坑')
check('分类名（目录名里的中文）', extract(zh, 'category'), '插画')
check('分类名（目录名没写英文时也显示中文）', extract(zh, 'categoryPlain'), '美少女游戏')
check('站点名', extract(zh, 'name'), '蜜柑计划')
check('简介', extract(zh, 'desc'), '蜜柑计划：新一代的动漫下载站')
check('进入按钮的 aria', extract(zh, 'enterAria'), '访问 蜜柑计划（新窗口打开）')
check('标签', extract(zh, 'tags'), '访问方式:代理|界面语言:中文|账号要求:免注册')
check('留空/缺失的轴不渲染标签', extract(zh, 'sparseTags'), '界面语言:英文')
check('三个轴全空时没有任何标签', extract(zh, 'noTags'), '')
check('404 标题', extract(zh, 'notFoundTitle'), '页面走丢了')
check('404 正文', extract(zh, 'notFoundText'), '抱歉，你访问的页面不存在。')
check('404 返回按钮', extract(zh, 'backHome'), '返回首页')

/* ---------------- 英文界面 ---------------- */

setLocale('en')
console.log(`\n=== 界面语言：${locale.value} ===`)
const en = await render()
check('按钮文案', extract(en, 'enter'), 'Enter')
check(
  'Hero 副标题',
  extract(en, 'heroSub'),
  'Resource navigation · curated, direct, painless'
)
check('分类名（取目录名括号里的英文）', extract(en, 'category'), 'Illustration')
// 目录名没写英文 -> 必须回退中文, 而不是显示成空标题
check('分类名（缺英文回退中文）', extract(en, 'categoryPlain'), '美少女游戏')
// 没有英文译文 -> 必须回退中文, 而不是渲染成空白
check('站点名（无译文回退）', extract(en, 'name'), '蜜柑计划')
check('简介（无译文回退）', extract(en, 'desc'), '蜜柑计划：新一代的动漫下载站')
check('进入按钮的 aria', extract(en, 'enterAria'), 'Visit 蜜柑计划 (opens in a new tab)')
check('标签（中文取值翻译为英文）', extract(en, 'tags'), 'Access:Proxy|Interface language:Chinese|Account:No account')
check('留空/缺失的轴不渲染标签（英文）', extract(en, 'sparseTags'), 'Interface language:English')
check('三个轴全空时没有任何标签（英文）', extract(en, 'noTags'), '')
check('未登记取值的标签', extract(en, 'untagged'), '未登记的取值')
check('有英文译文时用英文', extract(en, 'translated'), 'DeepSeek AI')
check('404 标题', extract(en, 'notFoundTitle'), 'Page not found')
check('404 正文', extract(en, 'notFoundText'), 'Sorry, the page you are looking for could not be found.')
check('404 返回按钮', extract(en, 'backHome'), 'Back to home')

/* ---------------- 文案表体检: 中文条目里不许漏着英文 ---------------- */

/**
 * 「两种语言本来就该一样」的例外:
 *   - heroTitle: 站点名, 中英都是 SkyHome;
 *   - untranslated: 英文缺失时的提示, 中文界面下就该是空串.
 */
const SAME_IN_BOTH = new Set<TextKey>(['heroTitle', 'untranslated'])

/** 汉字区间; 中文条目里至少要有一个, 否则大概率是漏翻了 (直接把英文抄进 zh 行). */
const CJK = /[\u4e00-\u9fff]/

console.log('\n=== 文案表体检（中文条目必须真的是中文）===')
for (const key of Object.keys(UI_TEXT) as TextKey[]) {
  if (SAME_IN_BOTH.has(key)) continue
  // 404 正文曾经就是「zh 抄了英文」, 中文界面下永远显示一句英文:
  // 只看 zh !== en 是抓不到的 (抄的是英文, 两边一样), 所以这里直接找汉字.
  check(`文案 "${key}" 的中文里有汉字`, CJK.test(UI_TEXT[key].zh), true)
}

/* ---------------- 切回中文 ---------------- */

setLocale('zh')
const back = await render()
check('切回中文仍然正确', extract(back, 'enter'), '进入')

console.log(
  failures === 0
    ? '\n✓ 双语界面自检通过：两种语言下文案、分类、标签与回退行为都符合预期。'
    : `\n✖ 有 ${failures} 项不符合预期。`
)
if (failures > 0) process.exitCode = 1
