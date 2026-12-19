/**
 * 只落本机的两份数据：settings.json（用户意图）与 personal.json。
 *
 * 字段集合以 ARCHITECTURE §5.2 为准，本文件是它的机器可执行版本，两者必须一致。
 * 「上次成功的端点」不在这里 —— 那是机器维护的高频状态，归 `discovery.json`（ADR-002 L1）。
 * 一个事实只允许一个写入点，settings.json 只放用户意图。
 */

import { z } from 'zod';
import { IsoDateTimeSchema, SCHEMA_VERSION } from './common.ts';
import { GroupListSchema } from './group.ts';

export const WindowHotkeysSchema = z.object({
  toggleSidebar: z.string().default('Ctrl+B'),
  tabTeam: z.string().default('Ctrl+E'),
  tabPersonal: z.string().default('Ctrl+Q'),
  focusSearch: z.string().default('Ctrl+F'),
  refresh: z.string().default('F5'),
  openSettings: z.string().default('Ctrl+,'),
  toggleEdit: z.string().default('Ctrl+Shift+E'),
  publish: z.string().default('Ctrl+Enter'),
  newEntry: z.string().default('Ctrl+N'),
});

/** 应用内快捷键默认值（全局唤起热键走 OS 注册，不在此列）。 */
export const WINDOW_HOTKEY_DEFAULTS: WindowHotkeys = {
  toggleSidebar: 'Ctrl+B',
  tabTeam: 'Ctrl+E',
  tabPersonal: 'Ctrl+Q',
  focusSearch: 'Ctrl+F',
  refresh: 'F5',
  openSettings: 'Ctrl+,',
  toggleEdit: 'Ctrl+Shift+E',
  publish: 'Ctrl+Enter',
  newEntry: 'Ctrl+N',
};

export type WindowHotkeys = z.infer<typeof WindowHotkeysSchema>;

