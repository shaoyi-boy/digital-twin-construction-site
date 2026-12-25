import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

// three 这套初始化，外面只管往 scene 里塞模型
export class Viewer {
  constructor(canvas) {
    this.canvas = canvas
    this.updaters = []
    this.lastTime = performance.now()

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    // 保持原始清晰度：按设备像素比渲染（最高 2 倍）
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05

    this.scene = new THREE.Scene()

    // 东南角起步，正好俯视整个工地
    // near 用 0.3：工地地面是好几层几乎共面的贴图，near 太小远处会深度打架闪烁
    this.camera = new THREE.PerspectiveCamera(
      50,
      window.innerWidth / window.innerHeight,
      0.3,
      2000
    )
    this.camera.position.set(62, 52, 78)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(0, 4, 0)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.06
    this.controls.minDistance = 6
    this.controls.maxDistance = 340
    // 别让相机钻到地面下面
    this.controls.maxPolarAngle = Math.PI * 0.495

    window.addEventListener('resize', () => this.resize())
  }

  // fn 收到的是距上一帧的秒数
  onUpdate(fn) {
    this.updaters.push(fn)
  }

  resize() {
    const w = window.innerWidth
    const h = window.innerHeight
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
  }

  // 拿包围盒 8 个角点算距离，比包围球贴合这种又扁又宽的场地
  frameBounds(box, padding = 1.08) {
    const center = box.getCenter(new THREE.Vector3())

    // 视点压低点，塔吊 43m 会把几何中心抬太高
    center.y = box.min.y + (box.max.y - box.min.y) * 0.18

    const dir = new THREE.Vector3(0.78, 0.58, 0.95).normalize()

    const forward = dir.clone().negate()
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize()
    const up = new THREE.Vector3().crossVectors(right, forward).normalize()

    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)
    const tanH = tanV * this.camera.aspect

    let dist = 0
    for (let i = 0; i < 8; i += 1) {
      const corner = new THREE.Vector3(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z
      ).sub(center)

      const depth = corner.dot(forward)
      dist = Math.max(
        dist,
        depth + Math.abs(corner.dot(right)) / tanH,
        depth + Math.abs(corner.dot(up)) / tanV
      )
    }

    this.camera.position.copy(center).addScaledVector(dir, dist * padding)
    this.controls.target.copy(center)
    this.controls.update()
    return dist
  }

  flyTo(position, target, duration = 1.2) {
    const fromPos = this.camera.position.clone()
    const fromTarget = this.controls.target.clone()
    const toPos = new THREE.Vector3(...position)
    const toTarget = new THREE.Vector3(...target)
    const start = performance.now()

    const step = () => {
      const t = Math.min((performance.now() - start) / (duration * 1000), 1)
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      this.camera.position.lerpVectors(fromPos, toPos, e)
      this.controls.target.lerpVectors(fromTarget, toTarget, e)
      this.controls.update()
      if (t < 1) requestAnimationFrame(step)
    }
    step()
  }

  start() {
    // 阴影贴图不再每帧重画：两帧更新一次，静态阴影不变，动态物体的影子仍有 30Hz 刷新
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = true
    let shadowTick = 0
    this.renderer.setAnimationLoop(() => {
      const now = performance.now()
      // dt 卡在 0.1s 以内，切走标签页再回来时间差很大，不截会跳帧
      const dt = Math.min((now - this.lastTime) / 1000, 0.1)
      this.lastTime = now

      // 漫游时相机归 RoamController，这里再 update 会把朝向拽回去
      if (this.controls.enabled) this.controls.update()
      for (const fn of this.updaters) fn(dt)
      if ((shadowTick & 1) === 0) this.renderer.shadowMap.needsUpdate = true
      shadowTick += 1
      this.renderer.render(this.scene, this.camera)
    })
  }

  stop() {
    this.renderer.setAnimationLoop(null)
  }
}
