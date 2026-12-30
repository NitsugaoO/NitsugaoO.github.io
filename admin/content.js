/* ============================================================================
 * 管理页的数据层：读写仓库里的内容文件
 * ----------------------------------------------------------------------------
 * 只负责「文件 ↔ JS 对象」的转换，不认识 HTTP，也不做任何渲染。
 * 所有路径都从仓库根算，且只允许操作下面这份白名单里的文件。
 *
 * 约定：
 *   - 文章    source/_posts/*.md          front-matter + Markdown
 *   - 说说    source/_data/shuoshuo.yml   数组
 *   - 友链    source/_data/link.yml       数组（分组）
 *   - 站点    source/_data/site.yml       对象（announcement）
 *   - 侧栏    source/_data/widget.yml     对象（top/bottom 卡片）
 *   - 关于    source/about/index.md       front-matter + Markdown
 *
 * 写回格式刻意贴近手写习惯：
 *   - front-matter 用固定字段顺序 + flowLevel:1（数组保持 [a, b] 行内）
 *   - YAML 多行字符串自动用 | 块
 *   - 日期统一写成 "YYYY-MM-DD HH:mm:ss"（不带引号的解析结果会被
 *     js-yaml 变成 Date，这里用 UTC 分量还原字面量，保存前后值不变）
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const matter = require('gray-matter');
const yaml = require('js-yaml');

const ROOT = path.resolve(__dirname, '..');
const POSTS_DIR = path.join(ROOT, 'source/_posts');
const DRAFTS_DIR = path.join(ROOT, 'source/_drafts');
const DATA_DIR = path.join(ROOT, 'source/_data');
const ABOUT_FILE = path.join(ROOT, 'source/about/index.md');

/* 单张图片上限（上传 / 替换都走这个数）。
   与 server.js 的 MAX_BODY_CHARS 配套：前端用 base64 提交，字符数 ≈ 二进制 × 1.37，
   24 MB 的请求体约合 17 MB 的文件 —— 两边要一起改，单独调大这边不会生效。 */
const MAX_IMAGE_BYTES = 17 * 1024 * 1024;

/* front-matter 字段顺序（其余字段原样排在后面） */
const FM_ORDER = [
  'title', 'date', 'description',
  'categories', 'tags', 'katex', 'type', 'top', 'hidden', 'hide_home',
  'password', 'password_hint', 'cover',
  'top_img', 'course', 'source'
];

const DATA_FILES = {
  shuoshuo: path.join(DATA_DIR, 'shuoshuo.yml'),
  link: path.join(DATA_DIR, 'link.yml'),
  site: path.join(DATA_DIR, 'site.yml'),
  widget: path.join(DATA_DIR, 'widget.yml'),
  lyrics: path.join(DATA_DIR, 'lyrics.yml')
};

const LRC_DIR = path.join(ROOT, 'source/lrc');

/* ---- 基础工具 ---------------------------------------------------------- */

function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

