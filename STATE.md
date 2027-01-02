# 博客状态

updated: 2027-01-02 · code: `e373ede`（最后一次改动站点代码/配置的提交；工作区干净）
> 判据：`git log -1 --format=%h -- admin tools scripts source/css source/js source/exercise source/ankicards source/wangan-cards _config.yml _config.butterfly.yml`
> （不含整个 `source`：只改文章/说说/图片的内容提交不算代码变动，早期判据会误报。
> `source/exercise` 在判据里，是因为它的 `data.js` 会随题库重新构建而变。）
> `master` 与 `origin/master` 是否同步，开工时自己看 `git status` / `git log`。

> 本文件只放**会过期**的事实：阶段 / 未完成 / 入口。
> 开工规矩、验证命令、「试过不行」清单见 [`AGENTS.md`](AGENTS.md)；配色/样式见 [`docs/agent/01-配色与样式.md`](docs/agent/01-配色与样式.md)，
> 内容与管理页见 [`docs/agent/02-内容与数据.md`](docs/agent/02-内容与数据.md)，
> 构建发布见 [`docs/agent/03-构建与发布.md`](docs/agent/03-构建与发布.md)。
>
> **每次会话收尾只需要改这一个文件的两节**，并更新首行。

## 阶段

- 技术栈：**Hexo 8 + Butterfly 5.7 + Everforest（hard 暗色）**；分支 `master`；站点名 **呜云的博客**
- 部署：**GitHub Pages**（`nitsugaoo.github.io`）+ **Cloudflare Workers**（`blog.wooyun.workers.dev`），
  push 后自动构建
- 页面结构：首页三栏（`source/js/home.js` 接管，数据来自 `/feed.json`）、文章库（`/library.json`）、
  **歌曲页 `/songs/`**、说说、关于、友链、标签、分类、**站内视频（`source/videos/`）**、
  **两个独立静态页 `/exercise/` `/ankicards/`**（不进 Hexo 渲染，`_config.yml` 的 `skip_render` 原样复制；原 `/wangan-cards/` 保留为兼容跳转页）
  （顶栏菜单精简为 首页 / 文章库 / 歌曲 / 友链；`/shuoshuo/` 与 `/about/` 保留路由但不再挂在顶栏）
- 字体：全站 **JetBrains Maple Mono**（子集化分片自托管：`tools/build-fonts.py` →
  `source/fonts/JetBrainsMapleMono/` + `source/css/fonts.css`），首屏只下 latin + han-site ≈ 362 KB
- 正文：**16px**（`custom.css` 十三节，只放大 `#article-container`；代码块钉回 14px）。
  **别去改 `font.global_font_size`** —— 那是全站 em 的基准，一改侧栏/三栏首页全跟着动
- 图片 / 视频：md 正文写相对路径 `../images/xxx`、`../videos/xxx`（`scripts/img-path.js`
  渲染时转 `/images/xxx`、`/videos/xxx`）；front-matter 的 `cover` / `avatar` 必须写绝对 `/images/xxx`
- **列表图片一律走缩略图**：`tools/make-thumbs.py` → `source/images/thumbs/*.webp`
  （长边 1000 / q82；现在 61 张 / 3.2 MB）。原图已批量压至长边 2400px / JPEG q85（99.0 MB → 15.8 MB；
  原最大 6144×8192 / 17 MB → 1800×2400 / 0.84 MB ← 已被 12-22 压缩取代），
  一条 9 张图的说说 61 MB → 首页现在 ≈ 1.4 MB。灯箱点开仍是原图
- **图片组按张数分档**：1 张完整显示 / 2 张两列 / 3 张三列 / 4 张 2×2 / 5 张以上九宫格
  （见 `custom.css` 第十一节）；已支持轻巧版自定义 DSL（`rows:1,2,3` + `ratio:auto|1/1|4/3|3/4|16/9|3/2` +
  单图 `object-position` 焦点），文章里可用前置注释 `<!-- layout: ... -->` 指定。`:has()` 数张数那套已删，
  改成渲染期加 `.ph-imgs--N` / `.ph-rows` class
- 本地管理页：`pnpm admin` → `http://127.0.0.1:5173`（文章 / 说说 / 歌单 / 图片 / 字体，
  顶栏区分 未保存 / 已保存未发布 / 已同步，可发布）。单张图片上限 **17 MB** ——
  `server.js` 的 `MAX_BODY_CHARS`（24 MB 字符 ≈ 17 MB 文件）与 `content.js` 的 `MAX_IMAGE_BYTES`
  **必须一起改**，只改一边不生效
