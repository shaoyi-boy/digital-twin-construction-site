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
      // 靠工地近的街区做精细版，远一点的街区保留通用造型，维持都市天际线即可
      const near = Math.hypot(b.cx, b.cz) <= 186
      if (hasShops) addStreetFronts(b, homeGeos, propGeos, this.colliders, rng, near, glowGeos)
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

          const towardX = Math.abs(b.cx - px) > Math.abs(b.cz - pz)
          const toward = towardX
            ? { x: Math.sign(b.cx - px), z: 0 }
            : { x: 0, z: Math.sign(b.cz - pz) }

          // 工地西北侧临街街区、靠近工地的地标样楼，做成带裙房、退台、竖向装饰翼和塔冠的都市写字楼
          const isLandmark =
            Math.abs(b.cx + 92.15) < 1.2 &&
            Math.abs(b.cz + 92.15) < 1.2 &&
            qx === 1 &&
            qz === 1

          if (isLandmark) {
            addLandmarkTower(glassGeos, propGeos, glowGeos, px, pz, w, d, PAD_Y)
          } else if (near) {
            // 近处街区：高楼沿用样本楼的细化造型（随机换色/改细节，高度保持原值），其它楼按玻璃/办公/住宅细分
            if (glass && h >= 38) {
              addMetroTower(glassGeos, propGeos, glowGeos, px, pz, w, d, PAD_Y, makeMetroConfig(rng, h, true))
            } else {
              addNearBuilding(
                officeGeos, homeGeos, glassGeos, propGeos, glowGeos,
                px, pz, w, d, h, color, glass, office, PAD_Y, rng, toward
              )
            }
          } else if (glass && h >= 58 && rng() < 0.6) {
            // 远处高楼也混入一部分地标造型（简化裙房细节），其余保持原样
            addMetroTower(glassGeos, propGeos, glowGeos, px, pz, w, d, PAD_Y, makeMetroConfig(rng, h, false))
          } else {
            if (glass) {
              addGlassTower(glassGeos, px, pz, w, d, h, color, PAD_Y, rng)
            } else {
              addTower(office ? officeGeos : homeGeos, px, pz, w, d, h, color, PAD_Y, rng)
            }

            // 楼门朝街区中心开，也就是朝着内部小路
            addEntrance(
              propGeos,
              px,
              pz,
              w,
              d,
              toward.x,
              toward.z,
              h
            )
          }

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
      if (rng() < 0.5) {
        addMetroTower(glassGeos, propGeos, glowGeos, px, pz, w, d, GROUND_Y, makeMetroConfig(rng, h, false))
      } else {
        addGlassTower(glassGeos, px, pz, w, d, h, pick(rng, GLASS), GROUND_Y, rng, false)
      }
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

    // 工地环路内外的人行道上摆一圈小摊：早餐车、烤红薯、水果摊、小百货、花摊、贴膜摊
    addStreetStalls(this.colliders, propGeos, glowGeos, rng)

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

    const cap = plainBox(PARAPET_T + 0.18, 0.12, len - 0.2)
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

// 地标风格高层：裙房柱廊 + 退台塔身 + 竖向装饰翼 + 设备层 + 通透塔冠 + 桅杆
// 配色、层数、装饰翼、塔冠、桅杆都做成参数，多栋高楼复用同一套造型但各有不同
const METRO_PALETTES = [
  // 铜金（样本楼）
  { glass: 0x86a7c3, glassTop: 0x587d99, glassPodium: 0x7496b3, metal: 0xc4aa7c, metalLight: 0xdfcda8, metalDark: 0x7c6a52, steelDark: 0x445460, silver: 0xd4dade, balustrade: 0xa8c4d2, hedge: 0x4f7a3c, planter: 0x7e7a70, deck: 0x777a76 },
  // 银灰钢构
  { glass: 0x9ab3c6, glassTop: 0x6b889e, glassPodium: 0x86a1b4, metal: 0xb9c2c8, metalLight: 0xe0e6ea, metalDark: 0x77838a, steelDark: 0x3f4c56, silver: 0xe8edf0, balustrade: 0xb6cedb, hedge: 0x527c40, planter: 0x7b7f82, deck: 0x7a7f82 },
  // 紫铜
  { glass: 0x92afc1, glassTop: 0x607e92, glassPodium: 0x7d9aad, metal: 0xb87f5e, metalLight: 0xdcb28e, metalDark: 0x7a4f3b, steelDark: 0x4b3f38, silver: 0xd9d2c8, balustrade: 0xaec6d2, hedge: 0x567f3c, planter: 0x7d766c, deck: 0x77756f },
  // 炭黑
  { glass: 0x8ba6ba, glassTop: 0x56738a, glassPodium: 0x7791a6, metal: 0x55636d, metalLight: 0x9aa9b2, metalDark: 0x333f47, steelDark: 0x2b353d, silver: 0xc6cfd5, balustrade: 0xa9c2d1, hedge: 0x4b7438, planter: 0x6e7377, deck: 0x6d7276 },
  // 香槟米金
  { glass: 0x93b2c8, glassTop: 0x638197, glassPodium: 0x7f9cb0, metal: 0xd2bd92, metalLight: 0xefe1bf, metalDark: 0x8e7b5a, steelDark: 0x4a4d4d, silver: 0xe4e2da, balustrade: 0xb0c9d6, hedge: 0x547c3e, planter: 0x807a6f, deck: 0x7a7872 },
]

const METRO_FIN_BANDS = [
  [0.34, 0.68],
  [0.5],
  [0.3, 0.62],
  [0.26, 0.52, 0.78],
]
const METRO_FIN_BANDS2 = [[0.52], [0.5], [0.38, 0.72]]

function makeMetroConfig(rng, h, full = true) {
  // 总高保持原楼的高度：塔冠、桅杆都算在 h 之内，楼身按剩余高度排层数
  const T = Math.max(38, Math.min(196, h))
  const floorH = 3.4
  const mechH = 2.2
  const topBandH = 3.4
  const crownH = Math.max(3.4, Math.min(9.5, T * 0.08))
  const crownStyle = pick(rng, ['frame', 'ribbed', 'solid'])
  const spireRoll = rng()
  let spireH = 0
  let spireExt = 0
  if (spireRoll >= 0.28) {
    spireH = spireRoll < 0.72
      ? Math.max(4, Math.min(18, T * 0.14))
      : Math.max(6, Math.min(22, T * 0.2))
    const extOf = (s) => {
      const needle = Math.max(3, s * 0.38)
      return crownStyle === 'solid' ? 0.42 + s + needle : 1.2 - crownH + s + needle
    }
    // 桅杆伸出部分不超过总高的四分之一，短楼自动收短，避免比原来高出一截
    const maxExt = T * 0.25
    spireExt = extOf(spireH)
    while (spireExt > maxExt && spireH > 3) {
      spireH *= 0.86
      spireExt = extOf(spireH)
    }
  }
  const bodyTarget = Math.max(24, T - spireExt)
  const podiumFloors = Math.max(2, Math.min(4, Math.round(bodyTarget / 20)))
  const podiumH = podiumFloors * floorH
  const remain = bodyTarget - podiumH - mechH - 0.3 - topBandH - 0.32 - crownH
  const totalFl = Math.max(4, Math.round(remain / floorH))
  const upperFl = Math.max(2, Math.round(totalFl * 0.38))
  const lowerFl = Math.max(2, totalFl - upperFl)
  return {
    podiumH,
    lowerH: lowerFl * floorH,
    upperH: upperFl * floorH,
    crownH,
    topBandH,
    mechH,
    spireH,
    pal: pick(rng, METRO_PALETTES),
    jitter: 0.93 + rng() * 0.13,
    fins: 3 + Math.floor(rng() * 3),
    fins2: 2 + Math.floor(rng() * 2),
    bands: pick(rng, METRO_FIN_BANDS),
    bands2: pick(rng, METRO_FIN_BANDS2),
    mechBands: 2 + Math.floor(rng() * 3),
    crownStyle,
    beacon: rng() < 0.55,
    full,
  }
}