function writeText(file, text) {
  /* 统一 UTF-8 + LF，避免和仓库里的 CRLF 混在一起 */
  fs.writeFileSync(file, text.replace(/\r\n/g, '\n'), 'utf8');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/* Date → 原文件的字面量格式。
   js-yaml 把 "2026-10-14 20:41:00" 解析成 UTC 的 20:41，
   所以用 UTC 分量还原，读入/写出值不变。 */
function formatDate(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (!(value instanceof Date)) return String(value);
  return (
    value.getUTCFullYear() + '-' +
    pad(value.getUTCMonth() + 1) + '-' +
    pad(value.getUTCDate()) + ' ' +
    pad(value.getUTCHours()) + ':' +
    pad(value.getUTCMinutes()) + ':' +
    pad(value.getUTCSeconds())
  );
}

/* Date → 本地字面量。
   用于「新建文章」这种场景：date 是本地当前时间，直接取本地分量。
   （从 YAML 读回来的 Date 要用 formatDate 的 UTC 分量，两者别搞混） */
function formatLocal(value) {
  return value.getFullYear() + '-' +
    pad(value.getMonth() + 1) + '-' +
    pad(value.getDate()) + ' ' +
    pad(value.getHours()) + ':' +
    pad(value.getMinutes()) + ':' +
    pad(value.getSeconds());
}

/* 把 front-matter 对象规范成「普通 JSON 值」，方便前端直接编辑 */
function normalizeFrontMatter(data) {
  const out = {};
  Object.keys(data).forEach(function (key) {
    const value = data[key];
    out[key] = value instanceof Date ? formatDate(value) : value;
  });
  return out;
}

function orderedFrontMatter(fm) {
  const out = {};
  FM_ORDER.forEach(function (key) {
    if (fm[key] !== undefined && fm[key] !== null && fm[key] !== '') out[key] = fm[key];
  });
  Object.keys(fm).forEach(function (key) {
    if (FM_ORDER.indexOf(key) !== -1) return;
    if (fm[key] === undefined || fm[key] === null || fm[key] === '') return;
    out[key] = fm[key];
  });
  return out;
}

function stringifyPost(fm, body) {
  const front = yaml.dump(orderedFrontMatter(fm), {
    lineWidth: -1,
    noRefs: true,
    flowLevel: 1        /* 数组保持 [a, b] 行内，和手写的 md 一致 */
  });
  const text = (body || '').replace(/^\n+/, '').replace(/\s+$/, '');
  return '---\n' + front + '---\n' + text + '\n';
}

function readYaml(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  const loaded = yaml.load(readText(file));
  return loaded === undefined || loaded === null ? fallback : loaded;
}

function writeYaml(file, data) {
  /* 数据文件用全 block 风格（flowLevel: -1）:
     说说/友链都是给人看的结构，行内 flow 会难读。 */
  writeText(file, yaml.dump(data, {
    lineWidth: -1,
    noRefs: true,
    flowLevel: -1
  }));
}

/* ---- 文章 -------------------------------------------------------------- */

/* 两个目录：_posts = 已发布，_drafts = 草稿（Hexo 默认不会生成草稿）。
   两边可能有同名文件，所以每条记录都带 status，前端用「status + file」区分。 */

/* Git 里该文件的最后提交时间（管理页只读展示用）。
   规则与站点的 scripts/updated-from-git.js 一致：手写 updated > git > date。
   缓存 key 带上 HEAD 和文件 mtime，轮询时不会反复跑 git。 */
const gitCache = new Map();

let fullHistory = null;

function hasFullHistory() {
  if (fullHistory !== null) return fullHistory;
  try {
    const out = execFileSync('git', ['rev-parse', '--is-shallow-repository'], {
      cwd: ROOT, encoding: 'utf8', timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    fullHistory = out !== 'true';
  } catch (e) {
    fullHistory = false;
  }
  return fullHistory;
}

function headCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: ROOT, encoding: 'utf8', timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch (e) {
    return '';
  }
}

function gitUpdated(file, isDraft, fullPath) {
  if (!hasFullHistory()) return null;

  let stat;
  try {
    stat = fs.statSync(fullPath);
  } catch (e) {
    return null;
  }

  const key = fullPath + '|' + stat.mtimeMs + '|' + headCommit();
  if (gitCache.has(key)) return gitCache.get(key);

  const rel = path.posix.join('source', isDraft ? '_drafts' : '_posts', file);
  let value = null;
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', rel], {
      cwd: ROOT, encoding: 'utf8', timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    if (out) value = new Date(out);
  } catch (e) {
    value = null;
  }

  gitCache.set(key, value);
  return value;
}

function readPostDir(dir, status) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(function (name) { return name.endsWith('.md'); })
    .map(function (name) {
      const full = path.join(dir, name);
      const parsed = matter(readText(full));
      const fm = normalizeFrontMatter(parsed.data);

      /* 手写 updated 优先，其次 git 提交时间，最后回退创建时间 */
      const fromGit = gitUpdated(name, status === 'draft', full);
      const updated = fm.updated
        ? fm.updated
        : (fromGit ? formatLocal(fromGit) : (fm.date || ''));

      return {
        file: name,
        status: status,                 /* published | draft */
        updated: updated,
        fm: fm,
        body: parsed.content.replace(/^\n+/, '')
      };
    });
}

function listPosts() {
  return readPostDir(POSTS_DIR, 'published').concat(readPostDir(DRAFTS_DIR, 'draft'));
}

function postDir(isDraft) {
  return isDraft ? DRAFTS_DIR : POSTS_DIR;
}

