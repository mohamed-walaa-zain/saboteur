import type { FaultKind } from '../api'
import { THREAD, WARP, WEFT } from './shaders'

/** Index + 1 is the `kind` the weft shader switches on. */
const KINDS: FaultKind[] = ['drop', 'lost_ack', 'duplicate', 'stall', 'stale', 'corrupt', 'inject']

export interface Band {
  fault: FaultKind | null
  writes: boolean
}

export interface Tear {
  across: number // 0..1
  pick: number
  radius: number
  seed: number
}

interface Options {
  pitch: number
  bandPicks: number
  hanging: boolean
}

const GROUND = [0.102, 0.106, 0.69]
const WARP_DYE = [0.55, 0.62, 1]
const DYES = [0.62, 0.71, 1, 0.96, 0.97, 1, 1, 0.83, 0.16, 1, 0.35, 0.31]
const FLOATS = 6

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
      throw new Error(gl.getShaderInfoLog(shader) ?? 'shader failed to compile')
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  const places = new Map<string, WebGLUniformLocation | null>()
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name))
    return places.get(name)!
  }
  return { program, at }
}

/** Column-major view-projection for a camera at `eye` looking at `target`. */
function camera(eye: number[], target: number[], fov: number, aspect: number): Float32Array {
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i])
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
  const unit = (a: number[]) => a.map((v) => v / Math.hypot(...a))
  const back = unit(sub(eye, target))
  const right = unit(cross([0, 1, 0], back))
  const up = cross(back, right)
  const f = 1 / Math.tan(fov / 2)
  const near = 20
  const far = 6000
  const a = (far + near) / (near - far)
  const b = (2 * far * near) / (near - far)
  const rows = [
    [...right.map((v) => (v * f) / aspect), (-dot(right, eye) * f) / aspect],
    [...up.map((v) => v * f), -dot(up, eye) * f],
    [...back.map((v) => v * a), -dot(back, eye) * a + b],
    [...back.map((v) => -v), dot(back, eye)],
  ]
  const out = new Float32Array(16)
  rows.forEach((row, r) => row.forEach((value, c) => (out[c * 4 + r] = value)))
  return out
}

/**
 * Draws woven cloth, thread by thread, with no library.
 *
 * Every warp and weft is an instanced ribbon whose shape is worked out on the GPU. The CPU only says
 * how far the weaving has got (`fell`), what each band of weft is made of, and where it tore.
 */
export class Loom {
  fell = 0
  origin = 0
  tears: Tear[] = []
  /** 0..1 per band: lets a fault ease into cloth that is already woven. */
  strength: (band: number) => number = () => 1

  private gl: WebGL2RenderingContext
  private warp
  private weft
  private buffer: WebGLBuffer
  private vao: WebGLVertexArrayObject
  private empty: WebGLVertexArrayObject
  private sharpness = 2
  private view = { width: 1, height: 1 }
  private pull = { x: 9, y: 9, dx: 0, dy: 0, vx: 0, vy: 0 }
  private data = new Float32Array(0)

  private canvas: HTMLCanvasElement
  private options: Options
  private bandAt: (band: number) => Band | null

