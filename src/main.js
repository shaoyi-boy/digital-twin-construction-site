import * as THREE from 'three'
import { Viewer } from './core/Viewer.js'
import { AssetLoader } from './core/AssetLoader.js'
import { setupEnvironment } from './scene/Environment.js'
import { SiteBuilder } from './scene/SiteBuilder.js'
import { Surroundings } from './scene/Surroundings.js'
import { Machines } from './scene/Machines.js'
import { Crane } from './scene/Crane.js'
import { SiteGate } from './scene/SiteGate.js'
import { GateWing } from './scene/GateWing.js'
import { TruckShuttle } from './scene/TruckShuttle.js'
import { BuildingDoor } from './scene/BuildingDoor.js'
import { VehicleLights } from './scene/VehicleLights.js'
import { Views } from './scene/Views.js'
import { Risks } from './scene/Risks.js'
import { EmergencySpeakers } from './scene/EmergencySpeakers.js'
import { SiteBroadcast } from './audio/SiteBroadcast.js'
import { SiteAmbience } from './audio/SiteAmbience.js'
import { People, MODEL_FILES as WORKER_MODEL_FILES } from './scene/People.js'
import { RoamController } from './controls/RoamController.js'
import { Selector } from './controls/Selector.js'
import { Hud } from './ui/Hud.js'
import { MODEL_FILES, ROAM_SPAWN } from './config/layout.js'
import { getObjectInfo } from './config/info.js'
import { CONSTRUCTION_PROGRESS } from './scene/InfoScreen.js'
import { fetchMe, setupAccountBar, apiUrl, getApiBase } from './auth/session.js'
import { connectSite } from './api/siteClient.js'

const els = {
  canvas: document.getElementById('viewport'),
  loading: document.getElementById('loading'),
  fill: document.getElementById('loading-fill'),
  text: document.getElementById('loading-text'),
}