function postPath(file, isDraft) {
  /* 只允许 posts/drafts 下的 .md，防目录穿越 */
  const name = path.basename(String(file || ''));
  if (!/\.md$/i.test(name)) throw new Error('只允许 .md 文件');
  const dir = postDir(isDraft);
  const full = path.join(dir, name);
  if (!full.startsWith(dir + path.sep)) throw new Error('非法路径');
  return full;
}

function savePost(file, fm, body, isDraft) {
  const full = postPath(file, isDraft);
  writeText(full, stringifyPost(fm || {}, body));
  return { file: path.basename(full), status: isDraft ? 'draft' : 'published' };
}

function slugify(title) {
  return String(title || '未命名')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || '未命名';
}

function uniquePath(dir, base) {
  let full = path.join(dir, base + '.md');
  let i = 2;
  while (fs.existsSync(full)) {
    full = path.join(dir, base + '-' + i + '.md');
    i++;
  }
  return full;
}

function createPost(title, isDraft) {
  const dir = postDir(isDraft);
  fs.mkdirSync(dir, { recursive: true });

  const full = uniquePath(dir, slugify(title));
  const now = new Date();
  const fm = {
    title: String(title || '未命名'),
    date: formatLocal(now),
    description: '',
    categories: [],
    tags: [],
    katex: false
  };
  writeText(full, stringifyPost(fm, ''));
  return {
    file: path.basename(full),
    status: isDraft ? 'draft' : 'published',
    fm: fm,
    body: ''
  };
}

/* 草稿 → 已发布：移动到 _posts（等价于 hexo publish，但不用起 Hexo） */
function publishPost(file) {
  const src = postPath(file, true);
  if (!fs.existsSync(src)) throw new Error('草稿不存在');
  fs.mkdirSync(POSTS_DIR, { recursive: true });
  const dst = uniquePath(POSTS_DIR, path.basename(file, '.md'));
  fs.renameSync(src, dst);
  return { file: path.basename(dst), status: 'published' };
}

function deletePost(file, isDraft) {
  const full = postPath(file, isDraft);
  if (!fs.existsSync(full)) throw new Error('文件不存在');
  /* 不直接 rm：交给系统回收站，误删可恢复 */
  moveToTrash(full);
  return { file: path.basename(full), status: isDraft ? 'draft' : 'published' };
}

/* 重命名文章文件。
   ⚠️ permalink 是 :year/:month/:day/:title/，而 :title 取的是 slug，
   slug 默认就是文件名 —— 所以改文件名会改文章 URL（旧链接会 404）。
   front-matter 里写了 slug 的文章 URL 不受影响，返回值 keptUrl 会告诉前端。

   引用旧路径的地方（{% post_link %} / 手写的 URL）不自动改，只扫出来报告，
   由人来判断要不要动 —— 自动改短 slug 太容易误伤正文。 */
