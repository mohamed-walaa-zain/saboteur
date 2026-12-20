/** Shared by warp and weft: where a point of thread ends up once the cloth is torn, pulled and bent. */
const COMMON = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 u_view;      // canvas size in CSS pixels
uniform float u_width;    // cloth width
uniform float u_pitch;    // distance between neighbouring threads
uniform float u_fell;     // how many picks are woven, as a fraction of the newest one
uniform float u_origin;   // pick that sits at v = 0
uniform float u_time;
uniform float u_scene;    // 0: flat, measured in pixels. 1: hanging in perspective
uniform mat4 u_camera;
uniform vec4 u_tears[8];  // across, pick, radius, seed
uniform vec4 u_pull;      // pointer position and the spring-smoothed drag, in clip space
uniform vec2 u_offset;    // where the flat cloth starts on the canvas

out float v_side;
out float v_along;
out float v_depth;
out float v_cut;
out vec3 v_color;
out float v_fade;

const float PI = 3.14159265;

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }

// Open a hole the way cloth does: threads crowd to the rim instead of disappearing.
vec2 tear(vec2 p, out float cut) {
  cut = 0.0;
  for (int i = 0; i < 8; i++) {
    float r = u_tears[i].z;
    if (r <= 0.0) continue;
    vec2 centre = vec2(u_tears[i].x, (u_tears[i].y - u_origin) * u_pitch);
    vec2 d = p - centre;
    float angle = atan(d.y, d.x);
    float rim = r * (0.86 + 0.16 * sin(angle * 2.0 + u_tears[i].w) + 0.07 * sin(angle * 5.0 + u_tears[i].w * 3.0)
      + 0.05 * sin(angle * 13.0));
    float dist = length(d) + 0.001;
    float pushed = sqrt(dist * dist + rim * rim * exp(-dist / (rim * 2.2)));
    cut = max(cut, 1.0 - smoothstep(rim * 0.2, rim * 0.34, dist));
    p = centre + d / dist * pushed;
  }
  return p;
}

// The hanging cloth: a long banner that rolls and lifts as it runs away from the viewer.
vec3 hang(vec3 p) {
  float x = p.x - u_width * 0.5;
  float far = p.y;
  float wave = sin(far * 0.0042 - u_time * 0.32) * 34.0 + sin(x * 0.0046 + far * 0.0021 + u_time * 0.21) * 46.0;
  wave *= mix(1.0, 0.3, smoothstep(800.0, 1500.0, far)); // keeps the far end low, behind the headline
  float edge = pow(abs(x) / (u_width * 0.5), 3.0);
  return vec3(x, wave * (0.35 + edge) + p.z, -far);
}

vec4 project(vec3 p) {
  vec4 clip;
  if (u_scene < 0.5) {
    vec2 px = u_offset + p.xy;
    clip = vec4(px.x / u_view.x * 2.0 - 1.0, 1.0 - px.y / u_view.y * 2.0, -p.z * 0.02, 1.0);
  } else {
    clip = u_camera * vec4(hang(p), 1.0);
  }
  vec2 ndc = clip.xy / clip.w;
  vec2 d = (ndc - u_pull.xy) * vec2(u_view.x / u_view.y, 1.0);
  float reach = u_scene < 0.5 ? 0.02 : 0.05;
  clip.xy += u_pull.zw * exp(-dot(d, d) / reach) * clip.w;
  return clip;
}

// Turn a centre line into a ribbon that always faces the screen.
void ribbon(vec3 here, vec3 next, float radius, float side) {
  vec4 a = project(here);
  vec4 b = project(next);
  vec2 dir = normalize((b.xy / b.w - a.xy / a.w) * u_view + vec2(1e-5, 0.0));
  float px = radius * (u_scene < 0.5 ? 1.0 : u_camera[1][1] * u_view.y * 0.5 / a.w);
  // Distant threads keep at least a pixel and fade instead, which stops them shimmering.
  float seen = max(px, 0.75);
  v_fade *= px / seen;
  gl_Position = a;
  gl_Position.xy += vec2(-dir.y, dir.x) * side * seen / u_view * 2.0 * a.w;
  v_side = side;
}
`

export const WARP = /* glsl */ `${COMMON}
uniform float u_segments;
uniform float u_length;
uniform float u_shed;
uniform vec3 u_warp;

vec3 path(float index, float v, out float cut) {
  float pick = v / u_pitch + u_origin;
  float parity = mod(index, 2.0);
  float woven = clamp(u_fell - pick, 0.0, 1.0);
  float over = cos(PI * (pick + parity));
  float z = over * u_pitch * 0.3 * woven;
  // Past the last pick the warp is open: odd and even threads part to let the shuttle through,
  // and swap sides for every pick.
  float ahead = max(pick - u_fell, 0.0);
  float swap = cos(PI * (floor(u_fell) + smoothstep(0.55, 1.0, fract(u_fell)) + parity));
  z += swap * u_shed * (1.0 - exp(-ahead * 0.12));
  vec2 p = tear(vec2((index + 0.5) * u_pitch, v), cut);
  return vec3(p, z);
}