function addMetroTower(glassGeos, propGeos, glowGeos, x, z, w, d, baseY, cfg) {
  const pal = cfg.pal
  const jit = cfg.jitter ?? 1
  const tint = (hex) => new THREE.Color(hex).multiplyScalar(jit)
  const glassAdd = (bw, bh, bd, cx, cy, cz, color) => {
    const g = facadeBox(bw, bh, bd, 3.2, 3.4)
    g.translate(cx, cy, cz)
    paint(g, color)
    glassGeos.push(g)
  }
  const trimAdd = (bw, bh, bd, cx, cy, cz, color) => {
    const g = plainBox(bw, bh, bd)
    g.translate(cx, cy, cz)
    paint(g, color)
    propGeos.push(g)
  }
  const glowAdd = (bw, bh, bd, cx, cy, cz, color) => {
    const g = new THREE.BoxGeometry(bw, bh, bd)
    g.translate(cx, cy, cz)
    paint(g, color)
    glowGeos.push(g)
  }
  const C = {
    glass: tint(pal.glass),
    glassTop: tint(pal.glassTop),
    glassPodium: tint(pal.glassPodium),
    metal: pal.metal,
    metalLight: pal.metalLight,
    metalDark: pal.metalDark,
    steelDark: pal.steelDark,
    silver: pal.silver,
    balustrade: pal.balustrade,
    hedge: pal.hedge,
    planter: pal.planter,
    deck: pal.deck,
  }

  const P = cfg.podiumH
  const full = cfg.full !== false
  const pw = w * 1.16
  const pd = d * 1.16
  const u = P / 16
  const stoneH = Math.max(0.4, 0.9 * u)

  // ---- 裙房：基座石带 + 玻璃 + 金属挑檐 ----
  trimAdd(pw + 0.36, stoneH, pd + 0.36, x, baseY + stoneH / 2, z, 0x7b756b)
  glassAdd(pw, P - stoneH, pd, x, baseY + stoneH + (P - stoneH) / 2, z, C.glassPodium)
  trimAdd(pw + 0.3, 0.28, pd + 0.3, x, baseY + Math.min(4.6, P * 0.4), z, C.metalDark)
  trimAdd(pw + 0.5, 0.45, pd + 0.5, x, baseY + P - 0.25, z, C.metal)
  trimAdd(pw + 0.8, 0.2, pd + 0.8, x, baseY + P + 0.06, z, C.metalLight)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trimAdd(0.85, P, 0.85, x + sx * (pw / 2 - 0.08), baseY + P / 2, z + sz * (pd / 2 - 0.08), C.metalLight)
    }
  }
  // 南、东两个主立面：柱廊 + 雨篷
  const colH = 8 * u
  const canopyY = baseY + colH + 0.25
  const colW = Math.max(0.32, 0.48 * Math.min(1, u + 0.25))
  for (const sx of [-1, 1]) {
    trimAdd(colW, colH, colW, x + sx * (pw * 0.31), baseY + colH / 2, z + pd / 2 + 0.62, C.metalLight)
  }
  trimAdd(pw * 0.72, 0.36, 2.5, x, canopyY, z + pd / 2 + 1.15, C.metal)
  trimAdd(pw * 0.66, 0.12, 2.1, x, canopyY - 0.21, z + pd / 2 + 1.05, 0xffe0ad)
  for (const sz of [-1, 1]) {
    trimAdd(colW, colH, colW, x + pw / 2 + 0.62, baseY + colH / 2, z + sz * (pd * 0.31), C.metalLight)
  }
  trimAdd(2.5, 0.36, pd * 0.72, x + pw / 2 + 1.15, canopyY, z, C.metal)
  // 东立面入口门套
  const doorH = 6.4 * u
  const doorTop = baseY + 0.9 * u + doorH
  for (const sz of [-1, 1]) {
    trimAdd(0.3, doorH, 0.5, x + pw / 2 + 0.14, baseY + 0.9 * u + doorH / 2, z + sz * 1.85, C.metal)
  }
  trimAdd(0.32, 0.5, 4.2, x + pw / 2 + 0.14, doorTop + 0.15, z, C.metal)

  // 裙房屋面露台：铺装抬高到挑檐之上，栏板/花池落在铺装上
  const podiumTop = baseY + P
  if (full) {
    trimAdd(pw - 0.2, 0.12, pd - 0.2, x, podiumTop + 0.18, z, C.deck)
    const railY = podiumTop + 0.68
    trimAdd(pw - 0.1, 0.86, 0.12, x, railY, z + pd / 2 - 0.18, C.balustrade)
    trimAdd(0.12, 0.86, pd - 0.1, x + pw / 2 - 0.18, railY, z, C.balustrade)
    trimAdd(pw - 0.1, 0.86, 0.12, x, railY, z - pd / 2 + 0.18, C.balustrade)
    trimAdd(0.12, 0.86, pd - 0.1, x - pw / 2 + 0.18, railY, z, C.balustrade)
    for (const px of [-pw * 0.33, 0, pw * 0.33]) {
      trimAdd(2.2, 0.36, 0.72, x + px, podiumTop + 0.42, z + pd / 2 - 0.72, C.planter)
      trimAdd(2.0, 0.36, 0.56, x + px, podiumTop + 0.78, z + pd / 2 - 0.72, C.hedge)
    }
    trimAdd(0.72, 0.36, 2.2, x + pw / 2 - 0.72, podiumTop + 0.42, z - pd * 0.3, C.planter)
    trimAdd(0.56, 0.36, 2.0, x + pw / 2 - 0.72, podiumTop + 0.78, z - pd * 0.3, C.hedge)
  }

  // ---- 塔身下段：玻璃幕墙 + 竖向装饰翼 ----
  const tw = w * 0.9
  const td = d * 0.9
  const shaftY0 = podiumTop + 0.1
  const lowerH = cfg.lowerH
  const yLowerMid = shaftY0 + lowerH / 2
  glassAdd(tw, lowerH, td, x, yLowerMid, z, C.glass)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trimAdd(0.7, lowerH, 0.7, x + sx * (tw / 2 - 0.05), yLowerMid, z + sz * (td / 2 - 0.05), C.metalLight)
    }
  }
  const finCount = Math.max(2, Math.min(6, cfg.fins))
  for (let i = 1; i <= finCount; i += 1) {
    const frac = -0.5 + i / (finCount + 1)
    const fx = x + frac * tw
    const col = i % 2 ? C.metal : C.metalDark
    trimAdd(0.18, lowerH, 0.28, fx, yLowerMid, z + td / 2 + 0.1, col)
    trimAdd(0.18, lowerH, 0.28, fx, yLowerMid, z - td / 2 - 0.1, col)
    const fz = z + frac * td
    trimAdd(0.28, lowerH, 0.18, x + tw / 2 + 0.1, yLowerMid, fz, col)
    trimAdd(0.28, lowerH, 0.18, x - tw / 2 - 0.1, yLowerMid, fz, col)
  }
  for (const frac of cfg.bands) {
    trimAdd(tw + 0.26, 0.24, td + 0.26, x, shaftY0 + lowerH * frac, z, C.metal)
  }

  // ---- 设备层 / 避难层 + 上部退台 ----
  const mechY0 = shaftY0 + lowerH
  const mechH = cfg.mechH || 2.2
  trimAdd(tw + 0.74, 0.32, td + 0.74, x, mechY0 + 0.16, z, C.metalLight)
  glassAdd(tw + 0.56, mechH, td + 0.56, x, mechY0 + mechH / 2, z, C.glassTop)
  const mechLayers = cfg.mechBands === 2 ? [-0.6, 0.6] : cfg.mechBands === 4 ? [-0.75, -0.25, 0.25, 0.75] : [-0.6, 0, 0.6]
  for (const dy of mechLayers) {
    trimAdd(tw + 0.72, 0.14, td + 0.72, x, mechY0 + mechH / 2 + dy, z, C.metalDark)
  }
  trimAdd(tw + 0.9, 0.3, td + 0.9, x, mechY0 + mechH + 0.15, z, C.metalLight)

  const tw2 = tw * 0.82
  const td2 = td * 0.82
  const skyY0 = mechY0 + mechH + 0.3
  const ringW = tw + 0.9
  const ringD = td + 0.9
  // 退台露台：铺装高出下层挑檐，避免两层顶面共面
  trimAdd(ringW - 0.2, 0.12, ringD - 0.2, x, skyY0 + 0.02, z, C.deck)
  if (full) {
    const rail2Y = skyY0 + 0.5
    trimAdd(ringW - 0.1, 0.86, 0.12, x, rail2Y, z + ringD / 2 - 0.18, C.balustrade)
    trimAdd(ringW - 0.1, 0.86, 0.12, x, rail2Y, z - ringD / 2 + 0.18, C.balustrade)
    trimAdd(0.12, 0.86, ringD - 0.1, x + ringW / 2 - 0.18, rail2Y, z, C.balustrade)
    trimAdd(0.12, 0.86, ringD - 0.1, x - ringW / 2 + 0.18, rail2Y, z, C.balustrade)
    for (const sx of [-1, 1]) {
      trimAdd(1.9, 0.36, 0.6, x + sx * tw2 * 0.5, skyY0 + 0.26, z + ringD / 2 - 0.62, C.planter)
      trimAdd(1.7, 0.36, 0.48, x + sx * tw2 * 0.5, skyY0 + 0.62, z + ringD / 2 - 0.62, C.hedge)
    }
    trimAdd(1.3, 0.8, 1.0, x - tw2 * 0.34, skyY0 + 0.48, z - ringD / 2 + 0.62, 0x9aa3a8)
    trimAdd(1.1, 0.2, 0.8, x - tw2 * 0.34, skyY0 + 0.98, z - ringD / 2 + 0.62, 0x5c676d)
  }

  // ---- 塔身上段：再收一圈 ----
  const upperH = cfg.upperH
  const yUpperMid = skyY0 + upperH / 2
  glassAdd(tw2, upperH, td2, x, yUpperMid, z, C.glass)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trimAdd(0.56, upperH, 0.56, x + sx * (tw2 / 2 - 0.04), yUpperMid, z + sz * (td2 / 2 - 0.04), C.metalLight)
    }
  }
  const fin2 = Math.max(2, Math.min(5, cfg.fins2))
  for (let i = 1; i <= fin2; i += 1) {
    const frac = -0.5 + i / (fin2 + 1)
    const fx = x + frac * tw2
    trimAdd(0.16, upperH, 0.24, fx, yUpperMid, z + td2 / 2 + 0.09, C.metal)
    trimAdd(0.16, upperH, 0.24, fx, yUpperMid, z - td2 / 2 - 0.09, C.metal)
    const fz = z + frac * td2
    trimAdd(0.24, upperH, 0.16, x + tw2 / 2 + 0.09, yUpperMid, fz, C.metal)
    trimAdd(0.24, upperH, 0.16, x - tw2 / 2 - 0.09, yUpperMid, fz, C.metal)
  }
  for (const frac of cfg.bands2) {
    trimAdd(tw2 + 0.2, 0.2, td2 + 0.2, x, skyY0 + upperH * frac, z, C.metal)
  }

  // ---- 顶部观景 / 设备层 ----
  const topBandH = cfg.topBandH || 3.4
  const bandY0 = skyY0 + upperH
  trimAdd(tw2 + 0.82, 0.34, td2 + 0.82, x, bandY0 + 0.17, z, C.metalLight)
  glassAdd(tw2 + 0.32, topBandH, td2 + 0.32, x, bandY0 + topBandH / 2, z, C.glassTop)
  for (const dy of [-topBandH * 0.235, 0, topBandH * 0.235]) {
    trimAdd(tw2 + 0.42, 0.12, td2 + 0.42, x, bandY0 + topBandH / 2 + dy, z, C.metalDark)
  }
  trimAdd(tw2 + 0.95, 0.32, td2 + 0.95, x, bandY0 + topBandH + 0.16, z, C.metal)

  // ---- 塔冠：内退机房 + 通透金属冠片 + 环梁 ----
  const crownY0 = bandY0 + topBandH + 0.32
  const cw = tw2 * 0.86
  const cd = td2 * 0.86
  const crownH = cfg.crownH
  const crownTop = crownY0 + crownH
  const crownStyle = cfg.crownStyle || 'frame'
  const coreH = crownH * (crownStyle === 'solid' ? 0.72 : 0.6)
  trimAdd(tw2 * 0.62, coreH, td2 * 0.62, x, crownY0 + coreH / 2, z, C.steelDark)
  trimAdd(tw2 * 0.68, 0.5, td2 * 0.68, x, crownY0 + coreH + 0.25, z, C.metalDark)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      trimAdd(0.46, crownH, 0.46, x + sx * (cw / 2), crownY0 + crownH / 2, z + sz * (cd / 2), C.metalLight)
    }
  }
  for (const s of [-1, 1]) {
    trimAdd(0.34, crownH, 0.34, x, crownY0 + crownH / 2, z + s * (cd / 2), C.metal)
    trimAdd(0.34, crownH, 0.34, x + s * (cw / 2), crownY0 + crownH / 2, z, C.metal)
  }
  // 顶环梁：横梁收在纵梁之间，四角不叠面
  trimAdd(cw + 0.5, 0.42, 0.44, x, crownTop, z + cd / 2, C.silver)
  trimAdd(cw + 0.5, 0.42, 0.44, x, crownTop, z - cd / 2, C.silver)
  trimAdd(0.44, 0.42, cd - 0.44, x + cw / 2, crownTop, z, C.silver)
  trimAdd(0.44, 0.42, cd - 0.44, x - cw / 2, crownTop, z, C.silver)
  const midRingY = crownY0 + crownH * 0.55
  trimAdd(cw + 0.2, 0.22, 0.3, x, midRingY, z + cd / 2, C.metal)
  trimAdd(cw + 0.2, 0.22, 0.3, x, midRingY, z - cd / 2, C.metal)
  trimAdd(0.3, 0.22, cd - 0.3, x + cw / 2, midRingY, z, C.metal)
  trimAdd(0.3, 0.22, cd - 0.3, x - cw / 2, midRingY, z, C.metal)
  if (crownStyle === 'ribbed') {
    const lowRingY = crownY0 + crownH * 0.28
    trimAdd(cw + 0.1, 0.18, 0.26, x, lowRingY, z + cd / 2, C.metalDark)
    trimAdd(cw + 0.1, 0.18, 0.26, x, lowRingY, z - cd / 2, C.metalDark)
    trimAdd(0.26, 0.18, cd - 0.26, x + cw / 2, lowRingY, z, C.metalDark)
    trimAdd(0.26, 0.18, cd - 0.26, x - cw / 2, lowRingY, z, C.metalDark)
  }
  if (crownStyle === 'solid') {
    // 实心压顶 + 一圈横向百叶
    trimAdd(cw + 0.5, 0.24, cd + 0.5, x, crownTop + 0.3, z, C.metalDark)
    for (const dy of [0.3, 0.52]) {
      trimAdd(cw - 0.24, 0.1, cd - 0.24, x, crownY0 + crownH * dy, z, C.metal)
    }
  }

  // ---- 天线桅杆 / 航空障碍灯 ----
  const spireH = cfg.spireH || 0
  if (spireH > 0) {
    const spireBase = crownStyle === 'solid' ? crownTop + 0.42 : crownY0 + 1.2
    trimAdd(0.52, spireH, 0.52, x, spireBase + spireH / 2, z, C.silver)
    const needleH = Math.max(3, spireH * 0.38)
    trimAdd(0.22, needleH, 0.22, x, spireBase + spireH + needleH / 2, z, C.silver)
    const arm = 0.9 + spireH * 0.03
    for (const frac of [0.35, 0.66]) {
      trimAdd(arm * 2, 0.16, 0.16, x, spireBase + spireH * frac, z, C.silver)
      trimAdd(0.16, 0.16, arm * 2, x, spireBase + spireH * frac, z, C.silver)
    }
    trimAdd(0.9, 0.14, 0.9, x, spireBase + spireH * 0.5, z, C.metal)
    if (cfg.beacon) glowAdd(0.22, 0.22, 0.22, x, spireBase + spireH + needleH + 0.15, z, 0xff5a3c)
  } else if (cfg.beacon) {
    glowAdd(0.22, 0.22, 0.22, x, crownTop + 0.42, z, 0xff5a3c)
  }

  // 裙房屋面设备
  if (full) {
    const eqY = podiumTop + 0.24
    trimAdd(1.4, 0.85, 1.1, x + pw * 0.36, eqY + 0.425, z - pd * 0.34, 0x9aa3a8)
    trimAdd(1.2, 0.2, 0.9, x + pw * 0.36, eqY + 0.95, z - pd * 0.34, 0x5c676d)
  }
}