function renamePost(file, newName, isDraft) {
  const source = postPath(file, isDraft);
  if (!fs.existsSync(source)) throw new Error('文章不存在');

  const oldFile = path.basename(source);
  const requested = String(newName || '').trim();
  if (!requested) throw new Error('新文件名不能为空');
  /* 只能改文件名，不能靠改名把文件挪到别的目录 */
  if (/[\\/]/.test(requested)) throw new Error('只能改名，不能改目录（文件名里不要带 / 或 \\）');
  /* 非法字符必须在 basename 之前查：Windows 下 path.basename('a:b') 会返回 'b' */
  if (/[:*?"<>|]/.test(requested)) throw new Error('文件名不能包含 : * ? " < > |');
  const raw = path.basename(requested);
  if (!raw) throw new Error('新文件名不能为空');
  const next = /\.md$/i.test(raw) ? raw : raw + '.md';
  if (/[\\/:*?"<>|]/.test(next)) throw new Error('文件名不能包含 \\ / : * ? " < > |');
  if (next.charAt(0) === '.') throw new Error('文件名不能以点开头');
  if (next === oldFile) throw new Error('文件名没变');

  const dir = path.dirname(source);
  const target = path.join(dir, next);
  if (fs.existsSync(target)) throw new Error('同目录已有同名文件 ' + next);

  const keptUrl = hasSlugField(readText(source));
  fs.renameSync(source, target);

  return {
    file: next,
    oldFile: oldFile,
    status: isDraft ? 'draft' : 'published',
    keptUrl: keptUrl,
    refs: findPostRefs(path.basename(oldFile, '.md'))
  };
}

/* front-matter 里有 slug 的话，URL 其实钉在 slug 上，改名不影响链接 */
function hasSlugField(raw) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  return !!(m && /^slug\s*:/m.test(m[1]));
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* 找出引用了某篇文章的地方（它的对外路径由文件名决定） */
function findPostRefs(slug) {
  const out = [];
  if (!slug) return out;
  const postLinkRe = new RegExp('\\{%\\s*post_link\\s+[\'"]?' + escapeRegExp(slug) + '[\'"]?[\\s%]');
  const urlRe = new RegExp('\\/' + escapeRegExp(slug) + '\\/');
  const files = [];
  walkFiles(path.join(ROOT, 'source'), function (file) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (/^source\/(fonts|images|img)\//.test(rel)) return;
    if (TEXT_EXTS.test(file)) files.push(file);
  });
  files.forEach(function (file) {
    readText(file).split('\n').forEach(function (line, index) {
      if (postLinkRe.test(line) || urlRe.test(line)) {
        out.push({
          file: path.relative(ROOT, file).split(path.sep).join('/'),
          line: index + 1,
          text: line.trim().slice(0, 120)
        });
      }
    });
  });
  return out;
}

/* ---- 歌词（source/lrc/*.lrc） ----------------------------------------- */

function lrcPath(name) {
  const base = path.basename(String(name || ''));
  if (!/\.lrc$/i.test(base)) throw new Error('只允许 .lrc 文件');
  const full = path.join(LRC_DIR, base);
  if (!full.startsWith(LRC_DIR + path.sep)) throw new Error('非法路径');
  return full;
}

function readLrc(name) {
  const full = lrcPath(name);
  return fs.existsSync(full) ? readText(full) : '';
}

function writeLrc(name, text) {
  fs.mkdirSync(LRC_DIR, { recursive: true });
  writeText(lrcPath(name), String(text || ''));
  return { file: path.basename(String(name)) };
}

/* ---- 关于页 ------------------------------------------------------------ */

function readAbout() {
  if (!fs.existsSync(ABOUT_FILE)) return { fm: {}, body: '' };
  const parsed = matter(readText(ABOUT_FILE));
  return { fm: normalizeFrontMatter(parsed.data), body: parsed.content.replace(/^\n+/, '') };
}

function saveAbout(fm, body) {
  writeText(ABOUT_FILE, stringifyPost(fm || {}, body));
  return readAbout();
}

/* ---- 图片管理 ---------------------------------------------------------- */

const IMAGE_EXTS = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const TEXT_EXTS = /\.(md|markdown|ya?ml|js|css|json)$/i;

function walkFiles(dir, onFile, skipDir) {
  if (!fs.existsSync(dir)) return;
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDir && skipDir(full, entry.name)) return;
      walkFiles(full, onFile, skipDir);
    } else if (entry.isFile()) onFile(full);
  });
}

/* source/images/thumbs/ 是 tools/make-thumbs.py 生成的列表缩略图，
   不是用户素材：图库列表、引用扫描都要跳过，否则图库里每张图都变成两条。 */
function isThumbDir(full) {
  return path.basename(full) === 'thumbs'
    && path.basename(path.dirname(full)) === 'images';
}

function toSitePath(full) {
  return '/' + path.relative(path.join(ROOT, 'source'), full).split(path.sep).join('/');
}

/* 扫描所有文本文件，记录 /img/ 与 /images/ 路径出现在哪些文件的第几行 */
function collectImageRefs() {
  const refs = {};
  const scanFiles = [];

  walkFiles(path.join(ROOT, 'source'), function (file) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (rel.indexOf('source/img/') === 0 || rel.indexOf('source/images/') === 0) return;
    if (TEXT_EXTS.test(file)) scanFiles.push(file);
  }, isThumbDir);
  ['_config.yml', '_config.butterfly.yml'].forEach(function (name) {
    const file = path.join(ROOT, name);
    if (fs.existsSync(file)) scanFiles.push(file);
  });

  scanFiles.forEach(function (file) {
    const lines = readText(file).split('\n');
    lines.forEach(function (line, index) {
      const regex = /\/(?:img|images)\/[^\s"'()\[\]<>]+/g;
      let matched;
      while ((matched = regex.exec(line))) {
        const sitePath = matched[0].replace(/[),.;]+$/, '').split('?')[0];
        if (!refs[sitePath]) refs[sitePath] = [];
        refs[sitePath].push({
          file: path.relative(ROOT, file).split(path.sep).join('/'),
          line: index + 1
        });
      }
    });
  });

  return refs;
}

