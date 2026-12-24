import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// 围墙以外的城市：地面、路网、街区、楼群、路灯、水面与桥、路面车流
// 全部程序化生成，不加载外部模型；只负责远景视觉，不参与碰撞，也不进取景包围盒

// 各层铺装的高度差要拉开，远端才不会有深度打架（闪烁）
const GROUND_Y = -0.35
const PAD_Y = -0.12
const ROAD_Y = -0.1
const WALK_Y = -0.03
const DASH_Y = -0.06
// 街区内小路的宽度和边线，跟场内道路一套画法
const ALLEY_W = 4.6
const EDGE_W = 0.12
const EDGE_IN = 0.15
// 场地模型自己铺到 ±55，外围铺装让开这个范围，免得跟场内地面抢深度
const SITE = 55

// 尺子全照 site_ground.glb：场内车行道 7m 宽、白色边线 0.12 宽（距路牙 0.15）、
// 中心虚线 0.18 宽 3m 长 3m 空，环路按同一套画
const ROAD_W = 7
const ROAD_HALF = ROAD_W / 2
const WALK_W = 3.2
// 沿街铺面的进深和它距街区边界的距离
const SHOP_DEPTH = 5.4
const SHOP_MID = WALK_W + 0.6 + SHOP_DEPTH / 2
// 环路贴着围挡走，围挡外只留一条人行道，不放绿化
// 围挡 55 → 人行道 55.6~58.8 → 车行道 58.8~65.8
const RING = 58.8 + ROAD_HALF
const CITY_EDGE = 290
const ROAD_LINES = [-CITY_EDGE, -234, -178, -122, -RING, RING, 122, 178, 234, CITY_EDGE]
const GROUND_R = 600
// 西侧水面：四角都在地面圆盘内
const WATER = { x0: -450, x1: -300, z0: -230, z1: 230 }
// 西北角远景 CBD，正好落在默认视角的背景里
const CBD = { x0: -330, x1: -120, z0: -430, z1: -300 }

// 外围地面统一铺成工地里的混凝土色（场内的 concrete 材质是 0xc7c7bf），
// 稍微往冷灰偏一点：太阳和雾都偏暖，中性灰在黄昏会被染成肉色
const FLOOR_COLOR = 0xb9c1c4

const CREAM = [
  0xefe9d8, 0xe7dcc5, 0xf4efe2, 0xdfd4bb, 0xeae3d0, 0xd8d0bd,
  0xd9c3a5, 0xc9bda8, 0xe3d6bd, 0xcfc8bb, 0xbfb3a2, 0xc7a892,
]
const GLASS = [0x8fb6cf, 0x7ea6c5, 0x9cc3d8, 0x6f93b0, 0xa6c8da, 0x88b3b0]
const LEAF = [0x4f7a3c, 0x5f8c46, 0x3f6b34, 0x6f9147, 0x567f3e]
// 车身颜色以黑、白、灰为主，偶尔掺一点其他颜色
const CAR_NEUTRAL_COLORS = [
  0x15181c, 0x1f242a, 0x2b3036, 0x3a4047, 0x555c63,
  0x7c838a, 0xaeb4b9, 0xc9cdd1, 0xd7dade, 0xf0f1f2,
]
const CAR_ACCENT_COLORS = [0x8c2f27, 0x2f5d7c, 0xb08a3e, 0x4c5a41, 0x6d4c7d]
// 沿街小店的墙、店招、雨棚各自的配色
const SHOP_WALL = [0xe8dcc6, 0xd9c8a8, 0xcbb99a, 0xbfae94, 0xe6e2d8, 0xd6cfc2, 0xd2d8d4]
const SHOP_SIGN = [0xd8443c, 0x2f6f8f, 0xd98b2b, 0x3f7a4a, 0x8a3d5a, 0x2c3e50, 0xb8452f]
const SHOP_AWNING = [0xcf4a3c, 0x2f7f6f, 0x38618f, 0xbf7a2a, 0x6b4a7d]
// 花池里的花
const BLOOM = [0xd9738f, 0xe0b04a, 0xc9553f, 0xd8d2c4, 0xb56fa8]

// 路面上的车用四种车型：兰博基尼占四分之一，另外三个新车型各占四分之一
const CAR_MODELS = ['lambo.glb', 'car_sports.glb', 'car_police.glb', 'car_compact.glb']

// 城市车辆避让参数
const CITY_ACCEL = 2.4 // m/s^2
const CITY_BRAKE = 4.2 // m/s^2
const CITY_FOLLOW_BRAKE = 3.2 // m/s^2
const CITY_LOOKAHEAD = 26 // 跟车探测距离 m
const LANE_CORRIDOR = 1.9 // 同车道横向容差 m
const INTERSECTION_STOP = 7.2 // 停止线：车中心距路口中心距离
// 行驶车在离城市边缘 14m 处绕回，避开边界道路的路口接缝
const CAR_EDGE = CITY_EDGE - 14

export class Surroundings {
  constructor(viewer, loader) {
    this.loader = loader
    this.group = new THREE.Group()
    this.group.name = 'Surroundings'

    this.rng = mulberry32(20241214)
    this.cars = []
    this.truckShuttle = null // 2 号翻斗车接入后由它注册进来，用来做车辆避让
    this.intersectionLocks = new Map() // 路口的占用标记，先到先走
    this.ringCorners = [[-RING, -RING], [-RING, RING], [RING, RING], [RING, -RING]]
    this.night = -1
    this.dummy = new THREE.Object3D()
    // 漫游碰撞用的建筑外轮廓，逐个街区、逐栋收集
    this.colliders = []
    // 路灯位置，摆路边绿化时要避开
    this.lampSpots = []
    // 人行道上的行道树，统一交给 _buildTrees 一起做实例化
    this.streetTrees = []

    this.blocks = buildBlocks()
    this._buildGround()
    this._buildPads()
    this._buildRoads()
    this._buildCity()
    this._buildLamps()
    this._buildSidewalkGreen()
    this._buildTrees()
    this._buildWater()
    this._buildCars()

    viewer.scene.add(this.group)
  }

  update(dt) {
    this._moveCars(dt)
  }

  // 0 白天、1 深夜：楼里的灯和路灯跟着亮
  setNight(v) {
    const n = Math.min(1, Math.max(0, v))
    if (Math.abs(n - this.night) < 0.002) return
    this.night = n
    for (const mat of this.buildingMats) mat.emissiveIntensity = n * 0.85
    this.lampMat.opacity = n * 0.95
  }

