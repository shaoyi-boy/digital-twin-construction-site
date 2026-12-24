import * as THREE from 'three'

// 天空、雾、光照、曝光跟着四个时段走，之间做平滑过渡

// 光源距场景中心，影响阴影
const TRAVEL = 200

const DURATION = 0.8

// 方位角 90 是 +X（东），0 是 +Z（南）
function dirPos(azDeg, elevDeg, dist = TRAVEL) {
  const az = THREE.MathUtils.degToRad(azDeg)
  const el = THREE.MathUtils.degToRad(elevDeg)
  const h = Math.cos(el) * dist
  return new THREE.Vector3(Math.sin(az) * h, Math.sin(el) * dist, Math.cos(az) * h)
}

const PRESETS = [
  {
    key: 'dawn',
    label: '清晨',
    clock: '06:00',
    temp: '16 °C',
    tempC: 16,
    sun: { az: 95, elev: 12, color: 0xffb066, intensity: 2.6 }, // 低悬东侧，暖橙
    moon: { az: 0, elev: 60, color: 0x8fb0ff, intensity: 0 },
    hemi: { sky: 0xa9c4e6, ground: 0x6a5c4b, intensity: 0.85 },
    fog: { color: 0xd9c4a6, density: 0.0021 },
    exposure: 1.0,
    sky: { top: 0x4a6ea8, bottom: 0xe6c39a },
    cloud: { cover: 0.48, opacity: 0.85, color: 0xffd8b4, dark: 0x9d8a8a },
    stars: 0.18,
    sunDisk: 0.95,
    moonDisk: 0,
    night: 0.28,
    bg: 0xd9c4a6,
  },
  {
    key: 'noon',
    label: '正午',
    clock: '12:00',
    temp: '34 °C',
    tempC: 34,
    sun: { az: 170, elev: 68, color: 0xfff6e8, intensity: 3.0 }, // 高照，近白
    moon: { az: 0, elev: 60, color: 0x8fb0ff, intensity: 0 },
    hemi: { sky: 0xcfe3ff, ground: 0x8a8272, intensity: 1.15 },
    fog: { color: 0xcfe0f0, density: 0.0011 },
    exposure: 1.05,
    sky: { top: 0x3f74c4, bottom: 0xdbe6f0 },
    cloud: { cover: 0.36, opacity: 0.8, color: 0xffffff, dark: 0xb8c2cc },
    stars: 0,
    sunDisk: 1.0,
    moonDisk: 0,
    night: 0.02,
    bg: 0xcfe0f0,
  },
  {
    key: 'dusk',
    label: '夜晚',
    clock: '18:00',
    temp: '21 °C',
    tempC: 21,
    sun: { az: 265, elev: 10, color: 0xff7a3c, intensity: 2.4 }, // 低垂西侧，深橙红
    moon: { az: 0, elev: 60, color: 0x8fb0ff, intensity: 0 },
    hemi: { sky: 0xffb98a, ground: 0x4a3b30, intensity: 0.7 },
    fog: { color: 0xd8a071, density: 0.0023 },
    exposure: 1.0,
    sky: { top: 0x2a3f74, bottom: 0xf0a566 },
    cloud: { cover: 0.55, opacity: 0.92, color: 0xffb782, dark: 0x8c5f58 },
    stars: 0.2,
    sunDisk: 1.15,
    moonDisk: 0,
    night: 0.45,
    bg: 0xd8a071,
  },
  {
    key: 'midnight',
    label: '凌晨',
    clock: '00:00',
    temp: '9 °C',
    tempC: 9,
    sun: { az: 265, elev: -18, color: 0x8fb0ff, intensity: 0.0 }, // 落到地平线以下
    moon: { az: 40, elev: 58, color: 0x9fc0ff, intensity: 0.55 }, // 冷蓝月光
    hemi: { sky: 0x2b4470, ground: 0x141b2a, intensity: 0.35 },
    fog: { color: 0x0b1726, density: 0.0031 },
    exposure: 0.85,
    sky: { top: 0x050b18, bottom: 0x101f36 },
    cloud: { cover: 0.3, opacity: 0.5, color: 0x60708c, dark: 0x1c2637 },
    stars: 1.0,
    sunDisk: 0,
    moonDisk: 1.0,
    night: 1.0,
    bg: 0x0a1526,
  },
]