- 最近完成（2027-01-02，`c841cd9` / `525a13b` / `e373ede`）：**修复管理页保存 UTF-8 乱码 + 自制友链卡片 + 作者卡整合网站信息 + 接入 Cloudflare Web Analytics**
  - **管理页 UTF-8 分片解码修复**（`c841cd9`）：`admin/server.js` 的 `readBody()` 改为按原始 `Buffer` 分片拼接后一次性 `utf8` 解码（原 `raw += chunk` 在 16 KB 边界劈裂 3 字节中文产生 `U+FFFD`）；
    还原 `TSCTF2026-WriteUp.md` 与 `机考第三次 题解.md` 共 3 处历史乱码（并重启了 `pnpm admin` 与 `pnpm server`）
  - **自制友链档案卡片**（`525a13b`，`source/css/custom.css` + `source/js/custom.js`）：覆写主题样式为两列等高 Grid（`≤640px` 单列），
    亚克力细边框圆角 `10px`、`56×56` 头像 hover 微放大、标题放开 2 行、自动提取域名与右上角 `↗` 图标、介绍文字不限行数完整换行（← 原两列仍单行截断 `90px` 限高，已被自制档案卡片取代，2027-01-02）
  - **作者卡整合网站信息**（`525a13b`）：全站隐藏独立的 `#aside-content .card-webinfo`（`_config.butterfly.yml` 保持开启供数据搬移，不蒜子 `id` 唯一）；
    非文章页作者卡三格改为 `文章（→ /library/） | 字数 | 浏览 PV` + 底行 `访客 UV · 更新 <相对时间>`（手机侧滑栏镜像三格）；
    文章页作者卡隐藏统计格与底行，只留头像 + 名字 + 座右铭（顶部 `#post-info` 已有本文统计）（← 原「文章·标签·分类」三格全部跳转 `/library/`，已被取代，2027-01-02）
  - **接入 Cloudflare Web Analytics**（`e373ede`，`_config.butterfly.yml` `inject.bottom`）：免 Cookie 统计，后台看真实报表；
    原计划自建 Umami（Neon + Vercel/Render），因短信/绑卡风控放弃；不蒜子暂留作者卡作装饰（参考性极低，本地/双域名会串号且不滤爬虫）
- 最近完成（12-31，`49bd92b` / `5146d58` / `1242724` / `563823e`）：
  - 页脚 `呜云` Logo 与管理页分屏/全屏预览修正已提交（`49bd92b`）
  - 发布《机考第三次 题解》《AI Agent 入门指南》，新增渲染修复与交互演示脚本（`hide-inline-fix.js`、`label-inline-fix.js`、`mermaid-fix.js`、`post-visibility.js` 及 `pascal-grid.js`、`getpath-demo.js`、`matrix-demo.js`、`merge2048-demo.js`），修复锚点跳转/快滑/刷新定位/目录抖动与图片占位；更新友链与重建字体子集