  _buildGround() {
    const geo = new THREE.CircleGeometry(GROUND_R, 96)
    geo.rotateX(-Math.PI / 2)

    const mat = new THREE.MeshStandardMaterial({
      color: FLOOR_COLOR,
      roughness: 0.85,
      metalness: 0,
      // 边沿渐隐，远处自然融进雾里，看不出地面是块圆盘
      transparent: true,
      alphaMap: radialFade(),
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = 'CityGround'
    mesh.position.y = GROUND_Y
    this.group.add(mesh)
  }

  // 街区铺装，把市区内的裸地全盖住，也顺带遮掉地面与楼基的高度差
  _buildPads() {
    const geos = []
    for (const b of this.blocks) {
      // 场地模型自己铺到 ±55，这块只补围挡到路牙之间的四条带，
      // 整块铺下去会跟场内那几层地面叠在一起抢深度
      if (b.site) {
        for (const [x0, x1, z0, z1] of [
          [b.x0, b.x1, SITE, b.z1],
          [b.x0, b.x1, b.z0, -SITE],
          [b.x0, -SITE, -SITE, SITE],
          [SITE, b.x1, -SITE, SITE],
        ]) {
          const g = groundPlane(x1 - x0, z1 - z0, 12)
          g.translate((x0 + x1) / 2, PAD_Y, (z0 + z1) / 2)
          geos.push(g)
        }
        continue
      }

      const g = groundPlane(b.x1 - b.x0, b.z1 - b.z0, 12)
      g.translate(b.cx, PAD_Y, b.cz)
      geos.push(g)
    }

    const mat = new THREE.MeshStandardMaterial({
      // 和场内混凝土地面一个色，纯固有色不带贴图
      color: FLOOR_COLOR,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    const mesh = mergeMesh(geos, mat, 'CityPads')
    if (mesh) this.group.add(mesh)
  }

  _buildRoads() {
    const roadGeos = []
    const markGeos = []
    const walkGeos = []

    // 车行道：路口之间分段铺，路口单独补方块，保证互不重叠
    for (const line of ROAD_LINES) {
      for (const [a, b] of cutSegments(-CITY_EDGE, CITY_EDGE, ROAD_LINES, ROAD_HALF)) {
        const gx = groundPlane(b - a, ROAD_W, 22)
        gx.translate((a + b) / 2, ROAD_Y, line)
        roadGeos.push(gx)

        const gz = groundPlane(ROAD_W, b - a, 22)
        gz.translate(line, ROAD_Y, (a + b) / 2)
        roadGeos.push(gz)

        // 白色实线边线，跟场内道路一个画法：0.12 宽，离路牙 0.15
        for (const side of [-1, 1]) {
          const edge = side * (ROAD_HALF - 0.15)
          const ex = groundPlane(b - a, 0.12, 4)
          ex.translate((a + b) / 2, DASH_Y, line + edge)
          markGeos.push(ex)

          const ez = groundPlane(0.12, b - a, 4)
          ez.translate(line + edge, DASH_Y, (a + b) / 2)
          markGeos.push(ez)
        }
      }
    }
    for (const x of ROAD_LINES) {
      for (const z of ROAD_LINES) {
        const g = groundPlane(ROAD_W, ROAD_W, 22)
        g.translate(x, ROAD_Y, z)
        roadGeos.push(g)
      }
    }

    // 人行道：每个街区沿边界铺一圈，四段互不重叠；正对内部小路口的地方断开
    for (const b of this.blocks) {
      const cut = alleyHalf(b)

      for (const z of [b.z1 - WALK_W / 2, b.z0 + WALK_W / 2]) {
        for (const [x0, x1] of splitAround(b.x0, b.x1, b.cx, cut)) {
          const g = groundPlane(x1 - x0, WALK_W, 6)
          g.translate((x0 + x1) / 2, WALK_Y, z)
          walkGeos.push(g)
        }
      }

      for (const x of [b.x0 + WALK_W / 2, b.x1 - WALK_W / 2]) {
        for (const [z0, z1] of splitAround(b.z0 + WALK_W, b.z1 - WALK_W, b.cz, cut)) {
          const g = groundPlane(WALK_W, z1 - z0, 6)
          g.translate(x, WALK_Y, (z0 + z1) / 2)
          walkGeos.push(g)
        }
      }
    }

    // 街区内部小路：和场内道路同一套沥青，但巷子里不画任何白线
    // 一条十字路贯通整个街区，四个路口直接开到大马路上
    for (const b of this.blocks) {
      const cut = alleyHalf(b)
      if (!cut) continue

      const hx = (b.x1 - b.x0) / 2
      const hz = (b.z1 - b.z0) / 2

      const gx = groundPlane(hx * 2, ALLEY_W, 22)
      gx.translate(b.cx, ROAD_Y, b.cz)
      roadGeos.push(gx)

      const gz = groundPlane(ALLEY_W, hz * 2, 22)
      gz.translate(b.cx, ROAD_Y, b.cz)
      roadGeos.push(gz)
    }

    // 中心虚线（每条路都有）：0.18 宽、3m 长、3m 空，和场内一致
    for (const line of ROAD_LINES) {
      for (let t = -CITY_EDGE + 6; t < CITY_EDGE - 6; t += 6) {
        if (ROAD_LINES.some((l) => Math.abs(t - l) < ROAD_HALF + 4.5)) continue
        for (const [x, z, w, d] of [[t, line, 3, 0.18], [line, t, 0.18, 3]]) {
          const g = groundPlane(w, d, 4)
          g.translate(x, DASH_Y, z)
          markGeos.push(g)
        }
      }
    }

    // 斑马线：只在靠近工地的一圈路口画
    for (const x of ROAD_LINES) {
      for (const z of ROAD_LINES) {
        if (Math.abs(x) > 178 || Math.abs(z) > 178) continue
        for (const [ax, az, along] of [
          [ROAD_HALF + 2.2, 0, 'x'],
          [-ROAD_HALF - 2.2, 0, 'x'],
          [0, ROAD_HALF + 2.2, 'z'],
          [0, -ROAD_HALF - 2.2, 'z'],
        ]) {
          // 5 道白条居中排开，两头留出边线的位置
          for (let i = 0; i < 5; i += 1) {
            const t = (i - 2) * 1.15
            const w = along === 'x' ? 3.6 : 0.55
            const d = along === 'x' ? 0.55 : 3.6
            const g = groundPlane(w, d, 4)
            g.translate(
              x + ax + (along === 'x' ? 0 : t),
              DASH_Y,
              z + az + (along === 'x' ? t : 0)
            )
            markGeos.push(g)
          }
        }
      }
    }

    const asphalt = new THREE.MeshStandardMaterial({
      // 直接照搬 site_ground.glb 的 asphalt 材质：纯固有色（线性 0.064,0.064,0.073，
      // 即 sRGB #47474c）、粗糙度 0.85、无贴图。加了颗粒贴图就会满路斑点
      color: 0x47474c,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    const walkMat = new THREE.MeshStandardMaterial({
      color: FLOOR_COLOR,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
    // 标线用和场内 line_white 一样的色（线性 0.83,0.83,0.73 → sRGB #ebebde），
    // 用受光材质，夜里才会跟着一起暗下去
    const markMat = new THREE.MeshStandardMaterial({
      color: 0xebebde,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })

    for (const [geos, mat, name] of [
      [roadGeos, asphalt, 'CityRoads'],
      [walkGeos, walkMat, 'CityWalks'],
      [markGeos, markMat, 'CityRoadMarks'],
    ]) {
      const mesh = mergeMesh(geos, mat, name)
      if (mesh) this.group.add(mesh)
    }
  }

  _buildCity() {
    const rng = this.rng
    const homeGeos = [] // 住宅立面：小窗、挑窗台
    const officeGeos = [] // 办公立面：横向带窗
    const glassGeos = [] // 玻璃幕墙楼
    const propGeos = [] // 门头、雨棚、公交站、垃圾桶、报亭、灯杆，纯色
    const glowGeos = [] // 红绿灯灯珠，自发光

    // 街区里的楼：靠街一圈是商铺，内部劈成四块地，一格一栋，横平竖直
    for (const b of this.blocks) {
      b.foot = []
      if (b.site) continue

      const { hasShops, ix, iz } = blockInner(b)
      if (hasShops) addStreetFronts(b, homeGeos, propGeos, this.colliders, rng)
      if (ix < 5 || iz < 5) continue

      // 内部十字小路，把地块分成四块一样大的
      const alley = hasShops ? ALLEY_W : 0

      const lx = ix - alley / 2
      const lz = iz - alley / 2
      const offX = alley / 2 + lx / 2
      const offZ = alley / 2 + lz / 2

      for (const qx of [-1, 1]) {
        for (const qz of [-1, 1]) {
          const px = b.cx + qx * offX
          const pz = b.cz + qz * offZ
          // 按地块比例取进深，四栋贴着各自的地块中心，留出窄走道；
          // 0.86 是上限：裙房再放大 1.16 倍就正好顶到地块边界，不会压到小路和铺面
          const w = lx * (0.78 + rng() * 0.08)
          const d = lz * (0.78 + rng() * 0.08)

          const d2 = Math.hypot(px, pz)
          let h
          if (d2 > 220) h = rng() < 0.5 ? 58 + rng() * 92 : 26 + rng() * 40
          else if (d2 > 145) h = 26 + rng() * 44
          else h = 12 + rng() * 22

          // 三种立面：整栋玻璃幕墙、办公带窗、住宅小窗
          const r = rng()
          const glass = h > 40 ? r < 0.55 : r < 0.16
          const office = !glass && (h > 26 || r < 0.45)
          // 同色系里再抖一点明度，整片楼群不会一模一样
          const color = new THREE.Color(pick(rng, glass ? GLASS : CREAM)).multiplyScalar(
            0.92 + rng() * 0.14
          )

          if (glass) {
            addGlassTower(glassGeos, px, pz, w, d, h, color, PAD_Y, rng)
          } else {
            addTower(office ? officeGeos : homeGeos, px, pz, w, d, h, color, PAD_Y, rng)
          }

          // 楼门朝街区中心开，也就是朝着内部小路
          const towardX = Math.abs(b.cx - px) > Math.abs(b.cz - pz)
          addEntrance(
            propGeos,
            px,
            pz,
            w,
            d,
            towardX ? Math.sign(b.cx - px) : 0,
            towardX ? 0 : Math.sign(b.cz - pz),
            h
          )

          b.foot.push({ x: px, z: pz, hw: w / 2 + 2.2, hd: d / 2 + 2.2 })
          // 漫游碰撞用裙房外皮，比塔身宽一圈
          this.colliders.push({ x: px, z: pz, hw: w * 0.58, hd: d * 0.58 })
        }
      }
    }

    // 城外低层街区，把路网到远景之间填满，不留大片空地
    for (let i = 0; i < 220; i += 1) {
      const a = rng() * Math.PI * 2
      const r = 300 + rng() * 170
      const px = Math.cos(a) * r
      const pz = Math.sin(a) * r
      if (inWater(px, pz, 6) || inBox(px, pz, CBD, 10)) continue

      const w = 10 + rng() * 16
      const d = 10 + rng() * 16
      const h = 6 + rng() * 14
      addTower(homeGeos, px, pz, w, d, h, pick(rng, CREAM), GROUND_Y, rng, false)
      this.colliders.push({ x: px, z: pz, hw: w * 0.58, hd: d * 0.58 })
    }

    // 西北远景 CBD，蓝玻璃塔楼群，和参考图的远处天际线一致
    for (let i = 0; i < 46; i += 1) {
      const px = CBD.x0 + 8 + rng() * (CBD.x1 - CBD.x0 - 16)
      const pz = CBD.z0 + 8 + rng() * (CBD.z1 - CBD.z0 - 16)
      const w = 13 + rng() * 12
      const d = 13 + rng() * 12
      const h = 70 + rng() * 120
      addGlassTower(glassGeos, px, pz, w, d, h, pick(rng, GLASS), GROUND_Y, rng, false)
      this.colliders.push({ x: px, z: pz, hw: w * 0.58, hd: d * 0.58 })
    }

    // 靠近工地的一圈路口：红绿灯、垃圾桶、报亭
    for (const x of ROAD_LINES) {
      for (const z of ROAD_LINES) {
        if (Math.abs(x) > 178 || Math.abs(z) > 178) continue
        addIntersection(propGeos, glowGeos, x, z, rng)
      }
    }

    // 环路外的人行道上摆公交站
    addBusStops(propGeos)

    // 三套立面各合并成一个网格，玻璃幕墙单独一套材质
    this.buildingMats = [buildingMaterial('office'), buildingMaterial('home')]
    const officeMesh = mergeMesh(officeGeos, this.buildingMats[0], 'CityBuildingsOffice')
    if (officeMesh) this.group.add(officeMesh)

    const homeMesh = mergeMesh(homeGeos, this.buildingMats[1], 'CityBuildingsHome')
    if (homeMesh) this.group.add(homeMesh)

    // 玻璃幕墙整栋一次画完：不要再套深色内芯，半透明叠黑芯会让楼身发黑、
    // 和周围浅色楼割裂，玻璃感交给幕墙贴图本身的竖梃和反光渐变
    const glassMat = glassMaterial()
    this.buildingMats.push(glassMat)
    const glassMesh = mergeMesh(glassGeos, glassMat, 'CityGlassTowers')
    if (glassMesh) this.group.add(glassMesh)

    // 街道家具：纯固有色，不要墙皮纹理
    const propMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.8,
      metalness: 0.05,
    })
    const props = mergeMesh(propGeos, propMat, 'CityStreetProps')
    if (props) this.group.add(props)

    // 红绿灯的灯珠不受光，夜里也照样看得见
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      toneMapped: false,
    })
    const signals = mergeMesh(glowGeos, glowMat, 'CitySignals')
    if (signals) this.group.add(signals)
  }

  _buildTrees() {
    const rng = this.rng
    // 行道树先占位，跟街区里、城外的树一起做实例化
    const spots = [...this.streetTrees]

    // 街区绿化：紧挨工地的一圈不放树，远一些的街区才有
    for (const b of this.blocks) {
      if (b.site) continue
      if (Math.hypot(b.cx, b.cz) < 150) continue
      const n = 2 + Math.floor(rng() * 5)
      for (let i = 0; i < n; i += 1) {
        const x = b.x0 + 3 + rng() * (b.x1 - b.x0 - 6)
        const z = b.z0 + 3 + rng() * (b.z1 - b.z0 - 6)
        if (b.foot?.some((f) => Math.abs(x - f.x) < f.hw && Math.abs(z - f.z) < f.hd)) continue
        spots.push([x, z, PAD_Y, 0.85 + rng() * 0.5])
      }
    }

    // 城外的公园林带
    for (let i = 0; i < 1400; i += 1) {
      const a = rng() * Math.PI * 2
      const r = 300 + Math.pow(rng(), 0.7) * 175
      const x = Math.cos(a) * r
      const z = Math.sin(a) * r
      if (inWater(x, z, 8) || inBox(x, z, CBD, 12)) continue
      spots.push([x, z, GROUND_Y, 1 + rng() * 0.7])
    }

    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 1, 5)
    trunkGeo.translate(0, 0.5, 0)
    const leafGeo = new THREE.IcosahedronGeometry(1, 1)

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4a3a, roughness: 1 })
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      flatShading: true,
    })

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length)
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, spots.length)
    trunks.frustumCulled = false
    leaves.frustumCulled = false

    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const pos = new THREE.Vector3()
    const scl = new THREE.Vector3()
    const col = new THREE.Color()
    const up = new THREE.Vector3(0, 1, 0)

    spots.forEach(([x, z, y, k], i) => {
      const trunkH = (2.2 + rng() * 1.8) * k
      const r = (2.4 + rng() * 1.4) * k
      q.setFromAxisAngle(up, rng() * Math.PI)

      pos.set(x, y, z)
      scl.set(k, trunkH, k)
      trunks.setMatrixAt(i, m.compose(pos, q, scl))

      pos.set(x, y + trunkH + r * 0.62, z)
      scl.set(r, r * 0.92, r)
      leaves.setMatrixAt(i, m.compose(pos, q, scl))
      col.set(pick(rng, LEAF))
      leaves.setColorAt(i, col)
    })

    this.group.add(trunks, leaves)
  }

  _buildLamps() {
    const poleGeos = []
    const headGeos = []

    for (const line of ROAD_LINES) {
      for (const side of [-1, 1]) {
        for (let t = -CITY_EDGE + 30; t <= CITY_EDGE - 30; t += 54) {
          if (ROAD_LINES.some((l) => Math.abs(t - l) < 13)) continue

          // 沿 X 的路
          addLamp(poleGeos, headGeos, t, line + side * (ROAD_HALF + 1.1), 'x', -side)
          this.lampSpots.push([t, line + side * (ROAD_HALF + 1.1)])
          // 沿 Z 的路
          addLamp(poleGeos, headGeos, line + side * (ROAD_HALF + 1.1), t, 'z', -side)
          this.lampSpots.push([line + side * (ROAD_HALF + 1.1), t])
        }
      }
    }

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x4a4f52, roughness: 0.7, metalness: 0.3 })
    this.lampMat = new THREE.MeshBasicMaterial({
      color: 0xffe6ad,
      transparent: true,
      opacity: 0,
      toneMapped: false,
    })

    const poles = mergeMesh(poleGeos, poleMat, 'CityLampPoles')
    const heads = mergeMesh(headGeos, this.lampMat, 'CityLampHeads')
    if (poles) this.group.add(poles)
    if (heads) this.group.add(heads)
  }

  // 人行道绿化：带石质基座的树池和花池，沿街等距摆，
  // 让开路口、巷口、路灯和围挡附近（围挡外按之前的要求不种树）
  _buildSidewalkGreen() {
    const rng = this.rng
    const bedGeos = []
    const off = WALK_W / 2

    for (const b of this.blocks) {
      if (b.site) continue
      const { hasShops } = blockInner(b)
      if (!hasShops) continue

      const gate = alleyHalf(b)
      const rows = [
        { along: 'x', line: b.z0, face: -1, from: b.x0, to: b.x1 },
        { along: 'x', line: b.z1, face: 1, from: b.x0, to: b.x1 },
        { along: 'z', line: b.x0, face: -1, from: b.z0, to: b.z1 },
        { along: 'z', line: b.x1, face: 1, from: b.z0, to: b.z1 },
      ]

      for (const row of rows) {
        const along = row.along === 'x'
        const gateAt = along ? b.cx : b.cz
        const start = row.from + 10.5
        const end = row.to - 10.5

        for (let t = start; t < end; t += 9) {
          const px = along ? t : row.line - row.face * off
          const pz = along ? row.line - row.face * off : t

          if (gate && Math.abs(t - gateAt) < gate + 2.6) continue
          if (this.lampSpots.some(([lx, lz]) => Math.abs(lx - px) < 2.6 && Math.abs(lz - pz) < 2.6)) continue
          if (siteGap(px, pz) < 12) continue

          // 三分之一做成花池，其余是树池
          if (rng() < 0.34) {
            const len = 3 + rng() * 0.9
            const wide = 0.85
            const bw = along ? len : wide
            const bd = along ? wide : len

            const base = new THREE.BoxGeometry(bw, 0.42, bd)
            base.translate(px, WALK_Y + 0.21, pz)
            paint(base, 0xa6a29a)
            bedGeos.push(base)

            const soil = new THREE.BoxGeometry(bw - 0.26, 0.06, bd - 0.26)
            soil.translate(px, WALK_Y + 0.44, pz)
            paint(soil, 0x40352a)
            bedGeos.push(soil)

            const hedge = new THREE.BoxGeometry(bw - 0.34, 0.52, bd - 0.34)
            hedge.translate(px, WALK_Y + 0.66, pz)
            paint(hedge, pick(rng, LEAF))
            bedGeos.push(hedge)

            const n = 3 + Math.floor(rng() * 4)
            for (let i = 0; i < n; i += 1) {
              const s = 0.3 + rng() * 0.2
              const f = new THREE.BoxGeometry(s, 0.26, s)
              f.translate(
                px + (rng() - 0.5) * (bw - 0.9),
                WALK_Y + 0.92,
                pz + (rng() - 0.5) * (bd - 0.9)
              )
              paint(f, pick(rng, BLOOM))
              bedGeos.push(f)
            }
          } else {
            const side = 1.35
            const base = new THREE.BoxGeometry(side, 0.32, side)
            base.translate(px, WALK_Y + 0.16, pz)
            paint(base, 0x9e9a92)
            bedGeos.push(base)

            const soil = new THREE.BoxGeometry(side - 0.3, 0.05, side - 0.3)
            soil.translate(px, WALK_Y + 0.33, pz)
            paint(soil, 0x40352a)
            bedGeos.push(soil)

            // 冠幅压到 2.1m 以内，树冠不会戳进背后的店铺立面
            this.streetTrees.push([px, pz, WALK_Y + 0.32, 0.44 + rng() * 0.11])
          }
        }
      }
    }

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.92,
    })
    const mesh = mergeMesh(bedGeos, mat, 'CityGreenbeds')
    if (mesh) this.group.add(mesh)
  }

  _buildWater() {
    const w = WATER.x1 - WATER.x0
    const d = WATER.z1 - WATER.z0
    const geo = new THREE.PlaneGeometry(w, d)
    geo.rotateX(-Math.PI / 2)

    const water = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: 0x36697f,
        roughness: 0.15,
        metalness: 0.45,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    )
    water.name = 'CityWater'
    water.position.set((WATER.x0 + WATER.x1) / 2, GROUND_Y + 0.02, (WATER.z0 + WATER.z1) / 2)
    this.group.add(water)

    // 横跨水面的白桥
    const geos = []
    const deck = new THREE.BoxGeometry(170, 1.5, 14)
    deck.translate(-378, 0.75, -66)
    geos.push(deck)

    for (let i = 0; i < 3; i += 1) {
      const pier = new THREE.BoxGeometry(7, 3.4, 10)
      pier.translate(-330 - i * 46, -1.65, -66)
      geos.push(pier)
    }

    for (const side of [-1, 1]) {
      const rail = new THREE.BoxGeometry(170, 1.1, 0.35)
      rail.translate(-378, 2.05, -66 + side * 6.8)
      geos.push(rail)
    }

    const bridge = mergeMesh(
      geos,
      new THREE.MeshStandardMaterial({ color: 0xf1f3ef, roughness: 0.75 }),
      'CityBridge'
    )
    if (bridge) this.group.add(bridge)
  }

  _buildCars() {
    const rng = this.rng

    // 全城 20 条道路，每条路均匀放 3 辆车：2 辆同向行驶 + 1 辆靠边停放，共 60 辆。
    // 每条路配置一样，不会出现中心多、外围少的情况
    const span = CITY_EDGE * 2
    const driveSpan = CAR_EDGE * 2
    // 行车道偏一侧，停车贴另一侧路牙，两股车流之间留出 1m 以上间隙，不会穿模
    const LANE_OFFSET = 1.35
    const PARK_OFFSET = 2.35
    const DRIVE_PER_LINE = 2

    this.cars = []
    this.parked = []
    this.intersectionLocks.clear()

    // 环路四段车流方向固定和 2 号翻斗车同向：南侧西行、西侧北行、北侧东行、东侧南行，
    // 这样路边停车也不会停到翻斗车要走的车道上
    const fixedDir = (axis, line) => {
      if (axis === 'x') {
        if (line === RING) return -1
        if (line === -RING) return 1
      } else {
        if (line === RING) return 1
        if (line === -RING) return -1
      }
      return 0
    }

    for (const line of ROAD_LINES) {
      for (const axis of ['x', 'z']) {
        const dir = fixedDir(axis, line) || (rng() < 0.5 ? 1 : -1)
        // 同一条路上的两辆行驶车同速同向；有路口等待和跟车时各自 curSpeed 会变
        const speed = 8 + rng() * 7
        const base = rng() * driveSpan
        for (let k = 0; k < DRIVE_PER_LINE; k += 1) {
          const t = (base + (k * driveSpan) / DRIVE_PER_LINE) % driveSpan
          this.cars.push({
            id: this.cars.length,
            axis,
            dir,
            line,
            lane: dir * LANE_OFFSET,
            speed,
            maxSpeed: speed,
            curSpeed: speed,
            halfLen: 2.3,
            lock: null,
            t,
          })
        }

        // 每条路再停一辆，位置沿路随机，停在行车道对侧路牙；避开路口，别挡住转弯车辆
        let tPark = rng() * span
        for (let tries = 0; tries < 24; tries += 1) {
          const cand = rng() * span
          const coord = -CITY_EDGE + cand
          if (ROAD_LINES.some((r) => Math.abs(coord - r) < 20)) continue
          tPark = cand
          break
        }
        const off = -dir * PARK_OFFSET
        const x = axis === 'x' ? -CITY_EDGE + tPark : line + off
        const z = axis === 'x' ? line + off : -CITY_EDGE + tPark
        const ry = axis === 'x'
          ? (dir > 0 ? 0 : Math.PI)
          : (dir > 0 ? -Math.PI / 2 : Math.PI / 2)
        this.parked.push({ x, z, ry })
      }
    }

    // 60 辆一起分配车型和颜色：兰博基尼约 1/4，三个新车型各约 1/4
    assignCarLook([...this.cars, ...this.parked], rng)

    // 四种车型并行加载，缺哪个就把分给它的车并到已加载的车型
    Promise.all(
      CAR_MODELS.map((file) =>
        this.loader
          .load(file)
          .then((root) => ({ file, root }))
          .catch((err) => {
            console.warn(`[Surroundings] ${file} 加载失败：${err?.message || err}`)
            return null
          })
      )
    ).then((list) => {
      const loaded = list.filter(Boolean)
      if (loaded.length) this._setupCars(loaded)
    })
  }

  _setupCars(loaded) {
    const available = loaded.map((item) => item.file)
    for (const car of [...this.cars, ...this.parked]) {
      if (!available.includes(car.model)) car.model = available[0]
    }

    const trimMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.25,
      roughness: 0.55,
    })
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x1b2730,
      metalness: 0.4,
      roughness: 0.08,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
    })

    this.fleet = []
    const m = new THREE.Object3D()
    const color = new THREE.Color()

    for (const { file, root } of loaded) {
      const moving = this.cars.filter((car) => car.model === file)
      const parked = this.parked.filter((p) => p.model === file)
      const total = moving.length + parked.length
      if (!total) continue

      const geoms = file === 'lambo.glb' ? carGeometries(root) : newCarGeometries(root)
      if (!geoms?.body) continue

      const paintMat = new THREE.MeshStandardMaterial({
        // 兰博基尼原贴图偏黄，抽成中性灰后由实例色决定车漆颜色；
        // 新车型没有贴图，直接用白色材质吃实例色
        map: geoms.bodyMap ? neutralPaint(geoms.bodyMap) : null,
        metalness: 0.32,
        roughness: 0.42,
      })

      const entry = {
        file,
        moving,
        paintMesh: new THREE.InstancedMesh(geoms.body, paintMat, total),
        trimMesh: geoms.trim ? new THREE.InstancedMesh(geoms.trim, trimMat, total) : null,
        glassMesh: geoms.glass ? new THREE.InstancedMesh(geoms.glass, glassMat, total) : null,
      }
      entry.paintMesh.name = `CityCars_${file}`

      for (const mesh of [entry.paintMesh, entry.trimMesh, entry.glassMesh]) {
        if (!mesh) continue
        mesh.frustumCulled = false
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        this.group.add(mesh)
      }

      // 车身漆面逐实例染色；固定颜色的零件在顶点色里
      moving.forEach((car, i) => {
        color.set(car.color)
        entry.paintMesh.setColorAt(i, color)
      })

      parked.forEach((p, i) => {
        const idx = moving.length + i
        m.position.set(p.x, ROAD_Y + 0.02, p.z)
        m.rotation.set(0, p.ry, 0)
        m.updateMatrix()
        entry.paintMesh.setMatrixAt(idx, m.matrix)
        entry.trimMesh?.setMatrixAt(idx, m.matrix)
        entry.glassMesh?.setMatrixAt(idx, m.matrix)
        color.set(p.color)
        entry.paintMesh.setColorAt(idx, color)
      })
      if (entry.paintMesh.instanceColor) entry.paintMesh.instanceColor.needsUpdate = true

      this.fleet.push(entry)
    }

    if (this.fleet.length) this._moveCars(0)
  }

  // 路口占用：先到的车拿到，横向车辆到停止线前等待，通过后释放
  tryReserveIntersection(x, z, owner) {
    const key = `${x.toFixed(1)}|${z.toFixed(1)}`
    const lock = this.intersectionLocks.get(key)
    if (!lock) {
      this.intersectionLocks.set(key, { owner, x, z, age: 0 })
      return true
    }
    return lock.owner === owner
  }

  releaseIntersection(x, z, owner) {
    const key = `${x.toFixed(1)}|${z.toFixed(1)}`
    const lock = this.intersectionLocks.get(key)
    if (lock && lock.owner === owner) this.intersectionLocks.delete(key)
  }

  releaseOwnedLocks(owner) {
    for (const [key, lock] of this.intersectionLocks) {
      if (lock.owner === owner) this.intersectionLocks.delete(key)
    }
  }

  _moveCars(dt) {
    if (!this.fleet) return
    dt = Math.min(Math.max(dt, 0), 0.05)
    const span = CAR_EDGE * 2
    const m = this.dummy

    // 兜底清理超时没释放的路口占用（正常通过或跨图绕回都会释放）
    for (const [key, lock] of this.intersectionLocks) {
      if (lock.owner === 'truck-shuttle') continue
      lock.age += dt
      if (lock.age > 12) this.intersectionLocks.delete(key)
    }

    // 第一遍：记下每辆车的位置、朝向、速度，作为避让依据
    const obstacles = []
    for (const car of this.cars) {
      const coord = -CAR_EDGE + car.t
      const fx = car.axis === 'x' ? car.dir : 0
      const fz = car.axis === 'z' ? car.dir : 0
      car._px = car.axis === 'x' ? coord : car.line + car.lane
      car._pz = car.axis === 'x' ? car.line + car.lane : coord
      car._fx = fx
      car._fz = fz
      car._vx = fx * car.curSpeed
      car._vz = fz * car.curSpeed
      obstacles.push({
        ref: car,
        x: car._px,
        z: car._pz,
        vx: car._vx,
        vz: car._vz,
        halfLen: car.halfLen,
      })
    }
    const truckObs = this.truckShuttle?.getObstacleState?.()
    if (truckObs) obstacles.push(truckObs)

    // 第二遍：逐车算目标车速（跟车 + 路口让行），只减速停车，不离开路面
    for (const car of this.cars) {
      let target = car.maxSpeed
      const coord = -CAR_EDGE + car.t
      const dir = car.dir

      // 前方最近的横向道路交点（边界道路上的车不参与路口协调）
      let nextLine = null
      let nextDist = Infinity
      if (Math.abs(car.line) <= CAR_EDGE) {
        for (const r of ROAD_LINES) {
          if (Math.abs(r) > CAR_EDGE) continue
          const da = (r - coord) * dir
          if (da >= -3.4 && da < nextDist) {
            nextDist = da
            nextLine = r
          }
        }
      }

      // 通过后释放之前占用的路口
      if (car.lock) {
        const remain = (car.lock.coord - coord) * dir
        if (remain < -8.5) {
          this.releaseIntersection(car.lock.x, car.lock.z, `car-${car.id}`)
          car.lock = null
        }
      }

      // 同车道前车跟车，同时记住最近前车距离
      let nearestAhead = Infinity
      const fx = car._fx
      const fz = car._fz
      const rx = -fz
      const rz = fx
      for (const obs of obstacles) {
        if (obs.ref === car) continue
        const dx = obs.x - car._px
        const dz = obs.z - car._pz
        const along = dx * fx + dz * fz
        if (along <= 0.3 || along > CITY_LOOKAHEAD) continue
        const lateral = dx * rx + dz * rz
        if (Math.abs(lateral) > LANE_CORRIDOR) continue
        if (along < nearestAhead) nearestAhead = along
        const gap = along - (car.halfLen + obs.halfLen + 1.8)
        const lead = Math.max(0, obs.vx * fx + obs.vz * fz)
        const allow = Math.sqrt(lead * lead + 2 * CITY_FOLLOW_BRAKE * Math.max(0, gap))
        if (allow < target) target = allow
      }

      // 路口通行：按车速留足提前量申请占用；前面有同车道车时让它先申请
      const brakeDist = (car.curSpeed * car.curSpeed) / (2 * CITY_BRAKE)
      const acquireDist = brakeDist + INTERSECTION_STOP + 5
      if (nextLine !== null && nextDist <= acquireDist && nextDist > -3.4) {
        const ix = car.axis === 'x' ? nextLine : car.line
        const iz = car.axis === 'x' ? car.line : nextLine
        const owner = `car-${car.id}`
        const key = `${ix.toFixed(1)}|${iz.toFixed(1)}`
        let got = car.lock && car.lock.key === key
        const blockedByLeader = nearestAhead <= nextDist - 1
        if (!got && !blockedByLeader) {
          if (this.tryReserveIntersection(ix, iz, owner)) {
            car.lock = { key, coord: nextLine, x: ix, z: iz }
            got = true
          }
        }
        if (!got && !blockedByLeader) {
          const distToStop = nextDist - INTERSECTION_STOP
          if (distToStop > 0.1) {
            target = Math.min(target, Math.sqrt(2 * CITY_BRAKE * Math.max(0, distToStop)))
          } else {
            target = 0
          }
        }
      }

      // 加减速
      if (car.curSpeed < target) car.curSpeed = Math.min(target, car.curSpeed + CITY_ACCEL * dt)
      else car.curSpeed = Math.max(target, car.curSpeed - CITY_BRAKE * dt)
      if (car.curSpeed < 0.02 && target <= 0.05) car.curSpeed = 0

      // 沿车道前进；绕回地图另一端时把占着的路口释放掉
      car.t += car.curSpeed * dir * dt
      let wrapped = false
      if (car.t >= span) {
        car.t -= span
        wrapped = true
      } else if (car.t < 0) {
        car.t += span
        wrapped = true
      }
      if (wrapped) {
        this.releaseOwnedLocks(`car-${car.id}`)
        car.lock = null
      }

      // 写回供卡车避让读取的位置和速度
      const newCoord = -CAR_EDGE + car.t
      car._px = car.axis === 'x' ? newCoord : car.line + car.lane
      car._pz = car.axis === 'x' ? car.line + car.lane : newCoord
      car._vx = fx * car.curSpeed
      car._vz = fz * car.curSpeed
    }

    // 第三遍：刷新实例矩阵
    for (const entry of this.fleet) {
      if (!entry.moving.length) continue

      entry.moving.forEach((car, i) => {
        const p = -CAR_EDGE + car.t
        if (car.axis === 'x') {
          m.position.set(p, ROAD_Y + 0.02, car.line + car.lane)
          m.rotation.y = car.dir > 0 ? 0 : Math.PI
        } else {
          m.position.set(car.line + car.lane, ROAD_Y + 0.02, p)
          m.rotation.y = car.dir > 0 ? -Math.PI / 2 : Math.PI / 2
        }
        m.updateMatrix()
        entry.paintMesh.setMatrixAt(i, m.matrix)
        entry.trimMesh?.setMatrixAt(i, m.matrix)
        entry.glassMesh?.setMatrixAt(i, m.matrix)
      })

      entry.paintMesh.instanceMatrix.needsUpdate = true
      if (entry.trimMesh) entry.trimMesh.instanceMatrix.needsUpdate = true
      if (entry.glassMesh) entry.glassMesh.instanceMatrix.needsUpdate = true
    }
  }
}