// 起步慢、中间快、收尾慢
function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

class TimeEnvironment {
  constructor(viewer) {
    this.viewer = viewer
    const { scene } = viewer

    scene.fog = new THREE.FogExp2(0xcfe0f0, 0.0011)

    this.sky = createSkyDome()
    scene.add(this.sky)

    // 天光给暗部补色，不然阴影死黑
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x8a8272, 1.15)
    this.hemi.position.set(0, 60, 0)
    scene.add(this.hemi)

    // 太阳负责投影
    this.sun = new THREE.DirectionalLight(0xfff6e8, 3.0)
    this.sun.position.copy(dirPos(170, 68))
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0006
    this.sun.shadow.normalBias = 0.02

    const extent = 72 // 阴影相机范围，要罩住整个场地
    const cam = this.sun.shadow.camera
    cam.left = -extent
    cam.right = extent
    cam.top = extent
    cam.bottom = -extent
    cam.near = 1
    cam.far = 420
    cam.updateProjectionMatrix()

    scene.add(this.sun)
    scene.add(this.sun.target)
    this.sun.target.position.set(0, 0, 0)

    // 月光只在凌晨用，不投影
    this.moon = new THREE.DirectionalLight(0x9fc0ff, 0)
    this.moon.position.copy(dirPos(40, 58))
    scene.add(this.moon)
    scene.add(this.moon.target)
    this.moon.target.position.set(0, 0, 0)

    this.presets = PRESETS
    this.activeKey = 'noon'
    this.duration = DURATION
    this.anim = null

    // 热浪只叠在预设结果上，不改预设
    this.heat = 0
    this.heatFog = new THREE.Color(0xff8a4a)
    // 不含热浪的基准值
    this._baseExposure = 1.05
    this._baseFogColor = new THREE.Color(0xcfe0f0)

    // 0 白天、1 深夜；外围城市的灯光和亮窗跟着它走
    this.nightLevel = 0

