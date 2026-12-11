import type { Platform } from './support.js';

export type AppState = 'idle' | 'starting' | 'running' | 'stopped' | 'error';

/** Status names (FR-128, TD-110). Each state also has its own colour and icon in styles.css. */
export const STATE_LABELS: Record<AppState, string> = {
  idle: '未开始',
  starting: '正在启动…',
  running: '正在听',
  stopped: '已停止',
  error: '出错',
};

export const MESSAGES = {
  micDenied: '无法使用麦克风：权限被拒绝。请在浏览器中允许本页面使用麦克风后，再次点击“开始”。',
  micNotFound: '无法使用麦克风：未检测到可用的麦克风设备。请接入麦克风后，再次点击“开始”。',
  micUnavailable: '无法使用麦克风：麦克风当前不可用。请检查设备后，再次点击“开始”。',
  interrupted: '翻译已中断，请稍后重新开始。',
  /** Clicking “开始” could not reach the service (014 R1, LF-001). */
  startUnreachable: '连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。',
  /** The start request was refused by the per-client rate limit (014 R4, LF-004). */
  startThrottled: '请求过于频繁，请稍候再点击“开始”。',
  /** Shown when recognition silently stopped in 系统声音 mode (IR-003, TD-705). */
  stalled: '翻译已中断：语音识别已停止输出结果。请点击“开始”并重新选择共享内容，重新开始翻译。',
  unsupported: '当前浏览器不支持麦克风采集，请使用最新版的桌面浏览器打开本页面。',
  shareCancelled:
    '未开始翻译：没有选择共享内容，或共享授权被拒绝。请再次点击“开始”，在弹窗中选择标签页或整个屏幕，打开共享音频后点击“分享”。',
  shareBlocked:
    '未开始翻译：浏览器或系统阻止了共享。请点击地址栏左侧的站点设置图标，检查是否允许本页面共享屏幕；macOS 用户还需在“系统设置 → 隐私与安全性 → 屏幕与系统录音”中允许当前浏览器，然后再次点击“开始”。',
  shareFailed: '无法开始共享，请重试；如仍失败，请改为共享正在播放的标签页。',
  shareEnded: '共享已结束，翻译已停止。如需继续，请点击“开始”并重新选择共享内容。',
  systemUnsupported:
    '当前浏览器不支持采集系统声音。请使用 Windows 或 macOS 上最新版的 Chrome 或 Edge 打开本页面；也可以改选“麦克风”。',
  pipUnsupported: '当前浏览器不支持悬浮字幕小窗。请使用 Windows 或 macOS 上最新版的 Chrome 或 Edge。',
  pipOpen: '弹出字幕小窗',
  pipClose: '关闭字幕小窗',
  pipTitle: '中文字幕小窗',
} as const;

/** Final caption shown when a sentence's translation is still not Chinese after one retranslation (FR-307, TD-309). */
export const UNTRANSLATED_NOTICE = '（此句未能翻译成中文）';
/** 012 TD-1209: label of a sentence whose final translation failed; its recognized text follows. */
export const FAILED_CAPTION_LABEL = '这句没能翻译';
/** 012 TD-1207: export line prefix of a failed sentence, followed by its recognized text. */
export const EXPORT_FAILED_PREFIX = '【这句没能翻译】原文：';

/**
 * Chinese names of the source language in the export (015 FR-004, TD-1503), keyed by the primary language subtag;
 * regional variants are not told apart. Any other valid code is written as the code itself (FR-005).
 */
export const EXPORT_LANGUAGE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  en: '英语',
  zh: '中文',
  ja: '日语',
  ko: '韩语',
});

/** Written when recognition gave no usable language for the sentence (015 FR-006). */
export const EXPORT_LANGUAGE_UNKNOWN = '语言未识别';

const SHARE_NO_AUDIO_PREFIX = '所选的共享内容没有包含声音，无法翻译。';
const SHARE_NO_AUDIO_RETRY = '然后再次点击“开始”。';