// ---------- 生成辅助 ----------

// 女儿墙墙体厚度和高度，压顶会再挑出一点
const PARAPET_T = 0.24
const PARAPET_H = 0.9

// 塔身分几段、每段留多少平面：越高的楼收分越多，天际线不至于都是一根柱子
function towerTiers(h) {
  if (h > 78) return [[0.52, 1], [0.3, 0.86], [0.18, 0.72]]
  if (h > 36) return [[0.62, 1], [0.38, 0.84]]
  return [[1, 1]]
}

function addTower(geos, x, z, w, d, h, color, baseY, rng, fullRoof = true) {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color)

  // 裙房：底层比塔楼宽一圈，街面更像真实商业
  const podiumH = Math.min(4.5, h * 0.35)
  if (h > 18) {
    const pg = facadeBox(w * 1.16, podiumH, d * 1.16, 3.2, 3.4)
    pg.translate(x, baseY + podiumH / 2, z)
    paint(pg, c.clone().multiplyScalar(0.86))
    geos.push(pg)

    // 裙房顶一道挑檐，街面有收头
    const ledge = plainBox(w * 1.2, 0.34, d * 1.2)
    ledge.translate(x, baseY + podiumH + 0.17, z)
    paint(ledge, c.clone().multiplyScalar(0.76))
    geos.push(ledge)
  }

  const tiers = towerTiers(h)
  let y = baseY
  let bw = w
  let bd = d

  for (let i = 0; i < tiers.length; i += 1) {
    const [frac, keep] = tiers[i]
    // 层高对齐到 3.4m，收分处不会把窗切一半
    const th = Math.max(2, Math.round((h * frac) / 3.4)) * 3.4
    bw = w * keep
    bd = d * keep

    const body = facadeBox(bw, th, bd, 3.2, 3.4)
    body.translate(x, y + th / 2, z)
    paint(body, i === 0 ? c : c.clone().multiplyScalar(1 - i * 0.04))
    geos.push(body)

    // 四角壁柱：竖向线条，转角和受光面才有轮廓，不再是纯方块
    if (h > 30) {
      const fin = c.clone().multiplyScalar(i === 0 ? 0.95 : 0.88)
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const f = plainBox(0.52, th, 0.52)
          f.translate(x + sx * (bw / 2 - 0.12), y + th / 2, z + sz * (bd / 2 - 0.12))
          paint(f, fin)
          geos.push(f)
        }
      }
    }

    y += th

    // 段与段之间的腰线
    if (i < tiers.length - 1) {
      const band = plainBox(bw + 0.62, 0.5, bd + 0.62)
      band.translate(x, y + 0.25, z)
      paint(band, c.clone().multiplyScalar(0.9))
      geos.push(band)
      y += 0.5
    }
  }

  // 女儿墙：四面矮墙围一圈，顶上再压一道挑出的压顶。
  // 不能再用实心方块盖住整个屋面，不然下面的电梯机房、绿植全被埋了
  const wallCol = c.clone().multiplyScalar(0.86)
  const capCol = new THREE.Color(0xc9c5b8)

  // 屋面找平层，颜色比墙面深一点，从高处看能分清屋面和立面
  const deck = plainBox(bw - PARAPET_T * 2, 0.06, bd - PARAPET_T * 2)
  deck.translate(x, y + 0.03, z)
  paint(deck, c.clone().multiplyScalar(0.74))
  geos.push(deck)

  for (const sz of [-1, 1]) {
    const wall = plainBox(bw, PARAPET_H, PARAPET_T)
    wall.translate(x, y + PARAPET_H / 2, z + sz * (bd / 2 - PARAPET_T / 2))
    paint(wall, wallCol)
    geos.push(wall)

    const cap = plainBox(bw + 0.14, 0.12, PARAPET_T + 0.18)
    cap.translate(x, y + PARAPET_H + 0.06, z + sz * (bd / 2 - PARAPET_T / 2))
    paint(cap, capCol)
    geos.push(cap)
  }
  for (const sx of [-1, 1]) {
    const len = bd - PARAPET_T * 2
    const wall = plainBox(PARAPET_T, PARAPET_H, len)
    wall.translate(x + sx * (bw / 2 - PARAPET_T / 2), y + PARAPET_H / 2, z)
    paint(wall, wallCol)
    geos.push(wall)

    const cap = plainBox(PARAPET_T + 0.18, 0.12, len + 0.14)
    cap.translate(x + sx * (bw / 2 - PARAPET_T / 2), y + PARAPET_H + 0.06, z)
    paint(cap, capCol)
    geos.push(cap)
  }

  // 屋顶：所有塔楼都做细部，低层近街的楼也能看到电梯机房、通风机组和绿植
  addRoofDetail(geos, x, z, bw, bd, y + 0.06, rng, fullRoof)

  // 超高层加一根天线，天际线有高有低
  if (h > 96) {
    const uh = 7 + rng() * 11
    const mast = plainBox(0.26, uh, 0.26)
    mast.translate(x, y + 0.06 + uh / 2, z)
    paint(mast, new THREE.Color(0xb8b8b2))
    geos.push(mast)
  }
}

