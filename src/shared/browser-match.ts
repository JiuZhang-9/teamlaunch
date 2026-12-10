/**
 * 「设置里的浏览器 exe」→「它的 Chromium 用户数据目录」（2026-12-04，1.12.0）。
 *
 * 搜索书签需要知道读哪个浏览器的 Bookmarks 文件，而设置里存的是 exe 路径
 * （`settings.browserExe`），书签探测得到的是数据目录（`...\User Data`）。
 * Chromium 没有把"数据目录"写进 exe，两边只能按目录/文件名对应——这里就是这个纯映射：
 *
 *  - 先把路径拆成有辨识度的片段（去掉 Program Files / Application / Users / AppData
 *    这类通用段与版本号），再做归一比较（小写、去符号）；
 *  - 产品段（路径最后一段）权重更高；包含关系也算（qianwenapp ↔ qianwen）；
 *  - 分数太低（< 3）判为没匹配上——宁可没书签，也不读错一个浏览器（隐私与正确性都重要）。
 *
 * 放 shared 是为了让门禁用真实路径样例验证；主进程只负责把探测结果喂进来。
 */

export interface BrowserDataDirLike {
  /** 浏览器显示名（Google Chrome / Tabbit Browser …）。 */
  name: string;
  /** 用户数据目录（`...\User Data` 或 Opera 那种宿主目录）。 */
  dir: string;
}

/** 路径里没有辨识度的段（含安装/用户目录层级）。 */
const GENERIC = new Set([
  'c', 'd', 'e', 'f',
  'program files', 'program files (x86)', 'programs', 'programdata',
  'users', 'appdata', 'local', 'locallow', 'roaming',
  'application', 'app', 'apps', 'bin', 'current', 'resources',
  'user data', 'userdata',
]);

/** 归一：小写，只留字母/数字/汉字。 */
function norm(token: string): string {
  return token.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
}

function isVersionLike(token: string): boolean {
  return /^\d+([._-]\d+)*$/.test(token.trim());
}

/** 路径 → 有辨识度的归一片段（去重、保持原顺序）。 */
export function pathTokens(path: string): string[] {
  const out: string[] = [];
  for (const raw of path.split(/[\\/]+/)) {
    const lower = raw.trim().toLowerCase();
    if (lower.length === 0 || isVersionLike(lower)) continue;
    /* 盘符（`c:`）归一后就是 `c`——必须在归一后再比一次通用表，否则单字母段会互相命中。 */
    const token = norm(lower.replace(/\.exe$/i, ''));
    if (token.length === 0 || GENERIC.has(token) || out.includes(token)) continue;
    out.push(token);
  }
  return out;
}

/** 两段的相似分：相等最重，包含次之（只在都够长时算，避免单字母/短段命中一切）。 */
function pairScore(a: string, b: string): number {
  if (a.length < 3 || b.length < 3) return 0;
  if (a === b) return 6;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 3;
  return 0;
}

/**
 * 在探测到的浏览器数据目录里，挑出与 `exe` 最匹配的那一个。
 * 没有可信匹配时返回 null（调用方据此如实返回"没找到书签来源"）。
 */
export function pickBrowserDataDir(
  exe: string | null | undefined,
  browsers: readonly BrowserDataDirLike[],
): BrowserDataDirLike | null {
  const raw = typeof exe === 'string' ? exe.trim() : '';
  if (raw.length === 0 || browsers.length === 0) return null;
  const exeTokens = pathTokens(raw);
  if (exeTokens.length === 0) return null;
  const exeName = norm((raw.split(/[\\/]/).pop() ?? '').replace(/\.exe$/i, ''));

  let best: { browser: BrowserDataDirLike; score: number } | null = null;
  for (const browser of browsers) {
    const dirTokens = pathTokens(browser.dir);
    if (dirTokens.length === 0) continue;
    let score = 0;
    for (const e of exeTokens) {
      for (const d of dirTokens) score += pairScore(e, d);
    }
    /* 产品名（路径最后一段）权重更高：Google\Chrome\Application 与
       Local\Google\Chrome\User Data 的产品段都是 chrome，这一对最能说明"是同一个浏览器"。 */
    const product = pairScore(exeTokens[exeTokens.length - 1] ?? '', dirTokens[dirTokens.length - 1] ?? '');
    score += product;
    /* 显示名兜底（部分浏览器 exe 名与目录名差别大，显示名却一致）。 */
    const nameToken = norm(browser.name);
    if (nameToken.length >= 4 && (nameToken.includes(exeName) || exeName.includes(nameToken))) score += 2;
    if (score > (best?.score ?? 0)) best = { browser, score };
  }

  return best !== null && best.score >= 3 ? best.browser : null;
}
