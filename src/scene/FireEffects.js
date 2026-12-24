import * as THREE from 'three'

// 失火演示的火焰与烟雾：全部用程序贴图 + GPU 点精灵做，
// 不依赖外部素材，大小按世界坐标换算成屏幕像素，远景近景都成立。

// 各分区真实起火点：x / z / 离地高度 / 强度权重
// 仓库放门前和屋角，材料堆场分散在堆料间，塔吊区围着塔身和配电箱，主体结构挑了几栋楼和楼层
const FIRE_ANCHORS = {
  warehouse: [
    [43.2, -6.4, 0.05, 1.0],
    [45.6, -9.2, 0.05, 1.1],
    [40.8, -10.6, 0.05, 0.85],
  ],
  material: [
    [26.5, 7.5, 0.05, 1.0],
    [31.5, 12.5, 0.05, 1.15],
    [35.6, 4.6, 0.05, 0.9],
    [22.6, 15.2, 0.05, 0.85],
  ],
  crane: [
    [22.5, -11.0, 0.05, 1.08],
    [18.8, -7.0, 0.05, 0.9],
    [26.0, -14.2, 0.05, 0.82],
  ],
  structure: [
    [-1.4, 0.6, 0.55, 1.05],
    [-4.6, 27.2, 0.05, 0.95],
    [-29.4, 26.2, 0.05, 1.0],
    [-32.2, -3.4, 3.55, 0.92],
    [-4.2, 29.8, 3.55, 0.82],
    [-28.6, -1.4, 0.05, 0.9],
  ],
}

// 主导风向：让烟柱稍微往东北侧飘
const WIND = { x: 1.15, z: -0.45 }

function zoneExtent(zone) {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [cx, cz, hx, hz] of zone.rects) {
    minX = Math.min(minX, cx - hx)
    maxX = Math.max(maxX, cx + hx)
    minZ = Math.min(minZ, cz - hz)
    maxZ = Math.max(maxZ, cz + hz)
  }
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, hx: (maxX - minX) / 2, hz: (maxZ - minZ) / 2 }
}

function hashKey(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seed) {
  let a = seed >>> 0
  return function rand() {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const smooth = (t) => t * t * (3 - 2 * t)

/* ---------------- 程序贴图（只生成一次） ---------------- */
let texCache = null

function makeFlameTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')
  const blob = (x, y, r, a) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(255,255,255,${a})`)
    g.addColorStop(0.5, `rgba(255,255,255,${a * 0.55})`)
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  // 下宽上尖的水滴形火舌，底部亮、顶部收细
  blob(32, 48, 16, 1)
  blob(32, 40, 13, 0.95)
  blob(32, 31, 10, 0.8)
  blob(32, 23, 7, 0.62)
  blob(32, 15, 4.5, 0.4)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeSmokeTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 96
  const ctx = c.getContext('2d')
  const rand = mulberry32(7719)
  const blob = (x, y, r, a) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(255,255,255,${a})`)
    g.addColorStop(0.55, `rgba(255,255,255,${a * 0.62})`)
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  blob(48, 50, 40, 0.55)
  for (let i = 0; i < 11; i += 1) {
    const ang = rand() * Math.PI * 2
    const d = rand() * 24
    blob(48 + Math.cos(ang) * d, 48 + Math.sin(ang) * d * 0.85, 10 + rand() * 14, 0.22 + rand() * 0.22)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeEmberTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.35, 'rgba(255,235,180,0.85)')
  g.addColorStop(1, 'rgba(255,140,40,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 32, 32)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeGlowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62)
  g.addColorStop(0, 'rgba(255,206,132,0.95)')
  g.addColorStop(0.32, 'rgba(255,132,52,0.55)')
  g.addColorStop(0.68, 'rgba(255,74,20,0.16)')
  g.addColorStop(1, 'rgba(255,60,10,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function getTextures() {
  if (!texCache) {
    texCache = {
      flame: makeFlameTexture(),
      smoke: makeSmokeTexture(),
      ember: makeEmberTexture(),
      glow: makeGlowTexture(),
    }
  }
  return texCache
}

/* ---------------- 点精灵材质 ---------------- */
function makePointsMaterial({ map, blending, colorA, colorB }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uPixelScale: { value: 900 },
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) },
      uGlobalAlpha: { value: 1 },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      attribute float aTint;
      varying float vAlpha;
      varying float vTint;
      uniform float uPixelScale;
      void main() {
        vAlpha = aAlpha;
        vTint = aTint;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uPixelScale / max(0.8, -mv.z);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uGlobalAlpha;
      varying float vAlpha;
      varying float vTint;
      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        vec3 col = mix(uColorA, uColorB, clamp(vTint, 0.0, 1.0));
        float a = tex.a * vAlpha * uGlobalAlpha;
        if (a < 0.004) discard;
        gl_FragColor = vec4(col * tex.rgb, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: blending ?? THREE.NormalBlending,
  })
}