- 最近完成（12-22~23，`16c7a2f` / `f54dd32` + 工作区未提交 6 文件）：**管理页全面翻新 + 主站体检优化 + Logo / 自由排图器 / 目录序号开关**
  - **管理页 UI 翻新**（`admin/`）：接入主站 `JetBrains Maple Mono`（`/fonts.css` + `.woff2` 缓存 `max-age=86400` + preload）
    与 Everforest hard 暗/亮双主题；顶栏收敛为视图徽章 +「站点 ▾」下拉（含 `/ankicards/`、`/exercise/`）；
    文章左列表 sticky 独立滚动、右侧整页自然滚动 + 元信息默认折叠 + 工具条（插图/链接/代码块/分屏预览/全屏预览）；
    歌曲紧凑行按需展开、图片等高卡片 + 引用折叠 + 大图预览、友链两行卡片支持上下调序；
    全部 `prompt/confirm` 换成自定义 `.modal`；修复 `currentPostUrl()` 未匹配 `currentDraft` 与「生成站点」文案不一致；
    工作区待提交：修复全屏预览高度被普通态覆盖、分屏改 `grid` 严格 50/50（`admin/public/{app.js,style.css}` ← 已于 `49bd92b` 提交）
  - **主站体验与性能**：
    - 亮色模式 `--ef-bg3` 加深 `#edeada` → `#d6d0b8`，新增 `--ef-fg-on-green`（暗 `#2d353b` / 亮 `#fffbef`）
      替代 14 处硬编码 `#2d353b`；补充 `prefers-reduced-motion`；清理 `songs.js` 死函数与 `everforest.css` 重复节号
    - 首页封面 `feed.json` 改走 `thumbOf()`（省 ~3.5 MB）；`search.xml` 改 `format: striptags`（4.4 MB → 309 KB）；
      `wrangler.jsonc` 启用 `"not_found_handling": "404-page"`；页脚关闭框架/主题版本行（`footer.copyright.enable: false`）
    - 26 张超大原图压缩（99.0 MB → 15.8 MB）并重跑缩略图（61 张 / 3.2 MB）；`source/fonts` 子集已重建
    - 首页说说补齐与 `/shuoshuo/` 一致的完整 Markdown/高亮渲染管线（`scripts/library-data.js`），
      `home.js` 补 `bindCodeTools()` 复制按钮、筛选状态同步 `?kind=`、Giscus 展开加载提示；
      `custom.js` 复用 `window.__homeData` 去重 `/site.json` 请求
    - **歌词跨页续播**：`sessionStorage['wooyun-lyrics-state-v1']` 持久化曲目、进度与播放/暂停状态（同标签页不切歌）
    - **目录序号开关**（`f54dd32`）：默认隐藏 `.toc-number`，标题栏右侧新增 `#` 按钮按需显隐并存 `localStorage['wooyun-toc-number']`
    - **轻巧版自由排图器**：`scripts/img-group.js` 新增 `rows:` / `ratio:auto`（纯 JS 读图宽高）/ 焦点 `object-position` DSL，
      管理页说说与文章编辑器新增拖拽排图器弹窗
    - **艺术字 Logo**：顶栏改用 `source/img/logo-{dark,light}.svg`（精简横幅 `呜云の博客`，固定 `60px` 高度防滚动错位，
      `nav.display_title: false`）；页脚切换为两字紧凑版 `呜云`（`source/img/logo-full-{dark,light}.svg`，
      来自 `呜云.svg`，100px 高，居中置于版权上方；已于 `49bd92b` 提交）
- 最近完成（12-15，`1a8f9e4`）：**通用记忆卡 `/ankicards/`（Anki 导入/导出 + Everforest 双主题 + 公开卡组分享）**
  - 由原 `/wangan-cards/` 单文件升级为多卡组通用静态应用 `source/ankicards/`（Everforest hard 暗/亮双主题；暂不入顶栏菜单），
    `/wangan-cards/` 保留为兼容跳转页（携带 `?sync=` 参数自动跳往 `/ankicards/?deck=wangan`）
  - 数据与进度隔离：按 `deckId` 隔离多存档与打卡统计（`localStorage['ankicards-state-v1']` / `'ankicards-sync-v1'`），
    支持「考前突击（答对 N 次归档）」与「长期记忆（经典 SM-2）」双模式，首次启动自动无损迁移 `wangan-cards-v2` / `wangan-sync-v1`；
    浏览器端导入的卡组与媒体 Blob 存 IndexedDB（`ankicards-db`）
  - 浏览器端导入与渲染：按需懒加载本地 `vendor/`（`fflate` + `fzstd` + `sql.js` + `katex`），支持 `.apkg`
    （兼容 `anki2` / `anki21` / Anki 23.10+ Zstd `anki21b` + Protobuf 媒体映射）、`.txt/.tsv/.csv`、`.json/.zip`；
    支持还原 Anki Mustache 模板并将任意卡组配色/组件接管为 Everforest 双主题，支持 `[[...]]` 与 `{{cN::...}}` 挖空、安全 HTML 清洗、图片/音频 `[sound:]`、KaTeX
  - 公开分享卡组与 CLI 工具：新增 `tools/import-anki-deck.mjs` 与 `tools/export-anki-apkg.mjs`；
    `decks/index.json` 目前登记 `wangan`（121 张，`wangan.json` + `wangan.apkg`）与 `cet4-flags`
    （四级红蓝旗单词 319 张，补齐 `coherent`/`dispute`/`valve`/`bachelor`，`deck.json` + `cet4-flags.apkg`）