async function bootstrap() {
  // 统一登录：未登录或会话过期先跳到登录页
  const sessionUser = await fetchMe()
  if (!sessionUser) {
    location.replace('/login.html')
    return
  }
  setupAccountBar(sessionUser)

  const hud = new Hud()

  const viewer = new Viewer(els.canvas)
  const env = setupEnvironment(viewer)

  // 时间预设，一个按钮切一个时段
  hud.renderTimeButtons(env.list, (key) => {
    env.setTimePreset(key)
    hud.setTimeState(env.activeKey, env.statusText)
  })
  hud.setTimeState(env.activeKey, env.statusText)
  viewer.onUpdate((dt) => env.update(dt))

  // 进度条按模型个数算，不是字节
  const loader = new AssetLoader((loaded, total) => {
    const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0
    els.fill.style.width = `${pct}%`
    els.text.textContent = `${loaded} / ${total}　${pct}%`
  })

  hud.setStatus(`正在加载模型（0/${MODEL_FILES.length}）…`)
  await loader.loadAll(MODEL_FILES)

  // 摆完位置再按包围盒取景
  const builder = new SiteBuilder(viewer, loader)
  const objects = builder.build()

  // 工地应急广播喇叭：4 套实体号角，风险触发/广播播报时闪灯并发出声波环
  const speakers = new EmergencySpeakers(builder.root)
  objects.push(...speakers.items.map((s) => s.group))
  viewer.onUpdate((dt) => speakers.update(dt))
  // 应急广播：先响对应险种的警报，再语音播报危险和撤离/应对措施；解除后播报返岗
  const broadcast = new SiteBroadcast()
  broadcast.onVisual((v) => {
    speakers.setState(v)
    hud.setBroadcastStatus(v.status)
  })
  window.addEventListener('pointerdown', () => broadcast.ensure(), { passive: true })

  if (objects.length) viewer.frameBounds(builder.getBounds())

  // 工地外面的城市，只做远景：地面、路网、楼群、绿化、水面、桥和路上的车
  const city = new Surroundings(viewer, loader)
  viewer.onUpdate((dt) => {
    city.update(dt)
    // 楼里的灯和路灯跟着时段亮灭
    city.setNight(env.nightLevel)
  })

  hud.renderObjectList(objects)
  hud.setStatus(`已加载 ${MODEL_FILES.length} 个模型，场景中共 ${objects.length} 个对象`)

  // 车辆灯光就一个总开关
  const vehicleLights = new VehicleLights(objects)
  hud.bindVehicleLights(() => {
    const on = vehicleLights.toggle()
    hud.setVehicleLightState(on)
  })
  hud.setVehicleLightState(vehicleLights.active)

  // 仓库里补两盏灯，不然漫游进去全黑
  const warehouse = objects.find((o) => o.userData?.label === '临时仓库')
  if (warehouse) {
    for (const dx of [-5.2, 5.2]) {
      const lamp = new THREE.PointLight(0xfff0d8, 26, 20, 2)
      lamp.position.set(warehouse.position.x + dx, 3.6, warehouse.position.z + 1.2)
      builder.root.add(lamp)
    }
  }

  // 自动取景的机位就存成默认视角
  const views = new Views(viewer)
  views.setHomeFromCamera()
  viewer.onUpdate((dt) => views.update(dt))

  // 每台机械一个开关一个倍率
  const machines = new Machines(builder.machines)
  if (machines.available) {
    viewer.onUpdate((dt) => machines.update(dt))
    hud.buildAnimButtons(machines.list, {
      onToggle: (key) => {
        machines.toggle(key)
        hud.setAnimState(machines.list)
      },
      // 只改快慢，别重置相位
      onSpeed: (key, v) => machines.setSpeed(key, v),
    })
  } else {
    hud.buildAnimButtons([], { onToggle: () => {}, onSpeed: () => {} })
  }

  // 回转、变幅、升降共用一条 update，可以同时跑
  const craneObj = objects.find((o) => o.userData?.label === '塔吊')
  let crane = null
  if (craneObj) {
    crane = new Crane(craneObj)
    if (crane.available) {
      hud.setCraneRange(crane.ropeMin, crane.ropeMax)
      hud.setTrolleyRange(crane.trolleyMin, crane.trolleyMax)
      hud.bindCrane({
        onSlew: () => {
          crane.toggleSlew()
          hud.setCraneState(crane.state)
        },
        onTrolley: (m) => {
          crane.setTrolley(m)
          hud.setCraneState(crane.state)
        },
        onHoist: (m) => {
          crane.setHoist(m)
          hud.setCraneState(crane.state)
        },
        onTrolleyAuto: () => {
          crane.toggleTrolleyAuto()
          hud.setCraneState(crane.state)
        },
        onHoistAuto: () => {
          crane.toggleHoistAuto()
          hud.setCraneState(crane.state)
        },
        onSpeed: (key, v) => {
          crane.setSpeed(key, v)
          hud.setCraneState(crane.state)
        },
      })
      viewer.onUpdate((dt) => {
        crane.update(dt)
        // 数值每帧都在变，只能跟着回写
        hud.setCraneState(crane.state)
      })
      hud.setCraneState(crane.state)
    } else {
      hud.disableCrane(crane.warning)
    }
  } else {
    hud.disableCrane('场景中没有塔吊对象')
  }

  // 两扇门各绕自己那侧的铰链转
  const gateObj = objects.find((o) => o.userData?.label === '工地大门')
  let gate = null
  if (gateObj) {
    gate = new SiteGate(gateObj)
    if (gate.available) {
      hud.bindGate({
        onToggle: () => {
          gate.toggle()
          hud.setGateState(gate.state)
        },
        onSpeed: (v) => {
          gate.setSpeed(v)
          hud.setGateState(gate.state)
        },
      })
      viewer.onUpdate((dt) => {
        gate.update(dt)
        hud.setGateState(gate.state)
      })
      hud.setGateState(gate.state)
    } else {
      hud.disableGate(gate.warning)
    }
  } else {
    hud.disableGate('场景中没有大门对象')
  }

  // 闸机挡板单独开合
  let pedGate = null
  if (gateObj) {
    pedGate = new GateWing(gateObj)
    if (pedGate.available) {
      hud.bindPedGate({
        onToggle: () => {
          pedGate.toggle()
          hud.setPedGateState(pedGate.state)
        },
        onSpeed: (v) => {
          pedGate.setSpeed(v)
          hud.setPedGateState(pedGate.state)
        },
      })
      viewer.onUpdate((dt) => {
        pedGate.update(dt)
        hud.setPedGateState(pedGate.state)
      })
      hud.setPedGateState(pedGate.state)
    } else {
      hud.disablePedGate(pedGate.warning)
    }
  } else {
    hud.disablePedGate('场景中没有大门对象')
  }

  // 2 号翻斗车往返：默认停在车位待命，控制面板点运行后出大门上环路跑一圈再回场停车。
  // 大门靠车辆感应自动开合；路上会和城市车辆互相避让。
  const truck2Obj = objects.find((o) => o.userData?.label === '自卸翻斗车 2 号（停放）')
  let truck2 = null
  if (truck2Obj) {
    truck2 = new TruckShuttle(truck2Obj, { gate, city })
    if (truck2.available) {
      hud.bindTruck({
        onToggle: () => {
          truck2.toggle()
          hud.setTruckState(truck2.state)
        },
        onSpeed: (v) => {
          truck2.setSpeed(v)
          hud.setTruckState(truck2.state)
        },
      })
      viewer.onUpdate((dt) => {
        truck2.update(dt)
        hud.setTruckState(truck2.state)
      })
      hud.setTruckState(truck2.state)
    } else {
      hud.disableTruck(truck2.warning)
      console.warn('[TruckShuttle]', truck2.warning)
    }
  } else {
    hud.disableTruck('场景中没有 2 号翻斗车')
  }

  // 4 号楼门扇是代码里生成的，开关独立
  const building4Obj = objects.find((o) => o.userData?.label === '在建楼层 4 号')
  let buildingDoor = null
  if (building4Obj) {
    buildingDoor = new BuildingDoor(building4Obj)
    if (buildingDoor.available) {
      hud.bindBuildingDoor({
        onToggle: () => {
          buildingDoor.toggle()
          hud.setBuildingDoorState(buildingDoor.state)
        },
        onSpeed: (v) => {
          buildingDoor.setSpeed(v)
          hud.setBuildingDoorState(buildingDoor.state)
        },
      })
      viewer.onUpdate((dt) => {
        buildingDoor.update(dt)
        hud.setBuildingDoorState(buildingDoor.state)
      })
      hud.setBuildingDoorState(buildingDoor.state)
    } else {
      hud.disableBuildingDoor(buildingDoor.warning)
    }
  } else {
    hud.disableBuildingDoor('场景中没有 4 号楼')
  }

  // 只有 worker.glb 必需，其他工种缺了就退回普通工人
  let people = null
  for (let attempt = 0; attempt < 10; attempt += 1) {
    for (const file of WORKER_MODEL_FILES) {
      if (loader.cache.has(file)) continue
      try {
        await loader.load(file)
      } catch {
        // 模型还没生成好，下一轮再试
      }
    }
    if (loader.cache.has('worker.glb')) break
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  if (loader.cache.has('worker.glb')) {
    people = new People(viewer, loader)
    if (people.available) {
      viewer.onUpdate((dt) => people.update(dt))
    } else {
      hud.disablePeople(people.warning)
      people = null
    }
  } else {
    console.warn('[人员] 未找到 public/models/worker.glb，人员系统置灰')
    hud.disablePeople('worker.glb 未就绪，人员系统暂不可用')
  }

  // 三种风险可以叠着开
  const risks = new Risks(viewer, {
    root: builder.root,
    machines,
    // 失火后自动展开的处置（7/11/15/19/23 秒）也进广播，面板同步刷新
    onAutoMeasure: (key) => {
      refreshRisks()
      refreshPeople()
      broadcast.measure(key)
    },
    // 明火扑灭但还没解除时，广播排烟警戒提示
    onFireExtinguished: () => {
      refreshRisks()
      refreshPeople()
      broadcast.fireOut()
    },
    // 余烟散尽后自动解除火情：刷新面板、播报解除并让自动处置撤掉，人员随之返岗
    onFireResolved: () => {
      refreshRisks()
      refreshPeople()
      broadcast.resolve(risks)
    },
  })
  viewer.onUpdate((dt) => risks.update(dt))

  // 施工环境音效：按场景里真实的机械、塔吊、车辆和作业区合成，跟风险、疏散和应急广播联动
  const ambience = new SiteAmbience({
    viewer,
    machines: machines.available ? machines : null,
    crane: crane && crane.available ? crane : null,
    truck2: truck2 && truck2.available ? truck2 : null,
    risks,
    broadcast,
  })
  viewer.onUpdate((dt) => ambience.update(dt))
  window.addEventListener('pointerdown', () => ambience.ensure(), { passive: true })
  hud.bindSiteSound(() => {
    const on = ambience.toggle()
    hud.setSiteSoundState(on)
  })
  hud.setSiteSoundState(ambience.enabled)

  const refreshPeople = () => {
    if (!people) return
    hud.updatePeople(people.getStats(), {
      tempC: env.temperatureC,
      riskText: risks.statusText,
      zoneTemps: risks.zoneHeat,
    })
  }
  const refreshRisks = () => {
    hud.setRiskState(risks.list)
    hud.setRiskStatus(risks.statusText)
    hud.setMeasureState(risks.measures)
  }

  // 隐藏只改可见性，人数统计照旧
  if (people) {
    hud.bindPeopleVisibility(() => {
      people.toggleVisible()
      hud.setPeopleVisible(people.visible)
      refreshPeople()
    })
    hud.setPeopleVisible(people.visible)
  }

  hud.renderRiskButtons(risks.list, (key) => {
    broadcast.ensure()
    risks.toggle(key)
    refreshRisks()
    refreshPeople()
    if (risks.activeMap[key]) broadcast.triggerRisk(key)
    else broadcast.resolve(risks)
  })
  hud.renderMeasureButtons(risks.measures, (key) => {
    broadcast.ensure()
    const on = risks.toggleMeasure(key)
    refreshRisks()
    refreshPeople()
    if (on) broadcast.measure(key)
  })
  hud.bindRiskClear(() => {
    broadcast.ensure()
    const hadActive = risks.anyActive || risks.measures.some((m) => m.active)
    risks.clear()
    refreshRisks()
    refreshPeople()
    if (hadActive) broadcast.resolve(risks)
  })
  hud.setRiskStatus(risks.statusText)

  // 热浪强度每帧跟着火走，疏散只在分区变化时重算
  let hazardSig = ''
  const applyLinkage = () => {
    env.setHeat(risks.fireHeat)
    if (!people) return
    const evacOn = risks.measureMap.get('evac').active
    const hz = risks.hazardZones
    const sig = evacOn ? 'ALL' : hz.slice().sort().join(',')
    if (sig === hazardSig) return
    hazardSig = sig
    if (evacOn) people.setHazard('all')
    else if (hz.length) people.setHazard(hz)
    else people.returnAll()
    refreshPeople()
  }
  viewer.onUpdate(() => applyLinkage())

  // 面板一秒刷一次就够
  let panelAcc = 0
  viewer.onUpdate((dt) => {
    panelAcc += dt
    if (panelAcc >= 1) {
      panelAcc -= 1
      refreshRisks()
      refreshPeople()
    }
  })
  refreshRisks()
  refreshPeople()

  // ---------- 与后端联动：管理员在后台的操作实时同步到所有前端 ----------
  // 普通用户在本页的控制只影响本机；只有后台下发的全局风险/处置/进度才会同步过来
  const infoScreen = objects.find((o) => o.userData?.source === 'infoscreen')
  const applyProgress = (progress) => {
    if (!progress) return
    CONSTRUCTION_PROGRESS.overall = progress.overall
    CONSTRUCTION_PROGRESS.floorsDone = progress.floorsDone
    CONSTRUCTION_PROGRESS.floorsTotal = progress.floorsTotal
    CONSTRUCTION_PROGRESS.planDays = progress.planDays
    CONSTRUCTION_PROGRESS.daysDone = progress.daysDone
    CONSTRUCTION_PROGRESS.node = progress.node
    CONSTRUCTION_PROGRESS.buildings = (progress.buildings || []).map((b) => ({
      name: b.name,
      sub: b.sub ?? b.stage ?? '',
      pct: b.pct,
      color: b.color || '#4fd8c4',
    }))
    infoScreen?.userData?.redraw?.()
  }

  let remoteHydrated = false
  let remoteVersion = -1
  let remoteRiskSig = ''
  const applyRemoteState = (state) => {
    if (!state || typeof state.version !== 'number') return
    if (state.version < remoteVersion) return
    remoteVersion = state.version
    const hydrate = !remoteHydrated
    remoteHydrated = true
    const riskState = state.risk || {}
    const wantRisks = riskState.risks || {}
    const wantMeasures = riskState.measures || {}
    const sig = JSON.stringify([wantRisks, wantMeasures])
    const riskChanged = hydrate || sig !== remoteRiskSig
    remoteRiskSig = sig

    if (riskChanged) {
      const activatedRisks = []
      for (const key of ['fire', 'power', 'machine']) {
        if (wantRisks[key] === undefined) continue
        if (risks.setRisk(key, !!wantRisks[key]) && wantRisks[key]) activatedRisks.push(key)
      }
      const activatedMeasures = []
      for (const key of ['plan', 'evac', 'cordon', 'spray', 'powercut']) {
        if (wantMeasures[key] === undefined) continue
        if (risks.setMeasure(key, !!wantMeasures[key]) && wantMeasures[key]) activatedMeasures.push(key)
      }
      if (hydrate) {
        // 页面加载时只恢复现场画面，不补播历史警报
        if (!risks.anyActive && !risks.measures.some((m) => m.active)) broadcast.allClear()
      } else {
        for (const key of activatedRisks) {
          broadcast.ensure()
          broadcast.triggerRisk(key)
        }
        for (const key of activatedMeasures) {
          broadcast.ensure()
          broadcast.measure(key)
        }
        if (!risks.anyActive && !risks.measures.some((m) => m.active)) broadcast.resolve(risks)
      }
    }
    if (state.progress) applyProgress(state.progress)
    refreshRisks()
    refreshPeople()
  }

  const siteSocket = connectSite({
    base: getApiBase(),
    onState: applyRemoteState,
    onNotice: (payload) => {
      if (!payload?.text) return
      broadcast.ensure()
      broadcast.announce(payload.text)
    },
  })

  // 建连前先拉一次快照，页面不必等 WebSocket 才显示后台维护过的进度
  fetch(apiUrl('/api/site/snapshot'), { credentials: 'include' })
    .then((res) => (res.ok ? res.json() : null))
    .then((snap) => { if (snap) applyRemoteState(snap) })
    .catch(() => {})

  const roam = new RoamController(viewer, {
    siteRoot: builder.root,
    // 街区楼体的碰撞外轮廓，走出围挡后靠它挡人
    city,
    spawn: ROAM_SPAWN.position,
    yaw: ROAM_SPAWN.yaw,
    // 界面别反过来查三维，状态靠回调往外推
    onStateChange: (controller) => {
      hud.setMode(controller.active ? 'roam' : 'orbit', controller.isLocked)
    },
  })
  viewer.onUpdate((dt) => roam.update(dt))

  hud.bindModeButtons((mode) => {
    if (mode === 'roam') roam.enter()
    else roam.exit()
  })
  hud.bindOverlayClick(() => roam.lockPointer())
  // Esc 解锁之后，点画面能接着漫游
  els.canvas.addEventListener('click', () => {
    if (roam.active && !roam.isLocked) roam.lockPointer()
  })
  hud.setMode('orbit')

  // 飞视角前先退漫游，不然两边抢相机
  hud.renderViewButtons([{ key: 'home', label: '默认视角' }, ...views.list], (key) => {
    if (roam.active) roam.exit()
    hud.setViewActive(views.go(key))
  })
  hud.setViewActive(views.activeKey)

  // 漫游模式下不响应点选
  const selector = new Selector(viewer, {
    root: builder.root,
    isEnabled: () => !roam.active,
    onPick: (obj) => {
      if (!obj) {
        hud.hideInfo()
        return
      }
      const info = getObjectInfo(obj.userData?.source, obj.userData?.label)
      info.pos = [Math.round(obj.position.x), Math.round(obj.position.z)]
      hud.showInfo(info)
    },
  })
  viewer.onUpdate(() => selector.update())
  hud.bindInfoClose(() => selector.clear())

  // 恢复默认，都走各模块自己的接口，别直接改数值硬切
  const resetAll = () => {
    env.setTimePreset('noon')
    hud.setTimeState(env.activeKey, env.statusText)

    if (roam.active) roam.exit()

    hud.setViewActive(views.go('home'))

    risks.clear()
    refreshRisks()
    broadcast.reset()

    // 停机之外速度也得回 1.0×
    machines.stopAll()
    for (const rig of machines.rigs) machines.setSpeed(rig.key, 1)
    hud.setAnimState(machines.list)

    vehicleLights.off()
    hud.setVehicleLightState(vehicleLights.active)

    if (crane && crane.available) {
      crane.reset()
      hud.setCraneState(crane.state)
    }

    if (gate && gate.available) {
      gate.reset()
      hud.setGateState(gate.state)
    }

    if (truck2 && truck2.available) {
      truck2.reset()
      hud.setTruckState(truck2.state)
    }

    if (buildingDoor && buildingDoor.available) {
      buildingDoor.reset()
      hud.setBuildingDoorState(buildingDoor.state)
    }

    if (pedGate && pedGate.available) {
      pedGate.reset()
      hud.setPedGateState(pedGate.state)
    }

    if (people) {
      people.reset()
      hud.setPeopleVisible(people.visible)
      hazardSig = ''
      refreshPeople()
    }
    env.setHeat(0)
  }
  hud.bindResetDefaults(resetAll)

  els.loading.classList.add('is-hidden')
  viewer.start()

  // 关闭/刷新页面时收掉警报声、语音和施工环境音效
  window.addEventListener('beforeunload', () => {
    broadcast.dispose()
    ambience.dispose()
  })

  // 控制台里调参用
  window.__site__ = {
    viewer, env, loader, builder, city, machines, crane, gate, pedGate, buildingDoor, truck2, vehicleLights, views,
    risks, people, roam, selector, hud, objects, speakers, broadcast, ambience, siteSocket, sessionUser,
    // 测试脚本会手动调这两个推进联动
    refreshRisks, refreshPeople, syncLinkage: applyLinkage,
  }
}

function showError(error) {
  console.error('[场景初始化失败]', error)
  els.loading.innerHTML = `
    <div class="loading-box">
      <p class="loading-title">加载失败</p>
      <p class="loading-error">${String(error?.message || error)}</p>
      <p class="loading-error" style="margin-top:14px;color:#8fa7bd">
        常见原因：<br>
        · 模型没有放进 public/models 目录<br>
        · 端口被占用或开发服务器未启动
      </p>
    </div>`
}

bootstrap().catch(showError)