// 样本高楼：西北侧地标，用铜金配色的满配方案
function addLandmarkTower(glassGeos, propGeos, glowGeos, x, z, w, d, baseY) {
  addMetroTower(glassGeos, propGeos, glowGeos, x, z, w, d, baseY, {
    podiumH: 16.0,
    lowerH: 34.0,
    upperH: 23.8,
    crownH: 7.6,
    topBandH: 3.4,
    mechH: 2.2,
    spireH: 16,
    pal: METRO_PALETTES[0],
    jitter: 1,
    fins: 5,
    fins2: 4,
    bands: [0.34, 0.68],
    bands2: [0.52],
    mechBands: 3,
    crownStyle: 'frame',
    beacon: false,
    full: true,
  })
}

/* ============================================================
   近处街区的细化楼栋 + 沿街小店/小摊
   远处楼群继续用原来的通用生成；这里只在靠近工地的街区启用，
   按玻璃幕墙 / 办公 / 住宅分成几种不同造型，配件和配色随机，
   让近处每栋楼、每间铺面都有自己的样子。
   ============================================================ */

const NEAR_TRIMS = [0xcabfa9, 0xb7a88c, 0x9ea8ae, 0xc7ae84, 0x8b959b, 0xd4c9b0]
const NEAR_WARM = 0xffd79a
const NEAR_GLASS = 0xffe6bf

