import path from 'node:path'
import { defineConfigWithTheme } from 'vitepress'
import { listCategoryFolders, parseCategoryFolder } from './theme/sidebar'
import { UI_TEXT } from './theme/uiText'
import type { SkyHomeThemeConfig } from './theme/types'

// VitePress 以 CJS 求值 config 文件 (其 dist 内部即以 __dirname 定位资源), 故这里可用 __dirname.
const docsDir = path.resolve(__dirname, '../docs')

/** 站点名; Layout.vue 的 syncDocument 拼标题时用的也是它 (site.title). */
const SITE_TITLE = 'SkyHome'

/** 三态主题的持久化 key; Layout.vue 里的切换按钮读写的是同一个 key. */
const APPEARANCE_KEY = 'vitepress-theme-appearance'

/**
 * 首屏预设脚本: 定主题 + 定语言.
 *
 * 不能写进 head 数组: VitePress 把自带的 check-dark-mode 脚本 push 在用户 head 之后, 而 Vite
 * 注入的样式 <link> 又排在更前, 深色用户会先看到一帧白屏. 所以改用 transformHtml 把脚本插到
 * </head> 最前. 这段 JS 是字符串, 不参与类型检查, 因此尽量写短.
 *
 * lang 的两个 key ('sk-home-lang' / 'sk-home-lang-en') 与判定规则必须与 theme/locale.ts 的
 * localeKeyOf / readStoredLocale 完全一致: 这里定的是服务端渲染出来的 <html lang>, 客户端
 * 模块求值期会再读一次同一份记录纠正语言. 两边漂移的后果是「HTML 声明中文, 界面显示英文」,
 * 英文用户每次刷新都会闪一下.
 *
 * 语言判定: 两条记录里恰好有一条为 '1' 时用它; 一条都没有, 或两条都有 (旧版本只写不清留下的
 * 矛盾状态) 时按浏览器语言猜.
 */
const APPEARANCE_BOOT = `<script>(()=>{try{const e=localStorage.getItem(${JSON.stringify(
  APPEARANCE_KEY
)})||'auto',d=e==='dark'||(e==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.add(d?'dark':'light');const z=localStorage.getItem('sk-home-lang')==='1',n=localStorage.getItem('sk-home-lang-en')==='1',k=z!==n?(n?'en':'zh'):((navigator.language||'').toLowerCase().startsWith('zh')?'zh':'en');document.documentElement.lang=k==='en'?'en':'zh-CN'}catch(e){}})();</script>`

/**
 * 404 页的静态 head.
 *
 * 这一页几乎全是客户端渲染的 (GitHub Pages 对不存在的路径直接吐 404.html, 里面的
 * <div id="app"> 是空的), 服务器发出的 HTML 里可见文字就只有 title 和 description -
 * 而 VitePress 内置的 404 页面数据是英文 ("404 | Welcome" / "Not Found"),
 * 会在标签页, 搜索结果与分享卡片上露出.
 *
 * 整站 SSR 固定输出中文 (见 locale.ts), 这里换上中文, 与客户端 Layout.vue 的 syncDocument
 * 用同一份文案. 直接取 .zh: 这里是构建期代码, 没有也不需要语言状态.
 */
function localizeNotFoundHead(html: string): string {
  return html
    .replace(
      /<title>[\s\S]*?<\/title>/,
      `<title>${UI_TEXT.notFoundTitle.zh} - ${SITE_TITLE}</title>`
    )
    .replace(
      /<meta name="description" content="[^"]*">/,
      `<meta name="description" content="${UI_TEXT.notFoundText.zh}">`
    )
}

export default defineConfigWithTheme<SkyHomeThemeConfig>({
  lang: 'zh-CN',
  title: SITE_TITLE,
  titleTemplate: 'Welcome',
  description: 'An navigation site.',

  /*
   * 关掉 VitePress 自带的深色模式脚本, 改由上面的预设脚本负责.
   *
   * 内置脚本只会给 <html> 加 .dark, 不为「显式选了浅色」加任何类, 于是「系统深色 + 用户选
   * 浅色」时, 样式里的 prefers-color-scheme 媒体查询仍会把页面染黑. 三态切换必须自己控制类名.
   */
  appearance: false,

  head: [['link', { rel: 'icon', href: '/favicon.png' }]],

  srcDir: 'docs',

  transformHtml(code, _id, ctx) {
    const html = code.replace(/<head(\s[^>]*)?>/i, (match) => match + APPEARANCE_BOOT)
    // 404 页额外把内置的英文 title / description 换成中文 (见 localizeNotFoundHead)
    return ctx.page === '404.md' ? localizeNotFoundHead(html) : html
  },

  themeConfig: {
    /*
     * 分类顺序与首页条目的解析规则一致 (同为「数字 - 名称」前缀排序).
     *
     * 本站是自定义主题, themeConfig 的形状由 SkyHomeThemeConfig 定义 (见 theme/types.ts),
     * 因此用 defineConfigWithTheme 而不是默认的 defineConfig - 后者会按内置主题把 sidebar
     * 当作 SidebarItem[] 校验, 与本站的分类列表形状对不上.
     *
     * 这里存的是分类 id (目录名去掉数字前缀后的中文名), 不是显示名: id 同时充当侧栏高亮的
     * 键, 首页分类锚点和 data 的索引键, 必须永远同一个值, 所以不随界面语言变化. 中英显示名
     * 一并从目录名解析出来随 label 传给界面, 全站只有目录名这一处来源.
     */
    sidebar: listCategoryFolders(docsDir).map((folder) => {
      const { id, label } = parseCategoryFolder(folder)
      return { id, label }
    })
  },

  sitemap: {
    hostname: 'https://skyhome.top'
  }
})
