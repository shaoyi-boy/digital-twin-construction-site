import * as THREE from 'three'

// 工地应急广播：4 个立杆式号角喇叭，实体建在场地里，
// 平时静默；风险触发/广播播报时指示灯闪烁、喇叭口发出扩散声波环。

const SPEAKERS = [
  { label: '应急广播 1 号（南大门）', x: -43.4, z: 43.0, yaw: 0.22 },
  { label: '应急广播 2 号（主体结构）', x: -7.6, z: 4.2, yaw: 0.05 },
  { label: '应急广播 3 号（材料堆场）', x: 20.4, z: 4.3, yaw: 0.92 },
  { label: '应急广播 4 号（生活区）', x: 33.2, z: -22.2, yaw: 0.12 },
]

const STATE_COLOR = {
  fire: 0xff6a2e,
  power: 0x86c9ff,
  machine: 0xffb93d,
  allclear: 0x64e39b,
  notice: 0xffd27a,
}

const POLE_H = 4.9
const HORN_Y = 4.52
const HORN_Z = 0.3
const WAVE_COUNT = 3

// 号角内壁是单层面，双面渲染保证从正面能看到喇叭口
const hornProfile = (() => {
  const pts = []
  for (let i = 0; i <= 12; i += 1) {
    const t = i / 12
    const r = 0.068 + 0.275 * Math.pow(t, 1.75)
    pts.push(new THREE.Vector2(r, t * 0.68))
  }
  return pts
})()

function buildOne(spec, index, shared) {
  const group = new THREE.Group()
  group.name = spec.label
  group.userData.source = 'emergency_speaker'
  group.userData.label = spec.label
  group.position.set(spec.x, 0, spec.z)
  group.rotation.y = spec.yaw

  // 立杆 + 底座
  const pole = new THREE.Mesh(shared.poleGeo, shared.poleMat)
  pole.position.y = POLE_H / 2
  group.add(pole)

  const base = new THREE.Mesh(shared.baseGeo, shared.baseMat)
  base.position.y = 0.06
  group.add(base)

  // 抱箍与横臂
  const clamp = new THREE.Mesh(shared.clampGeo, shared.poleMat)
  clamp.position.set(0, HORN_Y - 0.36, 0)
  group.add(clamp)

  const arm = new THREE.Mesh(shared.armGeo, shared.poleMat)
  arm.position.set(0, HORN_Y, 0.16)
  group.add(arm)

  // 杆上广播控制箱（带工作指示灯）
  const box = new THREE.Mesh(shared.boxGeo, shared.boxMat)
  box.position.set(0, 2.25, 0.11)
  group.add(box)

  const boxLedMat = new THREE.MeshBasicMaterial({ color: 0x3a3f44 })
  const boxLed = new THREE.Mesh(shared.ledGeo, boxLedMat)
  boxLed.position.set(0, 2.40, 0.215)
  group.add(boxLed)

  // 号角：驱动头 + 喇叭 + 红色标识环
  const hornGroup = new THREE.Group()
  hornGroup.position.set(0, HORN_Y, HORN_Z)
  hornGroup.rotation.x = 0.16 // 略向下俯，朝广场/道路
  group.add(hornGroup)

  const driver = new THREE.Mesh(shared.driverGeo, shared.driverMat)
  driver.position.z = 0.09
  hornGroup.add(driver)

  const hornMat = new THREE.MeshStandardMaterial({
    color: 0xd7dde1,
    roughness: 0.46,
    metalness: 0.32,
    side: THREE.DoubleSide,
  })
  const horn = new THREE.Mesh(shared.hornGeo, hornMat)
  horn.position.z = 0.14
  hornMat.emissive = new THREE.Color(0x000000)
  hornGroup.add(horn)

  const band = new THREE.Mesh(shared.bandGeo, shared.bandMat)
  band.position.z = 0.2
  hornGroup.add(band)

  // 顶部红色警示灯
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.35 })
  const beacon = new THREE.Mesh(shared.beaconGeo, beaconMat)
  beacon.position.set(0, POLE_H + 0.06, 0)
  group.add(beacon)

  // 喇叭口的声波环，朝 +Z 往外扩
  const rings = []
  for (let i = 0; i < WAVE_COUNT; i += 1) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const ring = new THREE.Mesh(shared.ringGeo, mat)
    ring.position.z = 0.71
    ring.visible = false
    hornGroup.add(ring)
    rings.push({ mesh: ring, mat, phase: i / WAVE_COUNT })
  }

  group.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
  })
  for (const r of rings) r.mesh.castShadow = false

  return {
    group, index, spec, hornGroup, hornMat, horn, beacon, beaconMat, boxLedMat, rings,
    disposables: [boxLedMat, hornMat, beaconMat, ...rings.map((r) => r.mat)],
  }
}