function addNearBuilding(officeGeos, homeGeos, glassGeos, propGeos, glowGeos, x, z, w, d, h, color, glass, office, baseY, rng, toward) {
  const floorH = 3.4
  const floors = Math.max(4, Math.min(22, Math.round(h / floorH)))
  const H = floors * floorH
  const trim = pick(rng, NEAR_TRIMS)
  const trimDark = new THREE.Color(trim).multiplyScalar(0.62)
  const trimLight = new THREE.Color(trim).lerp(new THREE.Color(0xffffff), 0.28)
  const style = glass
    ? rng() < 0.55 ? 'curtain' : 'lantern'
    : office
      ? rng() < 0.5 ? 'deco' : 'frame'
      : rng() < 0.58 ? 'balcony' : 'terrace'

  const boxTo = (geos, bw, bh, bd, cx, cy, cz, col, rotX = 0, rotZ = 0) => {
    const g = new THREE.BoxGeometry(bw, bh, bd)
    if (rotX) g.rotateX(rotX)
    if (rotZ) g.rotateZ(rotZ)
    g.translate(cx, cy, cz)
    paint(g, col)
    geos.push(g)
    return g
  }
  const box = (bw, bh, bd, cx, cy, cz, col) => boxTo(propGeos, bw, bh, bd, cx, cy, cz, col)
  const glow = (bw, bh, bd, cx, cy, cz, col) => boxTo(glowGeos, bw, bh, bd, cx, cy, cz, col)
  const cyl = (rTop, rBot, ch, cx, cy, cz, col, seg = 8, geos = propGeos) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, ch, seg)
    g.translate(cx, cy, cz)
    paint(g, col)
    geos.push(g)
    return g
  }

  // 朝向街区内部小路/街面的主入口
  const face = toward && (toward.x || toward.z) ? toward : { x: 0, z: 1 }
  const fx = face.x
  const fz = face.z

  /* ---------------- 玻璃幕墙系：现代商办楼 ---------------- */
  if (style === 'curtain' || style === 'lantern') {
    const tierSpecs = floors >= 12
      ? [
          { y0: 0, fl: Math.round(floors * 0.58), sc: 1 },
          { y0: Math.round(floors * 0.58), fl: floors - Math.round(floors * 0.58), sc: 0.82 },
        ]
      : floors >= 7
        ? [{ y0: 0, fl: floors - 1, sc: 1 }, { y0: floors - 1, fl: 1, sc: 0.86 }]
        : [{ y0: 0, fl: floors, sc: 1 }]

    let topY = baseY
    let topW = w
    let topD = d
    for (let ti = 0; ti < tierSpecs.length; ti += 1) {
      const sp = tierSpecs[ti]
      const bw = w * sp.sc
      const bd = d * sp.sc
      const bh = sp.fl * floorH
      const y0 = baseY + sp.y0 * floorH
      const midY = y0 + bh / 2
      const shell = color.clone().multiplyScalar(ti === 0 ? 0.94 : 1.03)
      const body = facadeBox(bw, bh, bd, 3.2, 3.4)
      body.translate(x, midY, z)
      paint(body, shell)
      glassGeos.push(body)
      // 四角金属护角
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          box(0.34, bh, 0.34, x + sx * (bw / 2 - 0.03), midY, z + sz * (bd / 2 - 0.03), ti === 0 ? trim : trimLight)
        }
      }
      // 竖向装饰翼
      const finCount = Math.max(2, Math.min(4, Math.round(bw / 4.2)))
      for (let i = 1; i <= finCount; i += 1) {
        const fr = -0.5 + i / (finCount + 1)
        box(0.13, bh, 0.2, x + fr * bw, midY, z + bd / 2 + 0.06, trim)
        box(0.13, bh, 0.2, x + fr * bw, midY, z - bd / 2 - 0.06, trim)
        box(0.2, bh, 0.13, x + bw / 2 + 0.06, midY, z + fr * bd, trim)
        box(0.2, bh, 0.13, x - bw / 2 - 0.06, midY, z + fr * bd, trim)
      }
      // 层间腰线 / 顶部挑檐（檐口顶面抬高 0.16，避开与楼体顶面共面造成的深度闪烁）
      if (ti === 0 && floors >= 7) {
        box(bw + 0.18, 0.2, bd + 0.18, x, y0 + bh * 0.5, z, trimDark)
      }
      box(bw + 0.36, 0.26, bd + 0.36, x, y0 + bh + 0.03, z, trim)
      // 退台处加一圈玻璃栏板和绿植
      if (ti < tierSpecs.length - 1) {
        const next = tierSpecs[ti + 1]
        const nw = w * next.sc
        const nd = d * next.sc
        box(bw + 0.4, 0.16, bd + 0.4, x, y0 + bh + 0.24, z, 0x7e7970)
        for (const s of [-1, 1]) {
          box(bw + 0.15, 0.72, 0.1, x, y0 + bh + 0.72, z + s * (bd / 2 + 0.05), 0xa9c7d6)
          box(0.1, 0.72, bd + 0.15, x + s * (bw / 2 + 0.05), y0 + bh + 0.72, z, 0xa9c7d6)
          const sx2 = s * (bw / 2 - 0.65)
          box(1.1, 0.26, 0.38, x + sx2, y0 + bh + 0.45, z + bd / 2 - 0.35, 0x4f7a3c)
        }
        box(nw + 0.12, 0.18, nd + 0.12, x, y0 + bh + 0.5, z, trimDark)
      }
      topY = y0 + bh + 0.16
      topW = bw
      topD = bd
    }

    // 底层大堂雨篷 + 暖色门厅
    const cy = baseY + 3.35
    if (Math.abs(fz) > 0) {
      const zf = z + Math.sign(fz) * (d / 2 + 0.92)
      box(w * 0.52, 0.28, 1.85, x, cy, zf, trim)
      glow(w * 0.46, 0.1, 1.45, x, cy - 0.19, zf, NEAR_WARM)
      for (const s of [-1, 1]) box(0.26, 3.1, 0.26, x + s * w * 0.22, baseY + 1.55, zf + Math.sign(fz) * 0.55, trim)
      glow(w * 0.36, 1.9, 0.08, x, baseY + 1.45, z + Math.sign(fz) * (d / 2 + 0.045), NEAR_GLASS)
    } else if (Math.abs(fx) > 0) {
      const xf = x + Math.sign(fx) * (w / 2 + 0.92)
      box(1.85, 0.28, d * 0.52, xf, cy, z, trim)
      for (const s of [-1, 1]) box(0.26, 3.1, 0.26, xf + Math.sign(fx) * 0.55, baseY + 1.55, z + s * d * 0.22, trim)
      glow(0.08, 1.9, d * 0.36, x + Math.sign(fx) * (w / 2 + 0.045), baseY + 1.45, z, NEAR_GLASS)
    }

    // 屋顶：女儿墙 + 设备 + 屋顶花园/桅杆
    // 四角不叠面，避免压顶角部共面闪烁
    box(topW + 0.2, 0.42, 0.2, x, topY + 0.21, z + topD / 2 - 0.1, trim)
    box(topW + 0.2, 0.42, 0.2, x, topY + 0.21, z - topD / 2 + 0.1, trim)
    box(0.2, 0.42, topD - 0.4, x + topW / 2 - 0.1, topY + 0.21, z, trim)
    box(0.2, 0.42, topD - 0.4, x - topW / 2 + 0.1, topY + 0.21, z, trim)
    if (style === 'lantern') {
      const ch = 3.4
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) box(0.24, ch, 0.24, x + sx * (topW * 0.44), topY + ch / 2, z + sz * (topD * 0.44), trimLight)
      }
      box(topW * 0.92, 0.24, 0.26, x, topY + ch, z + topD * 0.44, trimLight)
      box(topW * 0.92, 0.24, 0.26, x, topY + ch, z - topD * 0.44, trimLight)
      box(0.26, 0.24, topD * 0.84, x + topW * 0.44, topY + ch, z, trimLight)
      box(0.26, 0.24, topD * 0.84, x - topW * 0.44, topY + ch, z, trimLight)
      box(topW * 0.5, 2.2, topD * 0.5, x, topY + 1.1, z, trimDark)
      box(0.12, 3.2, 0.12, x, topY + ch + 1.6, z, 0xd6dde1)
      glow(0.16, 0.16, 0.16, x, topY + ch + 3.25, z, 0xff5a3c)
    } else {
      box(topW * 0.42, 1.5, topD * 0.4, x - topW * 0.12, topY + 0.75, z - topD * 0.08, trimLight)
      box(topW * 0.32, 0.16, topD * 0.32, x - topW * 0.12, topY + 1.58, z - topD * 0.08, trimDark)
      // 屋顶小花园：围栏 + 绿篱 + 小乔木
      box(topW * 0.34, 0.3, 0.34, x + topW * 0.24, topY + 0.15, z + topD / 2 - 0.55, 0x7c756a)
      box(topW * 0.34, 0.3, 0.34, x + topW * 0.24, topY + 0.45, z + topD / 2 - 0.55, 0x4f7a3c)
      cyl(0.045, 0.06, 1.5, x + topW * 0.24, topY + 1.35, z + topD / 2 - 0.55, 0x6b5a44, 6)
      cyl(0.6, 0.38, 1.1, x + topW * 0.24, topY + 2.25, z + topD / 2 - 0.55, 0x4f7a3c, 7)
      glow(0.14, 0.14, 0.14, x - topW * 0.42, topY + 1.05, z + topD * 0.42, 0xff5a3c)
      box(topW * 0.24, 0.9, 1.0, x + topW * 0.26, topY + 0.45, z - topD * 0.24, 0x9aa3a8)
    }
    return
  }

  /* ---------------- 办公/公建系：石材/涂料立面 ---------------- */
  if (style === 'deco' || style === 'frame') {
    const hasTier = floors >= 8
    const lowerFloors = hasTier ? floors - 2 : floors
    const lowerH = lowerFloors * floorH
    const shell = color.clone().multiplyScalar(0.95)
    const body = facadeBox(w, lowerH, d, 3.2, 3.4)
    body.translate(x, baseY + lowerH / 2, z)
    paint(body, shell)
    officeGeos.push(body)

    // 基座石带 + 转角壁柱
    box(w + 0.16, 0.85, d + 0.16, x, baseY + 0.425, z, new THREE.Color(trim).multiplyScalar(0.72))
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) box(0.55, lowerH, 0.55, x + sx * (w / 2 - 0.02), baseY + lowerH / 2, z + sz * (d / 2 - 0.02), trim)
    }
    // 竖肋：两面各 3 道，四层以下更密
    const ribs = Math.max(2, Math.min(4, Math.round(w / 4.4)))
    for (let i = 1; i <= ribs; i += 1) {
      const fr = -0.5 + i / (ribs + 1)
      box(0.3, lowerH, 0.18, x + fr * w, baseY + lowerH / 2, z + d / 2 + 0.07, trim)
      box(0.18, lowerH, 0.3, x + w / 2 + 0.07, baseY + lowerH / 2, z + fr * d, trim)
      if (rng() < 0.6) box(0.3, lowerH, 0.18, x + fr * w, baseY + lowerH / 2, z - d / 2 - 0.07, trim)
    }
    // 腰线、顶檐（檐口比楼体顶面高出一截，避免共面深度闪烁）
    box(w + 0.22, 0.24, d + 0.22, x, baseY + lowerH * 0.5, z, trimDark)
    box(w + 0.4, 0.34, d + 0.4, x, baseY + lowerH + 0.02, z, trim)

    // 底部入口：门套 + 雨篷 + 暖光
    const cy = baseY + 3.25
    if (Math.abs(fz) > 0) {
      const s = Math.sign(fz)
      const zf = z + s * (d / 2 + 0.88)
      box(w * 0.46, 0.26, 1.7, x, cy, zf, trim)
      for (const side of [-1, 1]) box(0.26, 2.9, 0.26, x + side * w * 0.2, baseY + 1.45, zf + s * 0.5, trimLight)
      box(w * 0.28, 2.5, 0.12, x, baseY + 1.3, z + s * (d / 2 + 0.06), trimDark)
      glow(w * 0.18, 1.75, 0.08, x, baseY + 1.45, z + s * (d / 2 + 0.03), NEAR_GLASS)
    } else if (Math.abs(fx) > 0) {
      const s = Math.sign(fx)
      const xf = x + s * (w / 2 + 0.88)
      box(1.7, 0.26, d * 0.46, xf, cy, z, trim)
      for (const side of [-1, 1]) box(0.26, 2.9, 0.26, xf + s * 0.5, baseY + 1.45, z + side * d * 0.2, trimLight)
      box(0.12, 2.5, d * 0.28, x + s * (w / 2 + 0.06), baseY + 1.3, z, trimDark)
      glow(0.08, 1.75, d * 0.18, x + s * (w / 2 + 0.03), baseY + 1.45, z, NEAR_GLASS)
    }
    // 沿街几扇亮着暖光的窗，别让立面太死
    const litN = 1 + Math.floor(rng() * 2)
    for (let i = 0; i < litN; i += 1) {
      const fl = 1 + Math.floor(rng() * Math.max(1, lowerFloors - 1))
      const u = (rng() - 0.5) * (w * 0.55)
      glow(1.4, 1.35, 0.08, x + u, baseY + fl * floorH + 1.7, z + d / 2 + 0.05, NEAR_GLASS)
    }

    // 顶部收分 / 塔冠
    let topY = baseY + lowerH
    let topW = w
    let topD = d
    if (hasTier) {
      const tw = w * 0.8
      const td = d * 0.8
      const th = 2 * floorH
      const y0 = baseY + lowerH
      const up = facadeBox(tw, th, td, 3.2, 3.4)
      up.translate(x, y0 + th / 2, z)
      paint(up, shell.clone().multiplyScalar(1.04))
      officeGeos.push(up)
      // 退台露台
      box(w + 0.14, 0.16, d + 0.14, x, y0 + 0.25, z, 0x7d7970)
      for (const s of [-1, 1]) {
        box(w * 0.92, 0.62, 0.1, x, y0 + 0.66, z + s * (d / 2 - 0.2), 0xa9c7d6)
        box(0.1, 0.62, d * 0.92, x + s * (w / 2 - 0.2), y0 + 0.66, z, 0xa9c7d6)
      }
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) box(0.46, th, 0.46, x + sx * (tw / 2 - 0.02), y0 + th / 2, z + sz * (td / 2 - 0.02), trimLight)
      }
      box(tw + 0.34, 0.3, td + 0.34, x, y0 + th + 0.02, z, trim)
      topY = y0 + th + 0.17
      topW = tw
      topD = td
    } else {
      box(w + 0.42, 0.32, d + 0.42, x, baseY + lowerH + 0.01, z, trimLight)
      topY = baseY + lowerH + 0.17
    }

    // 屋顶：女儿墙、设备间、招牌架或水箱（角部不叠面）
    box(topW + 0.2, 0.5, 0.2, x, topY + 0.25, z + topD / 2 - 0.1, trimLight)
    box(topW + 0.2, 0.5, 0.2, x, topY + 0.25, z - topD / 2 + 0.1, trimLight)
    box(0.2, 0.5, topD - 0.4, x + topW / 2 - 0.1, topY + 0.25, z, trimLight)
    box(0.2, 0.5, topD - 0.4, x - topW / 2 + 0.1, topY + 0.25, z, trimLight)
    if (style === 'deco') {
      // 退台式小塔冠 + 尖顶
      box(topW * 0.46, 1.5, topD * 0.46, x, topY + 0.75, z, shell.clone().multiplyScalar(0.9))
      box(topW * 0.5, 0.22, topD * 0.5, x, topY + 1.61, z, trim)
      box(0.2, 2.2, 0.2, x, topY + 2.72, z, 0xd6dde1)
      glow(0.14, 0.14, 0.14, x, topY + 3.9, z, 0xff5a3c)
    } else {
      // 屋顶广告牌架 + 水箱
      for (const s of [-1, 1]) box(0.14, 2.4, 0.14, x + s * topW * 0.3, topY + 1.2, z - topD * 0.28, trimDark)
      box(topW * 0.74, 1.5, 0.16, x, topY + 2.35, z - topD * 0.28, pick(rng, SHOP_SIGN))
      glow(topW * 0.62, 0.14, 0.06, x, topY + 2.35, z - topD * 0.28 + 0.1, NEAR_WARM)
      box(1.1, 0.9, 1.1, x - topW * 0.28, topY + 0.45, z + topD * 0.24, 0xb6bec2)
      cyl(0.68, 0.68, 0.95, x + topW * 0.26, topY + 0.475, z + topD * 0.22, 0xc8cfd2, 8)
      box(0.12, 0.5, 0.12, x + topW * 0.26, topY + 0.25, z + topD * 0.22, 0x5b646a)
      box(1.4, 0.24, 0.34, x + topW * 0.02, topY + 0.12, z + topD * 0.3, 0x4f7a3c)
    }
    return
  }

  /* ---------------- 住宅/公寓系：阳台、空调机、屋顶生活 ---------------- */
  const baseCols = [0xbd6a4c, 0x4f7b86, 0x7c8a5a, 0x9a7b58, 0x5a6f8f, 0xb0893f, 0x8b5a6e]
  const detail = pick(rng, baseCols)
  const shell = color.clone().multiplyScalar(0.96)
  const body = facadeBox(w, H, d, 3.2, 3.4)
  body.translate(x, baseY + H / 2, z)
  paint(body, shell)
  homeGeos.push(body)

  // 底层基座 + 沿街暖窗 + 小门户
  box(w + 0.12, 0.7, d + 0.12, x, baseY + 0.35, z, new THREE.Color(trim).multiplyScalar(0.7))
  const shopN = Math.max(2, Math.round(w / 3.4))
  for (let i = 0; i < shopN; i += 1) {
    const u = -w / 2 + (i + 0.5) * (w / shopN)
    if (rng() < 0.55) {
      glow(1.5, 1.35, 0.07, x + u, baseY + 1.55, z + d / 2 + 0.04, pick(rng, [0xffd79a, 0xffe9c4, 0xffc68a]))
      box(1.8, 0.16, 0.7, x + u, baseY + 2.72, z + d / 2 + 0.32, pick(rng, SHOP_AWNING))
    }
  }
  // 入户门套
  if (Math.abs(fz) > 0) {
    const s = Math.sign(fz)
    box(0.26, 2.7, 0.3, x - 0.85, baseY + 1.35, z + s * (d / 2 + 0.12), trim)
    box(0.26, 2.7, 0.3, x + 0.85, baseY + 1.35, z + s * (d / 2 + 0.12), trim)
    box(2.3, 0.28, 0.9, x, baseY + 2.82, z + s * (d / 2 + 0.42), trim)
    glow(1.2, 2.0, 0.06, x, baseY + 1.25, z + s * (d / 2 + 0.04), 0xffe4b8)
  } else if (Math.abs(fx) > 0) {
    const s = Math.sign(fx)
    box(0.3, 2.7, 0.26, x + s * (w / 2 + 0.12), baseY + 1.35, z - 0.85, trim)
    box(0.3, 2.7, 0.26, x + s * (w / 2 + 0.12), baseY + 1.35, z + 0.85, trim)
    box(0.9, 0.28, 2.3, x + s * (w / 2 + 0.42), baseY + 2.82, z, trim)
    glow(0.06, 2.0, 1.2, x + s * (w / 2 + 0.04), baseY + 1.25, z, 0xffe4b8)
  }

  // 南、东两面：层层挑出的阳台 + 玻璃栏板 + 花池/空调外机
  const balFloors = Math.min(floors - 1, 10)
  const baysS = Math.max(1, Math.round(w / 3.8))
  const baysE = Math.max(1, Math.round(d / 3.8))
  for (let f = 1; f <= balFloors; f += 1) {
    const y = baseY + f * floorH
    // 南面（+Z）阳台与花池
    for (let b = 0; b < baysS; b += 1) {
      if (rng() < 0.2) continue
      const u = -w / 2 + (b + 0.5) * (w / baysS)
      const bw = (w / baysS) * 0.72
      box(bw, 0.14, 0.62, x + u, y + 0.1, z + d / 2 + 0.28, 0xd8d3c8)
      box(bw, 0.74, 0.09, x + u, y + 0.54, z + d / 2 + 0.56, 0xa9c7d6)
      box(bw * 0.34, 0.74, 0.12, x + u - bw * 0.33, y + 0.54, z + d / 2 + 0.3, detail)
      if (rng() < 0.4) box(bw * 0.5, 0.24, 0.28, x + u + bw * 0.1, y + 0.3, z + d / 2 + 0.58, 0x4f7a3c)
      if (rng() < 0.32) box(0.55, 0.42, 0.34, x + u + bw * 0.3, y + 0.62, z + d / 2 + 0.37, 0xaab0af)
    }
    // 东面（+X）阳台
    for (let b = 0; b < baysE; b += 1) {
      if (rng() < 0.28) continue
      const u = -d / 2 + (b + 0.5) * (d / baysE)
      const bw = (d / baysE) * 0.68
      box(0.62, 0.14, bw, x + w / 2 + 0.28, y + 0.1, z + u, 0xd8d3c8)
      box(0.09, 0.74, bw, x + w / 2 + 0.56, y + 0.54, z + u, 0xa9c7d6)
      box(0.12, 0.74, bw * 0.32, x + w / 2 + 0.3, y + 0.54, z + u + bw * 0.33, detail)
      if (rng() < 0.4) box(0.28, 0.24, bw * 0.46, x + w / 2 + 0.58, y + 0.3, z + u - bw * 0.12, 0x4f7a3c)
    }
    // 每两层在墙面上挂几台空调外机
    if (f % 2 === 0) {
      const acu = (rng() - 0.5) * w * 0.6
      box(0.58, 0.42, 0.32, x + acu, y + 1.4, z + d / 2 + 0.16, 0xb4b9b7)
      box(0.34, 0.24, 0.26, x + w / 2 + 0.13, y + 1.5, z + (rng() - 0.5) * d * 0.5, 0xb4b9b7)
    }
  }
  // 高层部分用简洁的横向阳台带，避免太高时零件过多
  for (let f = balFloors + 1; f < floors; f += 1) {
    if (f % 2 === 0) continue
    const y = baseY + f * floorH
    box(w * 0.72, 0.14, 0.48, x, y + 0.1, z + d / 2 + 0.22, 0xd8d3c8)
    box(w * 0.72, 0.16, 0.1, x, y + 0.62, z + d / 2 + 0.45, 0xa9c7d6)
    box(0.48, 0.14, d * 0.72, x + w / 2 + 0.22, y + 0.1, z, 0xd8d3c8)
  }

  // 屋顶：女儿墙 + 楼梯间 + 水箱 + 太阳能板 + 晾衣架 + 小菜园（随机组合）
  const top = baseY + H
  box(w + 0.18, 0.46, 0.2, x, top + 0.23, z + d / 2 - 0.1, 0xcfc8b8)
  box(w + 0.18, 0.46, 0.2, x, top + 0.23, z - d / 2 + 0.1, 0xcfc8b8)
  box(0.2, 0.46, d - 0.4, x + w / 2 - 0.1, top + 0.23, z, 0xcfc8b8)
  box(0.2, 0.46, d - 0.4, x - w / 2 + 0.1, top + 0.23, z, 0xcfc8b8)
  // 楼梯间 / 电梯机房
  box(w * 0.34, 2.1, d * 0.3, x - w * 0.2, top + 1.05, z - d * 0.18, new THREE.Color(trim).multiplyScalar(0.88))
  box(w * 0.34 + 0.3, 0.2, d * 0.3 + 0.3, x - w * 0.2, top + 2.18, z - d * 0.18, trim)
  if (rng() < 0.7) {
    // 不锈钢水箱
    cyl(0.62, 0.62, 0.95, x + w * 0.24, top + 0.88, z - d * 0.22, 0xc9d0d3, 8)
    box(1.3, 0.38, 1.1, x + w * 0.24, top + 0.21, z - d * 0.22, 0x8d9497)
  }
  if (rng() < 0.72) {
    // 太阳能热水器板
    for (let i = 0; i < 2; i += 1) {
      boxTo(propGeos, 0.9, 0.07, 1.7, x + w * 0.18 + i * 1.05, top + 0.72, z + d * 0.2, 0x2f4c66, -0.42)
      box(0.08, 0.6, 0.08, x + w * 0.18 + i * 1.05, top + 0.48, z + d * 0.2 + 0.5, 0x6d7478)
    }
  }
  if (rng() < 0.55) {
    // 晾衣架：两根杆 + 几件小衣服，很有点住户味道
    const cx = x - w * 0.06
    const cz = z + d * 0.26
    box(2.3, 0.06, 0.06, cx, top + 1.5, cz - 0.3, 0x8c9498)
    box(2.3, 0.06, 0.06, cx, top + 1.5, cz + 0.3, 0x8c9498)
    for (const s of [-1, 1]) box(0.07, 1.5, 0.07, cx + s * 1.05, top + 0.75, cz, 0x8c9498)
    for (let i = 0; i < 4; i += 1) {
      const col = pick(rng, [0xd96a5a, 0x5a86b0, 0xe0c26b, 0xf2ede2, 0x77a08a])
      box(0.34, 0.52, 0.04, cx - 0.75 + i * 0.5, top + 1.18, cz + (i % 2 ? 0.3 : -0.3), col)
    }
  }
  if (rng() < 0.6) {
    // 屋顶小菜园/花架
    const gx = x + w * 0.06
    const gz = z + d * 0.28
    box(1.8, 0.3, 0.55, gx, top + 0.32, gz, 0x7e7568)
    for (let i = 0; i < 3; i += 1) box(0.45, 0.34, 0.42, gx - 0.58 + i * 0.58, top + 0.62, gz, pick(rng, [0x4f7a3c, 0x5f8c46, 0xd06a5a]))
    for (const s of [-1, 1]) box(0.07, 1.5, 0.07, gx + s * 0.82, top + 1.15, gz, 0x846b4c)
    box(1.8, 0.07, 0.07, gx, top + 1.92, gz, 0x846b4c)
    for (let i = 0; i < 4; i += 1) box(0.06, 0.06, 1.2, gx - 0.7 + i * 0.47, top + 2.0, gz, 0x846b4c)
  }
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
    const cap = plainBox(t + 0.13, 0.08, len - 0.18)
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