function listImages() {
  const refs = collectImageRefs();
  const images = [];

  ['source/img', 'source/images'].forEach(function (relRoot) {
    walkFiles(path.join(ROOT, relRoot), function (file) {
      if (!IMAGE_EXTS.test(file)) return;
      const sitePath = toSitePath(file);
      const stat = fs.statSync(file);
      images.push({
        path: sitePath,
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        refs: refs[sitePath] || []
      });
    }, isThumbDir);
  });

  images.sort(function (a, b) { return b.mtime.localeCompare(a.mtime); });
  return images;
}

function ensureInside(baseDir, full) {
  const normalized = path.normalize(full);
  if (normalized !== baseDir && normalized.indexOf(baseDir + path.sep) !== 0) {
    throw new Error('非法路径');
  }
  return normalized;
}

/* ---- 列表缩略图（tools/make-thumbs.py） --------------------------------
   原图（手机原图动辄 17 MB / 6144×8192）在列表里只是 100~300px 的格子，
   但浏览器照样要下载全尺寸、按原分辨率解码。这里在图片变动后调一次脚本，
   生成 source/images/thumbs/<同路径>.webp；脚本自身会判断是否真的需要重建。
   脚本挂了不算错——站点脚本找不到缩略图时会回退到原图。 */
const THUMB_SCRIPT = path.join(ROOT, 'tools', 'make-thumbs.py');
const THUMB_DIR = path.join(ROOT, 'source', 'images', 'thumbs');

/* 缩略图脚本用的 key：相对 source/images 的路径（source/img 下的不处理） */
function thumbKeyOf(sitePath) {
  const rel = String(sitePath || '').replace(/^\/+/, '');
  return rel.indexOf('images/') === 0 ? rel.slice('images/'.length) : '';
}

function thumbFileOf(sitePath) {
  const key = thumbKeyOf(sitePath);
  if (!key) return '';
  return path.join(THUMB_DIR, key.replace(/\.[^.\/]+$/, '.webp'));
}

function buildThumb(sitePath) {
  const key = thumbKeyOf(sitePath);
  if (!key) return false;
  try {
    execFileSync(process.env.PYTHON || 'python', [THUMB_SCRIPT, '--only', key], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120000
    });
    return true;
  } catch (err) {
    console.warn('[thumbs] 生成失败（不影响图片本身）：' + (err.message || err));
    return false;
  }
}

/* 全量重建（手动把图片拷进 source/images/ 时用；上传/替换/改名都会自动补单张） */
function buildAllThumbs(force) {
  const args = [THUMB_SCRIPT];
  if (force) args.push('--force');
  try {
    const output = execFileSync(process.env.PYTHON || 'python', args, {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 600000
    });
    const tail = String(output || '').trim().split('\n').slice(-2).join(' ');
    return { ok: true, message: tail };
  } catch (err) {
    const detail = String((err.stdout || err.message || '')).trim().split('\n').slice(-3).join(' ');
    throw new Error('缩略图生成失败：' + detail);
  }
}

function removeThumb(sitePath) {
  const file = thumbFileOf(sitePath);
  if (!file) return;
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[thumbs] 删旧缩略图失败：' + err.message);
  }
}

function saveImage(data, mime, dir) {
  const buf = Buffer.from(String(data || ''), 'base64');
  if (!buf.length) throw new Error('图片为空');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('图片超过 17 MB');

  const type = String(mime || '').toLowerCase();
  if (!/^image\//.test(type)) throw new Error('不是图片');

  const subtype = type.split('/')[1].split(';')[0];
  const ext = subtype === 'jpeg' ? 'jpg' : subtype.replace('svg+xml', 'svg');

  const targetRel = String(dir || 'images').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!/^(images|img)(\/|$)/.test(targetRel)) {
    throw new Error('只能上传到 source/images 或 source/img');
  }

  const sourceRoot = path.join(ROOT, 'source');
  const targetDir = ensureInside(sourceRoot, path.join(sourceRoot, targetRel));
  fs.mkdirSync(targetDir, { recursive: true });

  const hash = require('crypto').createHash('md5').update(buf).digest('hex').slice(0, 10);
  const name = hash + '.' + ext;
  const full = path.join(targetDir, name);
  if (!fs.existsSync(full)) fs.writeFileSync(full, buf);

  const sitePath = '/' + targetRel + '/' + name;
  buildThumb(sitePath);

  return { path: sitePath, size: buf.length };
}