- 最近完成（12-04，`161e800`）：
  - **歌词与顶栏**：侧栏歌词卡改为首屏随机 + 播完自动随机切歌（`shuffle !== false` 池）、视窗 4 行
    且感想不再折叠；顶栏 `#nav` 左侧新增紧凑双语歌词 `#nav-lyrics`（暂停 → 换一首 → 米色歌名 → 双语歌词，
    与侧栏共享时钟，≤1050px 隐藏）；去掉切歌按钮 hover 旋转动画
  - **目录 / 首页体验**：`scripts/toc-zero.js` 让目录一级序号从 `0` 开始；顶栏去掉「说说」「关于」，
    首页说说卡片底部支持按需展开 Giscus（`library-data.js` 下发 `key`，沿用 `/shuoshuo?key=`）；
    首页顶部留白对齐两侧 `top: 88px`，`hide-aside` 同步隐藏左栏成居中单栏，明暗切换过渡统一 `.2s` 并空闲预加载另一壁纸
  - **管理页**：错误 toast 限宽换行并延长至 `6s`，发布失败同时刷新 git 状态
- 最近完成（11-28）：**管理页「发布」能推「已提交未推送」了** —— 原来 `/api/publish` 在工作区干净
  但 `ahead > 0` 时直接返回 ok，push 永远走不到（状态卡在「已保存 · 未发布（1 个提交）」）；
  现在无暂存改动也会 push，前端按 `pushed` 区分提示（不再假报「已推送」）
- 最近完成（11-24）：两个**独立静态页**——课程作品性质，不是博客正文
  - `/exercise/` 数分 159 题交互练习（数分 83 / 线代 76，含 19 道找错）+ 35 张技巧卡；
    产物在 `source/exercise/`（`data.js` 6 MB，构建期预渲染好的 KaTeX HTML，**别手改**），
    源码工程是 `~/Desktop/数学相关作业/quiz-build`（`node build.mjs --out <目录>`）。
    **期末可能整体下线**：`git rm -r source/exercise` + 删 `skip_render` 那行
  - `/wangan-cards/` 网安期中记忆卡：已于 12-15 升级并迁入 `/ankicards/?deck=wangan`（原路径保留兼容跳转与无损进度迁移）
- 最近完成（11-10）：**壁纸 + 亚克力**
  - 壁纸：`source/images/wallpaper-dark.webp`（538 KB）/ `wallpaper-light.webp`（88 KB），
    2560×1440 webp q72；`_config.butterfly.yml` 的 `background` 指向暗色那张（主题只支持一张），
    亮色由 `everforest.css` 第十七节覆盖 `#web_bg` 的 `background-image`（内联样式，必须 `!important`）
  - 遮罩：暗色从主题自带的 70% 压到 40%；亮色主题没遮罩，自己补 55% 米白；
    `#web_bg.bg-animation` 的 4s 淡入已关掉（否则首屏先空 4 秒）
  - 玻璃底：新增 `--ef-glass`（暗 `rgba(46,56,60,.72)` / 亮 `rgba(248,245,228,.74)`），
    `--card-bg` 指向它 —— 主题卡片全自动半透明
  - 模糊：`custom.css` 第十四节，`backdrop-filter: blur(16px) saturate(1.15)`；
    列表行（`.lib-item`）只半透明不加 blur，控件保持实色，窄屏降到 blur(10px)，
    `@supports not` 回退成不透明
  - 桌面验证过首页 / 文章页 / 文章库 / 说说页（暗色）+ 首页（亮色）共 5 张截图
  - 已推送：`c5a5a1e`（代码）+ `1c93709`（状态）；线上 CI 已 success
- 最近完成（11-09）：**图片组分档 + 列表缩略图 + 说说插图**（细节见 `docs/agent/01`）
  - `scripts/img-group.js`（Markdown 阶段包 `<div class="ph-imgs ph-imgs--N">`）+ `scripts/img-thumb.js`
    （HTML 阶段兜底 + 列表图换缩略图）；`tools/make-thumbs.py` 生成 `source/images/thumbs/`
  - 管理页说说卡片：「插入图片」内嵌图库面板 +「自动 / 单列 / 两列 / 三列 / 四列」下拉（写 YAML `layout`）
  - 顺手修 `line` 字段被写回 `shuoshuo.yml` 的 bug；`home.js` 时间流头像补 `no-lightbox`
  - **首屏重排 CLS 0.13 → 0.02**（剩 0.018 是歌词卡搬进吸附区那一下）