const NEAR_SHOP_KEYS = ['noodle', 'bbq', 'fruit', 'cafe', 'convenience', 'hardware', 'pharmacy', 'barber', 'flower', 'bakery', 'repair']
const NEAR_SHOPS = {
  noodle: { h: [4.4, 6.2], wall: 0xd7c1a0, sign: 0xb43a2c, awn: 0xb84332, trim: 0xe0b25a },
  bbq: { h: [4.2, 5.6], wall: 0x5a4a3e, sign: 0xd8842c, awn: 0x8f3a2c, trim: 0xffc46a },
  fruit: { h: [4.3, 5.7], wall: 0xcfd4b4, sign: 0x3f8a4f, awn: 0x4f9a5a, trim: 0xe2a93f },
  cafe: { h: [4.8, 6.6], wall: 0xe4d8c7, sign: 0x6a4b3a, awn: 0xc9a27b, trim: 0x8b6a4c },
  convenience: { h: [4.4, 6.0], wall: 0xe8e3d6, sign: 0x2f7f6f, awn: 0x2f7f6f, trim: 0x3aa08b },
  hardware: { h: [4.2, 5.8], wall: 0xbfb8a8, sign: 0xb07a24, awn: 0x556b7a, trim: 0x9c8c6a },
  pharmacy: { h: [4.5, 6.2], wall: 0xe9eee9, sign: 0x2f7f4f, awn: 0x3f9460, trim: 0xd8e2d8 },
  barber: { h: [4.2, 5.6], wall: 0xe0dcd2, sign: 0x2f5f8f, awn: 0x355f8f, trim: 0xc94a4a },
  flower: { h: [4.2, 5.4], wall: 0xe6dccb, sign: 0x9a5a7a, awn: 0x7a9a6a, trim: 0xd9b0b8 },
  bakery: { h: [4.4, 6.0], wall: 0xe6d3b5, sign: 0xb8742f, awn: 0xd9a64a, trim: 0xffd9a1 },
  repair: { h: [4.2, 5.4], wall: 0xc9c6bd, sign: 0x2f5a8a, awn: 0x4a6a8a, trim: 0x7f8e9a },
}