function makePoints(count, { map, blending, colorA, colorB, renderOrder }) {
  const geo = new THREE.BufferGeometry()
  const positions = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)
  const tints = new Float32Array(count)
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage))
  geo.setAttribute('aTint', new THREE.BufferAttribute(tints, 1).setUsage(THREE.DynamicDrawUsage))
  const mat = makePointsMaterial({ map, blending, colorA, colorB })
  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.renderOrder = renderOrder ?? 2
  return { geo, mat, points, positions, sizes, alphas, tints, count }
}

/* ---------------- 灭火水枪 / 警戒锥桶还是挂在 zone 组上，这里只提供失火本体 ---------------- */
export function buildZoneFire(zone, scene) {
  const ext = zoneExtent(zone)
  const textures = getTextures()
  const rand = mulberry32(hashKey(zone.key) + 17)

  const group = new THREE.Group()
  group.name = `FireZone_${zone.key}`
  group.position.set(ext.cx, 0, ext.cz)
  scene.add(group)

  const disposables = []

  // 锚点转成组内坐标
  const raw = FIRE_ANCHORS[zone.key] || [
    [ext.cx, ext.cz, 0.05, 1],
    [ext.cx + ext.hx * 0.35, ext.cz - ext.hz * 0.3, 0.05, 0.85],
  ]
  const anchors = raw.map(([x, z, y, w], idx) => ({
    x: x - ext.cx,
    z: z - ext.cz,
    y,
    weight: w,
    // 强度低时先点着第一处，再逐渐扩散到其它锚点
    threshold: Math.min(0.72, 0.04 + idx * (raw.length > 1 ? 0.5 / (raw.length - 1) : 0)),
  }))

  const radius = Math.min(9, Math.max(2.6, Math.min(ext.hx, ext.hz) * 0.6))

  /* 火焰：每个锚点 14 个点精灵，沿火舌循环上升 */
  const perAnchorFlames = 14
  const flameCount = anchors.length * perAnchorFlames
  const flames = makePoints(flameCount, {
    map: textures.flame,
    blending: THREE.AdditiveBlending,
    colorA: 0xfff0b2,
    colorB: 0xff5a16,
    renderOrder: 4,
  })
  disposables.push(flames.geo, flames.mat)
  group.add(flames.points)
  const flameSeeds = []
  for (let i = 0; i < flameCount; i += 1) {
    const a = anchors[Math.floor(i / perAnchorFlames)]
    const ang = rand() * Math.PI * 2
    const rad = 0.1 + Math.pow(rand(), 0.75) * 0.95
    flameSeeds.push({
      ax: a.x, az: a.z, ay: a.y, weight: a.weight, threshold: a.threshold,
      ox: Math.cos(ang) * rad,
      oz: Math.sin(ang) * rad,
      phase: rand(),
      speed: 0.75 + rand() * 0.65,
      rise: 0.7 + rand() * 0.75,
      size: 0.95 + rand() * 1.15,
      sway: 0.35 + rand() * 0.5,
      swayPhase: rand() * Math.PI * 2,
    })
  }

  /* 烟：每个锚点 12 团，缓慢上升、扩散、被风带偏 */
  const perAnchorSmoke = 12
  const smokeCount = anchors.length * perAnchorSmoke
  const smoke = makePoints(smokeCount, {
    map: textures.smoke,
    blending: THREE.NormalBlending,
    colorA: 0x26262b,
    colorB: 0x6a6a70,
    renderOrder: 3,
  })
  disposables.push(smoke.geo, smoke.mat)
  group.add(smoke.points)
  const smokeSeeds = []
  for (let i = 0; i < smokeCount; i += 1) {
    const a = anchors[Math.floor(i / perAnchorSmoke)]
    const ang = rand() * Math.PI * 2
    const rad = rand() * 0.85
    smokeSeeds.push({
      ax: a.x, az: a.z, ay: a.y, weight: a.weight, threshold: a.threshold,
      ox: Math.cos(ang) * rad,
      oz: Math.sin(ang) * rad,
      phase: rand(),
      speed: 0.13 + rand() * 0.1,
      rise: 10.5 + rand() * 7.5,
      size: 2.4 + rand() * 2.4,
      grow: 7.5 + rand() * 5.5,
      tint: 0.15 + rand() * 0.5,
      wobble: rand() * Math.PI * 2,
    })
  }

  /* 火星：每锚点 7 颗，往上飘、左右晃 */
  const perAnchorEmbers = 7
  const emberCount = anchors.length * perAnchorEmbers
  const embers = makePoints(emberCount, {
    map: textures.ember,
    blending: THREE.AdditiveBlending,
    colorA: 0xffe08a,
    colorB: 0xff6a22,
    renderOrder: 5,
  })
  disposables.push(embers.geo, embers.mat)
  group.add(embers.points)
  const emberSeeds = []
  for (let i = 0; i < emberCount; i += 1) {
    const a = anchors[Math.floor(i / perAnchorEmbers)]
    const ang = rand() * Math.PI * 2
    const rad = rand() * 1.0
    emberSeeds.push({
      ax: a.x, az: a.z, ay: a.y, weight: a.weight, threshold: a.threshold,
      ox: Math.cos(ang) * rad,
      oz: Math.sin(ang) * rad,
      phase: rand(),
      speed: 0.4 + rand() * 0.4,
      rise: 3.6 + rand() * 4.5,
      size: 0.12 + rand() * 0.2,
      sway: 0.5 + rand() * 0.9,
      swayPhase: rand() * Math.PI * 2,
    })
  }

  /* 地面火光：每个锚点一片暖色光斑 */
  const glows = []
  const glowGeo = new THREE.PlaneGeometry(1, 1)
  disposables.push(glowGeo)
  for (let i = 0; i < anchors.length; i += 1) {
    const a = anchors[i]
    const mat = new THREE.MeshBasicMaterial({
      map: textures.glow,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    disposables.push(mat)
    const mesh = new THREE.Mesh(glowGeo, mat)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(a.x, 0.07 + i * 0.004, a.z)
    mesh.scale.setScalar(6.5 * a.weight)
    mesh.renderOrder = 1
    group.add(mesh)
    glows.push({ mesh, mat, anchor: a })
  }

  // 火光点光源：放在锚点重心上方，把周围地面、墙面和钢板照亮
  let cx = 0
  let cz = 0
  for (const a of anchors) { cx += a.x; cz += a.z }
  cx /= anchors.length
  cz /= anchors.length
  const light = new THREE.PointLight(0xff7a33, 0, 60, 2)
  light.position.set(cx, 3.4, cz)
  group.add(light)

  return {
    zone, group, anchors, light, radius,
    flames, flameSeeds, smoke, smokeSeeds, embers, emberSeeds, glows,
    disposables, intensity: 0, age: 0, spray: null, cordon: null,
  }
}

/* ---------------- 每帧更新 ---------------- */
export function animateZoneFire(v, t, dt, extinguishing, viewer) {
  const k = clamp01(v.intensity)
  const visible = k > 0.02 || extinguishing
  v.age += dt

  // 按相机视口算点精灵的世界尺寸→像素换算系数
  let pixelScale = 900
  if (viewer) {
    const h = viewer.renderer.domElement.height || 900
    const fov = (viewer.camera.fov || 50) * Math.PI / 180
    pixelScale = h / (2 * Math.tan(fov / 2))
  }

  const activeK = (a) => {
    const span = Math.max(0.05, 1 - a.threshold)
    return smooth(clamp01((k - a.threshold) / span * 1.35 + (k > a.threshold ? 0.25 : 0)))
  }

  /* 火焰 */
  v.flames.mat.uniforms.uPixelScale.value = pixelScale
  v.flames.mat.uniforms.uGlobalAlpha.value = 1
  v.flames.points.visible = visible
  if (visible) {
    const { positions, sizes, alphas, tints } = v.flames
    for (let i = 0; i < v.flameSeeds.length; i += 1) {
      const f = v.flameSeeds[i]
      const ak = activeK(f)
      const p = ((t * f.speed + f.phase) % 1 + 1) % 1
      const i3 = i * 3
      const rise = 2.3 * f.rise * (0.32 + 0.68 * k) * f.weight
      const sway = Math.sin(t * 2.6 + f.swayPhase + p * 2.2) * f.sway * 0.55 * p
      positions[i3] = f.ax + f.ox * (1 - 0.25 * p) + sway + WIND.x * 0.25 * p
      positions[i3 + 1] = f.ay + 0.05 + p * rise
      positions[i3 + 2] = f.az + f.oz * (1 - 0.25 * p) + Math.sin(t * 2.1 + f.swayPhase) * f.sway * 0.3 * p + WIND.z * 0.25 * p
      const taper = 1 - 0.55 * p
      sizes[i] = f.size * (0.55 + 0.55 * k) * taper * (0.8 + 0.2 * Math.sin(t * 8 + f.swayPhase))
      const flick = 0.78 + 0.22 * Math.sin(t * 9.5 + f.swayPhase * 3) * Math.sin(t * 4.3 + f.phase * 7)
      const shape = Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.06)), 0.75)
      alphas[i] = clamp01(ak * shape * flick * (0.38 + 0.62 * k))
      tints[i] = clamp01(0.15 + p * 0.85 + 0.08 * Math.sin(t * 5 + f.phase * 9))
    }
    v.flames.geo.attributes.position.needsUpdate = true
    v.flames.geo.attributes.aSize.needsUpdate = true
    v.flames.geo.attributes.aAlpha.needsUpdate = true
    v.flames.geo.attributes.aTint.needsUpdate = true
  }

  /* 烟 / 水蒸气 */
  const steam = extinguishing ? 0.85 : clamp01(1 - k * 3.2)
  v.smoke.mat.uniforms.uPixelScale.value = pixelScale
  v.smoke.mat.uniforms.uGlobalAlpha.value = 1
  v.smoke.mat.uniforms.uColorA.value.setRGB(
    0.1 + (0.78 - 0.1) * steam,
    0.1 + (0.8 - 0.1) * steam,
    0.115 + (0.83 - 0.115) * steam
  )
  v.smoke.mat.uniforms.uColorB.value.setRGB(
    0.34 + (0.9 - 0.34) * steam,
    0.34 + (0.92 - 0.34) * steam,
    0.36 + (0.94 - 0.36) * steam
  )
  v.smoke.points.visible = visible
  if (visible) {
    const { positions, sizes, alphas, tints } = v.smoke
    for (let i = 0; i < v.smokeSeeds.length; i += 1) {
      const s = v.smokeSeeds[i]
      const ak = activeK(s)
      const p = ((t * s.speed + s.phase) % 1 + 1) % 1
      const i3 = i * 3
      const billow = 0.55 + 0.45 * k
      positions[i3] = s.ax + s.ox + WIND.x * Math.pow(p, 1.25) * 8.5 * (0.55 + 0.45 * k) + Math.sin(t * 0.6 + s.wobble) * (0.4 + p * 1.3)
      positions[i3 + 1] = s.ay + 1.1 + p * s.rise * billow
      positions[i3 + 2] = s.az + s.oz + WIND.z * Math.pow(p, 1.25) * 8.5 * (0.55 + 0.45 * k) + Math.cos(t * 0.5 + s.wobble) * (0.35 + p * 1.1)
      const sc = (s.size + p * s.grow) * (0.55 + 0.45 * k) * s.weight
      sizes[i] = sc
      const density = 0.26 + 0.34 * k + steam * 0.28
      alphas[i] = clamp01(ak * Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.04)), 0.65) * density * (extinguishing ? 0.85 : 1))
      tints[i] = clamp01(s.tint * (0.7 + 0.5 * p))
    }
    v.smoke.geo.attributes.position.needsUpdate = true
    v.smoke.geo.attributes.aSize.needsUpdate = true
    v.smoke.geo.attributes.aAlpha.needsUpdate = true
    v.smoke.geo.attributes.aTint.needsUpdate = true
  }

  /* 火星 */
  v.embers.mat.uniforms.uPixelScale.value = pixelScale
  v.embers.points.visible = k > 0.05
  if (v.embers.points.visible) {
    const { positions, sizes, alphas, tints } = v.embers
    for (let i = 0; i < v.emberSeeds.length; i += 1) {
      const e = v.emberSeeds[i]
      const ak = activeK(e)
      const p = ((t * e.speed + e.phase) % 1 + 1) % 1
      const i3 = i * 3
      positions[i3] = e.ax + e.ox + Math.sin(t * 2.2 + e.swayPhase + p * 4) * e.sway * p + WIND.x * p * 1.8
      positions[i3 + 1] = e.ay + 0.4 + p * e.rise * (0.5 + 0.5 * k)
      positions[i3 + 2] = e.az + e.oz + Math.cos(t * 1.9 + e.swayPhase + p * 3) * e.sway * p + WIND.z * p * 1.8
      sizes[i] = e.size * (1 - 0.35 * p)
      alphas[i] = clamp01(ak * k * (1 - p) * (0.55 + 0.45 * Math.sin(t * 12 + e.phase * 13)))
      tints[i] = clamp01(0.25 + p * 0.75)
    }
    v.embers.geo.attributes.position.needsUpdate = true
    v.embers.geo.attributes.aSize.needsUpdate = true
    v.embers.geo.attributes.aAlpha.needsUpdate = true
    v.embers.geo.attributes.aTint.needsUpdate = true
  }

  /* 地面光斑 */
  const flick = 0.82 + 0.18 * Math.sin(t * 9.2) * Math.sin(t * 3.7 + 1.3)
  for (const g of v.glows) {
    const ak = activeK(g.anchor)
    g.mat.opacity = clamp01(ak * k * flick * 0.5 * (0.65 + 0.35 * g.anchor.weight))
    g.mesh.visible = k > 0.03 && ak > 0.02
  }

  /* 火光点光源 */
  const lightFlick = 0.8 + 0.2 * Math.sin(t * 11) * Math.sin(t * 5.3 + 0.8)
  v.light.intensity = k * lightFlick * 150
}