- 最近完成（10-31，`bb0e888`）：作者卡 / 手机侧滑栏的「文章·标签·分类」三格 → `/library/`
  （`custom.js` 的 `linkSiteDataToLibrary()`，两处 DOM 都要覆盖）；公告换行改由
  `custom.css` 的 `white-space: pre-wrap` 保住（`home.js` 用 textContent，不吃 `\n`）；
  favicon 换 `source/img/favicon-cloud.ico`；启用不蒜子（`busuanzi` 三开关 = true ← 统计格与独立 `card-webinfo` 已被 `525a13b` 整合进作者卡，真实流量统计由 `e373ede` 接入 Cloudflare Web Analytics，2027-01-02）
- 最近完成（10-30，`08a0bba`）：首屏提速（灯箱换本地文件 + 站点脚本 `defer` +
  `/feed.json`/`/site.json` 在 `<head>` 预取 `window.__homeData` + `home-pending` 期间画骨架；
  三栏出现 462→221ms）+ 正文字号 14→16px
- 更早：站内视频支持、全站换字体、说说页、文章库、歌曲页 —— 细节看 git log 与 `docs/agent/`

## 未完成

无。（原「亮色模式卡片边框几乎看不见」← 已通过亮色 `--ef-bg3: #d6d0b8` 与 `--ef-fg-on-green` 解决，2026-12-22。）

## 入口

| 项 | 位置 |
|---|---|
| 仓库 / 远端 | `~/blog` → `NitsugaoO/NitsugaoO.github.io`（**仓库名不能改**，否则发布路径变成子目录） |
| 配色权威 | `~/Projects/everforest-themes/themes/everforest/tokens.yaml`（本仓库只是应用方） |
| 自定义样式 | `source/css/everforest.css`（配色）、`source/css/custom.css`（非配色；5.5 节=首页骨架、十一节=图片组、十三节=正文字号） |
| 网页字体 | `tools/build-fonts.py` → `source/fonts/JetBrainsMapleMono/`、`source/css/fonts.css` |
| 壁纸 | `source/images/wallpaper-{dark,light}.webp` → `#web_bg`（开关在 `_config.butterfly.yml` 的 `background`，遮罩与亮色换图在 `everforest.css` 第十七节） |
| 亚克力 | `--ef-glass` / `--card-bg`（`everforest.css` 1.1 / 2.1）+ 模糊规则（`custom.css` 第十四节） |
| 列表缩略图 | `tools/make-thumbs.py` → `source/images/thumbs/`（增量清单 `tools/.thumb-manifest.json`，已 gitignore） |
| 图片组 / 缩略图改写 | `scripts/img-group.js`（Markdown 阶段分组）、`scripts/img-thumb.js`（HTML 阶段兜底 + 缩略图） |
| 媒体路径改写 | `scripts/img-path.js`（`../images/`、`../videos/` → 站点绝对路径；跳过代码块 / `{% raw %}` / 行内代码） |
| 站内视频 | `source/videos/`（原样复制到 `/videos/`）；**单文件 ≤ 25 MiB**，文件名不能以 `_` 开头 |
| 独立静态页 | `source/exercise/`（练习产物，**勿手改**；源码 `~/Desktop/数学相关作业/quiz-build`）、`source/ankicards/`（通用记忆卡：公开卡组在 `decks/`，本地转换导出工具 `tools/{import-anki-deck,export-anki-apkg}.mjs`）与 `source/wangan-cards/index.html`（兼容跳转页）；靠 `_config.yml` 的 `skip_render`（`exercise/**`、`ankicards/**`、`wangan-cards/**`）原样复制 |
| 灯箱（本地） | `source/js/vendor/fancybox.umd.min.js` + `source/css/fancybox.css` |
| 自定义行为 | `source/js/custom.js`、`source/js/home.js`、`source/js/library.js`、`source/js/songs.js` |
| 本地管理页 | `admin/`（`server.js` 后端、`content.js` 数据、`fonts.js` 字体、`public/app.js` 前端） |
| 站点脚本（要重启） | `scripts/*.js`（library-data / site-data / updated-from-git / custom-codeblock / img-path / img-group / img-thumb） |
| 数据文件 | `source/_data/{lyrics,shuoshuo,site,link}.yml` |
| 辅助脚本 | `scripts/sync.sh`（发布 / 重启预览 / 查色值残留） |
| 部署 | `.github/workflows/pages.yml`、`wrangler.jsonc`（CF，需 `NODE_VERSION=22`） |