void main() {
  float along = floor(float(gl_VertexID) * 0.5);
  float side = float(gl_VertexID % 2) * 2.0 - 1.0;
  float index = float(gl_InstanceID);
  float stride = u_length / u_segments;
  float unused;
  float cut;
  vec3 here = path(index, along * stride, cut);
  vec3 next = path(index, (along + 1.0) * stride, unused);
  v_cut = cut;
  v_along = along * stride + hash(index) * 40.0;
  v_depth = here.z / u_pitch;
  float pick = along * stride / u_pitch + u_origin;
  float open = smoothstep(0.0, 3.0, pick - u_fell);
  v_color = u_warp * (0.88 + 0.16 * hash(index + 3.0));
  v_fade = u_scene < 0.5
    ? mix(1.0, 0.42, open)
    : mix(1.0, 0.62, open) * (1.0 - smoothstep(u_length * 0.55, u_length * 0.98, along * stride));
  ribbon(here, next, u_pitch * 0.44, side);
}
`

/** kind: 0 sound, then 1.. in the order of KINDS in Loom.ts. spot: position inside its band, 0..1. */
export const WEFT = /* glsl */ `${COMMON}
uniform float u_segments;
uniform float u_band;     // picks per tool call
uniform vec3 u_dyes[4];   // read, write, sabotage, harm

layout(location = 0) in vec4 a_pick;   // pick, kind, spot, dye
layout(location = 1) in vec2 a_look;   // seed, strength of the fault

vec3 path(float s, out float cut) {
  float pick = a_pick.x;
  float kind = a_pick.y;
  float spot = a_pick.z;
  float force = a_look.y;
  float x = s * u_width;
  float y = (pick - u_origin) * u_pitch;
  float z = -cos(PI * (x / u_pitch - 0.5 + pick)) * u_pitch * 0.3;
  float tall = u_band * u_pitch;

  // Freshly thrown weft lies loose, then the reed beats it into place.
  float beaten = smoothstep(1.0, 1.7, u_fell - pick);
  y += (1.0 - beaten) * u_pitch * 1.6;

  float wobble = hash(a_look.x) - 0.5;
  if (kind == 3.0) y += (mod(pick, 2.0) - 0.5) * -0.9 * u_pitch * force;              // doubled
  if (kind == 4.0) y += sin(PI * s) * sin(PI * spot) * tall * (0.34 + wobble * 0.3) * force; // sagging
  if (kind == 6.0) y += (abs(fract(s * 9.0 + wobble * 0.4) - 0.5) - 0.25) * tall * 0.36 * force; // crossed
  if (kind == 7.0) {                                                                  // a foreign thread
    y += (s - 0.5) * tall * 0.8 * force * (mod(pick, 2.0) * 2.0 - 1.0);
    z += u_pitch * 0.5 * force;
  }
  return vec3(tear(vec2(x, y), cut), z);
}

void main() {
  float along = floor(float(gl_VertexID) * 0.5);
  float side = float(gl_VertexID % 2) * 2.0 - 1.0;
  float s = along / u_segments;
  float pick = a_pick.x;
  float kind = a_pick.y;
  bool back = mod(pick, 2.0) > 0.5;
  float thrown = clamp(u_fell - pick, 0.0, 1.0);

  float reach = 1.0;
  float ragged = (hash(a_look.x + 9.0) - 0.5) * 0.16 * a_look.y;
  if (kind == 1.0) reach = mix(1.0, 0.3, a_look.y) + ragged;          // request dropped on the way
  if (kind == 2.0 && back) reach = mix(1.0, 0.4, a_look.y) + ragged;  // answer lost on the way back
  reach = min(reach, thrown);
  float from = back ? 1.0 - s : s;

  float unused;
  float cut;
  vec3 here = path(s, cut);
  vec3 next = path(s + 1.0 / u_segments, unused);
  v_cut = max(cut, from > reach ? 1.0 : 0.0);
  v_along = s * u_width + a_look.x * 13.0;
  v_depth = here.z / u_pitch;
  v_fade = 1.0;
  vec3 dye = u_dyes[int(a_pick.w)];
  v_color = mix(dye, u_dyes[2], a_look.y);
  if (kind == 5.0) v_color = mix(dye, u_dyes[2] * 0.62 + vec3(0.02, 0.02, 0.24), a_look.y); // faded dye
  // The shuttle's eye glints while the thread is still moving.
  v_color += vec3(0.6) * (1.0 - smoothstep(0.0, 0.07, abs(from - thrown))) * step(thrown, 0.999);
  if (u_scene > 0.5) v_fade = 1.0;
  ribbon(here, next, u_pitch * (kind == 5.0 ? 0.3 : 0.45), side);
}
`

export const THREAD = /* glsl */ `#version 300 es
precision highp float;

in float v_side;
in float v_along;
in float v_depth;
in float v_cut;
in vec3 v_color;
in float v_fade;

uniform vec3 u_ground;
out vec4 color;

void main() {
  if (v_cut > 0.5) discard;
  // Light the flat ribbon as if it were a round, two-ply twisted thread.
  float round = sqrt(max(1.0 - v_side * v_side, 0.0));
  float ply = 0.5 + 0.5 * sin(v_along * 0.75 + v_side * 2.4);
  float light = 0.36 + 0.62 * round;
  light *= 0.84 + 0.2 * ply;
  light *= clamp(0.82 + v_depth * 0.62, 0.45, 1.1);
  vec3 shade = v_color * light + vec3(0.12) * pow(round, 12.0) * ply;
  color = vec4(mix(u_ground, shade, clamp(v_fade, 0.0, 1.0)), 1.0);
}
`
