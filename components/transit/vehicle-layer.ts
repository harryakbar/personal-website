import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from "maplibre-gl";

import { ORIGIN_X, ORIGIN_Y, STRIDE } from "./geo";

/**
 * One MapLibre custom layer that draws every train and bus in a single
 * gl.drawArrays(gl.POINTS) call from one interleaved buffer:
 *
 *   [dx, dy, r, g, b, size] × N   (dx, dy = Mercator offset from ORIGIN)
 *
 * Precision trick: positions are relative to a fixed origin, and the origin is
 * projected on the CPU in float64. The shader only multiplies the small offset
 * by the matrix, so vehicles stay rock-steady at street-level zoom where plain
 * float32 Mercator coordinates would jitter by several pixels.
 */

const VERT = `
precision highp float;
uniform mat4 u_matrix;
uniform vec4 u_origin_clip;
uniform float u_scale;
uniform float u_max_size;
attribute vec2 a_offset;
attribute vec3 a_color;
attribute float a_size;
varying vec3 v_color;
void main() {
  gl_Position = u_origin_clip + u_matrix * vec4(a_offset, 0.0, 0.0);
  gl_PointSize = clamp(a_size * u_scale, 2.0, u_max_size);
  v_color = a_color;
}`;

// Square 8x8 pixel-art sprite: rounded corners, dark outline, windows, lights.
const FRAG = `
precision mediump float;
varying vec3 v_color;
void main() {
  vec2 c = floor(gl_PointCoord * 8.0);
  bool ex = c.x < 0.5 || c.x > 6.5;
  bool ey = c.y < 0.5 || c.y > 6.5;
  if (ex && ey) discard;
  vec3 col = v_color;
  if (ex || ey) {
    col = v_color * 0.18;
  } else if ((c.y == 2.0 || c.y == 3.0) && c.x != 3.0 && c.x != 4.0) {
    col = mix(v_color, vec3(0.92, 0.97, 1.0), 0.72);
  } else if (c.y == 5.0 && (c.x == 1.0 || c.x == 6.0)) {
    col = vec3(1.0, 0.93, 0.55);
  } else if (c.y == 6.0) {
    col = v_color * 0.6;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export type FrameSource = (now: number) => {
  data: Float32Array;
  count: number;
};

type GL = WebGLRenderingContext | WebGL2RenderingContext;

function compile(gl: GL, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("createShader failed");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(sh) ?? "shader compile failed");
  }
  return sh;
}

export function createVehicleLayer(opts: {
  id: string;
  source: FrameSource;
  /** Called after each draw; return true to keep animating. */
  onFrame: (now: number) => boolean;
}): CustomLayerInterface {
  let map: MapLibreMap | null = null;
  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let loc = { offset: 0, color: 0, size: 0 };
  let uni: Record<
    "matrix" | "origin" | "scale" | "maxSize",
    WebGLUniformLocation | null
  > = {
    matrix: null,
    origin: null,
    scale: null,
    maxSize: null,
  };
  let maxPoint = 64;
  const matrix32 = new Float32Array(16);
  const originClip = new Float32Array(4);

  const isGL2 = (gl: GL): gl is WebGL2RenderingContext =>
    typeof WebGL2RenderingContext !== "undefined" &&
    gl instanceof WebGL2RenderingContext;

  const bindAttributes = (gl: GL) => {
    const bytes = STRIDE * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(loc.offset);
    gl.vertexAttribPointer(loc.offset, 2, gl.FLOAT, false, bytes, 0);
    gl.enableVertexAttribArray(loc.color);
    gl.vertexAttribPointer(loc.color, 3, gl.FLOAT, false, bytes, 8);
    gl.enableVertexAttribArray(loc.size);
    gl.vertexAttribPointer(loc.size, 1, gl.FLOAT, false, bytes, 20);
  };

  return {
    id: opts.id,
    type: "custom",
    renderingMode: "2d",

    onAdd(m, gl) {
      map = m;
      const p = gl.createProgram();
      if (!p) throw new Error("createProgram failed");
      gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p) ?? "link failed");
      }
      program = p;
      loc = {
        offset: gl.getAttribLocation(p, "a_offset"),
        color: gl.getAttribLocation(p, "a_color"),
        size: gl.getAttribLocation(p, "a_size"),
      };
      uni = {
        matrix: gl.getUniformLocation(p, "u_matrix"),
        origin: gl.getUniformLocation(p, "u_origin_clip"),
        scale: gl.getUniformLocation(p, "u_scale"),
        maxSize: gl.getUniformLocation(p, "u_max_size"),
      };
      const range = gl.getParameter(
        gl.ALIASED_POINT_SIZE_RANGE,
      ) as Float32Array | null;
      maxPoint = range ? range[1] : 64;
      buffer = gl.createBuffer();
      if (isGL2(gl)) {
        // Own VAO so we never touch whatever VAO MapLibre has bound.
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        bindAttributes(gl);
        gl.bindVertexArray(null);
      }
    },

    onRemove(_m, gl) {
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
      if (vao && isGL2(gl)) gl.deleteVertexArray(vao);
      buffer = null;
      program = null;
      vao = null;
      map = null;
    },

    render(gl: GL, args: CustomRenderMethodInput) {
      if (!map || !program || !buffer) return;
      const now = performance.now();
      const { data, count } = opts.source(now);

      const m = args.defaultProjectionData.mainMatrix;
      for (let i = 0; i < 16; i++) matrix32[i] = m[i];
      // Project the origin in float64 on the CPU (column-major mat4 * [x, y, 0, 1]).
      for (let r = 0; r < 4; r++) {
        originClip[r] = m[r] * ORIGIN_X + m[4 + r] * ORIGIN_Y + m[12 + r];
      }
      const zoom = map.getZoom();
      const zoomScale = Math.min(
        2.6,
        Math.max(0.8, Math.pow(2, (zoom - 12) * 0.45)),
      );
      const dpr = window.devicePixelRatio || 1;

      gl.useProgram(program);
      gl.uniformMatrix4fv(uni.matrix, false, matrix32);
      gl.uniform4fv(uni.origin, originClip);
      gl.uniform1f(uni.scale, zoomScale * dpr);
      gl.uniform1f(uni.maxSize, maxPoint);

      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        data.subarray(0, count * STRIDE),
        gl.DYNAMIC_DRAW,
      );

      if (isGL2(gl) && vao) {
        gl.bindVertexArray(vao);
      } else {
        // WebGL1: unbind any VAO MapLibre left bound before touching attributes.
        gl.getExtension("OES_vertex_array_object")?.bindVertexArrayOES(null);
        bindAttributes(gl);
      }

      gl.drawArrays(gl.POINTS, 0, count); // ← the one draw call

      if (isGL2(gl) && vao) {
        gl.bindVertexArray(null);
      } else {
        gl.disableVertexAttribArray(loc.offset);
        gl.disableVertexAttribArray(loc.color);
        gl.disableVertexAttribArray(loc.size);
      }

      if (opts.onFrame(now)) map.triggerRepaint();
    },
  };
}
