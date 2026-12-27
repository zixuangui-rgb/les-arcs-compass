/**
 * All GLSL of the scene. Every tunable number is written in from terrain-meta.json `look`, the same
 * source scripts/bake-terrain-v2.py and scripts/render-lookdev-v2.py read.
 * Colours are mixed in linear light and encoded to sRGB by encode(), never by three.
 */
import { FWD, type Look, type PaletteName } from './frame';

const RAD = Math.PI / 180;

export function hexLinear(hex: string): [number, number, number] {
  const c = (i: number) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [c(0), c(1), c(2)];
}

const f = (v: number) => {
  const s = Number(v.toPrecision(9)).toString();
  return /[.e]/.test(s) ? s : `${s}.0`;
};
const vec = (v: readonly number[]) => `vec3(${v.map(f).join(', ')})`;
const colour = (hex: string) => vec(hexLinear(hex));

export function sunVector(look: Look): [number, number, number] {
  const a = look.sunAzimuthDeg * RAD;
  const e = look.sunElevationDeg * RAD;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

export const PIGMENT = {
  blue: '#1459B3', green: '#1B7A43', red: '#B3262B', black: '#121820', lift: '#2B3642', trace: '#9FB4D6',
  squadA: '#1A4D3E', squadB: '#B54524', borderSun: '#F8F9FA', borderShade: '#FFFFFF'
} as const;

const NAMES: Record<PaletteName, string> = {
  skyZenith: 'SKY_ZENITH', skyHorizon: 'SKY_HORIZON', mistWarm: 'MIST_WARM', snowSun: 'SNOW_SUN', snowGraze: 'SNOW_GRAZE',
  snowShadeSky: 'SNOW_SKY', snowShadeDeep: 'SNOW_DEEP', rockSun: 'ROCK_SUN', rockShade: 'ROCK_SHADE',
  spruceSun: 'SPRUCE_SUN', spruceShade: 'SPRUCE_SHADE', ochre: 'OCHRE'
};

/** How far the picture gives way to the row of words in the sky while it is lifted. */
const ROOF_MIST = 0.74;

/** Sky, air, veil and output. 04 section 3.2. `cameraPosition` is declared by three. */
function airChunk(look: Look): string {
  const { haze, topAir, veil } = look;
  return /* glsl */ `
uniform vec2 uRes;
uniform vec4 uCrop;
uniform vec2 uHome;
uniform float uVeilTop;
uniform float uVeilFull;
uniform float uVeilY;
uniform float uLift;     // share of the screen height that the picture has moved up

const vec2 FWD = vec2(${f(FWD.x)}, ${f(FWD.z)});
${(Object.keys(NAMES) as PaletteName[]).map((k) => `const vec3 ${NAMES[k]} = ${colour(look.palette[k])};`).join('\n')}

// Composed screen height, 0 = top, 1 = bottom. Follows the crop, so zooming keeps the sky in place.
float composedS() {
  return uCrop.y + (1.0 - gl_FragCoord.y / uRes.y) * uCrop.w;
}

float skyStop(float s) {
  if (s < 0.065) return 0.28 * max(s, 0.0) / 0.065;
  if (s < 0.250) return 0.28 + 0.38 * (s - 0.065) / 0.185;
  return 0.66 + 0.34 * min((s - 0.250) / 0.030, 1.0);
}

vec3 airColor(float s) {
  // Mean of three points: no Mach bands at the stops.
  float t = (skyStop(s - 0.012) + skyStop(s) + skyStop(s + 0.012)) / 3.0;
  return mix(mix(SKY_ZENITH, SKY_HORIZON, t), MIST_WARM, smoothstep(0.28, 0.36, s));
}

// ink = 1: line pigment, exempt from the global haze nearby so that #1459B3 stays #1459B3.
vec3 airOver(vec3 c, vec3 wp, float s, float ink) {
  float d = distance(cameraPosition, wp);
  float a = dot(wp.xz - uHome, FWD);
  float e = max(a - ${f(haze.startA)}, 0.0);
  float T = exp(-d / ${f(haze.global)} - e * e / ((e + ${f(haze.knee)}) * ${f(haze.scale)}));
  T = mix(T, 1.0 - (1.0 - T) * smoothstep(4000.0, 10000.0, d), ink);
  T *= 1.0 - ${f(topAir.max)} * smoothstep(${f(topAir.startA)}, ${f(topAir.fullA)}, a) * (1.0 - smoothstep(${f(topAir.fullS)}, ${f(topAir.endS)}, s));
  c = mix(airColor(s), c, T);

  float bowl = smoothstep(2700.0, 3400.0, a) * (1.0 - smoothstep(5200.0, 6000.0, a));
  float top = mix(1850.0, 2700.0, bowl);
  float mist = 0.62 * (1.0 - smoothstep(top - 600.0, top, wp.y)) * smoothstep(3500.0, 9500.0, d);
  return mix(c, SKY_HORIZON, mist);
}

vec3 applyAir(vec3 c, vec3 wp, float s) { return airOver(c, wp, s, 0.0); }

// Behind the bottom text. In screen height, not composed height: the text does not zoom.
vec3 applyVeil(vec3 c, float y) {
  float s = 1.0 - gl_FragCoord.y / uRes.y;
  float top = uVeilTop + ${f(veil.drift)} * clamp((y - uVeilY) / ${f(veil.driftM)}, -1.0, 1.0);
  // A lifted summit comes to stand behind the words in the sky. It fades into its own sky there, or ink would lie on rock.
  float roof = ${f(ROOF_MIST)} * smoothstep(0.0, 0.06, uLift) * (1.0 - smoothstep(0.115, 0.185, s));
  c = mix(c, airColor(composedS()), roof);
  return mix(c, SKY_HORIZON, ${f(veil.max)} * smoothstep(top, uVeilFull, s));
}

vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 o = mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // Interleaved gradient noise, two draws = triangular, +-1/255. Fixed: it never changes between frames.
  vec2 p = gl_FragCoord.xy;
  float n1 = fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  float n2 = fract(52.9829189 * fract(dot(p + 47.0, vec2(0.06711056, 0.00583715))));
  return o + (n1 - n2) / 255.0;
}
`;
}

/** Warm direct light and cold sky light that always add up to one. 04 section 3.3. */
function lightChunk(look: Look): string {
  const [d0, d1] = look.direct;
  const [a0, a1] = look.sky;
  return /* glsl */ `
const vec3 SUN = ${vec(sunVector(look))};
struct Light { float direct; float q; float ndl; };

Light lightAt(vec3 N, float shadow, float sky) {
  Light L;
  L.ndl = dot(N, SUN);
  float t = clamp((L.ndl - ${f(d0)}) / ${f(d1)}, 0.0, 1.0);
  L.q = clamp((sky - ${f(a0)}) / ${f(a1)}, 0.0, 1.0);
  L.direct = t * (${f(1 + look.directShoulder)} - ${f(look.directShoulder)} * t) * shadow * (1.0 - ${f(look.skyOnLit)} * (1.0 - L.q));
  return L;
}

vec3 decodeNormal(vec4 t) {
  vec2 n = t.rb * 2.0 - 1.0;
  return vec3(n.x, sqrt(max(1.0 - n.x * n.x - n.y * n.y, 0.02)), n.y);
}
`;
}

export interface Shader {
  vertexShader: string;
  fragmentShader: string;
}

const PRECISION = 'precision highp float;\nprecision highp sampler2D;\n';

export function coreShader(look: Look): Shader {
  const cos = (deg: number) => Math.cos(deg * RAD);
  const at = ([a, b]: [number, number], t: number) => cos(a) * (1 - t) + cos(b) * t;
  const low = at(look.rockSlopeDeg, look.rockIso[0]);
  const high = at(look.rockSlopeHighDeg, look.rockIso[1]);
  return {
    vertexShader: /* glsl */ `${PRECISION}
uniform vec4 uOuterRect;
out vec3 vPos;
out vec2 vUv;
out vec2 vOuterUv;
void main() {
  vPos = position;
  vUv = uv;
  vOuterUv = (position.xz - uOuterRect.xy) / uOuterRect.zw;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `${PRECISION}${airChunk(look)}${lightChunk(look)}
uniform sampler2D uNormal;
uniform sampler2D uMaps;
uniform sampler2D uOuterShade;
uniform vec4 uCoreRect;
in vec3 vPos;
in vec2 vUv;
in vec2 vOuterUv;
out vec4 outColor;

vec3 snowColor(Light L) {
  vec3 sun = mix(SNOW_GRAZE, SNOW_SUN, smoothstep(${f(look.graze[0])}, ${f(look.graze[1])}, L.ndl));
  return sun * L.direct + mix(SNOW_DEEP, SNOW_SKY, L.q) * (1.0 - L.direct);
}

// A cut edge about 1.5 screen pixels wide. The cap keeps a ridge line from smearing a whole face.
float crisp(float v, float slope, float mid, float lo, float hi) {
  float w = max(min(slope * ${f(look.crispPx)}, hi), lo);
  return smoothstep(mid - w, mid + w, v);
}

// > 0 is rock. Ribs that see much sky bare first, gullies keep their snow.
float rockLevel(vec3 N, float q, float y) {
  float mid = mix(${f(low)}, ${f(high)}, smoothstep(${f(look.rockRelaxEle[0])}, ${f(look.rockRelaxEle[1])}, y));
  mid -= 0.25 * (1.0 - smoothstep(${f(look.rockEle[0])}, ${f(look.rockEle[1])}, y));
  return mid - (N.y - ${f(look.rockSky)} * (q - ${f(look.rockSkyMid)}));
}

void main() {
  vec3 N = decodeNormal(texture(uNormal, vUv));
  vec4 m = texture(uMaps, vUv);
  Light L = lightAt(N, m.r, m.g);
  float level = rockLevel(N, L.q, vPos.y);
  // Derivatives are taken here, outside any branch.
  vec3 slope = fwidth(vec3(level, m.b, L.direct));

  vec3 snow = snowColor(L);
  float face = 0.08 * L.direct + 0.92 * crisp(L.direct, slope.z, ${f(look.rockTone)}, ${f(look.toneFloor)}, 0.15);
  vec3 rock = mix(ROCK_SHADE * mix(0.78, 1.0, L.q), ROCK_SUN, face);
  vec3 spruce = mix(SPRUCE_SHADE * mix(0.85, 1.0, L.q), SPRUCE_SUN, L.direct);

  vec3 c = mix(snow, rock, crisp(level, slope.x, 0.0, ${f(look.rockFloor)}, 0.06));
  c = mix(c, spruce, ${f(look.forestMax)} * crisp(m.b, slope.y, ${f(look.forestMid)}, ${f(look.forestFloor)}, 0.30));

  float village = clamp((1.0 - m.a) * 255.0 / 127.0, 0.0, 1.0);
  c = mix(c, OCHRE * mix(0.55, 1.0, L.direct) + 0.22 * snow, ${f(look.villageMax)} * village);

  vec2 inset = min(vPos.xz - uCoreRect.xy, uCoreRect.zw - vPos.xz);
  c = mix(texture(uOuterShade, vOuterUv).rgb, c, smoothstep(0.0, 900.0, min(inset.x, inset.y)));
  outColor = vec4(encode(applyVeil(applyAir(c, vPos, composedS()), vPos.y)), 1.0);
}`
  };
}

export function outerShader(look: Look): Shader {
  return {
    vertexShader: /* glsl */ `${PRECISION}
out vec3 vPos;
out vec2 vUv;
void main() {
  vPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `${PRECISION}${airChunk(look)}
uniform sampler2D uOuterShade;
in vec3 vPos;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = vec4(encode(applyVeil(applyAir(texture(uOuterShade, vUv).rgb, vPos, composedS()), vPos.y)), 1.0);
}`
  };
}

export function skyShader(look: Look): Shader {
  return {
    vertexShader: /* glsl */ `${PRECISION}
void main() {
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`,
    // The same airColor() as the terrain at the same height: that is why the far edge disappears.
    fragmentShader: /* glsl */ `${PRECISION}${airChunk(look)}
out vec4 outColor;
void main() {
  outColor = vec4(encode(applyVeil(airColor(composedS()), uVeilY)), 1.0);
}`
  };
}

/**
 * Small gabled houses. The unit house is a table of coefficients, so one geometry serves every size:
 * position = (lateral half widths, part, depth half lengths), aLip = overhangs, aRise = (base, wall, roof, eave drop + snow).
 */
export function chaletShader(look: Look): Shader {
  return {
    vertexShader: /* glsl */ `${PRECISION}${lightChunk(look)}
const vec3 SNOW_SUN = ${colour(look.palette.snowSun)};
const vec3 SNOW_SKY = ${colour(look.palette.snowShadeSky)};
in vec2 aLip;
in vec4 aRise;
in float aSnow;
in vec4 iShape;   // width, depth, wall, roof
in vec4 iGround;  // ground normal, depth of the footing
out vec3 vColor;
out vec3 vPos;
const float LIP = 2.0;
const float SNOW = 2.6;
void main() {
  float hw = iShape.x * 0.5;
  float hd = iShape.y * 0.5;
  float part = position.y;
  vec3 local = vec3(
    position.x * hw + aLip.x * LIP,
    -aRise.x * iGround.w + aRise.y * iShape.z + aRise.z * iShape.w - aRise.w * iShape.w * LIP / hw + aSnow * SNOW,
    position.z * hd + aLip.y * LIP);
  vec3 wp = (instanceMatrix * vec4(local, 1.0)).xyz;
  vec3 centre = instanceMatrix[3].xyz;
  mat3 turn = mat3(instanceMatrix);

  vec3 n = vec3(0.0, 0.0, -1.0);
  if (part > 0.5 && part < 1.5) n = vec3(sign(position.x), 0.0, 0.0);
  if (part > 1.5 && part < 2.5) n = normalize(vec3(normal.x * iShape.w, hw, 0.0));
  float lit = lightAt(turn * n, 1.0, 1.0).direct;
  vec3 wall = instanceColor;
  vColor = part < 0.5 ? wall
    : part < 1.5 ? wall * (0.62 + 0.38 * lit)
    : part < 2.5 ? mix(SNOW_SKY, SNOW_SUN, min(lit * 1.15, 1.0))
    : SNOW_SUN;

  float bias = 0.0;
  if (part > 3.5) {
    // Cast shadow: the same house flattened along the sun onto the ground plane.
    float h = dot(wp - centre, iGround.xyz);
    wp -= SUN * (h / dot(SUN, iGround.xyz));
    wp += iGround.xyz * 0.5;
    vColor = mix(SNOW_SUN * 0.81 + SNOW_SKY * 0.19, SNOW_SKY, 0.75);
    bias = 6.0;
  }
  vPos = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  vec4 near = projectionMatrix * viewMatrix * vec4(wp + normalize(cameraPosition - wp) * bias, 1.0);
  gl_Position.z = near.z / near.w * gl_Position.w;
}`,
    fragmentShader: /* glsl */ `${PRECISION}${airChunk(look)}
in vec3 vColor;
in vec3 vPos;
out vec4 outColor;
void main() {
  outColor = vec4(encode(applyVeil(applyAir(vColor, vPos, composedS()), vPos.y)), 1.0);
}`
  };
}

/** Uniforms and helpers of everything drawn in CSS px on top of the ground. */
const OVERLAY = /* glsl */ `
uniform mat4 uVP;
uniform vec2 uDepth;     // ndc z = uDepth.x + uDepth.y / w
uniform vec2 uCss;
uniform float uDpr;
uniform vec4 uCoreRect;
uniform sampler2D uNormal;
uniform sampler2D uMaps;

// Moves w metres towards the camera: tight enough that nothing shows through a ridge.
float depthOf(float w, float d) {
  return uDepth.x + uDepth.y / max(w - (1.2 + 0.00025 * d), 1.0);
}
// Clip w at screen position ndc on the ground plane through p. A widened corner needs it, or whatever
// crosses a grazing slope would lose its near half. On a plane 1/w is linear over the screen.
float groundW(vec3 p, vec3 n, vec4 c, vec2 ndc) {
  vec3 eye = cameraPosition - p;
  if (dot(n, normalize(eye)) < 0.01) return c.w;    // a cable, or ground that faces away
  vec3 t1 = normalize(cross(n, vec3(0.0, 0.0, 1.0))) * length(eye) * 0.004;
  vec3 t2 = cross(n, t1);
  vec4 q1 = uVP * vec4(p + t1, 1.0);
  vec4 q2 = uVP * vec4(p + t2, 1.0);
  vec2 at = c.xy / c.w;
  vec2 e1 = q1.xy / q1.w - at;
  vec2 e2 = q2.xy / q2.w - at;
  vec2 k = vec2(1.0 / q1.w - 1.0 / c.w, 1.0 / q2.w - 1.0 / c.w);
  vec2 g = vec2(k.x * e2.y - k.y * e1.y, k.y * e1.x - k.x * e2.x) / (e1.x * e2.y - e1.y * e2.x);
  float inv = 1.0 / c.w + dot(g, ndc - at);
  return clamp(1.0 / max(inv, 1e-6), c.w - 80.0, c.w + 80.0);
}
float bakedLight(vec3 p) {
  vec2 uv = (p.xz - uCoreRect.xy) / (uCoreRect.zw - uCoreRect.xy);
  vec4 m = textureLod(uMaps, uv, 0.0);
  return lightAt(decodeNormal(textureLod(uNormal, uv, 0.0)), m.r, m.g).direct;
}
`;

const INKS = /* glsl */ `
const vec3 BORDER_SUN = ${colour(PIGMENT.borderSun)};
const vec3 BORDER_SHADE = ${colour(PIGMENT.borderShade)};
const vec3 INK_LIFT = ${colour(PIGMENT.lift)};
const vec3 INK_TRACE = ${colour(PIGMENT.trace)};
const vec3 INK_A = ${colour(PIGMENT.squadA)};
const vec3 INK_B = ${colour(PIGMENT.squadB)};
// 55 % ink on its border, as opacity would give on screen (square root ~ sRGB). Not real opacity:
// the round ends overlap and would show as beads.
vec3 paler(vec3 ink, vec3 border) {
  vec3 v = mix(sqrt(border), sqrt(ink), 0.55);
  return v * v;
}
vec3 gradeInk(float g) {
  return g < 0.5 ? ${colour(PIGMENT.green)} : g < 1.5 ? ${colour(PIGMENT.blue)} : g < 2.5 ? ${colour(PIGMENT.red)} : g < 3.5 ? ${colour(PIGMENT.black)} : INK_LIFT;
}
`;

/** Codes written to iMeta.y. */
export const GRADE_CODE = { green: 0, blue: 1, red: 2, black: 3, lift: 4 } as const;

/**
 * One instance = one piece of line, drawn as a capsule in screen space. Pass 0 lays down every trace
 * and every white border, pass 1 every coloured core, so no border can cut a neighbour's ink.
 * Pass 2 runs only for squad B and opens its band: cutting the snow out inside pass 1 would not do,
 * because the round end of each short piece would fill the gap of the next.
 */
export function lineShader(look: Look): Shader {
  return {
    vertexShader: /* glsl */ `${PRECISION}${lightChunk(look)}${OVERLAY}
uniform float uPass;
uniform float uMeetup;
in vec3 iP0;
in vec3 iP1;
in vec3 iNormal;
in vec2 iArc;
in vec2 iOrder;
in vec4 iMeta;     // state, grade, pale, -
out vec2 vPx;
out vec3 vPos;
out float vArc;
out float vOrder;
out float vLit;
flat out float vLen;
flat out vec4 vMeta;
flat out vec2 vHalf;  // core half width, border width, CSS px

void main() {
  vec4 c0 = uVP * vec4(iP0, 1.0);
  vec4 c1 = uVP * vec4(iP1, 1.0);
  float state = iMeta.x;
  bool quiet = state > 4.5;
  // Hidden, behind the camera, or not this pass: outside the clip volume.
  if (state < 0.5 || min(c0.w, c1.w) < 80.0 || (quiet && uPass > 0.5) || (uPass > 1.5 && (state < 1.5 || state > 2.5))) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  bool head = position.x > 0.0;
  vec3 p = head ? iP1 : iP0;
  vec4 c = head ? c1 : c0;
  float d = distance(cameraPosition, p);
  float far = clamp((d - 3000.0) / 7000.0, 0.0, 1.0);
  bool lift = iMeta.y > 3.5;
  bool routed = state < 3.5;
  if (quiet) vHalf = vec2(lift ? 0.375 : 0.5, 0.0);
  else if (routed && uMeetup > 0.5) vHalf = vec2(state < 1.5 ? 2.5 : state < 2.5 ? 3.0 : 3.5, 1.5);
  else if (routed) vHalf = lift ? vec2(1.25, 1.0) : vec2(2.5, 1.5);
  else vHalf = lift ? vec2(mix(1.1, 0.75, far) * 0.5, 0.75) : vec2(mix(3.0, 1.25, far) * 0.5, 0.85);
  // The most serious sign on the mountain must not be its thinnest line, near or far.
  if (!quiet && uMeetup < 0.5 && iMeta.y > 2.5 && !lift) vHalf.x += mix(0.35, 0.45, far);

  if (uPass > 1.5) vHalf = vec2(1.0, 0.0);

  vec2 s0 = c0.xy / c0.w * uCss * 0.5;
  vec2 s1 = c1.xy / c1.w * uCss * 0.5;
  float len = length(s1 - s0);
  vec2 dir = len > 1e-3 ? (s1 - s0) / len : vec2(1.0, 0.0);
  float r = vHalf.x + (uPass < 0.5 ? vHalf.y : 0.0) + 1.0;
  vec2 off = dir * position.x * r + vec2(-dir.y, dir.x) * position.y * r;
  vec2 ndc = c.xy / c.w + off / (uCss * 0.5);

  float w = groundW(p, iNormal, c, ndc);
  // w = 1: every varying then runs straight across the screen, as the capsule needs.
  gl_Position = vec4(ndc, depthOf(w, d), 1.0);

  vPx = vec2(position.x * r + (head ? len : 0.0), position.y * r);
  vLen = len;
  float t = vPx.x / max(len, 1e-3);
  // Not clamped: in the round ends the dash runs on exactly as in the neighbouring piece.
  vArc = len > 1e-3 ? iArc.x + (iArc.y - iArc.x) * t : iArc.x;
  vOrder = mix(iOrder.x, iOrder.y, clamp(t, 0.0, 1.0));
  vPos = p;
  vLit = bakedLight(p);
  vMeta = iMeta;
}`,
    fragmentShader: /* glsl */ `${PRECISION}${airChunk(look)}${INKS}
uniform float uPass;
uniform float uMeetup;
uniform float uDpr;
uniform float uReveal;
in vec2 vPx;
in vec3 vPos;
in float vArc;
in float vOrder;
in float vLit;
flat in float vLen;
flat in vec4 vMeta;
flat in vec2 vHalf;
out vec4 outColor;

float upTo(float edge, float v) {
  float aa = 0.5 / uDpr;
  return 1.0 - smoothstep(edge - aa, edge + aa, v);
}
float dash(float s, float on, float off) {
  float at = mod(s, on + off);
  return clamp(min(at, on - at) * uDpr + 0.5, 0.0, 1.0);
}
void main() {
  float state = vMeta.x;
  float grade = vMeta.y;
  bool quiet = state > 4.5;
  bool routed = state < 3.5;
  if (routed && vOrder > uReveal) discard;
  float px = length(vec2(vPx.x - clamp(vPx.x, 0.0, vLen), vPx.y));
  vec3 border = mix(BORDER_SHADE, BORDER_SUN, vLit);
  vec3 col = border;
  float alpha;
  if (quiet) {
    col = INK_TRACE;
    alpha = upTo(vHalf.x, px);
  } else if (uPass < 0.5 || uPass > 1.5) {
    alpha = upTo(vHalf.x + vHalf.y, px);
  } else {
    alpha = upTo(vHalf.x, px);
    float shade = mix(0.82, 1.0, vLit);
    if (routed && uMeetup > 0.5) {
      // Told apart by shape first: A is solid, B is two edges with snow between them (pass 2).
      if (state < 1.5) col = INK_A;
      else if (state < 2.5) col = INK_B;
      else { col = vPx.y > 0.0 ? INK_A : INK_B; alpha *= 1.0 - upTo(0.5, abs(vPx.y)); }
    } else {
      col = gradeInk(grade);
      if (grade > 1.5 && grade < 2.5) alpha *= dash(vArc, 16.0, 4.0);
      else if (grade > 2.5 && grade < 3.5) alpha *= dash(vArc, 7.0, 3.0);
    }
    col *= shade;
    if (vMeta.z > 0.5) col = paler(col, border);
  }
  if (alpha <= 0.0) discard;
  vec3 seen = airOver(col, vPos, composedS(), quiet ? 0.0 : 1.0);
  // Haze turns black into grey long before it touches red. Half of it, so that a far black run stays the darkest line.
  if (uPass > 0.5 && uPass < 1.5 && uMeetup < 0.5 && grade > 2.5 && grade < 3.5 && vMeta.z < 0.5) seen = mix(seen, col, 0.5);
  outColor = vec4(encode(applyVeil(seen, vPos.y)), alpha);
}`
  };
}

/** Station squares (kind 0) and the dots of a walk (kind 1). */
export function pointShader(look: Look): Shader {
  return {
    vertexShader: /* glsl */ `${PRECISION}${lightChunk(look)}${OVERLAY}
in vec3 iAt;
in vec3 iNormal;
in vec3 iKind;    // kind, order, pale
out vec2 vPx;
out float vLit;
flat out vec3 vPos;
flat out vec3 vKind;
void main() {
  vec4 c = uVP * vec4(iAt, 1.0);
  if (c.w < 80.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vPx = position.xy * 4.0;
  vec2 ndc = c.xy / c.w + vPx / (uCss * 0.5);
  gl_Position = vec4(ndc, depthOf(groundW(iAt, iNormal, c, ndc), distance(cameraPosition, iAt)), 1.0);
  vPos = iAt;
  vLit = bakedLight(iAt);
  vKind = iKind;
}`,
    fragmentShader: /* glsl */ `${PRECISION}${airChunk(look)}${INKS}
uniform float uDpr;
uniform float uReveal;
in vec2 vPx;
in float vLit;
flat in vec3 vPos;
flat in vec3 vKind;
out vec4 outColor;
void main() {
  bool walk = vKind.x > 0.5;
  if (walk && vKind.y > uReveal) discard;
  float aa = 0.5 / uDpr;
  float r = walk ? length(vPx) : max(abs(vPx.x), abs(vPx.y));
  float ink = walk ? 1.75 : 1.5;
  float rim = walk ? 1.0 : 0.75;
  float alpha = 1.0 - smoothstep(ink + rim - aa, ink + rim + aa, r);
  if (alpha <= 0.0) discard;
  vec3 border = mix(BORDER_SHADE, BORDER_SUN, vLit);
  vec3 core = vKind.z > 0.5 ? paler(INK_LIFT, border) : INK_LIFT;
  vec3 col = mix(core, border, smoothstep(ink - aa, ink + aa, r));
  outColor = vec4(encode(applyVeil(airOver(col, vPos, composedS(), 1.0), vPos.y)), alpha);
}`
  };
}