function addStreetFronts(b, geos, propGeos, colliders, rng, near = false, glowGeos = null) {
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
        let w = Math.min(near ? 4.4 + rng() * 3.8 : 4.2 + rng() * 4.6, end - t)
        if (end - t - w < 2.4) w = end - t

        let theme = null
        let market = false
        let restaurant = false
        let h
        let bodyColor
        let signColor
        let awningColor
        if (near) {
          // 近处街区：按不同业态做不同门脸，便利店、面馆、烧烤、水果、咖啡、五金、药店、理发、花店、烘焙、维修
          theme = pick(rng, NEAR_SHOP_KEYS)
          const th = NEAR_SHOPS[theme]
          market = theme === 'convenience' || theme === 'pharmacy'
          restaurant = theme === 'noodle' || theme === 'bbq' || theme === 'cafe' || theme === 'bakery'
          h = th.h[0] + rng() * (th.h[1] - th.h[0])
          bodyColor = new THREE.Color(th.wall).multiplyScalar(0.93 + rng() * 0.14)
          signColor = th.sign
          awningColor = th.awn
        } else {
          const r = rng()
          market = r < 0.18 // 便利店
          restaurant = !market && r < 0.42 // 餐馆
          h = restaurant ? 7.2 + rng() * 1.8 : 4.3 + rng() * 3.2
          bodyColor = pick(rng, SHOP_WALL)
          signColor = pick(rng, SHOP_SIGN)
          awningColor = pick(rng, SHOP_AWNING)
        }

        const cx = along ? t + w / 2 : row.line - row.face * mid
        const cz = along ? row.line - row.face * mid : t + w / 2

        const body = facadeBox(along ? w : depth, h, along ? depth : w, 3.2, 3.4)
        body.translate(cx, PAD_Y + h / 2, cz)
        paint(body, bodyColor)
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
        paint(sign, signColor)
        propGeos.push(sign)

        // 雨棚
        const awning = new THREE.BoxGeometry(along ? w * 0.9 : 1.15, 0.14, along ? 1.15 : w * 0.9)
        awning.translate(
          cx + ox * (depth / 2 + 0.55),
          PAD_Y + 3.05,
          cz + oz * (depth / 2 + 0.55)
        )
        paint(awning, awningColor)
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

        if (near && theme && glowGeos) {
          decorateNearShop(theme, {
            propGeos, glowGeos, along, ox, oz, cx, cz, w, depth, h, rng,
          })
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

// 近处街区的铺面门脸细化：按业态给不同的门头、雨棚、外摆和暖光，别千篇一律
function decorateNearShop(theme, { propGeos, glowGeos, along, ox, oz, cx, cz, w, depth, h, rng }) {
  const th = NEAR_SHOPS[theme] || NEAR_SHOPS.noodle
  const fx0 = cx + ox * depth / 2
  const fz0 = cz + oz * depth / 2
  const put = (du, dh, dv, u, v, y, col, glow = false) => {
    const g = new THREE.BoxGeometry(along ? du : dv, dh, along ? dv : du)
    g.translate(fx0 + (along ? u : ox * v), PAD_Y + y, fz0 + (along ? oz * v : u))
    paint(g, col)
    ;(glow ? glowGeos : propGeos).push(g)
    return g
  }
  const cyl = (rTop, rBot, ch, u, v, y, col, glow = false, seg = 8) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, ch, seg)
    g.translate(fx0 + (along ? u : ox * v), PAD_Y + y, fz0 + (along ? oz * v : u))
    paint(g, col)
    ;(glow ? glowGeos : propGeos).push(g)
    return g
  }

  // 通用：亮着灯的一层橱窗、深色门框、雨棚下的彩条与垂边
  put(w * 0.48, 1.35, 0.06, -w * 0.06, 0.05, 1.58, 0xffe2b4, true)
  put(0.92, 2.25, 0.1, w * 0.31, 0.05, 1.12, 0x3c332b)
  put(w * 0.9, 0.22, 0.07, 0, 1.12, 2.92, th.sign)
  put(w * 0.9, 0.035, 0.2, 0, 0.38, 3.14, 0xf4eedf)
  put(w * 0.9, 0.035, 0.2, 0, 0.84, 3.14, 0xf4eedf)
  // 屋顶设备与一点绿
  put(1.0, 0.5, 0.75, -w * 0.24, -depth * 0.22, h + 0.28, 0x9aa3a8)
  put(0.86, 0.16, 0.62, -w * 0.24, -depth * 0.22, h + 0.61, 0x5c676d)
  put(1.1, 0.26, 0.42, w * 0.2, -depth * 0.18, h + 0.44, 0x7b7468)
  put(0.96, 0.26, 0.3, w * 0.2, -depth * 0.18, h + 0.7, 0x4f7a3c)

  const L = w * 0.34
  if (theme === 'noodle') {
    // 小方桌 + 塑料凳 + 蒸笼 + 红灯笼
    put(1.25, 0.07, 0.72, -L * 0.55, 1.62, 0.78, 0xd9c6a2)
    put(0.08, 0.74, 0.56, -L * 0.55 - 0.5, 1.62, 0.41, 0x8d7b62)
    put(0.08, 0.74, 0.56, -L * 0.55 + 0.5, 1.62, 0.41, 0x8d7b62)
    for (const du of [-0.72, 0, 0.72]) cyl(0.17, 0.15, 0.4, -L * 0.55 + du, 2.12, 0.2, pick(rng, [0xc94b3d, 0x3f7fa3, 0xd8a23a]), false, 8)
    put(0.82, 0.86, 0.58, L * 0.75, 1.2, 0.46, 0x6f7b80)
    cyl(0.29, 0.29, 0.34, L * 0.75, 1.2, 1.06, 0xd7c9ad, false, 10)
    cyl(0.29, 0.29, 0.3, L * 0.75, 1.2, 1.37, 0xd7c9ad, false, 10)
    put(0.56, 0.1, 0.42, L * 0.75, 1.2, 0.92, 0xffb35a, true)
    for (const u of [-w * 0.32, -w * 0.04, w * 0.22]) put(0.24, 0.32, 0.24, u, 1.0, 2.62, 0xe0522f, true)
    put(0.42, 0.78, 0.08, w * 0.4, 1.0, 0.46, 0x34302c)
    put(0.34, 0.6, 0.05, w * 0.4, 1.06, 0.5, 0xd9cba8)
  } else if (theme === 'bbq') {
    // 烤炉推车 + 炭火 + 串灯 + 小桌凳/啤酒筐
    put(1.2, 0.54, 0.56, -L * 0.5, 1.38, 0.7, 0x3c4348)
    put(1.42, 0.1, 0.68, -L * 0.5, 1.38, 1.02, 0x2c3236)
    put(0.98, 0.08, 0.4, -L * 0.5, 1.38, 1.09, 0xff8a3a, true)
    for (const du of [-0.4, 0, 0.4]) {
      for (const dv of [-0.08, 0.08]) put(0.42, 0.05, 0.035, -L * 0.5 + du, 1.38 + dv, 1.16, 0xd9a35a)
    }
    put(0.07, 0.62, 0.07, -L * 0.5 - 0.5, 1.38, 0.31, 0x2c3236)
    put(0.07, 0.62, 0.07, -L * 0.5 + 0.5, 1.38, 0.31, 0x2c3236)
    put(0.06, 0.32, 0.06, L * 0.45, 1.95, 0.86, 0x2c3236)
    put(0.5, 0.06, 0.42, L * 0.45, 1.95, 0.3, 0x2c3236)
    put(1.2, 0.06, 0.5, L * 0.45, 1.95, 1.05, 0xb88652)
    for (const du of [-0.55, 0, 0.55]) cyl(0.2, 0.22, 0.36, L * 0.45 + du, 1.95, 0.19, pick(rng, [0xc94b3d, 0x2f6ea3, 0xe0b23a]), false, 8)
    for (let i = 0; i < 5; i += 1) put(0.14, 0.14, 0.14, -w * 0.4 + i * w * 0.19, 1.1, 2.72, i % 2 ? 0xffd27a : 0xff9a4a, true)
    put(0.72, 0.8, 0.62, L * 0.75, 1.12, 0.42, 0x3d7c9c)
    put(0.68, 0.42, 0.58, L * 0.75, 1.12, 0.55, 0xd9a33d)
    put(0.16, 1.2, 0.6, w * 0.47, 0.45, 3.75, 0xff8a3a, true)
    put(0.2, 1.32, 0.68, w * 0.47, 0.42, 3.75, 0x3c4348)
  } else if (theme === 'fruit') {
    // 水果货架 + 彩色果箱 + 遮阳伞 + 电子秤
    put(1.85, 0.55, 0.72, -L * 0.4, 1.4, 0.36, 0xa98257)
    put(1.95, 0.08, 0.78, -L * 0.4, 1.4, 0.67, 0x8b6a45)
    const fruitCols = [0xe8912f, 0x7fae4a, 0xd64f3c, 0xe6c63f, 0xbf4f6b, 0xf0a23c]
    for (let i = 0; i < 4; i += 1) {
      const u = -L * 0.4 - 0.68 + i * 0.45
      put(0.38, 0.2, 0.56, u, 1.4, 0.82, 0xbd9866)
      put(0.32, 0.14, 0.48, u, 1.4, 0.98, pick(rng, fruitCols))
    }
    put(0.74, 0.42, 0.58, L * 0.72, 1.14, 0.22, 0xb58e5e)
    put(0.66, 0.24, 0.5, L * 0.72, 1.14, 0.55, 0xe8912f)
    put(0.66, 0.22, 0.48, L * 0.72, 1.14, 0.94, 0x7fae4a)
    put(0.52, 0.86, 0.7, L * 0.72, 1.65, 1.02, 0xd7b35a)
    cyl(0.04, 0.04, 2.5, -L * 0.35, 1.85, 1.25, 0x8e9396, false, 6)
    cyl(0.06, 1.08, 0.42, -L * 0.35, 1.85, 2.58, 0xd9663c, false, 8)
    put(0.5, 0.16, 0.42, L * 0.36, 1.05, 0.88, 0xd5d9da)
    put(0.34, 0.06, 0.28, L * 0.36, 1.05, 0.98, 0x8ea5a4)
  } else if (theme === 'cafe') {
    // 两张小圆桌 + 椅子 + 立式菜单 + 门口花箱
    for (const side of [-1, 1]) {
      const u = side * L * 0.5 - w * 0.04
      cyl(0.32, 0.32, 0.05, u, 1.62, 0.74, 0x8d6e4f, false, 10)
      cyl(0.04, 0.05, 0.7, u, 1.62, 0.38, 0x4c4f52, false, 6)
      cyl(0.22, 0.24, 0.04, u, 1.62, 0.04, 0x4c4f52, false, 8)
      for (const dv of [-0.62, 0.62]) {
        put(0.38, 0.06, 0.38, u + dv * 0.15, 1.62 + dv, 0.44, 0x6a4b35)
        put(0.38, 0.48, 0.06, u + dv * 0.15, 1.62 + dv * 1.45, 0.7, 0x6a4b35)
        for (const su of [-0.14, 0.14]) put(0.05, 0.42, 0.05, u + dv * 0.15 + su, 1.62 + dv, 0.22, 0x3c3530)
      }
    }
    put(0.52, 0.92, 0.08, w * 0.4, 0.95, 0.48, 0x2f3a39)
    put(0.42, 0.72, 0.04, w * 0.4, 1.0, 0.52, 0xe9e0c9)
    put(0.96, 0.34, 0.36, -w * 0.38, 0.75, 0.2, 0x7a6f5f)
    put(0.86, 0.3, 0.3, -w * 0.38, 0.75, 0.5, 0x4f7a3c)
    for (let i = 0; i < 3; i += 1) put(0.16, 0.14, 0.16, -w * 0.38 - 0.26 + i * 0.26, 0.75, 0.72, pick(rng, [0xe6a3b5, 0xf0d27a, 0xf2ede4]))
  } else if (theme === 'convenience') {
    // 门口冰柜 + 促销堆头 + 周转筐
    put(1.0, 0.84, 0.58, -L * 0.62, 1.3, 0.42, 0xf0f3f4)
    put(0.92, 0.1, 0.5, -L * 0.62, 1.3, 0.88, 0x9fc7da)
    put(1.02, 0.14, 0.6, -L * 0.62, 1.3, 0.7, 0xd8443c)
    put(0.62, 0.5, 0.52, L * 0.68, 1.15, 0.25, 0xd9a33d)
    put(0.6, 0.46, 0.5, L * 0.68, 1.15, 0.73, 0x3f7c9f)
    put(0.44, 0.88, 0.07, w * 0.4, 0.95, 0.46, 0xe8b93a)
    put(0.36, 0.68, 0.04, w * 0.4, 1.0, 0.5, 0xf4eedc)
  } else if (theme === 'hardware') {
    // 门口货架 + 五金箱/油漆桶 + 靠墙管材
    put(1.55, 0.82, 0.5, -L * 0.45, 1.12, 0.45, 0x778089)
    put(1.5, 0.06, 0.54, -L * 0.45, 1.12, 0.52, 0xb8b0a0)
    put(1.5, 0.06, 0.54, -L * 0.45, 1.12, 0.82, 0xb8b0a0)
    for (let i = 0; i < 4; i += 1) put(0.3, 0.24, 0.4, -L * 0.45 - 0.54 + i * 0.36, 1.12, 0.98, pick(rng, [0xc94b3d, 0x3f7c9f, 0xd9a33d, 0x6a8a5a]))
    cyl(0.24, 0.24, 0.42, L * 0.62, 1.12, 0.22, 0x3f7c9f, false, 8)
    cyl(0.24, 0.24, 0.42, L * 0.62, 1.22, 0.64, 0xd9a33d, false, 8)
    cyl(0.2, 0.2, 0.36, L * 0.84, 1.08, 0.19, 0xc94b3d, false, 8)
    for (const du of [-0.12, 0, 0.12]) put(0.07, 1.85, 0.07, w * 0.44 + du, 0.55, 0.93, pick(rng, [0x8e979c, 0xc0c6c8, 0xb5895a]))
  } else if (theme === 'pharmacy') {
    // 绿色十字灯箱 + 白底门头 + 门口立牌 + 小绿植
    put(0.95, 0.95, 0.06, w * 0.31, 0.13, h - 2.15, 0xf6f8f4)
    put(0.2, 0.7, 0.08, w * 0.31, 0.2, h - 2.15, 0x4fe08a, true)
    put(0.7, 0.2, 0.08, w * 0.31, 0.2, h - 2.15, 0x4fe08a, true)
    put(0.46, 0.86, 0.08, w * 0.42, 0.95, 0.45, 0x2f7f4f)
    put(0.36, 0.66, 0.04, w * 0.42, 1.0, 0.5, 0xf2f7f1)
    for (const side of [-1, 1]) {
      put(0.34, 0.34, 0.34, side * w * 0.42, 0.75, 0.18, 0xdfe7e0)
      put(0.3, 0.34, 0.3, side * w * 0.42, 0.75, 0.52, 0x4f7a3c)
    }
  } else if (theme === 'barber') {
    // 红蓝白转灯 + 门口小凳 + 白色门窗套
    put(0.34, 1.3, 0.06, w * 0.32, 0.12, 2.15, 0xeff2f2)
    for (let i = 0; i < 5; i += 1) {
      put(0.16, 0.2, 0.16, w * 0.32, 0.25, 1.62 + i * 0.22, i % 3 === 0 ? 0xd8443c : i % 3 === 1 ? 0x3f7c9f : 0xf4f6f4, true)
    }
    put(0.46, 0.08, 0.46, w * 0.38, 1.55, 0.5, 0x3c3a38)
    cyl(0.06, 0.06, 0.46, w * 0.38, 1.55, 0.25, 0x7a7f84, false, 6)
    put(0.6, 1.2, 0.06, -w * 0.28, 0.1, 1.55, 0xd9d2c4)
    put(0.48, 1.0, 0.04, -w * 0.28, 0.16, 1.55, 0xffdca6, true)
  } else if (theme === 'flower') {
    // 门口一排花桶 + 木花架 + 遮阳棚下的吊挂绿植
    const bloom = [0xe6a3b5, 0xf0d27a, 0xf2ede4, 0xd95f4a, 0xb48ad6, 0xee9a4a]
    for (let i = 0; i < 4; i += 1) {
      const u = -L * 0.78 + i * 0.44
      cyl(0.2, 0.17, 0.42, u, 1.12, 0.21, pick(rng, [0x8f9aa1, 0x5a7f8e, 0xb5a089]), false, 8)
      put(0.34, 0.26, 0.34, u, 1.12, 0.52, 0x5f8c46)
      put(0.28, 0.2, 0.28, u, 1.12, 0.72, pick(rng, bloom))
    }
    put(1.1, 0.4, 0.5, L * 0.62, 1.2, 0.2, 0x9c7e58)
    put(1.0, 0.32, 0.44, L * 0.62, 1.24, 0.56, 0x7c8a5a)
    for (let i = 0; i < 3; i += 1) put(0.26, 0.28, 0.26, L * 0.62 - 0.32 + i * 0.32, 1.24, 0.84, pick(rng, bloom))
    for (const u of [-w * 0.26, 0, w * 0.24]) {
      put(0.3, 0.26, 0.3, u, 1.02, 2.58, 0x4f7a3c)
      put(0.22, 0.16, 0.22, u, 1.02, 2.44, pick(rng, bloom))
    }
  } else if (theme === 'bakery') {
    // 面包柜台 + 暖色灯箱 + 门口小黑板 + 小圆凳
    put(1.32, 0.7, 0.56, -L * 0.35, 1.22, 0.42, 0x9c7e58)
    put(1.24, 0.16, 0.48, -L * 0.35, 1.22, 0.84, 0xffd9a0, true)
    for (let i = 0; i < 4; i += 1) put(0.2, 0.12, 0.26, -L * 0.35 - 0.42 + i * 0.28, 1.22, 0.98, pick(rng, [0xd9a35a, 0xe6c07a, 0xc98a46]))
    put(0.5, 0.84, 0.08, w * 0.38, 0.95, 0.44, 0x3c3630)
    put(0.38, 0.62, 0.04, w * 0.38, 1.0, 0.5, 0xe7dcc2)
    for (const u of [-w * 0.28, w * 0.02, w * 0.26]) put(0.22, 0.28, 0.22, u, 0.98, 2.64, 0xffcf7a, true)
    for (const du of [-0.28, 0.28]) cyl(0.18, 0.18, 0.08, w * 0.18 + du, 1.85, 0.48, 0xb88652, false, 8)
  } else if (theme === 'repair') {
    // 贴膜小柜台 + 灯箱 + 手机配件箱 + 塑料凳
    put(1.3, 0.72, 0.56, -L * 0.4, 1.28, 0.42, 0x777e84)
    put(1.38, 0.08, 0.62, -L * 0.4, 1.28, 0.79, 0x3c4145)
    for (let i = 0; i < 4; i += 1) put(0.24, 0.14, 0.32, -L * 0.4 - 0.4 + i * 0.27, 1.28, 0.9, pick(rng, [0x2f5a8a, 0xd8443c, 0xe8b93a, 0xf2ede4]))
    put(0.18, 0.95, 0.55, w * 0.45, 0.5, 2.8, 0xffd27a, true)
    put(0.22, 1.05, 0.64, w * 0.45, 0.47, 2.8, 0x2f5a8a)
    cyl(0.17, 0.16, 0.4, w * 0.18, 1.95, 0.2, 0x3f7c9f, false, 8)
    put(1.2, 1.15, 0.06, w * 0.28, 0.1, 1.65, 0xe3ded2)
    put(1.04, 0.86, 0.04, w * 0.28, 0.14, 1.62, 0xbcd6e8, true)
  }
}