    this._write(this._targetFrom(PRESETS.find((p) => p.key === 'noon')))
  }

  get list() {
    return this.presets.map((p) => ({ key: p.key, label: p.label }))
  }

  get statusText() {
    const p = this.presets.find((x) => x.key === this.activeKey)
    return `当前 ${p.clock}　·　${p.temp}`
  }

  // 人员面板拿它当基础气温
  get temperatureC() {
    const p = this.presets.find((x) => x.key === this.activeKey)
    return p?.tempC ?? 0
  }

  setHeat(v) {
    this.heat = Math.min(1, Math.max(0, v))
  }

  setTimePreset(key, duration = this.duration) {
    const preset = this.presets.find((p) => p.key === key)
    if (!preset) return
    this.activeKey = key

    const to = this._targetFrom(preset)
    if (duration <= 0) {
      this.anim = null
      this._write(to)
      return
    }
    this.anim = { from: this._read(), to, elapsed: 0, duration }
  }

  update(dt) {
    // 云层往下风漂，日月方向跟着光源走
    const u = this.sky.material.uniforms
    u.time.value += dt
    u.sunDir.value.copy(this.sun.position).normalize()
    u.moonDir.value.copy(this.moon.position).normalize()
    u.sunTint.value.copy(this.sun.color)
    u.moonTint.value.copy(this.moon.color)

    const a = this.anim
    if (a) {
      a.elapsed += dt
      const t = Math.min(a.elapsed / a.duration, 1)
      const e = easeInOut(t)

      const f = a.from
      const g = a.to

      this.sun.position.lerpVectors(f.sunPos, g.sunPos, e)
      this.sun.color.copy(f.sunColor).lerp(g.sunColor, e)
      this.sun.intensity = f.sunIntensity + (g.sunIntensity - f.sunIntensity) * e

      this.moon.position.lerpVectors(f.moonPos, g.moonPos, e)
      this.moon.color.copy(f.moonColor).lerp(g.moonColor, e)
      this.moon.intensity = f.moonIntensity + (g.moonIntensity - f.moonIntensity) * e

      this.hemi.color.copy(f.hemiSky).lerp(g.hemiSky, e)
      this.hemi.groundColor.copy(f.hemiGround).lerp(g.hemiGround, e)
      this.hemi.intensity = f.hemiIntensity + (g.hemiIntensity - f.hemiIntensity) * e

      const fog = this.viewer.scene.fog
      fog.color.copy(f.fogColor).lerp(g.fogColor, e)
      fog.density = f.fogDensity + (g.fogDensity - f.fogDensity) * e

      this.viewer.renderer.toneMappingExposure = f.exposure + (g.exposure - f.exposure) * e

      u.topColor.value.copy(f.skyTop).lerp(g.skyTop, e)
      u.bottomColor.value.copy(f.skyBottom).lerp(g.skyBottom, e)
      u.cloudColor.value.copy(f.cloudColor).lerp(g.cloudColor, e)
      u.cloudShadow.value.copy(f.cloudDark).lerp(g.cloudDark, e)
      u.cloudCover.value = f.cloudCover + (g.cloudCover - f.cloudCover) * e
      u.cloudOpacity.value = f.cloudOpacity + (g.cloudOpacity - f.cloudOpacity) * e
      u.starOpacity.value = f.stars + (g.stars - f.stars) * e
      u.sunDisk.value = f.sunDisk + (g.sunDisk - f.sunDisk) * e
      u.moonDisk.value = f.moonDisk + (g.moonDisk - f.moonDisk) * e
      this.nightLevel = f.night + (g.night - f.night) * e
      this.viewer.scene.background.copy(f.bg).lerp(g.bg, e)

      // 记基准值，免得热浪每帧累加漂移
      this._baseExposure = this.viewer.renderer.toneMappingExposure
      this._baseFogColor.copy(fog.color)

      if (t >= 1) {
        this.anim = null
        this._write(g)
      }
    }

    this._applyHeat()
  }

  // 曝光抬一点，雾偏暖
  _applyHeat() {
    const h = this.heat
    this.viewer.renderer.toneMappingExposure = this._baseExposure * (1 + h * 0.14)
    const fog = this.viewer.scene.fog
    fog.color.copy(this._baseFogColor).lerp(this.heatFog, h * 0.35)
  }

  _targetFrom(p) {
    return {
      sunPos: dirPos(p.sun.az, p.sun.elev),
      sunColor: new THREE.Color(p.sun.color),
      sunIntensity: p.sun.intensity,
      moonPos: dirPos(p.moon.az, p.moon.elev),
      moonColor: new THREE.Color(p.moon.color),
      moonIntensity: p.moon.intensity,
      hemiSky: new THREE.Color(p.hemi.sky),
      hemiGround: new THREE.Color(p.hemi.ground),
      hemiIntensity: p.hemi.intensity,
      fogColor: new THREE.Color(p.fog.color),
      fogDensity: p.fog.density,
      exposure: p.exposure,
      skyTop: new THREE.Color(p.sky.top),
      skyBottom: new THREE.Color(p.sky.bottom),
      cloudColor: new THREE.Color(p.cloud.color),
      cloudDark: new THREE.Color(p.cloud.dark),
      cloudCover: p.cloud.cover,
      cloudOpacity: p.cloud.opacity,
      stars: p.stars,
      sunDisk: p.sunDisk,
      moonDisk: p.moonDisk,
      night: p.night,
      bg: new THREE.Color(p.bg),
    }
  }

  _read() {
    const fog = this.viewer.scene.fog
    const u = this.sky.material.uniforms
    return {
      sunPos: this.sun.position.clone(),
      sunColor: this.sun.color.clone(),
      sunIntensity: this.sun.intensity,
      moonPos: this.moon.position.clone(),
      moonColor: this.moon.color.clone(),
      moonIntensity: this.moon.intensity,
      hemiSky: this.hemi.color.clone(),
      hemiGround: this.hemi.groundColor.clone(),
      hemiIntensity: this.hemi.intensity,
      fogColor: fog.color.clone(),
      fogDensity: fog.density,
      exposure: this.viewer.renderer.toneMappingExposure,
      skyTop: u.topColor.value.clone(),
      skyBottom: u.bottomColor.value.clone(),
      cloudColor: u.cloudColor.value.clone(),
      cloudDark: u.cloudShadow.value.clone(),
      cloudCover: u.cloudCover.value,
      cloudOpacity: u.cloudOpacity.value,
      stars: u.starOpacity.value,
      sunDisk: u.sunDisk.value,
      moonDisk: u.moonDisk.value,
      night: this.nightLevel,
      bg: (this.viewer.scene.background || new THREE.Color()).clone(),
    }
  }

  _write(s) {
    this.sun.position.copy(s.sunPos)
    this.sun.color.copy(s.sunColor)
    this.sun.intensity = s.sunIntensity

    this.moon.position.copy(s.moonPos)
    this.moon.color.copy(s.moonColor)
    this.moon.intensity = s.moonIntensity

    this.hemi.color.copy(s.hemiSky)
    this.hemi.groundColor.copy(s.hemiGround)
    this.hemi.intensity = s.hemiIntensity

    const fog = this.viewer.scene.fog
    fog.color.copy(s.fogColor)
    fog.density = s.fogDensity

    this.viewer.renderer.toneMappingExposure = s.exposure

    const u = this.sky.material.uniforms
    u.topColor.value.copy(s.skyTop)
    u.bottomColor.value.copy(s.skyBottom)
    u.cloudColor.value.copy(s.cloudColor)
    u.cloudShadow.value.copy(s.cloudDark)
    u.cloudCover.value = s.cloudCover
    u.cloudOpacity.value = s.cloudOpacity
    u.starOpacity.value = s.stars
    u.sunDisk.value = s.sunDisk
    u.moonDisk.value = s.moonDisk
    this.nightLevel = s.night

    if (!this.viewer.scene.background) this.viewer.scene.background = new THREE.Color()
    this.viewer.scene.background.copy(s.bg)

    this._baseExposure = s.exposure
    this._baseFogColor.copy(s.fogColor)
  }
}

