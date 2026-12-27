/** The ticket as a picture for the chat: the same words in the same order, without the controls. */
import type { TicketView } from './meetupModel';

const SCALE = 3;
const WIDTH = 390;
const EDGE = 32;
const ROOM = WIDTH - EDGE * 2;
const FONT = '"B612", BlinkMacSystemFont, "PingFang SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

interface Row {
  text: string;
  size: number;
  leading: number;
  bold?: boolean;
  quiet?: boolean;
  /** Space above, in px. */
  above?: number;
  rule?: boolean;
  /** Size and leading for a text that is too wide: a smaller name before a broken one. */
  narrow?: { size: number; leading: number };
}

export const ticketRows = (t: TicketView): Row[] => [
  ...(t.simulated ? [{ text: '演示', size: 17, leading: 24, bold: true }] : []),
  { text: t.place, size: 40, leading: 44, narrow: { size: 28, leading: 32 } },
  { text: t.meetSpot, size: 17, leading: 24, above: 4 },
  { text: t.meetAt, size: 52, leading: 54, above: 40 },
  { text: t.waitUntil, size: 17, leading: 24, above: 40 },
  { text: t.fallback, size: 17, leading: 24 },
  { text: t.mover, size: 17, leading: 24 },
  { text: `${t.day} · 核对码 ${t.code}`, size: 13, leading: 18, above: 32, rule: true, quiet: true },
];

const fontOf = (r: Pick<Row, 'size' | 'bold'>) => `${r.bold ? 700 : 400} ${r.size}px ${FONT}`;

/** Breaks between Chinese characters and between words, never inside a French name. */
function wrap(text: string, width: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const piece of text.match(/[^\s\u3000-\u9fff\uff00-\uffef]+|\s+|[\s\S]/g) ?? []) {
    if (line && width((line + piece).trimEnd()) > ROOM) {
      lines.push(line.trimEnd());
      line = piece.trimStart();
    } else line += piece;
  }
  return line.trimEnd() ? [...lines, line.trimEnd()] : lines;
}

/**
 * Every row at its true width. fillText() with a maximum squeezes the letters together, and a name that is squeezed no
 * longer looks like the one on the sign. `measure` takes a CSS font and a text and returns CSS px.
 */
export function layoutRows(rows: readonly Row[], measure: (font: string, text: string) => number): Row[] {
  return rows.flatMap((r) => {
    const fitted = r.narrow && measure(fontOf(r), r.text) > ROOM ? { ...r, ...r.narrow } : r;
    return wrap(r.text, (text) => measure(fontOf(fitted), text)).map((text, i) => (i === 0 ? { ...fitted, text } : { ...fitted, text, above: 0, rule: false }));
  });
}

export async function drawTicket(ticket: TicketView): Promise<Blob | null> {
  // The canvas does not wait for a font by itself.
  await Promise.all(['400 40px B612', '700 17px B612'].map((f) => document.fonts.load(f))).catch(() => {});
  const canvas = document.createElement('canvas');
  const c = canvas.getContext('2d');
  if (!c) return null;
  const rows = layoutRows(ticketRows(ticket), (font, text) => {
    c.font = font;
    return c.measureText(text).width;
  });
  const height = rows.reduce((sum, r) => sum + (r.above ?? 0) + r.leading + (r.rule ? 12 : 0), EDGE * 2);
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  c.scale(SCALE, SCALE);
  c.fillStyle = '#F7F5F0';
  c.fillRect(0, 0, WIDTH, height);
  c.textBaseline = 'middle';
  let y = EDGE;
  for (const r of rows) {
    y += r.above ?? 0;
    c.fillStyle = r.quiet ? '#2A3B4D' : '#121C26';
    if (r.rule) {
      c.fillRect(EDGE, y, ROOM, 1 / SCALE);
      y += 12;
    }
    c.font = fontOf(r);
    c.fillText(r.text, EDGE, y + r.leading / 2);
    y += r.leading;
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
