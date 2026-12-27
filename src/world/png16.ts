/**
 * PNG decoder for the height maps. Never goes through a canvas: some browsers add noise to
 * getImageData, and one wrong low byte would be a spike on the mountain.
 */
export interface DecodedPng {
  width: number;
  height: number;
  /** Bytes per pixel: 3 = RGB, 4 = RGBA. */
  bpp: 3 | 4;
  data: Uint8Array<ArrayBuffer>;
}

export interface DecodedHeights {
  width: number;
  height: number;
  heights: Float32Array<ArrayBuffer>;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_SIDE = 8192;

function fail(why: string): never {
  throw new Error(`PNG: ${why}`);
}

async function inflate(zlib: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  try {
    // 'deflate' is the zlib-wrapped format, which is what IDAT holds.
    const stream = new Blob([zlib]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    return fail(`damaged image data (${e instanceof Error ? e.message : String(e)})`);
  }
}

/** Undo the five scanline filters. `raw` is height * (1 filter byte + stride). */
function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array<ArrayBuffer> {
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    const filter = raw[src - 1]!;
    if (filter > 4) fail(`unknown filter ${filter} on row ${y}`);
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? out[row + i - bpp]! : 0;
      const up = y > 0 ? out[row + i - stride]! : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = i >= bpp && y > 0 ? out[row + i - stride - bpp]! : 0;
        // Signed on purpose: p may be negative or above 255.
        const p = left + up - corner;
        const da = Math.abs(p - left);
        const db = Math.abs(p - up);
        const dc = Math.abs(p - corner);
        guess = da <= db && da <= dc ? left : db <= dc ? up : corner;
      }
      out[row + i] = (raw[src + i]! + guess) & 0xff;
    }
  }
  return out;
}

export async function decodePng(buf: ArrayBuffer): Promise<DecodedPng> {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) fail('not a PNG file');
  const view = new DataView(buf);
  let width = 0;
  let height = 0;
  let bpp: 3 | 4 = 3;
  let ended = false;
  const parts: Uint8Array[] = [];
  for (let at = 8; !ended; ) {
    if (at + 12 > bytes.length) fail('file is cut short');
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = at + 8;
    if (body + length + 4 > bytes.length) fail(`file is cut short inside ${type}`);
    if (width === 0 && type !== 'IHDR') fail('IHDR must come first');
    if (type === 'IHDR') {
      if (length !== 13) fail('bad IHDR');
      width = view.getUint32(body);
      height = view.getUint32(body + 4);
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) fail(`bad dimensions ${width} x ${height}`);
      const [depth, colour, , , interlace] = bytes.subarray(body + 8, body + 13);
      if (depth !== 8) fail(`bit depth ${depth} is not supported`);
      if (colour !== 2 && colour !== 6) fail(`colour type ${colour} is not supported`);
      if (interlace !== 0) fail('interlacing is not supported');
      bpp = colour === 2 ? 3 : 4;
    } else if (type === 'IDAT') parts.push(bytes.subarray(body, body + length));
    else if (type === 'IEND') ended = true;
    at = body + length + 4;
  }
  if (parts.length === 0) fail('no image data');
  // One zlib stream may be cut anywhere between chunks: join first, inflate once.
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    joined.set(p, at);
    at += p.length;
  }
  const raw = await inflate(joined);
  if (raw.length !== height * (width * bpp + 1)) fail(`expected ${height * (width * bpp + 1)} bytes, got ${raw.length}`);
  return { width, height, bpp, data: unfilter(raw, width, height, bpp) };
}

/** Metres from the 16-bit value packed in R (high) and G (low). */
export async function decodeHeightPng(buf: ArrayBuffer, encMin: number, encMax: number): Promise<DecodedHeights> {
  const { width, height, bpp, data } = await decodePng(buf);
  const heights = new Float32Array(width * height);
  const k = (encMax - encMin) / 65535;
  for (let i = 0; i < heights.length; i++) heights[i] = encMin + (data[i * bpp]! * 256 + data[i * bpp + 1]!) * k;
  return { width, height, heights };
}