// 渐变天穹 + 云层 + 太阳/月亮 + 星空，全在片元里算，不占贴图
function createSkyDome() {
  const geometry = new THREE.SphereGeometry(760, 48, 28)
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x3f74c4) },
      bottomColor: { value: new THREE.Color(0xdbe6f0) },
      cloudColor: { value: new THREE.Color(0xffffff) },
      cloudShadow: { value: new THREE.Color(0xb8c2cc) },
      cloudMap: { value: cloudNoiseTexture() },
      sunTint: { value: new THREE.Color(0xfff6e8) },
      moonTint: { value: new THREE.Color(0x9fc0ff) },
      sunDir: { value: new THREE.Vector3(0.2, 0.9, -0.4).normalize() },
      moonDir: { value: new THREE.Vector3(0.3, 0.7, 0.2).normalize() },
      offset: { value: 40.0 },
      exponent: { value: 0.7 },
      time: { value: 0 },
      cloudCover: { value: 0.36 },
      cloudOpacity: { value: 0.8 },
      starOpacity: { value: 0 },
      sunDisk: { value: 1 },
      moonDisk: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform vec3 cloudColor;
      uniform vec3 cloudShadow;
      uniform vec3 sunTint;
      uniform vec3 moonTint;
      uniform vec3 sunDir;
      uniform vec3 moonDir;
      uniform sampler2D cloudMap;
      uniform float offset;
      uniform float exponent;
      uniform float time;
      uniform float cloudCover;
      uniform float cloudOpacity;
      uniform float starOpacity;
      uniform float sunDisk;
      uniform float moonDisk;
      varying vec3 vWorldPosition;

      void main() {
        vec3 dir = normalize(vWorldPosition);
        float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
        vec3 col = mix(bottomColor, topColor, pow(max(h, 0.0), exponent));

        // 太阳：大范围辉光 + 圆盘，越靠近地平线越暖
        float sd = max(dot(dir, normalize(sunDir)), 0.0);
        float glow = pow(sd, 5.0) * 0.32 + pow(sd, 48.0) * 0.5;
        col += sunTint * glow * sunDisk;
        float sunFace = smoothstep(0.99930, 0.99962, sd);
        col = mix(col, sunTint * 1.35 + 0.22, sunFace * clamp(sunDisk, 0.0, 1.0));

        // 月亮：冷色小圆盘
        float md = max(dot(dir, normalize(moonDir)), 0.0);
        col += moonTint * pow(md, 40.0) * 0.3 * moonDisk;
        float moonFace = smoothstep(0.99955, 0.99980, md);
        col = mix(col, moonTint * 1.25 + 0.35, moonFace * clamp(moonDisk, 0.0, 1.0));

        // 星空：按方向切格子，稀疏点亮
        if (starOpacity > 0.01 && dir.y > 0.0) {
          vec3 cell = floor(dir * 340.0);
          float seed = fract(sin(dot(cell, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
          float star = step(0.9985, seed) * smoothstep(0.45, 0.0, length(fract(dir * 340.0) - 0.5));
          float twinkle = 0.55 + 0.45 * sin(time * 2.4 + seed * 90.0);
          col += vec3(0.88, 0.93, 1.0) * star * twinkle * starOpacity
               * smoothstep(0.0, 0.18, dir.y);
        }

        // 云层：天顶平面投影采两张噪声，两层速度不同，云的形状会自己变
        if (dir.y > 0.02) {
          vec2 cp = dir.xz / max(dir.y, 0.12);
          vec2 drift = vec2(time * 0.012, time * 0.0042);
          float n1 = texture2D(cloudMap, cp * 0.30 + drift).r;
          float n2 = texture2D(cloudMap, cp * 0.72 + drift * 2.1 + 0.37).r;
          float dens = n1 * 0.7 + n2 * 0.4;
          float th = mix(0.72, 0.26, clamp(cloudCover, 0.0, 1.0));
          float alpha = smoothstep(th, th + 0.2, dens) * cloudOpacity;
          // 靠近地平线淡出，避免贴图被拉伸出闪烁条纹
          alpha *= smoothstep(0.02, 0.26, dir.y);
          vec3 cc = mix(cloudShadow, cloudColor, smoothstep(0.15, 0.85, n2));
          col = mix(col, mix(cc, bottomColor, 1.0 - smoothstep(0.05, 0.3, dir.y)), alpha);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })

  const sky = new THREE.Mesh(geometry, material)
  sky.name = 'SkyDome'
  sky.frustumCulled = false
  return sky
}

// 一张可平铺的云噪声，片元里只采两次贴图，比逐像素算 fbm 便宜得多
function cloudNoiseTexture() {
  const S = 512
  const acc = new Float32Array(S * S)

  let amp = 0.5
  let cells = 4
  for (let o = 0; o < 5; o += 1) {
    const grid = new Float32Array(cells * cells)
    let seed = 1013 + o * 7919
    for (let i = 0; i < grid.length; i += 1) {
      // 顶点值用线性同余，够随机，还不用引依赖
      seed = (seed * 1664525 + 1013904223) >>> 0
      grid[i] = seed / 4294967296
    }

    for (let y = 0; y < S; y += 1) {
      const fy = (y / S) * cells
      const y0 = Math.floor(fy) % cells
      const y1 = (y0 + 1) % cells
      const ty = smooth(fy - Math.floor(fy))
      for (let x = 0; x < S; x += 1) {
        const fx = (x / S) * cells
        const x0 = Math.floor(fx) % cells
        const x1 = (x0 + 1) % cells
        const tx = smooth(fx - Math.floor(fx))
        const top = grid[y0 * cells + x0] * (1 - tx) + grid[y0 * cells + x1] * tx
        const bottom = grid[y1 * cells + x0] * (1 - tx) + grid[y1 * cells + x1] * tx
        acc[y * S + x] += (top * (1 - ty) + bottom * ty) * amp
      }
    }

    cells *= 2
    amp *= 0.5
  }

  let min = Infinity
  let max = -Infinity
  for (const v of acc) {
    if (v < min) min = v
    if (v > max) max = v
  }

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = S
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(S, S)
  const span = max - min || 1
  for (let i = 0; i < acc.length; i += 1) {
    const g = Math.round(((acc[i] - min) / span) * 255)
    img.data[i * 4] = g
    img.data[i * 4 + 1] = g
    img.data[i * 4 + 2] = g
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  return tex
}

function smooth(t) {
  return t * t * (3 - 2 * t)
}

export function setupEnvironment(viewer) {
  return new TimeEnvironment(viewer)
}