/** E-103: names the share choices that do carry audio on the user's platform. */
export function shareNoAudioMessage(platform: Platform): string {
  const tab = '选择“标签页”并选中正在播放的标签页，保持“同时分享标签页中的音频”处于打开状态';
  const advice =
    platform === 'windows' || platform === 'other'
      ? `请${tab}；或选择“整个屏幕”并打开“同时分享系统音频”，`
      : `请${tab}（在当前系统上共享窗口或整个屏幕通常采集不到声音），`;
  return SHARE_NO_AUDIO_PREFIX + advice + SHARE_NO_AUDIO_RETRY;
}

/** Team glossary panel wording, taken from the approved prototype round 2 (plan §6.3). */
export const GLOSSARY_MESSAGES = {
  title: '术语表',
  intro: '全团队共用一份。翻译时遇到“原文”，字幕使用这里的“中文译法”。保存后，之后新出现的字幕马上按新译法翻译；已经显示的字幕不变。',
  refresh: '刷新',
  refreshTitle: '重新读取，查看别人刚做的修改',
  close: '关闭术语表',
  searchLabel: '查找术语',
  searchPlaceholder: '按原文或译法查找',
  add: '新增术语',
  addFirst: '新增第一条术语',
  listLabel: '术语列表',
  colSource: '原文 ↑',
  colTarget: '中文译法',
  colActions: '操作',
  edit: '修改',
  delete: '删除',
  save: '保存',
  cancel: '取消',
  sourceLabel: '外语原文',
  targetLabel: '希望的中文译法',
  help: [
    '英文等字母不区分大小写（apollo 与 Apollo 视为同一原文）。',
    '按完整的词匹配，例如 “Helix” 不会匹配 “Helixa” 中的一部分。',
    '想让某个词保持原样不翻，把译法写成原文即可（如 Kubernetes → Kubernetes）。',
  ],
  emptyTitle: '术语表还没有术语',
  emptyText: ['把会上常出现的产品名、项目代号、人名等加进来，', '翻译时会固定使用你填写的中文译法。'],
  loading: '正在读取术语表…',
  loadErrorTitle: '术语表读取失败',
  loadErrorText: '网络或服务暂时不可用。字幕照常翻译，不受影响。',
  retry: '重试',
  noResult: (q: string) => `没有找到包含“${q}”的术语。`,
  sourceEmpty: '请填写原文（不能为空或只有空格）',
  targetEmpty: '请填写中文译法（不能为空或只有空格）',
  sourceTooLong: (n: number) => `原文最多 100 个字符，现在是 ${n} 个`,
  targetTooLong: (n: number) => `中文译法最多 100 个字符，现在是 ${n} 个`,
  duplicate: (source: string, target: string) => `该原文已存在：“${source} → ${target}”（英文字母不区分大小写），同一原文只能有一条`,
  saved: (source: string, target: string) => `已保存“${source} → ${target}”。之后新出现的字幕按此译法翻译，已显示的字幕不变。`,
  deleted: (source: string) => `已删除“${source}”。之后的新字幕不再按此译法翻译，已显示的字幕不变。`,
  listeningHint: '识别提示词从下次点击“开始”起按最新术语表设置。',
  goneOnSave: '这条术语已被别人删除，你的修改没有保存。术语表已刷新为最新内容。',
  goneOnDelete: (source: string) => `“${source}”已被别人删除。术语表已刷新为最新内容。`,
  saveFailed: '保存失败：网络或服务暂时不可用。填写的内容已保留，请再点“保存”重试。',
  deleteFailed: (source: string) => `删除“${source}”失败：网络或服务暂时不可用，请重试。`,
  refreshed: '已刷新，术语表已是最新内容。',
  refreshFailed: '术语表仍然读取失败，请稍后重试。',
  count: (total: number) => `共 ${total} 条（最多 500 条）`,
  countFound: (shown: number) => `找到 ${shown} 条，`,
  countFull: '。已达上限，不能再新增；请先删除不再使用的术语。',
  fullOnSave: '术语表已达 500 条上限，不能再新增；请先删除不再使用的术语。',
  deleteTitle: '删除这条术语？',
  deleteText: '删除后，之后的新字幕不再按这个译法翻译；已经显示的字幕不变。删除后不能撤销。',
  deleteConfirm: '删除',
  discardTitle: '放弃未保存的修改？',
  discardText: '你正在新增或修改的术语还没有保存。关闭后，填写的内容不会保留。',
  discardKeep: '继续编辑',
  discardConfirm: '放弃并关闭',
} as const;