// 屋面细部：电梯机房、通风机组、局部太阳能板/绿植平台、少量休息区（桌椅、藤架、遮阳）
// 用“占位 + 随机撒点”摆放，任何尺寸的屋面都不会互相压住，也不会探出女儿墙
function addRoofDetail(geos, x, z, bw, bd, top, rng, full = true) {
  const halfW = bw / 2 - PARAPET_T - 0.16
  const halfD = bd / 2 - PARAPET_T - 0.16

  // 屋面实在太小就只放一台小设备，不硬塞
  if (halfW < 1.2 || halfD < 1.2) {
    const uw = Math.max(0.8, Math.min(1.4, bw * 0.35))
    const ud = Math.max(0.8, Math.min(1.1, bd * 0.35))
    const unit = plainBox(uw, 1.15, ud)
    unit.translate(x, top + 0.58, z)
    paint(unit, new THREE.Color(0x9ea39d))
    geos.push(unit)
    return
  }

  const placed = []
  const fits = (px, pz, w, d, gap) => {
    if (Math.abs(px) + w / 2 > halfW + 1e-4) return false
    if (Math.abs(pz) + d / 2 > halfD + 1e-4) return false
    return !placed.some(
      (p) =>
        Math.abs(px - p.x) < (w + p.w) / 2 + gap &&
        Math.abs(pz - p.z) < (d + p.d) / 2 + gap
    )
  }
  const occupy = (px, pz, w, d, gap = 0.32) => {
    if (!fits(px, pz, w, d, gap)) return false
    placed.push({ x: px, z: pz, w, d })
    return true
  }
  const scatter = (w, d, gap = 0.32) => {
    if (w > halfW * 2 || d > halfD * 2) return null
    for (let i = 0; i < 36; i += 1) {
      const px = (rng() * 2 - 1) * (halfW - w / 2)
      const pz = (rng() * 2 - 1) * (halfD - d / 2)
      if (occupy(px, pz, w, d, gap)) return [px, pz]
    }
    return null
  }

  // 1. 电梯机房：优先放在西北角，带顶板、小通风帽、机房门和三道百叶
  const mw = Math.min(Math.max(2.2, Math.min(bw * 0.24, 5.2)), halfW * 1.8)
  const md = Math.min(Math.max(2.2, Math.min(bd * 0.24, 4.4)), halfD * 1.8)
  let room = null
  if (mw <= halfW * 2 && md <= halfD * 2) {
    const px = -halfW + mw / 2
    const pz = -halfD + md / 2
    if (occupy(px, pz, mw, md, 0.28)) room = [px, pz]
  }
  if (room) {
    const [px, pz] = room
    const mh = 2.7 + rng() * 1.3

    const roomBody = plainBox(mw, mh, md)
    roomBody.translate(x + px, top + mh / 2, z + pz)
    paint(roomBody, new THREE.Color(0xc8c5b8))
    geos.push(roomBody)

    const roomCap = plainBox(mw + 0.32, 0.2, md + 0.32)
    roomCap.translate(x + px, top + mh + 0.1, z + pz)
    paint(roomCap, new THREE.Color(0xa6a498))
    geos.push(roomCap)

    const hatch = plainBox(Math.min(1.1, mw * 0.42), 0.42, Math.min(0.9, md * 0.36))
    hatch.translate(x + px + mw * 0.1, top + mh + 0.2 + 0.21, z + pz - md * 0.08)
    paint(hatch, new THREE.Color(0x8e9494))
    geos.push(hatch)

    const doorH = Math.min(1.9, mh - 0.6)
    const doorW = Math.min(0.9, mw * 0.42)
    const door = plainBox(doorW, doorH, 0.12)
    door.translate(x + px - mw * 0.16, top + doorH / 2, z + pz + md / 2 + 0.06)
    paint(door, new THREE.Color(0x56616d))
    geos.push(door)
    for (let i = 0; i < 3; i += 1) {
      const lv = plainBox(doorW * 0.78, 0.09, 0.08)
      lv.translate(x + px - mw * 0.16, top + 1.38 + i * 0.27, z + pz + md / 2 + 0.075)
      paint(lv, new THREE.Color(0x82888d))
      geos.push(lv)
    }
  }

  // 2. 通风机组：两到三台散在屋面上，顶部带深色栅格
  const ventCount = full ? 2 + (rng() < 0.35 ? 1 : 0) : 1
  for (let i = 0; i < ventCount; i += 1) {
    const vw = 1.0 + rng() * 0.55
    const vd = 0.85 + rng() * 0.4
    const vh = 0.85 + rng() * 0.65
    const pos = scatter(vw, vd, 0.3)
    if (!pos) break
    const [px, pz] = pos
    const unit = plainBox(vw, vh, vd)
    unit.translate(x + px, top + vh / 2, z + pz)
    paint(unit, new THREE.Color(0x9ea39d))
    geos.push(unit)
    const grille = plainBox(vw * 0.82, 0.07, vd * 0.82)
    grille.translate(x + px, top + vh + 0.035, z + pz)
    paint(grille, new THREE.Color(0x5d666b))
    geos.push(grille)
  }

  // 3. 太阳能板：2×2 一组，整体向南倾斜，带支架；只在一部分楼上出现
  if (full && rng() < 0.58 && halfW > 2.2 && halfD > 1.8) {
    const pw = Math.min(1.75, halfW * 0.78)
    const pd = Math.min(1.0, halfD * 0.52)
    const cols = 2
    const rows = 2
    const blockW = cols * pw + 0.22
    const blockD = rows * pd + 0.36
    const pos = scatter(blockW, blockD, 0.3)
    if (pos) {
      const [px, pz] = pos
      for (let i = 0; i < cols * rows; i += 1) {
        const cx = px - blockW / 2 + pw / 2 + (i % cols) * (pw + 0.22)
        const cz = pz - blockD / 2 + pd / 2 + Math.floor(i / cols) * (pd + 0.36)
        const leg = plainBox(0.08, 0.34, 0.08)
        leg.translate(x + cx, top + 0.17, z + cz)
        paint(leg, new THREE.Color(0x7c8287))
        geos.push(leg)

        const panel = plainBox(pw - 0.12, 0.09, pd - 0.1)
        panel.rotateX(-0.38)
        panel.translate(x + cx, top + 0.44, z + cz)
        paint(panel, new THREE.Color(0x2b455f))
        geos.push(panel)
      }
    }
  }

  // 4. 绿植平台：花池 + 种植土 + 灌木 + 一小条花色，只在一部分楼上出现
  if (full && rng() < 0.55 && halfW > 1.9 && halfD > 1.5) {
    const gw = Math.min(4.2, Math.max(2.0, halfW * 1.25))
    const gd = Math.min(2.4, Math.max(1.25, halfD * 0.9))
    const pos = scatter(gw, gd, 0.3)
    if (pos && gw <= halfW * 2 && gd <= halfD * 2) {
      const [px, pz] = pos
      const bed = plainBox(gw, 0.4, gd)
      bed.translate(x + px, top + 0.2, z + pz)
      paint(bed, new THREE.Color(0x9c988c))
      geos.push(bed)

      const soil = plainBox(gw - 0.3, 0.08, gd - 0.3)
      soil.translate(x + px, top + 0.44, z + pz)
      paint(soil, new THREE.Color(0x40352a))
      geos.push(soil)

      const n = gw > 3 ? 3 : 2
      for (let i = 0; i < n; i += 1) {
        const sw = 0.65 + rng() * 0.45
        const shrub = plainBox(sw, sw * (0.75 + rng() * 0.35), sw)
        const sx = -gw / 2 + 0.72 + (i * (gw - 1.44)) / Math.max(1, n - 1)
        shrub.translate(x + px + sx, top + 0.48 + sw * 0.38, z + pz)
        paint(shrub, pick(rng, LEAF))
        geos.push(shrub)
      }
      if (gw > 2.4 && gd > 1.4) {
        const bloom = plainBox(gw * 0.5, 0.12, 0.22)
        bloom.translate(x + px, top + 0.5, z + pz + gd * 0.27)
        paint(bloom, pick(rng, BLOOM))
        geos.push(bloom)
      }
    }
  }

  // 5. 休息区：只在屋面宽裕的楼上少量放，藤架遮阳 + 桌 + 四把椅子
  if (full && halfW >= 4.0 && halfD >= 4.0 && rng() < 0.38) {
    const rw = 3.4
    const rd = 2.9
    const pos = scatter(rw + 0.3, rd + 0.3, 0.3)
    if (pos) {
      const [px, pz] = pos

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const post = plainBox(0.15, 2.35, 0.15)
          post.translate(x + px + sx * 1.45, top + 1.175, z + pz + sz * 1.15)
          paint(post, new THREE.Color(0x8a6a44))
          geos.push(post)
        }
      }
      // 顶部木格栅，比整块板更像藤架
      for (let i = 0; i < 5; i += 1) {
        const slat = plainBox(rw + 0.25, 0.07, 0.34)
        slat.translate(x + px, top + 2.4, z + pz - 1.15 + (i * 2.3) / 4)
        paint(slat, new THREE.Color(0x8e714c))
        geos.push(slat)
      }
      // 遮阳布
      const shade = plainBox(rw + 0.1, 0.05, rd * 0.6)
      shade.translate(x + px, top + 2.33, z + pz)
      paint(shade, new THREE.Color(0xd8d2c2))
      geos.push(shade)

      // 桌子
      const leg = plainBox(0.16, 0.72, 0.16)
      leg.translate(x + px, top + 0.36, z + pz)
      paint(leg, new THREE.Color(0x7f7b70))
      geos.push(leg)
      const table = plainBox(1.05, 0.08, 1.05)
      table.translate(x + px, top + 0.76, z + pz)
      paint(table, new THREE.Color(0xdad6c9))
      geos.push(table)

      // 四把椅子
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cx = px + ox * 0.85
        const cz = pz + oz * 0.85
        const seat = plainBox(0.42, 0.07, 0.42)
        seat.translate(x + cx, top + 0.44, z + cz)
        paint(seat, new THREE.Color(0x9a7b52))
        geos.push(seat)
        const back = plainBox(ox !== 0 ? 0.06 : 0.42, 0.38, oz !== 0 ? 0.06 : 0.42)
        back.translate(x + cx + ox * 0.18, top + 0.65, z + cz + oz * 0.18)
        paint(back, new THREE.Color(0x9a7b52))
        geos.push(back)
        const chairLeg = plainBox(0.06, 0.4, 0.06)
        chairLeg.translate(x + cx, top + 0.22, z + cz)
        paint(chairLeg, new THREE.Color(0x6e6a61))
        geos.push(chairLeg)
      }
    }
  }
}