export class EmergencySpeakers {
  constructor(parent) {
    this.parent = parent
    this.items = []
    this.time = 0
    this.active = false
    this.kind = null

    const shared = {
      poleGeo: new THREE.CylinderGeometry(0.05, 0.07, POLE_H, 10),
      poleMat: new THREE.MeshStandardMaterial({ color: 0x6f777e, roughness: 0.42, metalness: 0.62 }),
      baseGeo: new THREE.CylinderGeometry(0.19, 0.24, 0.12, 12),
      baseMat: new THREE.MeshStandardMaterial({ color: 0x4a5157, roughness: 0.8, metalness: 0.3 }),
      clampGeo: new THREE.CylinderGeometry(0.085, 0.085, 0.1, 10),
      armGeo: new THREE.BoxGeometry(0.07, 0.07, 0.36),
      boxGeo: new THREE.BoxGeometry(0.34, 0.46, 0.2),
      boxMat: new THREE.MeshStandardMaterial({ color: 0x47525b, roughness: 0.55, metalness: 0.45 }),
      ledGeo: new THREE.SphereGeometry(0.025, 8, 6),
      driverGeo: new THREE.CylinderGeometry(0.105, 0.105, 0.26, 14).rotateX(Math.PI / 2),
      driverMat: new THREE.MeshStandardMaterial({ color: 0xc8ced3, roughness: 0.4, metalness: 0.55 }),
      hornGeo: new THREE.LatheGeometry(hornProfile, 22).rotateX(Math.PI / 2),
      bandGeo: new THREE.CylinderGeometry(0.118, 0.118, 0.04, 16).rotateX(Math.PI / 2),
      bandMat: new THREE.MeshStandardMaterial({ color: 0xc5432c, roughness: 0.5, metalness: 0.3 }),
      beaconGeo: new THREE.SphereGeometry(0.095, 12, 8),
      ringGeo: new THREE.RingGeometry(0.3, 0.355, 36),
    }
    this.shared = shared

    for (let i = 0; i < SPEAKERS.length; i += 1) {
      const s = buildOne(SPEAKERS[i], i, shared)
      parent.add(s.group)
      this.items.push(s)
    }
    this.applyState()
  }

  // v: { active, kind }  kind 决定警示灯与声波颜色
  setState(v = {}) {
    const nextActive = !!v.active
    const nextKind = v.kind || null
    if (nextActive === this.active && nextKind === this.kind) return
    this.active = nextActive
    this.kind = nextKind
    this.applyState()
  }

  applyState() {
    const color = STATE_COLOR[this.kind] || STATE_COLOR.notice
    for (const s of this.items) {
      s.beaconMat.color.setHex(this.active ? color : 0x7a2e22)
      s.boxLedMat.color.setHex(this.active ? color : 0x3a3f44)
      for (const r of s.rings) {
        r.mat.color.setHex(color)
        r.mesh.visible = this.active
      }
      if (!this.active) {
        s.beaconMat.opacity = 0.32
        s.beacon.scale.setScalar(0.9)
        for (const r of s.rings) r.mat.opacity = 0
      }
    }
  }

  update(dt) {
    this.time += dt
    for (const s of this.items) {
      if (!this.active) continue
      const t = this.time + s.index * 0.43
      const pulse = 0.5 + 0.5 * Math.sin(t * 9.5)
      s.beaconMat.opacity = 0.42 + 0.58 * pulse
      s.beacon.scale.setScalar(0.92 + 0.28 * pulse)
      s.hornMat.emissive.setHex(0x000000)
      for (const r of s.rings) {
        const p = ((t * 0.82 + r.phase) % 1 + 1) % 1
        r.mesh.visible = true
        r.mesh.scale.setScalar(0.7 + p * 4.6)
        r.mesh.position.z = 0.69 + p * 1.75
        r.mat.opacity = Math.pow(1 - p, 1.65) * (0.62 * (0.55 + 0.45 * this.items.length / 4))
      }
    }
  }

  dispose() {
    for (const s of this.items) {
      s.group.removeFromParent()
      for (const d of s.disposables) d.dispose?.()
    }
    const sh = this.shared
    sh.hornGeo.dispose(); sh.ringGeo.dispose(); sh.beaconGeo.dispose()
  }
}