  constructor(canvas: HTMLCanvasElement, options: Options, bandAt: (band: number) => Band | null) {
    this.canvas = canvas
    this.options = options
    this.bandAt = bandAt
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false })
    if (!gl) throw new Error('WebGL 2 is not available')
    this.gl = gl
    this.warp = compile(gl, WARP, THREAD)
    this.weft = compile(gl, WEFT, THREAD)
    this.buffer = gl.createBuffer()!
    this.empty = gl.createVertexArray()!
    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    for (const [slot, size, offset] of [
      [0, 4, 0],
      [1, 2, 16],
    ]) {
      gl.enableVertexAttribArray(slot)
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, FLOATS * 4, offset)
      gl.vertexAttribDivisor(slot, 1)
    }
    gl.enable(gl.DEPTH_TEST)
    this.resize()
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas
    const ratio = Math.min(window.devicePixelRatio || 1, this.sharpness)
    this.view = { width: Math.max(clientWidth, 1), height: Math.max(clientHeight, 1) }
    this.canvas.width = Math.round(this.view.width * ratio)
    this.canvas.height = Math.round(this.view.height * ratio)
  }

  /** Trade sharpness for speed. False once there is nothing left to give. */
  coarsen(): boolean {
    const now = Math.min(window.devicePixelRatio || 1, this.sharpness)
    if (now <= 0.75) return false
    this.sharpness = Math.max(now * 0.75, 0.75)
    this.resize()
    return true
  }

  /** Drag the cloth by a pointer movement, given in CSS pixels relative to the canvas. */
  drag(x: number, y: number, dx: number, dy: number) {
    const { width, height } = this.view
    this.pull.x = (x / width) * 2 - 1
    this.pull.y = 1 - (y / height) * 2
    const limit = this.options.hanging ? 0.16 : 0.07
    const clamp = (v: number) => Math.max(-limit, Math.min(limit, v))
    this.pull.dx = clamp(this.pull.dx + (dx / width) * 0.7)
    this.pull.dy = clamp(this.pull.dy - (dy / height) * 0.7)
  }

  /** Advance the spring that brings dragged threads back to rest. True while still moving. */
  settle(seconds: number): boolean {
    const p = this.pull
    const dt = Math.min(seconds, 1 / 30)
    for (const [d, v] of [
      ['dx', 'vx'],
      ['dy', 'vy'],
    ] as const) {
      p[v] += (-190 * p[d] - 9 * p[v]) * dt
      p[d] += p[v] * dt
    }
    return Math.abs(p.dx) + Math.abs(p.dy) + (Math.abs(p.vx) + Math.abs(p.vy)) * 0.05 > 0.0004
  }

  draw(time: number) {
    const { gl, view, options } = this
    const { pitch, bandPicks, hanging } = options
    const aspect = view.width / view.height
    const portrait = aspect < 0.9
    const clothWidth = hanging ? 1560 : view.width - 16
    const warps = Math.floor(clothWidth / pitch)
    const width = warps * pitch
    const length = hanging ? 2300 : view.height + pitch * 2
    const flatTop = pitch * 0.5

    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.clearColor(GROUND[0], GROUND[1], GROUND[2], 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    const eye = portrait ? [60, 560, 300] : [-260, 400, 300]
    const target = portrait ? [20, 420, -620] : [-40, 235, -560]
    const matrix = camera(eye, target, portrait ? 1.05 : 0.82, aspect)
    const tears = new Float32Array(32)
    this.tears
      .slice(-8)
      .forEach((t, i) => tears.set([t.across * width, t.pick, t.radius, t.seed], i * 4))

    const shared = ({ program, at }: ReturnType<typeof compile>) => {
      gl.useProgram(program)
      gl.uniform2f(at('u_view'), view.width, view.height)
      gl.uniform1f(at('u_width'), width)
      gl.uniform1f(at('u_pitch'), pitch)
      gl.uniform1f(at('u_fell'), this.fell)
      gl.uniform1f(at('u_origin'), this.origin)
      gl.uniform1f(at('u_time'), time)
      gl.uniform1f(at('u_scene'), hanging ? 1 : 0)
      gl.uniformMatrix4fv(at('u_camera'), false, matrix)
      gl.uniform4fv(at('u_tears'), tears)
      gl.uniform4f(at('u_pull'), this.pull.x, this.pull.y, this.pull.dx, this.pull.dy)
      gl.uniform2f(at('u_offset'), (view.width - width) / 2, flatTop)
      gl.uniform3fv(at('u_ground'), GROUND)
    }

    const warpSegments = Math.ceil((length / pitch) * 4)
    shared(this.warp)
    gl.uniform1f(this.warp.at('u_segments'), warpSegments)
    gl.uniform1f(this.warp.at('u_length'), length)
    gl.uniform1f(this.warp.at('u_shed'), hanging ? 46 : 0)
    gl.uniform3fv(this.warp.at('u_warp'), WARP_DYE)
    gl.bindVertexArray(this.empty)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (warpSegments + 1) * 2, warps)

    const first = Math.floor(this.origin)
    const last = Math.min(Math.ceil(this.fell), first + Math.ceil(length / pitch))
    const count = this.fillWeft(first, last, bandPicks)
    if (!count) return
    const weftSegments = warps * 4
    shared(this.weft)
    gl.uniform1f(this.weft.at('u_segments'), weftSegments)
    gl.uniform1f(this.weft.at('u_band'), bandPicks)
    gl.uniform3fv(this.weft.at('u_dyes'), DYES)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, count * FLOATS), gl.DYNAMIC_DRAW)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (weftSegments + 1) * 2, count)
  }

  private fillWeft(first: number, last: number, bandPicks: number): number {
    const size = Math.max(0, last - first) * FLOATS
    if (this.data.length < size) this.data = new Float32Array(size)
    let count = 0
    for (let pick = first; pick < last; pick++) {
      const index = Math.floor(pick / bandPicks)
      const band = this.bandAt(index)
      if (!band) continue
      const kind = band.fault ? KINDS.indexOf(band.fault) + 1 : 0
      const spot = (pick - index * bandPicks + 0.5) / bandPicks
      const dye = band.writes ? 1 : 0
      this.data.set(
        [pick, kind, spot, dye, pick % 977, kind ? this.strength(index) : 0],
        count * FLOATS,
      )
      count++
    }
    return count
  }

  dispose() {
    const { gl } = this
    gl.deleteProgram(this.warp.program)
    gl.deleteProgram(this.weft.program)
    gl.deleteBuffer(this.buffer)
    gl.deleteVertexArray(this.vao)
    gl.deleteVertexArray(this.empty)
  }
}