// 玻璃幕墙楼：整栋浅蓝幕墙，靠贴图里的竖梃、层间梁和反光渐变出质感
function addGlassTower(geos, x, z, w, d, h, color, baseY, rng, fullRoof = true) {
  // 幕墙本身要亮，和周围的米色楼是同一个明度区间
  const shell = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.55)
  addTower(geos, x, z, w, d, h, shell, baseY, rng, fullRoof)
}

// 楼门：两侧墙垛先挑出来，门板退到墙里边，上加雨篷、下设台阶，靠阴影出立体感
function addEntrance(propGeos, x, z, w, d, dx, dz, h) {
  const faceX = dx !== 0
  // 高楼底下有裙房，门得贴到裙房外皮上
  const half = h > 18 ? 0.58 : 0.5
  const cx = x + (faceX ? dx * w * half : 0)
  const cz = z + (faceX ? 0 : dz * d * half)

  // 门套：两侧墙垛和上头一道过梁，比墙面挑出 0.5
  const jambL = new THREE.BoxGeometry(faceX ? 0.5 : 0.4, 3.6, faceX ? 0.4 : 0.5)
  jambL.translate(faceX ? cx + dx * 0.25 : cx + 1.65, PAD_Y + 1.8, faceX ? cz + 1.65 : cz + dz * 0.25)
  paint(jambL, 0xd2ccbd)
  propGeos.push(jambL)

  const jambR = jambL.clone()
  if (faceX) jambR.translate(0, 0, -3.3)
  else jambR.translate(-3.3, 0, 0)
  propGeos.push(jambR)

  const lintel = new THREE.BoxGeometry(faceX ? 0.5 : 3.7, 0.55, faceX ? 3.7 : 0.5)
  lintel.translate(faceX ? cx + dx * 0.25 : cx, PAD_Y + 3.32, faceX ? cz : cz + dz * 0.25)
  paint(lintel, 0xc4bdae)
  propGeos.push(lintel)

  // 门板退进去 0.3，落在墙面上
  const door = new THREE.BoxGeometry(faceX ? 0.08 : 2.9, 2.9, faceX ? 2.9 : 0.08)
  door.translate(faceX ? cx + dx * 0.1 : cx, PAD_Y + 1.45, faceX ? cz : cz + dz * 0.1)
  paint(door, 0x263743)
  propGeos.push(door)

  // 台阶，比铺装高一级
  const step = new THREE.BoxGeometry(faceX ? 0.8 : 3.8, 0.14, faceX ? 3.8 : 0.8)
  step.translate(faceX ? cx + dx * 0.4 : cx, PAD_Y + 0.07, faceX ? cz : cz + dz * 0.4)
  paint(step, 0xc6c2b6)
  propGeos.push(step)

  if (h > 20) {
    const canopy = new THREE.BoxGeometry(faceX ? 1.6 : 4.6, 0.18, faceX ? 4.6 : 1.6)
    canopy.translate(faceX ? cx + dx * 0.8 : cx, PAD_Y + 3.95, faceX ? cz : cz + dz * 0.8)
    paint(canopy, 0xd6d1c3)
    propGeos.push(canopy)
  }
}

