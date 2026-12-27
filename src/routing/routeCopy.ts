/**
 * The engine's hazards and notes, in the words of the signs. They are written for another voice, but they carry facts
 * that appear nowhere else, so nothing is dropped in silence: a sentence this file does not know is shown as it is.
 * Pure functions. The screen never reads `hazards` or `notes` itself.
 */
import { toClock } from '../engine/router.ts';
import type { ReturnPlan, RouteResult, RouteStep, SkiGraph } from '../engine/types.ts';

/** By key of `meta.hazardNotes`. Every name and every hour of the original has to be here: a test compares them. */
const HAZARD: Record<string, string> = {
  'vallee-de-larc-slip':
    "有缓坡，单板可能要单脚蹬。过了 Arc 1950 会落到谷底的 Comborcière，离 1600 更远。15:00 后回 1600，在 1950 停下，坐 Bois de l'Ours。",
  'vallee-de-larc-upper': '雪道很长，中间有缓坡，单板可能要单脚蹬。',
  'col-de-la-chal-ridge': '垭口迎风，中间一段几乎是平的，单板要单脚蹬。起风或起雾时不要停留。',
  'courbaton-flat':
    '沿 Route de Courbaton 林道，窄而平，单板可能要走路。林道一直落到 1600 村下方，图里没有缆索铁路中途站。勿滑下 1600 村口以下的林道。',
  'varet-transfer': '到顶后去 Aiguille Rouge 要步行换乘。只看风景就留在站内，站外是红道、黑道和未压雪的坡。',
  'aiguille-rouge-wind': '大风时常停运。上行末班 15:35，下行末班未核实。不滑黑道只能坐它下来，上去前先问工作人员下行末班。',
  'cachette-ridge-backside': '到顶后留在压雪道上。东边更高处是山脊，另一侧是 Comborcière 的陡坡，不通 1600。',
  'comborciere-top-backside': '上站在山脊上，去 1600 走西侧。背面的 Comborcière 和 Malgovert 是黑道或未压雪的坡。',
  'mont-blanc-crossing': '横过 Mont-Blanc 雪道。先停在边上，看清上方来人再过。',
};

const unique = (lines: readonly string[]) => [...new Set(lines)];
const plain = (text: string) => text.replaceAll('！', '。').replaceAll('…', '');

/** What to know about this step, one line per fact. Never folded away. */
export function hazardLines(graph: SkiGraph, step: RouteStep): string[] {
  const keys = new Map(Object.entries(graph.meta.hazardNotes).map(([key, text]) => [text, key]));
  return unique(step.hazards.map((text) => HAZARD[keys.get(text) ?? ''] ?? plain(text)));
}

/** null = said elsewhere on the same screen, next to the pattern that says where. */
type Rule = [pattern: RegExp, say: ((m: RegExpExecArray) => string) | null];

const NOTE_RULES: Rule[] = [
  // The hour in the original is the planner's guess, and no guess is printed as an hour.
  [/^没有核实过关闭时间，按 16:00 估算：(.+)。$/, (m) => `末班未核实：${m[1]}。`],
  [/^末班下行时间没有核实。/, () => '下行末班未核实，上去前先问工作人员。'],
  [/^到了以后最晚 (\d\d:\d\d) 就要坐缆车往下走。$/, (m) => `到达后最晚 ${m[1]} 坐缆车下行。`],
  [/^按慢速 (\d\d:\d\d) 到，那时已经赶不回 UCPA 了。$/, (m) => `按慢速 ${m[1]} 到，那时赶不回 UCPA。`],
  [/^按慢速算，这条路滑到一半天就黑了。/, () => '按慢速算，途中天会黑。今天别走。'],
  [/^到了以后，按你选的难度滑不回来，要坐缆车下行或 Navette 回家。/, () => '到达后滑不回 UCPA，要坐缆车下行或 Navette。出发前先问末班。'],
  [/^到了以后，按你选的难度没有查到回 UCPA 的路。$/, () => '到达后没有查到回 UCPA 的路。'],
  [/^这条路有平路，单板/, () => '有平路，单板要单脚蹬一段。'],
  // The way home.
  [/^下车的 Gare Routière 离 UCPA 约 420 m，一路上坡。/, () => '下车的 Gare Routière 离 UCPA 约 420 m，一路上坡，步行约 17 分钟。'],
  [/^先坐缆车下行。/, () => '先坐缆车下行。现在去问下行末班。'],
  [/^不想再坐缆车也行：走回去约 (\d+) 分钟，一路上坡。$/, (m) => `不坐缆车：走回去约 ${m[1]} 分钟，一路上坡。`],
  [/^午后别在这边久留/, () => '午后别在这边久留，回程要连坐几部缆车。'],
  [/^别顺着 Vallée de l.Arc 滑过 Arc 1950/, () => "别顺着 Vallée de l'Arc 滑过 Arc 1950，下面是谷底的 Comborcière，离 1600 更远。"],
  // `returnSignpost` says these two, and the rescue numbers stand right there as links.
  [/^(?:Villaroger|Peisey-Vallandry) 没有到 1600 的免费班车。/, null],
  [/^班车站的准确位置没有核实/, null],
  [/^雪道救援 \+33/, null],
];

function noteOf(text: string): string[] {
  for (const [pattern, say] of NOTE_RULES) {
    const m = pattern.exec(text);
    if (m) return say === null ? [] : [say(m)];
  }
  return [plain(text)];
}

/** Notes on the way to a place. */
export const routeNoteLines = (route: RouteResult): string[] => unique(route.notes.flatMap(noteOf));

/** Notes on the way home: those of the plan, then those of its route. */
export const returnNoteLines = (plan: ReturnPlan): string[] => unique([...plan.notes, ...(plan.primary?.notes ?? [])].flatMap(noteOf));

/**
 * The line above a way to a place: when to leave it again. The plan starts at the *bottom* of a run, so for a run the
 * line has to say so: whoever still stands at its top at that hour is late.
 */
export function leaveAgainLine(plan: ReturnPlan, isRun: boolean): string | null {
  const then = isRun ? '滑到底后' : '到达后';
  const latest = plan.latestDepartureMinutes === null ? null : `最晚 ${toClock(plan.latestDepartureMinutes)} `;
  switch (plan.status) {
    case 'home':
      return null;
    case 'walk_home':
      return `${then}走回 UCPA，约 ${plan.primary?.totalMinutes ?? 0} 分钟`;
    case 'navette':
      return `${then}${latest === null ? '' : `${latest}动身，`}坐 Navette 回 UCPA`;
    default:
      return `${then}${latest === null ? '可滑回 UCPA' : `${latest}动身回 UCPA`}`;
  }
}