// 路边小摊：早餐车、烤红薯、水果车、小百货、花摊、手机贴膜，每个摊子都不一样
function addSingleStall(kind, x, z, yaw, propGeos, glowGeos, colliders, rng) {
  const pushBox = (bw, bh, bd, lx, ly, lz, col, glow = false) => {
    const g = new THREE.BoxGeometry(bw, bh, bd)
    g.translate(lx, PAD_Y + ly, lz)
    g.rotateY(yaw)
    g.translate(x, 0, z)
    paint(g, col)
    ;(glow ? glowGeos : propGeos).push(g)
  }
  const pushCyl = (rt, rb, ch, lx, ly, lz, col, seg = 8, glow = false) => {
    const g = new THREE.CylinderGeometry(rt, rb, ch, seg)
    g.translate(lx, PAD_Y + ly, lz)
    g.rotateY(yaw)
    g.translate(x, 0, z)
    paint(g, col)
    ;(glow ? glowGeos : propGeos).push(g)
  }
  const umbrella = (col, lx = 0, lz = -0.25) => {
    pushCyl(0.035, 0.035, 2.45, lx, 1.22, lz, 0x8c9295, 6)
    pushCyl(0.06, 1.12, 0.4, lx, 2.52, lz, col, 10)
    pushCyl(0.09, 0.09, 0.12, lx, 2.77, lz, 0xf0ede2, 8)
  }
  const stool = (col, lx, lz) => {
    pushCyl(0.17, 0.15, 0.38, lx, 0.19, lz, col, 8)
  }
  if (kind === 'breakfast') {
    // 早餐车：白色车厢 + 蒸笼 + 暖灯 + 小凳
    pushBox(1.9, 0.82, 0.95, 0, 0.55, 0, 0xe9e6dc)
    pushBox(1.96, 0.08, 1.0, 0, 1.0, 0, 0x3f8997)
    pushBox(1.34, 0.56, 0.62, -0.2, 1.32, -0.02, 0xffe3b8, true)
    pushBox(1.18, 0.34, 0.48, -0.2, 1.2, 0, 0xb8b2a5)
    pushCyl(0.25, 0.25, 0.3, 0.62, 1.15, -0.04, 0xd8d3c6, 10)
    pushCyl(0.25, 0.25, 0.28, 0.62, 1.44, -0.04, 0xd8d3c6, 10)
    pushCyl(0.26, 0.28, 0.3, -0.62, 0.15, 0.35, 0x33383c, 8)
    pushCyl(0.26, 0.28, 0.3, 0.62, 0.15, 0.35, 0x33383c, 8)
    umbrella(pick(rng, [0xc94b3d, 0xd9a33d, 0x3f7c9f]))
    for (const du of [-0.55, 0, 0.55]) stool(pick(rng, [0xc94b3d, 0x3f7c9f, 0xe0b23a]), du, 1.25)
    pushBox(0.5, 0.72, 0.06, 1.12, 0.5, 0.35, 0x33302c)
    pushBox(0.4, 0.52, 0.04, 1.12, 0.55, 0.39, 0xe7dcc2)
  } else if (kind === 'roast') {
    // 烤红薯/糖炒栗子：铁皮炉桶 + 炭火 + 纸袋
    pushCyl(0.42, 0.46, 0.86, 0, 0.48, 0, 0x3e4448, 12)
    pushBox(0.76, 0.26, 0.76, 0, 1.0, 0, 0x2f3539)
    pushBox(0.56, 0.08, 0.56, 0, 1.16, 0, 0xff8a3a, true)
    pushBox(1.25, 0.05, 0.85, 0, 1.27, 0, 0x724f38)
    pushBox(0.42, 0.32, 0.52, -0.42, 0.375, 0.82, 0x9c7e58)
    pushBox(0.36, 0.26, 0.46, -0.42, 0.67, 0.82, 0xe6d2ae)
    pushBox(0.32, 0.2, 0.38, 0.15, 1.2, 0.1, 0xd9a35a)
    pushBox(0.28, 0.16, 0.34, 0.15, 1.36, 0.1, 0xc98a46)
    umbrella(pick(rng, [0x7c8c5a, 0xd9a33d, 0x8f5a44]), 0, -0.35)
    stool(0x3f7c9f, 0.7, 1.3)
    pushCyl(0.05, 0.05, 0.22, 0.92, 1.86, 0.1, 0xffd27a, 6, true)
    pushBox(0.33, 0.07, 0.18, 0.92, 1.44, 0.06, 0x3a4044)
  } else if (kind === 'fruit') {
    // 水果三轮车/摊：木台 + 斜木箱 + 彩色水果 + 遮阳伞
    pushBox(1.95, 0.62, 0.95, 0, 0.42, 0, 0xa98257)
    pushBox(2.05, 0.07, 1.0, 0, 0.77, 0, 0x8a6a45)
    const cols = [0xe8912f, 0x7fae4a, 0xd64f3c, 0xe6c63f, 0xbf4f6b]
    for (let i = 0; i < 4; i += 1) {
      const lx = -0.72 + i * 0.47
      pushBox(0.4, 0.22, 0.62, lx, 0.92, 0, 0xbd9866)
      pushBox(0.34, 0.15, 0.55, lx, 1.08, 0, pick(rng, cols))
    }
    pushCyl(0.3, 0.32, 0.3, 0.9, 0.1, 0.48, 0x33383c, 8)
    pushCyl(0.3, 0.32, 0.3, -0.9, 0.1, 0.48, 0x33383c, 8)
    umbrella(pick(rng, [0xd9663c, 0xd9a33d, 0x3f7c9f]), 0, -0.28)
    pushBox(0.42, 0.18, 0.36, 0.64, 0.92, 0.52, 0xd5d9da)
    stool(0xc94b3d, 1.1, 1.15)
  } else if (kind === 'goods') {
    // 小百货/袜子摊：折叠桌 + 彩色小商品 + 挂架 + 伞
    pushBox(2.05, 0.06, 0.82, 0, 0.76, 0, pick(rng, [0xc94b3d, 0x3f7c9f, 0x6a8a5a]))
    pushBox(2.0, 0.04, 0.78, 0, 0.71, 0, 0xd8d3c6)
    for (const lx of [-0.88, 0.88]) for (const lz of [-0.3, 0.3]) pushBox(0.06, 0.7, 0.06, lx, 0.36, lz, 0x5a6168)
    for (let i = 0; i < 6; i += 1) {
      pushBox(0.24, 0.1 + rng() * 0.16, 0.2, -0.78 + (i % 3) * 0.34, 0.86, i < 3 ? -0.17 : 0.17, pick(rng, [0xe6a3b5, 0xf0d27a, 0x7fa8c9, 0xd95f4a, 0xf2ede4, 0x9c8cc4]))
    }
    pushBox(0.07, 1.72, 0.07, 1.02, 0.86, -0.18, 0x5a6168)
    pushBox(1.15, 0.06, 0.06, 0.48, 1.68, -0.18, 0x5a6168)
    for (let i = 0; i < 4; i += 1) pushBox(0.2, 0.42, 0.03, 0.03 + i * 0.26, 1.42, -0.17, pick(rng, [0xd95f4a, 0x3f7c9f, 0xe6c63f, 0xf2ede4]))
    umbrella(pick(rng, [0x3f7c9f, 0xd9a33d, 0x8a3d5a]))
    stool(0x3f7c9f, -1.05, 1.1)
  } else if (kind === 'flower') {
    // 花摊：木箱 + 一排花桶 + 花束 + 垂挂绿植
    pushBox(1.6, 0.52, 0.72, 0, 0.32, 0, 0x9c7e58)
    const bloom = [0xe6a3b5, 0xf0d27a, 0xf2ede4, 0xd95f4a, 0xb48ad6, 0xee9a4a]
    for (let i = 0; i < 4; i += 1) {
      const lx = -0.6 + i * 0.4
      pushCyl(0.19, 0.16, 0.4, lx, 0.78, 0.02, pick(rng, [0x8f9aa1, 0x5a7f8e, 0xb5a089]), 8)
      pushBox(0.32, 0.28, 0.32, lx, 1.06, 0.02, 0x5f8c46)
      pushBox(0.25, 0.18, 0.25, lx, 1.26, 0.02, pick(rng, bloom))
    }
    pushBox(0.06, 2.3, 0.06, 0.86, 1.15, -0.24, 0x8c9295)
    pushBox(0.95, 0.24, 0.3, 0.86, 2.2, -0.24, 0x4f7a3c)
    pushBox(0.8, 0.15, 0.26, 0.86, 2.05, -0.24, pick(rng, bloom))
    pushCyl(0.06, 0.06, 0.3, 0.3, 2.45, 0.28, 0xffd27a, 6, true)
    stool(0x6a8a5a, 1.05, 0.9)
  } else {
    // 手机贴膜/小电子：小桌 + 展示盘 + 灯箱 + 塑料凳
    pushBox(1.5, 0.68, 0.72, 0, 0.38, 0, 0x7b8388)
    pushBox(1.6, 0.06, 0.78, 0, 0.75, 0, 0x3d4347)
    pushBox(0.06, 0.55, 0.06, -0.66, 0.27, -0.28, 0x3d4347)
    pushBox(0.06, 0.55, 0.06, 0.66, 0.27, -0.28, 0x3d4347)
    pushBox(0.07, 1.2, 0.07, 0.0, 1.2, -0.42, 0x8c9295)
    pushBox(0.22, 0.62, 0.56, 0, 1.95, -0.42, 0xffd27a, true)
    pushBox(0.26, 0.72, 0.64, 0, 1.95, -0.46, 0x2f5a8a)
    for (let i = 0; i < 4; i += 1) pushBox(0.22, 0.07, 0.32, -0.48 + i * 0.32, 0.82, 0.06, pick(rng, [0x2f5a8a, 0xd8443c, 0xe8b93a, 0xf2ede4]))
    pushBox(0.34, 0.44, 0.04, 0.58, 1.02, 0.3, 0x3a4044)
    pushBox(0.26, 0.32, 0.03, 0.58, 1.03, 0.33, 0xffe2b4, true)
    stool(pick(rng, [0xc94b3d, 0x3f7c9f]), 0.98, 0.95)
    stool(0xd8a23a, -0.98, 0.95)
  }
  if (colliders) colliders.push({ x, z, hw: 1.18, hd: 0.85 })
}

// 场地环路外的人行道：每条街最多摆一个小摊（也可能不摆），和街边铺面一起带出烟火气
function addStreetStalls(colliders, propGeos, glowGeos, rng) {
  const kinds = ['breakfast', 'fruit', 'goods', 'roast', 'flower', 'phone']
  const streets = [
    // 南侧围挡外（避开大门和数字大屏）
    { yaw: 0, spots: [[16, 57.15], [34, 57.15], [-20, 57.15]] },
    // 东侧
    { yaw: Math.PI / 2, spots: [[57.15, -18], [57.15, 14]] },
    // 北侧
    { yaw: Math.PI, spots: [[-14, -57.15], [12, -57.15]] },
    // 西侧
    { yaw: -Math.PI / 2, spots: [[-57.15, -8], [-57.15, 12]] },
  ]
  for (const street of streets) {
    if (rng() < 0.3) continue
    const [x, z] = pick(rng, street.spots)
    addSingleStall(pick(rng, kinds), x, z, street.yaw, propGeos, glowGeos, colliders, rng)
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