function addLamp(poleGeos, headGeos, x, z, axis, dir) {
  const alongX = axis === 'x'
  const pole = new THREE.BoxGeometry(0.22, 8.5, 0.22)
  pole.translate(x, 4.25 + ROAD_Y, z)
  poleGeos.push(pole)

  const armLen = 1.8
  const arm = new THREE.BoxGeometry(alongX ? 0.14 : armLen, 0.14, alongX ? armLen : 0.14)
  arm.translate(
    alongX ? x : x - dir * armLen / 2,
    8.44 + ROAD_Y,
    alongX ? z - dir * armLen / 2 : z
  )
  poleGeos.push(arm)

  const head = new THREE.BoxGeometry(alongX ? 0.36 : 0.9, 0.18, alongX ? 0.9 : 0.36)
  head.translate(
    alongX ? x : x - dir * armLen,
    8.3 + ROAD_Y,
    alongX ? z - dir * armLen : z
  )
  headGeos.push(head)
}

// 街区内部可建范围：先让开一圈人行道，靠街的再让出铺面进深
function blockInner(b) {
  const hasShops = Math.hypot(b.cx, b.cz) < 235
  const front = WALK_W + (hasShops ? 7 : 0)
  return { hasShops, ix: (b.x1 - b.x0) / 2 - front, iz: (b.z1 - b.z0) / 2 - front }
}

// 内部小路的半宽；0 表示这个街区没有小路。铺面直接顶到巷边，不留空当
function alleyHalf(b) {
  if (b.site) return 0
  const { hasShops, ix, iz } = blockInner(b)
  return hasShops && ix >= 5 && iz >= 5 ? ALLEY_W / 2 : 0
}

// 在 [min,max] 上挖掉中间 [c-half, c+half]，剩下的两段
function splitAround(min, max, c, half) {
  if (!half) return [[min, max]]
  return [[min, c - half], [c + half, max]].filter(([a, b]) => b - a > 0.3)
}

// 沿街铺面：街区四边往里退一条皮，排小店、便利店、餐馆
// 沿街小店的平屋顶：一圈矮女儿墙加压顶，再随机放一件屋顶设备或小绿植池
function addShopRoof(geos, x, z, w, d, top, rng) {
  const t = 0.18
  const h = 0.42
  const wallCol = new THREE.Color(0xb9b3a6)
  const capCol = new THREE.Color(0xd0cbbd)

  for (const sz of [-1, 1]) {
    const wall = plainBox(w, h, t)
    wall.translate(x, top + h / 2, z + sz * (d / 2 - t / 2))
    paint(wall, wallCol)
    geos.push(wall)
    const cap = plainBox(w + 0.1, 0.08, t + 0.13)
    cap.translate(x, top + h + 0.04, z + sz * (d / 2 - t / 2))
    paint(cap, capCol)
    geos.push(cap)
  }
  for (const sx of [-1, 1]) {
    const len = d - t * 2
    const wall = plainBox(t, h, len)
    wall.translate(x + sx * (w / 2 - t / 2), top + h / 2, z)
    paint(wall, wallCol)
    geos.push(wall)
    const cap = plainBox(t + 0.13, 0.08, len)
    cap.translate(x + sx * (w / 2 - t / 2), top + h + 0.04, z)
    paint(cap, capCol)
    geos.push(cap)
  }

  const r = rng()
  if (r < 0.3) {
    // 空调外机/小风机
    const bw = Math.min(Math.max(0.8, w * 0.28), 1.3)
    const bd = Math.min(Math.max(0.6, d * 0.32), 0.95)
    const px = x + (rng() - 0.5) * Math.max(0, w - bw - 0.6)
    const pz = z + (rng() - 0.5) * Math.max(0, d - bd - 0.6)
    const unit = plainBox(bw, 0.65, bd)
    unit.translate(px, top + 0.33, pz)
    paint(unit, new THREE.Color(0x9ea39d))
    geos.push(unit)
    const grille = plainBox(bw * 0.78, 0.06, bd * 0.78)
    grille.translate(px, top + 0.68, pz)
    paint(grille, new THREE.Color(0x5d666b))
    geos.push(grille)
  } else if (r < 0.48) {
    // 小水箱
    const tw = Math.min(Math.max(0.65, w * 0.22), 0.95)
    const tank = plainBox(tw, 1.0, tw)
    tank.translate(
      x + (rng() - 0.5) * Math.max(0, w - tw - 0.6),
      top + 0.5,
      z + (rng() - 0.5) * Math.max(0, d - tw - 0.6)
    )
    paint(tank, new THREE.Color(0xb5bdc0))
    geos.push(tank)
  } else if (r < 0.66) {
    // 小花池/绿植平台
    const gw = Math.min(Math.max(1.2, w * 0.5), 2.4)
    const gd = Math.min(Math.max(0.8, d * 0.45), 1.0)
    const bed = plainBox(gw, 0.32, gd)
    bed.translate(x, top + 0.16, z)
    paint(bed, new THREE.Color(0x9c988c))
    geos.push(bed)
    const green = plainBox(gw - 0.24, 0.46, gd - 0.2)
    green.translate(x, top + 0.55, z)
    paint(green, pick(rng, LEAF))
    geos.push(green)
  }
}

function addStreetFronts(b, geos, propGeos, colliders, rng) {
  const depth = SHOP_DEPTH
  // 人行道上再退 0.6，雨棚能探到人行道上空又不压住路牙
  const mid = SHOP_MID

  const rows = [
    { along: 'x', line: b.z0, face: -1, from: b.x0, to: b.x1 },
    { along: 'x', line: b.z1, face: 1, from: b.x0, to: b.x1 },
    { along: 'z', line: b.x0, face: -1, from: b.z0, to: b.z1 },
    { along: 'z', line: b.x1, face: 1, from: b.z0, to: b.z1 },
  ]

  for (const row of rows) {
    const along = row.along === 'x'
    const gap = alleyHalf(b)
    const gate = along ? b.cx : b.cz
    // 两端各让出转角楼的进深，两排铺面才不会在角上撞在一起；
    // 中间那段是小路口，先切出去，剩下的每一段都排满
    for (const [a, end] of splitAround(
      row.from + mid + depth / 2,
      row.to - mid - depth / 2,
      gate,
      gap
    )) {
      let t = a

      // 一间挨一间排满，最后一间按剩下的长度拉宽，墙贴墙不留缝
      while (end - t > 0.4) {
        let w = Math.min(4.2 + rng() * 4.6, end - t)
        if (end - t - w < 2.4) w = end - t

        const r = rng()
        const market = r < 0.18 // 便利店
        const restaurant = !market && r < 0.42 // 餐馆
        const h = restaurant ? 7.2 + rng() * 1.8 : 4.3 + rng() * 3.2

        const cx = along ? t + w / 2 : row.line - row.face * mid
        const cz = along ? row.line - row.face * mid : t + w / 2

        const body = facadeBox(along ? w : depth, h, along ? depth : w, 3.2, 3.4)
        body.translate(cx, PAD_Y + h / 2, cz)
        paint(body, pick(rng, SHOP_WALL))
        geos.push(body)
        addShopRoof(geos, cx, cz, along ? w : depth, along ? depth : w, PAD_Y + h, rng)

        // 店招贴在朝街那一面
        const ox = along ? 0 : row.face
        const oz = along ? row.face : 0
        const sign = new THREE.BoxGeometry(along ? w * 0.94 : 0.22, restaurant ? 1.15 : 0.85, along ? 0.22 : w * 0.94)
        sign.translate(
          cx + ox * (depth / 2 + 0.12),
          PAD_Y + h - (restaurant ? 1.4 : 1.05),
          cz + oz * (depth / 2 + 0.12)
        )
        paint(sign, pick(rng, SHOP_SIGN))
        propGeos.push(sign)

        // 雨棚
        const awning = new THREE.BoxGeometry(along ? w * 0.9 : 1.15, 0.14, along ? 1.15 : w * 0.9)
        awning.translate(
          cx + ox * (depth / 2 + 0.55),
          PAD_Y + 3.05,
          cz + oz * (depth / 2 + 0.55)
        )
        paint(awning, pick(rng, SHOP_AWNING))
        propGeos.push(awning)

        // 便利店一层整面玻璃
        if (market) {
          const glass = new THREE.BoxGeometry(along ? w * 0.82 : 0.14, 2.3, along ? 0.14 : w * 0.82)
          glass.translate(
            cx + ox * (depth / 2 + 0.08),
            PAD_Y + 1.45,
            cz + oz * (depth / 2 + 0.08)
          )
          paint(glass, 0x3b4d5a)
          propGeos.push(glass)
        }

        b.foot.push({
          x: cx,
          z: cz,
          hw: (along ? w : depth) / 2 + 1.2,
          hd: (along ? depth : w) / 2 + 1.2,
        })
        colliders.push({
          x: cx,
          z: cz,
          hw: (along ? w : depth) / 2,
          hd: (along ? depth : w) / 2,
        })

        t += w
      }
    }
  }

  // 街角补一栋转角楼，正好填满两排铺面之间空出来的角地
  const hx = (b.x1 - b.x0) / 2
  const hz = (b.z1 - b.z0) / 2
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = b.cx + sx * (hx - mid)
      const cz = b.cz + sz * (hz - mid)
      const h = 4.6 + rng() * 3.2

      const body = facadeBox(depth, h, depth, 3.2, 3.4)
      body.translate(cx, PAD_Y + h / 2, cz)
      paint(body, pick(rng, SHOP_WALL))
      geos.push(body)
      addShopRoof(geos, cx, cz, depth, depth, PAD_Y + h, rng)

      // 朝两条街各挂一块店招
      const signZ = new THREE.BoxGeometry(depth * 0.86, 0.86, 0.22)
      signZ.translate(cx, PAD_Y + h - 1.0, cz + sz * (depth / 2 + 0.12))
      paint(signZ, pick(rng, SHOP_SIGN))
      propGeos.push(signZ)

      const signX = new THREE.BoxGeometry(0.22, 0.86, depth * 0.86)
      signX.translate(cx + sx * (depth / 2 + 0.12), PAD_Y + h - 1.0, cz)
      paint(signX, pick(rng, SHOP_SIGN))
      propGeos.push(signX)

      b.foot.push({ x: cx, z: cz, hw: depth / 2 + 1.2, hd: depth / 2 + 1.2 })
      colliders.push({ x: cx, z: cz, hw: depth / 2, hd: depth / 2 })
    }
  }
}

