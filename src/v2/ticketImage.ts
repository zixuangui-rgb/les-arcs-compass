/** The ticket as a picture for the chat: the same words in the same order, without the controls. */
import type { TicketView } from './meetupModel';

const SCALE = 3;
const WIDTH = 390;
const EDGE = 32;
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
}

export const ticketRows = (t: TicketView): Row[] => [
  ...(t.simulated ? [{ text: '演示', size: 17, leading: 24, bold: true }] : []),
  { text: t.place, size: 40, leading: 44 },
  { text: t.meetSpot, size: 17, leading: 24, above: 4 },
  { text: t.meetAt, size: 52, leading: 54, above: 32 },
  { text: t.waitUntil, size: 17, leading: 24, above: 32 },
  { text: t.fallback, size: 17, leading: 24 },
  { text: t.mover, size: 17, leading: 24 },
  { text: `${t.day} · 核对码 ${t.code}`, size: 13, leading: 18, above: 24, rule: true, quiet: true },
];

export async function drawTicket(ticket: TicketView): Promise<Blob | null> {
  // The canvas does not wait for a font by itself.
  await Promise.all(['400 40px B612', '700 17px B612'].map((f) => document.fonts.load(f))).catch(() => {});
  const rows = ticketRows(ticket);
  const height = rows.reduce((sum, r) => sum + (r.above ?? 0) + r.leading + (r.rule ? 12 : 0), EDGE * 2);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.scale(SCALE, SCALE);
  c.fillStyle = '#F7F5F0';
  c.fillRect(0, 0, WIDTH, height);
  c.textBaseline = 'middle';
  let y = EDGE;
  for (const r of rows) {
    y += r.above ?? 0;
    c.fillStyle = r.quiet ? '#2A3B4D' : '#121C26';
    if (r.rule) {
      c.fillRect(EDGE, y, WIDTH - EDGE * 2, 1 / SCALE);
      y += 12;
    }
    c.font = `${r.bold ? 700 : 400} ${r.size}px ${FONT}`;
    c.fillText(r.text, EDGE, y + r.leading / 2, WIDTH - EDGE * 2);
    y += r.leading;
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