/* 用新图覆盖旧图（路径不变，引用处自动生效）。
   格式必须和原文件一致，否则线上 MIME 会对不上。 */
function replaceImage(sitePath, data, mime) {
  const rel = String(sitePath || '').replace(/^\/+/, '');
  if (!/^(images|img)\//.test(rel)) throw new Error('只能替换图片');

  const sourceRoot = path.join(ROOT, 'source');
  const full = ensureInside(sourceRoot, path.join(sourceRoot, rel));
  if (!fs.existsSync(full)) throw new Error('图片不存在');

  const buf = Buffer.from(String(data || ''), 'base64');
  if (!buf.length) throw new Error('图片为空');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('图片超过 17 MB');

  const type = String(mime || '').toLowerCase();
  if (!/^image\//.test(type)) throw new Error('不是图片');

  const subtype = type.split('/')[1].split(';')[0];
  const ext = subtype === 'jpeg' ? 'jpg' : subtype.replace('svg+xml', 'svg');
  const oldExt = path.extname(full).slice(1).toLowerCase();
  if (ext !== oldExt) {
    throw new Error('新图是 ' + ext + '，原文件是 ' + oldExt + '，请换同格式图片');
  }

  fs.writeFileSync(full, buf);
  buildThumb(sitePath);   /* 覆盖后 size/mtime 都变了，脚本会重做这一张 */
  return { path: sitePath, size: buf.length };
}

/* 重命名图片：同目录改名 + 同步改掉所有引用它的文本文件。
   扩展名不允许变（改了线上 MIME 会对不上），没带扩展名时自动补原扩展名。 */
function renameImage(sitePath, newName) {
  const rel = String(sitePath || '').replace(/^\/+/, '');
  if (!/^(images|img)\//.test(rel)) throw new Error('只能重命名图片');

  const sourceRoot = path.join(ROOT, 'source');
  const full = ensureInside(sourceRoot, path.join(sourceRoot, rel));
  if (!fs.existsSync(full)) throw new Error('图片不存在');

  const oldExt = path.extname(full);
  let base = String(newName || '').trim();
  if (!base) throw new Error('新文件名不能为空');

  base = path.basename(base.replace(/\\/g, '/'));
  const givenExt = path.extname(base);
  if (!givenExt) base += oldExt;
  else if (givenExt.toLowerCase() !== oldExt.toLowerCase()) {
    throw new Error('扩展名不能改（原文件是 ' + oldExt + '）');
  }
  if (/[\\/:*?"<>|]/.test(base)) throw new Error('文件名不能包含 \\ / : * ? " < > |');
  if (base.charAt(0) === '.') throw new Error('文件名不能以点开头');

  const dir = path.dirname(full);
  const target = ensureInside(sourceRoot, path.join(dir, base));
  if (target === full) throw new Error('文件名没变');
  if (fs.existsSync(target)) throw new Error('同目录已有同名文件 ' + base);

  const oldSitePath = toSitePath(full);
  fs.renameSync(full, target);
  const newSitePath = toSitePath(target);

  /* 缩略图跟着改名（旧文件删掉，新名字重生成） */
  removeThumb(oldSitePath);
  buildThumb(newSitePath);

  /* 跟着改引用（只扫引用了旧路径的文件） */
  const refs = collectImageRefs()[oldSitePath] || [];
  const touched = {};
  let updatedFiles = 0;
  refs.forEach(function (ref) {
    if (touched[ref.file]) return;
    touched[ref.file] = true;
    const abs = path.join(ROOT, ref.file);
    if (!fs.existsSync(abs)) return;
    const text = fs.readFileSync(abs, 'utf8');
    const next = text.split(oldSitePath).join(newSitePath);
    if (next !== text) {
      fs.writeFileSync(abs, next);
      updatedFiles++;
    }
  });

  return {
    path: newSitePath,
    oldPath: oldSitePath,
    refs: refs.length,
    updatedFiles: updatedFiles
  };
}

/* 移到回收站。
   注意：npm 的 trash-cli 在本机实测会「静默失败」（exit 0 但文件不动），不敢用；
   改用 PowerShell 的 VisualBasic.FileIO.FileSystem（真进回收站、可还原、支持中文路径）。
   参数通过 CreateProcess 传 UTF-16，不受控制台代码页影响。 */
function moveToTrash(full) {
  const { spawnSync } = require('child_process');
  const literal = String(full).replace(/'/g, "''");
  const script = [
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('" + literal + "','OnlyErrorDialogs','SendToRecycleBin')"
  ].join('; ');

  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8'
  });
  if (result.error) throw new Error('调 PowerShell 失败：' + result.error.message);
  if (result.status !== 0) {
    const detail = String(result.stderr || '').trim().split('\n').slice(-3).join(' ');
    throw new Error('移入回收站失败：' + (detail || '退出码 ' + result.status));
  }
  if (fs.existsSync(full)) throw new Error('文件还在，移入回收站没有生效');
}

function deleteImage(sitePath) {
  const rel = String(sitePath || '').replace(/^\/+/, '');
  if (!/^(images|img)\//.test(rel)) throw new Error('只能删除图片');

  const sourceRoot = path.join(ROOT, 'source');
  const full = ensureInside(sourceRoot, path.join(sourceRoot, rel));
  if (!fs.existsSync(full)) throw new Error('图片不存在');

  moveToTrash(full);
  removeThumb(sitePath);
  return { path: sitePath };
}

/* ---- 一次性读取全部内容 ------------------------------------------------ */

/* 说说：在数据里附上每条在 YAML 里的行号，管理页的「VSCode」按钮
   才能用 code -g file:line 定位到对应条目。 */
function readShuoshuo() {
  const items = readYaml(DATA_FILES.shuoshuo, []);
  if (!Array.isArray(items)) return [];
  const text = readText(DATA_FILES.shuoshuo);
  const lines = [];
  text.split("\n").forEach(function (line, i) {
    if (/^- date:/.test(line)) lines.push(i + 1);
  });
  return items.map(function (item, i) {
    return Object.assign({}, item, { line: lines[i] || 1 });
  });
}

/* 歌单里的 added 可能被 YAML 解析成 Date，统一成 YYYY-MM-DD */
function normalizeLyrics(items) {
  if (!Array.isArray(items)) return [];
  return items.map(function (song) {
    var out = Object.assign({}, song);
    if (out.added instanceof Date) out.added = formatDate(out.added).slice(0, 10);
    else if (out.added) out.added = String(out.added).slice(0, 10);
    return out;
  });
}

function readAll() {
  return {
    posts: listPosts(),
    shuoshuo: readShuoshuo(),
    link: readYaml(DATA_FILES.link, []),
    site: readYaml(DATA_FILES.site, {}),
    lyrics: normalizeLyrics(readYaml(DATA_FILES.lyrics, [])),
    about: readAbout()
  };
}

/* ---- 导入 Markdown（含本地图片自动落盘与路径改写） -------------------- */

function safeDecodeRef(ref) {
  try {
    return decodeURIComponent(ref);
  } catch (e) {
    return ref;
  }
}

function normalizeImageRefKey(ref) {
  return safeDecodeRef(String(ref || '').trim())
    .split('#')[0]
    .split('?')[0]
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .toLowerCase();
}

function isRemoteOrSiteImage(ref) {
  const s = String(ref || '').trim();
  if (!s) return true;
  if (/^(https?:)?\/\//i.test(s)) return true;
  if (/^data:/i.test(s)) return true;
  if (/^\/(?:images|img)\//i.test(s)) return true;
  return false;
}

function mimeFromName(name) {
  const ext = path.extname(String(name || '')).toLowerCase();
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp'
  };
  return map[ext] || '';
}

function importPost(payload) {
  const filename = String((payload && payload.filename) || 'imported.md');
  const rawContent = String((payload && payload.content) || '').replace(/\r\n/g, '\n');
  const isDraft = !!(payload && payload.draft);
  const uploaded = Array.isArray(payload && payload.images) ? payload.images : [];

  if (!rawContent.trim()) throw new Error('Markdown 内容为空');

  /* 1. 逐张保存图片，建立「原始引用 key → 站点路径」映射 */
  const refToSitePath = new Map();
  const savedImages = [];
  const skippedImages = [];

  uploaded.forEach(function (img) {
    if (!img || !img.data) return;
    const mime = String(img.mime || '').toLowerCase() || mimeFromName(img.name || img.ref);
    if (!/^image\//.test(mime)) {
      skippedImages.push(img.ref || img.name || '未知文件');
      return;
    }
    const saved = saveImage(img.data, mime, 'images');
    savedImages.push(saved.path);
    const key = normalizeImageRefKey(img.ref || img.name);
    if (key) refToSitePath.set(key, saved.path);
  });

  function resolveUploaded(rawRef) {
    const clean = String(rawRef || '').trim();
    if (isRemoteOrSiteImage(clean)) return '';
    const key = normalizeImageRefKey(clean);
    if (refToSitePath.has(key)) return refToSitePath.get(key);
    return '';
  }

  /* 2. 解析 front-matter，缺失 title / date 时自动补齐 */
  const parsed = matter(rawContent);
  const fm = normalizeFrontMatter(parsed.data || {});
  let body = String(parsed.content || '').replace(/^\n+/, '');

  if (!fm.title) {
    /* 优先用原文件名作标题（很多笔记正文第一节是「# 前言」/「# 概述」，
       拿第一个 H1 当标题容易误伤）。 */
    fm.title = path.basename(filename, path.extname(filename)).trim() || '未命名';
  }
  if (!fm.date) {
    fm.date = formatLocal(new Date());
  }

  /* 3. 改写 front-matter 里的本地 cover（必须是绝对路径 /images/xxx） */
  if (fm.cover && !isRemoteOrSiteImage(fm.cover)) {
    const mapped = resolveUploaded(fm.cover);
    if (mapped) fm.cover = mapped;
  }

  /* 4. 改写正文里的本地图片引用（Markdown 图片与 HTML <img>，统一写成 ../images/xxx） */
  function toRelativePostImg(sitePath) {
    return '..' + sitePath;
  }

  /* 保护围栏代码块，避免误改示例代码里的图片语法 */
  const codeSlots = [];
  body = body.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, function (match) {
    codeSlots.push(match);
    return '<!--IMPORT_CODE_' + (codeSlots.length - 1) + '-->';
  });

  body = body.replace(/!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)([^)]*)\)/g, function (full, alt, target, tail) {
    const unwrapped = target.charAt(0) === '<' && target.charAt(target.length - 1) === '>'
      ? target.slice(1, -1)
      : target;
    const mapped = resolveUploaded(unwrapped);
    if (!mapped) return full;
    return '![' + alt + '](' + toRelativePostImg(mapped) + (tail || '') + ')';
  });

  body = body.replace(/<img\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>/gi, function (full, pre, quote, src, post) {
    const mapped = resolveUploaded(src);
    if (!mapped) return full;
    return '<img' + pre + 'src=' + quote + toRelativePostImg(mapped) + quote + post + '>';
  });

  body = body.replace(/<!--IMPORT_CODE_(\d+)-->/g, function (_, idx) {
    return codeSlots[Number(idx)];
  });

  /* 5. 写入 _posts 或 _drafts */
  const dir = postDir(isDraft);
  fs.mkdirSync(dir, { recursive: true });
  const baseName = slugify(path.basename(filename, path.extname(filename)) || fm.title);
  const full = uniquePath(dir, baseName);
  writeText(full, stringifyPost(fm, body));

  return {
    file: path.basename(full),
    status: isDraft ? 'draft' : 'published',
    fm: fm,
    savedImages: savedImages,
    skippedImages: skippedImages
  };
}

module.exports = {
  ROOT,
  DATA_FILES,
  readAll,
  listPosts,
  savePost,
  postPath,
  createPost,
  importPost,
  publishPost,
  deletePost,
  renamePost,
  readAbout,
  saveAbout,
  readYaml,
  writeYaml,
  readLrc,
  writeLrc,
  listImages,
  buildAllThumbs,
  saveImage,
  replaceImage,
  renameImage,
  deleteImage
};