// 十字路口：对角两根信号灯杆，另外两个角放垃圾桶，一部分路口再摆报亭
function addIntersection(propGeos, glowGeos, x, z, rng) {
  const off = ROAD_HALF + 1
  for (const [dx, dz] of [[1, 1], [-1, -1]]) {
    addSignal(propGeos, glowGeos, x + dx * off, z + dz * off, dx)
  }
  addBin(propGeos, x + off + 0.5, z - off - 0.5)
  addBin(propGeos, x - off - 0.5, z + off + 0.5)
  if (rng() < 0.28) addNewsstand(propGeos, x + off + 1.3, z - off - 1.9, rng)
}

// 灯杆立在路口角上，横臂挑到车道上方，灯头朝车流
function addSignal(propGeos, glowGeos, x, z, dx) {
  const dark = 0x3a4045

  const pole = new THREE.BoxGeometry(0.2, 6.3, 0.2)
  pole.translate(x, PAD_Y + 3.15, z)
  paint(pole, dark)
  propGeos.push(pole)

  const armLen = 4.4
  const arm = new THREE.BoxGeometry(armLen, 0.14, 0.14)
  arm.translate(x - (dx * armLen) / 2, PAD_Y + 6.1, z)
  paint(arm, dark)
  propGeos.push(arm)

  const hx = x - dx * armLen
  const head = new THREE.BoxGeometry(0.38, 1, 0.38)
  head.translate(hx, PAD_Y + 5.5, z)
  paint(head, 0x23282d)
  propGeos.push(head)

  // 红黄不亮，绿灯常亮，夜里也看得见
  ;[0xff3b30, 0xffc53d, 0x3fc66a].forEach((c, i) => {
    const lamp = new THREE.BoxGeometry(0.07, 0.22, 0.22)
    lamp.translate(hx - dx * 0.2, PAD_Y + 5.82 - i * 0.32, z)
    if (i === 2) {
      paint(lamp, c)
      glowGeos.push(lamp)
    } else {
      paint(lamp, new THREE.Color(c).multiplyScalar(0.22))
      propGeos.push(lamp)
    }
  })
}

function addBin(propGeos, x, z) {
  const body = new THREE.CylinderGeometry(0.32, 0.26, 0.9, 6)
  body.translate(x, PAD_Y + 0.45, z)
  paint(body, 0x37503f)
  propGeos.push(body)

  const lid = new THREE.CylinderGeometry(0.35, 0.35, 0.12, 6)
  lid.translate(x, PAD_Y + 0.95, z)
  paint(lid, 0x4b5a52)
  propGeos.push(lid)
}

// 报亭：小盒子加出挑的顶，朝街一面留个台面
function addNewsstand(propGeos, x, z, rng) {
  const body = new THREE.BoxGeometry(2.6, 2.3, 1.9)
  body.translate(x, PAD_Y + 1.15, z)
  paint(body, pick(rng, [0x2f6f8f, 0x8a3d3d, 0x3f6b4a]))
  propGeos.push(body)

  const roof = new THREE.BoxGeometry(3.1, 0.16, 2.5)
  roof.translate(x, PAD_Y + 2.4, z)
  paint(roof, 0xd9d3c4)
  propGeos.push(roof)

  const counter = new THREE.BoxGeometry(2.4, 0.12, 0.5)
  counter.translate(x, PAD_Y + 1.1, z + 1.05)
  paint(counter, 0xb8a98f)
  propGeos.push(counter)
}

// 环路外的人行道：每条边两座公交站
function addBusStops(propGeos) {
  const off = RING + ROAD_HALF + 1.7
  for (const [x, z, along, out] of [
    [-30, off, 'x', 1],
    [30, off, 'x', 1],
    [-30, -off, 'x', -1],
    [30, -off, 'x', -1],
    [off, -30, 'z', 1],
    [off, 30, 'z', 1],
    [-off, -30, 'z', -1],
    [-off, 30, 'z', -1],
  ]) {
    addBusStop(propGeos, x, z, along === 'x', out)
  }
}

// 站台：顶棚 + 两根立柱 + 背板 + 长凳 + 站牌
function addBusStop(propGeos, x, z, alongX, out) {
  const L = 4.6
  const D = 1.7

  const roof = new THREE.BoxGeometry(alongX ? L : D, 0.14, alongX ? D : L)
  roof.translate(x, PAD_Y + 2.75, z)
  paint(roof, 0xe4e1d6)
  propGeos.push(roof)

  for (const s of [-1, 1]) {
    const post = new THREE.BoxGeometry(0.12, 2.75, 0.12)
    post.translate(
      alongX ? x + s * (L / 2 - 0.35) : x,
      PAD_Y + 1.375,
      alongX ? z : z + s * (L / 2 - 0.35)
    )
    paint(post, 0x59636b)
    propGeos.push(post)
  }

  // 背板立在不靠车道的那一侧
  const back = new THREE.BoxGeometry(alongX ? L - 0.3 : 0.09, 1.5, alongX ? 0.09 : L - 0.3)
  back.translate(
    alongX ? x : x + out * (D / 2 - 0.12),
    PAD_Y + 1.85,
    alongX ? z + out * (D / 2 - 0.12) : z
  )
  paint(back, 0x9fb6bd)
  propGeos.push(back)

  const bench = new THREE.BoxGeometry(alongX ? L - 1.2 : 0.42, 0.1, alongX ? 0.42 : L - 1.2)
  bench.translate(
    alongX ? x : x + out * (D / 2 - 0.5),
    PAD_Y + 0.55,
    alongX ? z + out * (D / 2 - 0.5) : z
  )
  paint(bench, 0x8b7a5f)
  propGeos.push(bench)

  const pole = new THREE.BoxGeometry(0.1, 2.2, 0.1)
  pole.translate(
    alongX ? x + L / 2 + 0.35 : x,
    PAD_Y + 1.1,
    alongX ? z : z + L / 2 + 0.35
  )
  paint(pole, 0x59636b)
  propGeos.push(pole)

  const plate = new THREE.BoxGeometry(alongX ? 0.08 : 0.9, 0.7, alongX ? 0.9 : 0.08)
  plate.translate(
    alongX ? x + L / 2 + 0.35 : x,
    PAD_Y + 2.35,
    alongX ? z : z + L / 2 + 0.35
  )
  paint(plate, 0x2f6f8f)
  propGeos.push(plate)
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)]
}

function inBox(x, z, box, margin = 0) {
  return x > box.x0 - margin && x < box.x1 + margin && z > box.z0 - margin && z < box.z1 + margin
}

function inWater(x, z, margin = 0) {
  return inBox(x, z, WATER, margin)
}

// 到工地围挡（±SITE）的距离，用来让围挡附近不长树
function siteGap(x, z) {
  const dx = Math.max(0, Math.abs(x) - SITE)
  const dz = Math.max(0, Math.abs(z) - SITE)
  return Math.hypot(dx, dz)
}

// 街区（两条路中心线之间扣掉车行道）
function buildBlocks() {
  const blocks = []
  for (let i = 0; i < ROAD_LINES.length - 1; i += 1) {
    for (let j = 0; j < ROAD_LINES.length - 1; j += 1) {
      const x0 = ROAD_LINES[i] + ROAD_HALF
      const x1 = ROAD_LINES[i + 1] - ROAD_HALF
      const z0 = ROAD_LINES[j] + ROAD_HALF
      const z1 = ROAD_LINES[j + 1] - ROAD_HALF
      const cx = (x0 + x1) / 2
      const cz = (z0 + z1) / 2
      blocks.push({ x0, x1, z0, z1, cx, cz, site: Math.abs(cx) < 1 && Math.abs(cz) < 1 })
    }
  }
  return blocks
}

// 在 [min,max] 上挖掉若干 [c-half, c+half]，返回剩下的区间
function cutSegments(min, max, cuts, half) {
  const out = []
  let start = min
  for (const c of cuts) {
    const a = c - half
    const b = c + half
    if (b <= start) continue
    if (a >= max) break
    if (a > start) out.push([start, a])
    start = b
  }
  if (start < max) out.push([start, max])
  return out
}

// 平铺在地面上的长方形，UV 按米折算，贴图不会被拉伸
function groundPlane(w, d, tile) {
  const g = new THREE.PlaneGeometry(w, d)
  g.rotateX(-Math.PI / 2)
  const uv = g.attributes.uv
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * d) / tile)
  }
  return g
}

// 楼体：UV 按米铺，侧面一套楼层窗格；顶面和底面统一取墙面色块
function facadeBox(w, h, d, tileW, tileH) {
  const g = new THREE.BoxGeometry(w, h, d)
  const uv = g.attributes.uv
  // BoxGeometry 每面 4 个顶点，顺序 +X、-X、+Y、-Y、+Z、-Z
  const size = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]
  for (let f = 0; f < 6; f += 1) {
    const [su, sv] = size[f]
    for (let i = 0; i < 4; i += 1) {
      const k = f * 4 + i
      if (f === 2 || f === 3) {
        // 顶面和底面只看一个墙面色，不铺窗
        uv.setXY(k, 0.02, 0.02)
      } else {
        uv.setXY(k, (uv.getX(k) * su) / tileW, (uv.getY(k) * sv) / tileH)
      }
    }
  }
  return g
}

// 纯色盒子：UV 全压在墙面色上，不会在屋顶设备、壁柱上铺出窗格
function plainBox(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d)
  const uv = g.attributes.uv
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, 0.02, 0.02)
  return g
}

function paint(geo, color) {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color)
  const n = geo.attributes.position.count
  const arr = new Float32Array(n * 3)
  for (let i = 0; i < n; i += 1) {
    arr[i * 3] = c.r
    arr[i * 3 + 1] = c.g
    arr[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return geo
}

function mergeMesh(geos, material, name) {
  if (!geos.length) return null
  const merged = mergeGeometries(geos, false)
  for (const g of geos) g.dispose()
  const mesh = new THREE.Mesh(merged, material)
  mesh.name = name
  mesh.frustumCulled = false
  return mesh
}

// ---------- 程序化贴图 ----------

// 开间里的窗位置，颜色图和高度图共用同一套坐标
function paneLayout(kind, s) {
  return kind === 'office'
    ? [[s * 0.05, s * 0.2, s * 0.9, s * 0.6, 4]]
    : [
        [s * 0.13, s * 0.26, s * 0.3, s * 0.46, 1],
        [s * 0.57, s * 0.26, s * 0.3, s * 0.46, 1],
      ]
}

// 由灰度高度图算法线贴图，窗洞的侧壁就能吃到光，不再是一张贴片
function normalFromHeight(height) {
  const s = height.width
  const src = height.getContext('2d').getImageData(0, 0, s, s).data
  const out = document.createElement('canvas')
  out.width = out.height = s
  const octx = out.getContext('2d')
  const img = octx.createImageData(s, s)

  // 贴图要平铺，取样时绕回边界
  const h = (x, y) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255

  for (let y = 0; y < s; y += 1) {
    for (let x = 0; x < s; x += 1) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * 2.2
      const dy = (h(x, y + 1) - h(x, y - 1)) * 2.2
      const len = Math.hypot(dx, dy, 1)
      const i = (y * s + x) * 4
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255
      img.data[i + 2] = (1 / len) * 255
      img.data[i + 3] = 255
    }
  }
  octx.putImageData(img, 0, 0)

  const tex = new THREE.CanvasTexture(out)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 8
  return tex
}