export const SettingsSchema = z.object({
  /** 本机文件由本应用独占写入，缺失时按当前版本补齐即可；线上报文体则一律严格必填。 */
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  /** 默认 member：不显式开启就不起服务、不开防火墙依赖，这是安全的默认值。 */
  role: z.enum(['admin', 'member']).default('member'),
  /** L0 手动覆盖，也是迁移到独立服务器的开关。null = 走自动发现。 */
  serviceUrl: z.string().nullable().default(null),
  autoLaunch: z.boolean().default(true),
  trayEnabled: z.boolean().default(true),
  hotkey: z.string().min(1).default('Ctrl+Space'),
  /**
   * 本机程序搜索热键（OS 级，2026-10-24 用户拍板）：打开快捷窗口并直接进入「本机程序」范围。
   * 'none' = 不注册。与 hotkey 是两个独立的键，注册失败只影响自己那一行。
   * 默认 Ctrl+Alt+F；Ctrl+Shift+F 被 VS Code / JetBrains 等大量使用，不宜做全局默认。
   */
  searchHotkey: z.string().min(1).default('Ctrl+Alt+F'),
  pollIntervalMs: z.int().min(5_000).max(300_000).default(30_000),
  /** 多选连锁启动的每步间隔（用户定稿 2026-10-05：默认 800ms，可在设置调节）。 */
  chainIntervalMs: z.int().min(300).max(5_000).default(800),
  /** 管理员解锁后闲置多久自动退出编辑态（PRD §14.1 / ADR-006）。 */
  editIdleTimeoutMs: z.int().min(30_000).max(7_200_000).default(600_000),
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  /**
   * 应用内快捷键（窗口内 keydown 匹配，非 OS 级注册）。空串 = 禁用该键。
   * 全局唤起热键（OS 级）单独存放在 hotkey 字段。
   */
  hotkeys: WindowHotkeysSchema.default(WINDOW_HOTKEY_DEFAULTS),
  /**
   * 主题色（accent）：只用于 7 处点缀（选中竖条/tint 底、Logo、卡片左缘条、focus 环、开关、徽标），
   * 画布/卡片/正文永远是中性灰。6 位 hex；派生色（hover/text/tint）由渲染层运行时计算。
   */
  // eslint-disable-next-line no-restricted-syntax -- 默认值即品牌青蓝；它是数据（用户可改的设置项），样式引用一律走派生后的 --accent*。
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#106696'),
  /**
   * 打开网页用哪个浏览器：**本机可执行文件路径**；null = 系统默认浏览器（默认值，行为不变）。
   * 指定的浏览器失效（卸载/移动）时回落系统默认并提示——不回写这个字段（用户的选择留着）。
   */
  browserExe: z.string().nullable().default(null),
  /** 侧栏折叠：true = 侧栏完全消失（非图标栏形态）。持久化，跨会话恢复。 */
  sidebarCollapsed: z.boolean().default(false),
  /**
   * 命名刻意不是 `telemetryUpload`：关闭它必须**停止本地记录并清空未发送缓冲**，
   * 不是"只停上行、继续本地记"（AC-18）。写成 upload 会被读成只控制上传。
   */
  telemetryEnabled: z.boolean().default(true),
  /** null = 隐私说明未确认。此状态下必须零记录、零上报（AC-18）。 */
  telemetryNoticeAckedAt: IsoDateTimeSchema.nullable().default(null),
  /**
   * 主页公告提醒（2026-10-17）：管理员发布新公告时，在右下角提示一次（每篇只提示一次）。
   * 关掉只是不再弹提示——公告本身仍在主页上，随时能看。
   */
  announcementNotify: z.boolean().default(true),
  /**
   * 「最近打开」是否包含未加入入口的打开项（2026-11-18）：
   * 开（默认）= 通过 TeamLaunch 打开成功的本机程序、文件夹、网页与整条连锁也进最近打开；
   * 关 = 只显示入口记录，且不再新增这类记录（已存的保留，重新开启后恢复）。
   * 最近记录本身仍只存渲染层 localStorage，不进 settings.json、不跨机同步。
   */
  recentIncludeUnlisted: z.boolean().default(true),
  /**
   * 自动检查更新（2026-10-17，O-07）：开（默认）= 启动约 8 秒后检查一次、此后每 15 分钟一次
   * （睡眠唤醒 / 网络恢复补查，10 分钟节流）；关 = 不再自动访问更新源（GitHub / 局域网镜像），
   * 只有手点「检查更新」才发请求。
   *
   * 为什么给开关：更新检查是本项目**常态化的第三方外网出口**（SECURITY.md 第 5 条）。
   * 企业内网若不允许任何此类访问，"默认静默失败"不如给一个诚实的选择——关掉就等于零请求。
   */
  autoCheckUpdates: z.boolean().default(true),
  /**
   * 全局快捷窗口的不透明度（2026-10-19 用户要求："增加半透明调节功能，比如调到 0.8"）。
   * 整数百分比，60–100，默认 100（不透明＝行为不变）。只作用于面板窗口，不动主窗口。
   */
  paletteOpacity: z.int().min(60).max(100).default(100),
  /** 界面缩放（百分比）。浏览器式缩放：窗口不变，字体与内部 UI 等比放大重排。 */
  uiZoom: z.int().min(80).max(150).default(100),
  /**
   * 主窗口搜索浮层的底部遮罩（2026-11-15 用户拍板）：
   * 'dim' = 变暗（默认，深色半透明 + 自上而下渐入）；
   * 'frost' = 毛玻璃＋变暗（再多一层 backdrop-filter blur，底下内容更"退后"）。
   * 只作用于主窗口搜索态；纯毛玻璃档并入 frost 不单列。
   */
  searchBackdrop: z.enum(['dim', 'frost']).default('dim'),
  /**
   * 主窗口搜索「打开后自动关闭窗口」（2026-12-19 用户要求）：默认 false。
   * 关 = 通过空格/回车/点击打开后主窗口保持不关；开 = 与快捷窗口一致，
   * 打开成功后自动收起主窗口（托盘开启隐藏 / 关闭时最小化，不退出进程）。
   */
  searchAutoClose: z.boolean().default(false),
  /**
   * 团队 / 个人页横幅的撤回延迟（2026-11-15 用户拍板）：鼠标移开后等这么久再收起横幅
   * （自动收起的 1.7s 倒计时不变）。设置·通用四档可选，夹紧 0.5–2s 不放开。
   */
  pageHintLeaveMs: z.int().min(500).max(2000).default(1000),
  /**
   * 老连锁一次性迁入收藏的标记（1.9.0）：1.9.0 之前保存的连锁没有收藏记录，
   * 升级后第一次跑把还没进收藏的连锁补进收藏，然后置 true——
   * 用户之后手动取消的收藏不会被再次补回。
   */
  chainFavoritesMigrated: z.boolean().default(false),
  /**
   * 卡片删除动效（2026-11-15 用户从 10 机制演示中选定 6 种做成设置项）：
   * dissolve=像素溶解（默认，30 小块乱序闪烁消失）／rgb=RGB 三通道爆散／crt=CRT 关机压扁亮线／
   * melt=熔化下滴／burn=烧灼扫描／tiles=方块爆飞。作用于个人与团队编辑态的删除。
   */
  deleteFx: z.enum(['dissolve', 'rgb', 'crt', 'melt', 'burn', 'tiles']).default('dissolve'),
  /**
   * 应用内快捷键覆盖表：动作 id → 加速器串（如 'Ctrl+Shift+E'）。
   * 只存**用户改过**的动作，未出现的动作跟随内置默认（shared/app-hotkeys.ts）；
   * 空串 = 用户显式解绑。格式由录制器保证，匹配在渲染层完成。
   */
  appHotkeys: z.record(z.string(), z.string()).default({}),
  /** 自增即可让全部图标缓存失效，无需逐个删文件。 */
  iconCacheVersion: z.int().min(1).default(1),
  /** 个人导入遇到 ID 冲突时的策略（AC-15：禁止静默覆盖）。 */
  deletedConflictPolicy: z.enum(['ask', 'skip', 'overwrite', 'copy']).default('ask'),
});

export const PersonalConfigSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  updatedAt: IsoDateTimeSchema.optional(),
  groups: GroupListSchema,
});

export type Settings = z.infer<typeof SettingsSchema>;
export type PersonalConfig = z.infer<typeof PersonalConfigSchema>;