// 一个开间 × 一层的墙皮：白墙做底，窗的样式分办公和住宅两种，颜色交给顶点色
function facadeTexture(kind) {
  const s = 128

  const wall = document.createElement('canvas')
  wall.width = wall.height = s
  const wc = wall.getContext('2d')

  const glow = document.createElement('canvas')
  glow.width = glow.height = s
  const gc = glow.getContext('2d')
  gc.fillStyle = '#000000'
  gc.fillRect(0, 0, s, s)

  wc.fillStyle = '#ffffff'
  wc.fillRect(0, 0, s, s)
  // 每层底部一条楼板阴影
  wc.fillStyle = 'rgba(0,0,0,0.12)'
  wc.fillRect(0, s * 0.9, s, s * 0.1)

  // 办公是通长带窗，住宅是两樘小窗
  const panes = paneLayout(kind, s)

  for (const [x, y, w, h, bars] of panes) {
    // 窗套
    wc.fillStyle = '#dfe3e2'
    wc.fillRect(x - 2, y - 2, w + 4, h + 4)
    // 玻璃：上浅下深，看着像反天光
    const g = wc.createLinearGradient(x, y, x, y + h)
    g.addColorStop(0, '#8fa6b6')
    g.addColorStop(0.45, '#b8c9d3')
    g.addColorStop(1, '#788b9c')
    wc.fillStyle = g
    wc.fillRect(x, y, w, h)
    // 一道斜向反光
    wc.fillStyle = 'rgba(255,255,255,0.16)'
    wc.beginPath()
    wc.moveTo(x + w * 0.12, y)
    wc.lineTo(x + w * 0.44, y)
    wc.lineTo(x + w * 0.16, y + h)
    wc.lineTo(x, y + h)
    wc.closePath()
    wc.fill()
    // 竖框
    wc.fillStyle = 'rgba(255,255,255,0.55)'
    for (let i = 1; i < bars; i += 1) {
      wc.fillRect(x + (w / bars) * i - 1, y, 2, h)
    }
    // 窗台
    wc.fillStyle = 'rgba(0,0,0,0.18)'
    wc.fillRect(x - 3, y + h + 2, w + 6, 2)

    // 夜里整面窗亮起来
    gc.fillStyle = '#ffe9bd'
    gc.fillRect(x, y, w, h)
  }

  // 高度图：墙最高，窗洞凹进去，洞口外留一圈斜坡做窗套
  const height = document.createElement('canvas')
  height.width = height.height = s
  const hc = height.getContext('2d')
  hc.fillStyle = '#ffffff'
  hc.fillRect(0, 0, s, s)
  for (const [x, y, w, h] of panes) {
    hc.fillStyle = '#a8a8a8'
    hc.fillRect(x - 3, y - 3, w + 6, h + 6)
    hc.fillStyle = '#2a2a2a'
    hc.fillRect(x, y, w, h)
  }

  return packTextures(wall, glow, normalFromHeight(height))
}

// 玻璃幕墙：整面玻璃，竖梃分格，层间一条横梁
function glassTexture() {
  const s = 128
  const wall = document.createElement('canvas')
  wall.width = wall.height = s
  const wc = wall.getContext('2d')

  const g = wc.createLinearGradient(0, 0, 0, s)
  g.addColorStop(0, '#e4eef5')
  g.addColorStop(0.5, '#c3d6e3')
  g.addColorStop(1, '#a6bccd')
  wc.fillStyle = g
  wc.fillRect(0, 0, s, s)

  wc.fillStyle = 'rgba(255,255,255,0.5)'
  for (let i = 1; i < 4; i += 1) wc.fillRect((s / 4) * i - 1, 0, 2, s)
  wc.fillStyle = 'rgba(255,255,255,0.45)'
  wc.fillRect(0, s * 0.88, s, 3)
  wc.fillStyle = 'rgba(40,60,80,0.16)'
  wc.fillRect(0, s * 0.94, s, s * 0.06)

  const glow = document.createElement('canvas')
  glow.width = glow.height = s
  const gc = glow.getContext('2d')
  gc.fillStyle = '#000000'
  gc.fillRect(0, 0, s, s)
  gc.fillStyle = '#cfdfff'
  gc.fillRect(0, s * 0.1, s, s * 0.72)

  // 高度图：竖梃和横梁是凸出来的筋
  const height = document.createElement('canvas')
  height.width = height.height = s
  const hc = height.getContext('2d')
  hc.fillStyle = '#f4f4f4'
  hc.fillRect(0, 0, s, s)
  hc.fillStyle = '#6e6e6e'
  for (let i = 1; i < 4; i += 1) hc.fillRect((s / 4) * i - 1, 0, 3, s)
  hc.fillRect(0, s * 0.88, s, 4)

  return packTextures(wall, glow, normalFromHeight(height))
}

function packTextures(wall, glow, normal) {
  const map = new THREE.CanvasTexture(wall)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.anisotropy = 8

  const emissive = new THREE.CanvasTexture(glow)
  emissive.wrapS = emissive.wrapT = THREE.RepeatWrapping
  emissive.anisotropy = 8

  return { map, glow: emissive, normal }
}

function buildingMaterial(kind) {
  const { map, glow, normal } = facadeTexture(kind)
  return new THREE.MeshStandardMaterial({
    map,
    normalMap: normal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    emissiveMap: glow,
    emissive: new THREE.Color(0xffd9a0),
    emissiveIntensity: 0,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.04,
  })
}

function glassMaterial() {
  const { map, glow, normal } = glassTexture()
  return new THREE.MeshStandardMaterial({
    map,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    emissiveMap: glow,
    emissive: new THREE.Color(0x9cc6ff),
    emissiveIntensity: 0,
    vertexColors: true,
    // 不透明：远处看玻璃幕墙主要靠窗格和反光渐变，透明叠层反而会压暗、发黑
    roughness: 0.3,
    metalness: 0.04,
  })
}

// 地面圆盘的边沿渐隐，让地面和背景色接上
function radialFade() {
  const s = 256
  const c = document.createElement('canvas')
  c.width = c.height = s
  const ctx = c.getContext('2d')
  const grad = ctx.createRadialGradient(s / 2, s / 2, s * 0.4, s / 2, s / 2, s * 0.5)
  grad.addColorStop(0, '#ffffff')
  grad.addColorStop(0.78, '#ffffff')
  grad.addColorStop(1, '#000000')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, s, s)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

// 从汽车 glb 里拆出车身和玻璃两套几何：车头朝 +X、车底贴地、车长 4.6m
function carGeometries(root) {
  root.updateMatrixWorld(true)

  const bodyParts = []
  const glassParts = []
  let bodyMap = null

  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    const g = o.geometry.clone()
    g.applyMatrix4(o.matrixWorld)

    if (/glass/i.test(o.name) || /glass/i.test(o.material?.name || '')) {
      glassParts.push(g)
    } else {
      bodyParts.push(g)
      if (!bodyMap) bodyMap = o.material?.map || null
    }
  })

  const body = bodyParts.length === 1 ? bodyParts[0] : mergeGeometries(bodyParts, false)
  const glass = glassParts.length === 1 ? glassParts[0] : mergeGeometries(glassParts, false)
  for (const g of [...bodyParts, ...glassParts]) if (g !== body && g !== glass) g.dispose()

  // 模型长轴在 Z、车头朝 +Z，先转成车头朝 +X
  body.rotateY(Math.PI / 2)
  if (glass) glass.rotateY(Math.PI / 2)
  body.computeBoundingBox()

  const b = body.boundingBox
  const s = 4.6 / Math.max(0.001, b.max.x - b.min.x)
  const dx = -((b.min.x + b.max.x) / 2) * s
  const dy = -b.min.y * s
  const dz = -((b.min.z + b.max.z) / 2) * s

  for (const g of [body, glass]) {
    if (!g) continue
    g.scale(s, s, s)
    g.translate(dx, dy, dz)
  }

  return { body, glass, bodyMap }
}

// 给一批车平均分配四种车型（兰博基尼 1/4，三个新车型各 1/4），再随机打乱
// 颜色走以黑白灰为主的调色板
function assignCarLook(items, rng) {
  const slots = items.map((_, i) => CAR_MODELS[i % CAR_MODELS.length])
  for (let i = slots.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    ;[slots[i], slots[j]] = [slots[j], slots[i]]
  }
  items.forEach((item, i) => {
    item.model = slots[i]
    // 约八成黑白灰，剩下的从点缀色里挑
    item.color = rng() < 0.78 ? pick(rng, CAR_NEUTRAL_COLORS) : pick(rng, CAR_ACCENT_COLORS)
  })
}

// 新车型（Quaternius 系列）没有贴图：把漆面、玻璃和固定色零件拆成三套几何
// 漆面保持白底，交给实例色染车漆；其余零件把材质色烘进顶点色，不会被车漆带偏
function newCarGeometries(root) {
  root.updateMatrixWorld(true)

  const paintParts = []
  const glassParts = []
  const trimParts = []

  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    const mat = o.material
    const name = mat?.name || ''

    let g = o.geometry.clone()
    g.applyMatrix4(o.matrixWorld)
    // 统一转成非索引几何，只保留位置和法线，三类零件才能分别合并
    if (g.index) {
      const flat = g.toNonIndexed()
      g.dispose()
      g = flat
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal') g.deleteAttribute(key)
    }

    if (/window|glass/i.test(name)) {
      glassParts.push(g)
    } else if (name === 'White' || name === 'Main') {
      paintParts.push(g)
    } else {
      paint(g, mat?.color ?? new THREE.Color(0x8a8a8a))
      trimParts.push(g)
    }
  })

  const merge = (parts) => {
    if (!parts.length) return null
    const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false)
    for (const g of parts) if (g !== merged) g.dispose()
    return merged
  }

  let body = merge(paintParts)
  let trim = merge(trimParts)
  const glass = merge(glassParts)
  if (!body) {
    body = trim
    trim = null
  }
  if (!body) return null

  const parts = [body, trim, glass].filter(Boolean)
  // 模型长轴在 Z、车头朝 +Z，转成车头朝 +X
  for (const g of parts) g.rotateY(Math.PI / 2)

  const box = new THREE.Box3()
  for (const g of parts) {
    g.computeBoundingBox()
    box.union(g.boundingBox)
  }
  const s = 4.6 / Math.max(0.001, box.max.x - box.min.x)
  const dx = -((box.min.x + box.max.x) / 2) * s
  const dy = -box.min.y * s
  const dz = -((box.min.z + box.max.z) / 2) * s
  for (const g of parts) {
    g.scale(s, s, s)
    g.translate(dx, dy, dz)
  }

  return { body, trim, glass, bodyMap: null }
}

// 车身贴图原本是黄漆 + 烤死的高光，抽成中性灰之后才吃得下实例色
function neutralPaint(tex) {
  if (!tex?.image) return null

  const img = tex.image
  const w = img.width
  const h = img.height
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0)

  const data = ctx.getImageData(0, 0, w, h)
  const px = data.data

  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]
    const g = px[i + 1]
    const b = px[i + 2]
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    // 只处理高饱和的漆面，黑格栅、灯罩、轮胎保持原样
    if (mx > 40 && (mx - mn) / mx > 0.22) {
      const v = Math.min(255, (0.299 * r + 0.587 * g + 0.114 * b) / 0.72)
      px[i] = v
      px[i + 1] = v
      px[i + 2] = v
    }
  }
  ctx.putImageData(data, 0, 0)

  const out = new THREE.CanvasTexture(c)
  out.colorSpace = THREE.SRGBColorSpace
  out.wrapS = tex.wrapS
  out.wrapT = tex.wrapT
  out.flipY = tex.flipY
  out.anisotropy = 8
  return out
}