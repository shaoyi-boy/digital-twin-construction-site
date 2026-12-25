// 这里只碰 DOM，三维那边主动把状态推过来
export class Hud {
  constructor() {
    this.status = document.getElementById('hud-status')
    this.hint = document.getElementById('hint-text')
    this.crosshair = document.getElementById('crosshair')
    this.overlay = document.getElementById('roam-overlay')
    this.btnOrbit = document.getElementById('btn-orbit')
    this.btnRoam = document.getElementById('btn-roam')

    // 时间环境
    this.timeButtons = document.getElementById('time-buttons')
    this.timeBtnMap = new Map()
    this.timeStatus = document.getElementById('time-status')

    this.viewButtons = document.getElementById('view-buttons')
    this.viewBtnMap = new Map()

    this.animPanel = document.getElementById('anim-panel')
    this.animButtons = document.getElementById('anim-buttons')
    this.animBtnMap = new Map()

    this.btnVehicleLights = document.getElementById('btn-vehicle-lights')
    this.btnSiteSound = document.getElementById('btn-site-sound')

    // 风险模拟
    this.riskButtons = document.getElementById('risk-buttons')
    this.riskBtnMap = new Map()
    this.riskStatus = document.getElementById('risk-status')
    this.btnRiskClear = document.getElementById('risk-clear')
    this.riskBanner = document.getElementById('risk-banner')
    // 处置措施
    this.measureButtons = document.getElementById('risk-measures')
    this.measureBtnMap = new Map()

    // 人员面板
    this.peoplePanel = document.getElementById('people-panel')
    this.peopleTotal = document.getElementById('people-total')
    this.peopleSummary = document.getElementById('people-summary')
    this.peopleTemp = document.getElementById('people-temp')
    this.peopleRisk = document.getElementById('people-risk')
    this.peopleZones = document.getElementById('people-zones')
    this.peopleModels = document.getElementById('people-models')
    this.peopleNote = document.getElementById('people-note')
    this.btnPeopleVisible = document.getElementById('people-visible')
    this.peopleOnSite = document.getElementById('people-onsite')
    this.peopleEvac = document.getElementById('people-evac')
    this.peopleSafe = document.getElementById('people-safe')
    this.peopleReturn = document.getElementById('people-return')
    // 应急广播状态行（风险处置区）
    this.broadcastStatus = document.getElementById('broadcast-status')

    // 塔吊：回转 / 变幅 / 升降
    this.cranePanel = document.getElementById('crane-panel')
    this.btnCraneSlew = document.getElementById('crane-slew')
    this.craneTrolley = document.getElementById('crane-trolley')
    this.craneTrolleyValue = document.getElementById('crane-trolley-value')
    this.btnCraneTrolleyAuto = document.getElementById('crane-trolley-auto')
    this.craneHoist = document.getElementById('crane-hoist')
    this.craneHoistValue = document.getElementById('crane-hoist-value')
    this.btnCraneAuto = document.getElementById('crane-auto')
    this.craneStatus = document.getElementById('crane-status')
    this.craneSpeed = {
      slew: document.getElementById('crane-speed-slew'),
      trolley: document.getElementById('crane-speed-trolley'),
      hoist: document.getElementById('crane-speed-hoist'),
    }
    this.craneSpeedValue = {
      slew: document.getElementById('crane-speed-slew-value'),
      trolley: document.getElementById('crane-speed-trolley-value'),
      hoist: document.getElementById('crane-speed-hoist-value'),
    }

    this.btnReset = document.getElementById('btn-reset')

    // 控制台显示/隐藏
    this.sidePanel = document.getElementById('side-panel')
    this.btnPanelHide = document.getElementById('btn-panel-hide')
    this.btnPanelShow = document.getElementById('btn-panel-show')
    this.setupPanelCollapse()

    // 顶部信息栏显示/隐藏
    this.topbar = document.getElementById('hud-top')
    this.btnTopbarHide = document.getElementById('btn-topbar-hide')
    this.btnTopbarShow = document.getElementById('btn-topbar-show')
    this.setupTopbarCollapse()

    // 三套门：工地大门、4 号楼、人行闸机
    this.gatePanel = document.getElementById('gate-panel')
    this.btnGate = document.getElementById('gate-toggle')
    this.gateSpeed = document.getElementById('gate-speed')
    this.gateSpeedValue = document.getElementById('gate-speed-value')
    this.gateStatus = document.getElementById('gate-status')

    this.bdoorPanel = document.getElementById('bdoor-panel')
    this.btnBdoor = document.getElementById('bdoor-toggle')
    this.bdoorSpeed = document.getElementById('bdoor-speed')
    this.bdoorSpeedValue = document.getElementById('bdoor-speed-value')
    this.bdoorStatus = document.getElementById('bdoor-status')

    this.pedPanel = document.getElementById('ped-panel')
    this.btnPed = document.getElementById('ped-toggle')
    this.pedSpeed = document.getElementById('ped-speed')
    this.pedSpeedValue = document.getElementById('ped-speed-value')
    this.pedStatus = document.getElementById('ped-status')

    // 2 号翻斗车往返
    this.truckPanel = document.getElementById('truck-panel')
    this.btnTruck = document.getElementById('truck-toggle')
    this.truckSpeed = document.getElementById('truck-speed')
    this.truckSpeedValue = document.getElementById('truck-speed-value')
    this.truckStatus = document.getElementById('truck-status')
    // 页面还缓存着旧 HTML 时未必有这块 DOM，缺了就现场补一个，保证控制面板始终出现
    if (!this.truckPanel) this.buildTruckPanel()

    this.objectBlock = document.getElementById('object-block')
    this.objectCount = document.getElementById('object-count')
    this.list = document.getElementById('object-list')

    // 折叠状态存个 Map 就行，刷新就回默认
    this.sectionMap = new Map()
    this.setupSections()

    this.infoCard = document.getElementById('info-card')
    this.infoTitle = document.getElementById('info-title')
    this.infoType = document.getElementById('info-type')
    this.infoBody = document.getElementById('info-body')
    this.btnInfoClose = document.getElementById('info-close')

    // 初始值也把滑块填充画出来
    for (const el of document.querySelectorAll('#side-panel input[type="range"]')) {
      setRangeFill(el)
      el.addEventListener('input', () => setRangeFill(el))
    }
  }

  setStatus(text) {
    this.status.textContent = text
  }

  buildTruckPanel() {
    const host = document.querySelector('#anim-panel .section-body')
    if (!host) return
    const el = document.createElement('div')
    el.className = 'door-item'
    el.id = 'truck-panel'
    el.innerHTML = `
      <div class="door-head">
        <span class="door-name">2 号翻斗车往返</span>
        <button type="button" class="ctrl-toggle compact" id="truck-toggle" aria-pressed="false">
          <span class="toggle-dot" aria-hidden="true"></span>
          <span class="btn-state">已暂停</span>
        </button>
      </div>
      <div class="slider-row">
        <span class="field-label">速度</span>
        <input type="range" id="truck-speed" min="0.2" max="3" step="0.1" value="1" aria-label="翻斗车行驶速度倍率" />
        <span class="field-value" id="truck-speed-value">1.0×</span>
      </div>
      <p class="status-line" id="truck-status">—</p>`
    host.appendChild(el)
    this.truckPanel = el
    this.btnTruck = el.querySelector('#truck-toggle')
    this.truckSpeed = el.querySelector('#truck-speed')
    this.truckSpeedValue = el.querySelector('#truck-speed-value')
    this.truckStatus = el.querySelector('#truck-status')
  }

  // 隐藏/展开整块 HUD，隐藏后角落保留小按钮可随时恢复
  bindHudCollapse(panel, hideBtn, showBtn) {
    if (!panel || !hideBtn || !showBtn) return

    const setHidden = (hidden) => {
      panel.hidden = hidden
      showBtn.hidden = !hidden
      const expanded = String(!hidden)
      hideBtn.setAttribute('aria-expanded', expanded)
      showBtn.setAttribute('aria-expanded', expanded)
    }

    hideBtn.addEventListener('click', () => {
      setHidden(true)
      showBtn.focus({ preventScroll: true })
    })

    showBtn.addEventListener('click', () => {
      setHidden(false)
      hideBtn.focus({ preventScroll: true })
    })
  }

  setupPanelCollapse() {
    this.bindHudCollapse(this.sidePanel, this.btnPanelHide, this.btnPanelShow)
  }

  setupTopbarCollapse() {
    this.bindHudCollapse(this.topbar, this.btnTopbarHide, this.btnTopbarShow)
  }

  // 标题点一下收起，状态只放内存里
  setupSections() {
    const sections = document.querySelectorAll('#side-panel .panel-section')
    for (const section of sections) {
      const head = section.querySelector('.section-head')
      const body = section.querySelector('.section-body')
      if (!head || !body) continue

      const key = head.dataset.section || section.id || `section-${this.sectionMap.size}`
      const setCollapsed = (collapsed) => {
        body.classList.toggle('is-collapsed', collapsed)
        head.classList.toggle('is-collapsed', collapsed)
        head.setAttribute('aria-expanded', String(!collapsed))
      }

      // body 的 class 才是准的，箭头和 aria 跟着它对
      setCollapsed(body.classList.contains('is-collapsed'))
      head.addEventListener('click', () => {
        setCollapsed(!body.classList.contains('is-collapsed'))
      })
      this.sectionMap.set(key, { head, body, setCollapsed })
    }
  }

  bindResetDefaults(handler) {
    if (this.btnReset) this.btnReset.addEventListener('click', handler)
  }

  renderObjectList(objects) {
    const counts = new Map()
    for (const obj of objects) {
      const label = obj.userData?.label || obj.name || '未命名'
      counts.set(label, (counts.get(label) || 0) + 1)
    }

    this.list.innerHTML = [...counts.entries()]
      .map(([label, count]) => `<li><span>${label}</span><em>×${count}</em></li>`)
      .join('')
    if (this.objectCount) this.objectCount.textContent = String(objects.length)
  }

  renderTimeButtons(items, handler) {
    this.timeButtons.innerHTML = ''
    this.timeBtnMap.clear()
    for (const item of items) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tool-btn'
      btn.textContent = item.label
      btn.dataset.key = item.key
      btn.addEventListener('click', () => handler(item.key))
      this.timeButtons.appendChild(btn)
      this.timeBtnMap.set(item.key, btn)
    }
  }

  setTimeState(activeKey, text) {
    for (const [k, btn] of this.timeBtnMap) btn.classList.toggle('is-active', k === activeKey)
    if (this.timeStatus) this.timeStatus.textContent = text
  }

  bindVehicleLights(handler) {
    this.btnVehicleLights.addEventListener('click', handler)
  }

  setVehicleLightState(active) {
    setToggle(this.btnVehicleLights, active, '开', '关')
  }

  bindSiteSound(handler) {
    if (this.btnSiteSound) this.btnSiteSound.addEventListener('click', handler)
  }

  setSiteSoundState(active) {
    setToggle(this.btnSiteSound, active, '开', '关')
  }

  renderViewButtons(items, handler) {
    this.viewButtons.innerHTML = ''
    this.viewBtnMap.clear()
    for (const item of items) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tool-btn'
      btn.textContent = item.label
      btn.dataset.key = item.key
      btn.addEventListener('click', () => handler(item.key))
      this.viewButtons.appendChild(btn)
      this.viewBtnMap.set(item.key, btn)
    }
  }

  setViewActive(key) {
    for (const [k, btn] of this.viewBtnMap) btn.classList.toggle('is-active', k === key)
  }

  // 锁定了才显示准星，解锁就弹暂停遮罩
  setMode(mode, locked = false) {
    const roaming = mode === 'roam'

    this.btnOrbit.classList.toggle('is-active', !roaming)
    this.btnRoam.classList.toggle('is-active', roaming)
    this.crosshair.hidden = !(roaming && locked)
    this.overlay.hidden = !(roaming && !locked)

    // 按键单独做成键帽，扫一眼就能找到
    this.hint.innerHTML = roaming
      ? [
          ['W A S D', '移动'],
          ['Shift', '加速'],
          ['空格', '跳跃'],
          ['Esc', '暂停'],
        ]
          .map(([key, text]) => `<span class="hint-item"><kbd>${key}</kbd>${text}</span>`)
          .join('')
      : [
          ['左键', '查看 / 旋转'],
          ['滚轮', '缩放'],
          ['右键', '平移'],
        ]
          .map(([key, text]) => `<span class="hint-item"><kbd>${key}</kbd>${text}</span>`)
          .join('')
  }

  bindModeButtons(handler) {
    this.btnOrbit.addEventListener('click', () => handler('orbit'))
    this.btnRoam.addEventListener('click', () => handler('roam'))
  }

  // handlers 里是 onToggle / onSpeed；按工种分组，一台设备只占一行
  buildAnimButtons(items, handlers) {
    this.animButtons.innerHTML = ''
    this.animBtnMap = new Map()
    this.animRowMap = new Map()
    this.animSpeedMap = new Map()
    this.animSpeedValueMap = new Map()
    this.animPanel.hidden = items.length === 0

    const groups = [
      ['excavator', '挖掘机'],
      ['truck', '自卸车'],
      ['mixer', '搅拌车'],
    ]

    for (const [kind, title] of groups) {
      const list = items.filter((item) => item.kind === kind)
      if (!list.length) continue

      const group = document.createElement('div')
      group.className = 'mach-group'

      const label = document.createElement('p')
      label.className = 'group-label'
      label.textContent = title
      group.appendChild(label)

      for (const item of list) {
        const row = document.createElement('div')
        row.className = 'mach-row'

        const toggle = document.createElement('button')
        toggle.type = 'button'
        toggle.className = 'mach-switch'
        toggle.setAttribute('aria-label', `${item.label} 启停`)
        toggle.addEventListener('click', () => handlers.onToggle(item.key))

        const name = document.createElement('span')
        name.className = 'mach-name'
        name.title = item.label
        name.textContent = item.short || item.label

        const range = document.createElement('input')
        range.type = 'range'
        range.className = 'mach-range'
        range.min = '0.2'
        range.max = '3'
        range.step = '0.1'
        range.value = String(item.speed ?? 1)
        range.setAttribute('aria-label', `${item.label} 速度倍率`)

        const value = document.createElement('span')
        value.className = 'mach-speed'
        value.textContent = formatSpeed(item.speed ?? 1)

        range.addEventListener('input', () => {
          const v = Number(range.value)
          value.textContent = formatSpeed(v)
          setRangeFill(range)
          handlers.onSpeed(item.key, v)
        })

        row.append(toggle, name, range, value)
        group.appendChild(row)

        this.animBtnMap.set(item.key, toggle)
        this.animRowMap.set(item.key, row)
        this.animSpeedMap.set(item.key, range)
        this.animSpeedValueMap.set(item.key, value)
      }

      this.animButtons.appendChild(group)
    }

    this.setAnimState(items)
  }

  setAnimState(items) {
    for (const item of items) {
      const toggle = this.animBtnMap.get(item.key)
      if (toggle) {
        toggle.classList.toggle('is-active', !!item.running)
        toggle.setAttribute('aria-pressed', String(!!item.running))
      }
      this.animRowMap?.get(item.key)?.classList.toggle('is-off', !item.running)

      const range = this.animSpeedMap?.get(item.key)
      const value = this.animSpeedValueMap?.get(item.key)
      if (range && document.activeElement !== range) {
        range.value = String(item.speed ?? 1)
        setRangeFill(range)
      }
      if (value) value.textContent = formatSpeed(item.speed ?? 1)
    }
  }

  bindCrane(handlers) {
    this.btnCraneSlew.addEventListener('click', handlers.onSlew)
    this.craneTrolley.addEventListener('input', (e) => handlers.onTrolley(Number(e.target.value)))
    this.craneHoist.addEventListener('input', (e) => handlers.onHoist(Number(e.target.value)))
    this.btnCraneTrolleyAuto.addEventListener('click', handlers.onTrolleyAuto)
    this.btnCraneAuto.addEventListener('click', handlers.onHoistAuto)
    for (const key of ['slew', 'trolley', 'hoist']) {
      const el = this.craneSpeed[key]
      if (el) el.addEventListener('input', () => handlers.onSpeed(key, Number(el.value)))
    }
  }

  // 量程是三维那边算好了传进来的
  setCraneRange(min, max) {
    this.craneHoist.min = String(min)
    this.craneHoist.max = String(max)
  }

  // 幅度按大臂长度算，别写死
  setTrolleyRange(min, max) {
    this.craneTrolley.min = String(min)
    this.craneTrolley.max = String(max)
  }

  setCraneState(s) {
    setToggle(this.btnCraneSlew, s.slewOn, '运行', '停')

    // 正在拖的时候别回写，不然滑块会跳
    if (document.activeElement !== this.craneTrolley) {
      setRangeValue(this.craneTrolley, Number(s.trolleyR.toFixed(1)))
    }
    setText(this.craneTrolleyValue, `${s.trolleyR.toFixed(1)} m`)

    if (document.activeElement !== this.craneHoist) {
      setRangeValue(this.craneHoist, Number(s.ropeLen.toFixed(1)))
    }
    setText(this.craneHoistValue, `${s.ropeLen.toFixed(1)} m`)

    setToggle(this.btnCraneTrolleyAuto, !!s.trolleyAuto, '自动', '手动')
    setToggle(this.btnCraneAuto, !!s.hoistAuto, '自动', '手动')

    if (s.mul) {
      for (const key of ['slew', 'trolley', 'hoist']) {
        const el = this.craneSpeed[key]
        if (el && document.activeElement !== el) {
          setRangeValue(el, s.mul[key])
        }
        setText(this.craneSpeedValue[key], formatSpeed(s.mul[key]))
      }
    }

    setText(
      this.craneStatus,
      `回转 ${s.slewDeg.toFixed(1)}° · ${s.slewSpeed.toFixed(2)}°/s` +
        ` · 幅度 ${s.trolleyR.toFixed(1)} m · 绳长 ${s.ropeLen.toFixed(1)} m` +
        ` · 钩高 ${s.hookHeight.toFixed(1)} m`
    )
  }

  disableCrane(reason) {
    this.cranePanel.classList.add('is-disabled')
    const disabled = [
      this.btnCraneSlew, this.craneTrolley, this.craneHoist,
      this.btnCraneTrolleyAuto, this.btnCraneAuto,
      this.craneSpeed.slew, this.craneSpeed.trolley, this.craneSpeed.hoist,
    ]
    for (const el of disabled) {
      if (el) el.disabled = true
    }
    this.craneStatus.textContent = reason || '塔吊动画不可用'
  }

  bindGate(handlers) {
    this.btnGate.addEventListener('click', handlers.onToggle)
    this.gateSpeed.addEventListener('input', () => handlers.onSpeed(Number(this.gateSpeed.value)))
  }

  setGateState(s) {
    setToggle(this.btnGate, s.open, '打开', '关闭')

    if (document.activeElement !== this.gateSpeed) {
      setRangeValue(this.gateSpeed, s.speed)
    }
    setText(this.gateSpeedValue, formatSpeed(s.speed))

    setText(
      this.gateStatus,
      `扇角 ${s.deg.toFixed(1)}° · 限位 ${s.maxDeg}°${s.sensorOpen ? ' · 车辆感应' : ''}`
    )
  }

  disableGate(reason) {
    this.gatePanel.classList.add('is-disabled')
    if (this.btnGate) this.btnGate.disabled = true
    if (this.gateSpeed) this.gateSpeed.disabled = true
    this.gateStatus.textContent = reason || '大门动画不可用'
  }

  bindTruck(handlers) {
    this.btnTruck?.addEventListener('click', handlers.onToggle)
    this.truckSpeed?.addEventListener('input', () => handlers.onSpeed(Number(this.truckSpeed.value)))
  }

  setTruckState(s) {
    setToggle(this.btnTruck, s.running, '运行中', '已暂停')
    if (this.truckSpeed && document.activeElement !== this.truckSpeed) {
      setRangeValue(this.truckSpeed, s.speedScale)
    }
    setText(this.truckSpeedValue, formatSpeed(s.speedScale))
    setText(this.truckStatus, s.text || '—')
  }

  disableTruck(reason) {
    this.truckPanel?.classList.add('is-disabled')
    if (this.btnTruck) this.btnTruck.disabled = true
    if (this.truckSpeed) this.truckSpeed.disabled = true
    if (this.truckStatus) this.truckStatus.textContent = reason || '2 号翻斗车不可用'
  }

  // 跟工地大门一套逻辑
  bindBuildingDoor(handlers) {
    this.btnBdoor.addEventListener('click', handlers.onToggle)
    this.bdoorSpeed.addEventListener('input', () => handlers.onSpeed(Number(this.bdoorSpeed.value)))
  }

  setBuildingDoorState(s) {
    setToggle(this.btnBdoor, s.open, '打开', '关闭')

    if (document.activeElement !== this.bdoorSpeed) {
      setRangeValue(this.bdoorSpeed, s.speed)
    }
    setText(this.bdoorSpeedValue, formatSpeed(s.speed))

    setText(this.bdoorStatus, `扇角 ${s.deg.toFixed(1)}° · 限位 ${s.maxDeg}°`)
  }

  disableBuildingDoor(reason) {
    this.bdoorPanel.classList.add('is-disabled')
    if (this.btnBdoor) this.btnBdoor.disabled = true
    if (this.bdoorSpeed) this.bdoorSpeed.disabled = true
    this.bdoorStatus.textContent = reason || '4 号楼大门动画不可用'
  }

  bindPedGate(handlers) {
    this.btnPed.addEventListener('click', handlers.onToggle)
    this.pedSpeed.addEventListener('input', () => handlers.onSpeed(Number(this.pedSpeed.value)))
  }

  setPedGateState(s) {
    setToggle(this.btnPed, s.open, '打开', '关闭')

    if (document.activeElement !== this.pedSpeed) {
      setRangeValue(this.pedSpeed, s.speed)
    }
    setText(this.pedSpeedValue, formatSpeed(s.speed))

    setText(this.pedStatus, `扇角 ${s.deg.toFixed(1)}° · 限位 ${s.maxDeg}°`)
  }

  disablePedGate(reason) {
    this.pedPanel.classList.add('is-disabled')
    if (this.btnPed) this.btnPed.disabled = true
    if (this.pedSpeed) this.pedSpeed.disabled = true
    this.pedStatus.textContent = reason || '人行通道闸机动画不可用'
  }

  renderRiskButtons(items, handler) {
    this.riskButtons.innerHTML = ''
    this.riskBtnMap.clear()
    for (const item of items) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tool-btn risk-btn'
      btn.textContent = item.label
      btn.dataset.key = item.key
      btn.addEventListener('click', () => handler(item.key))
      this.riskButtons.appendChild(btn)
      this.riskBtnMap.set(item.key, btn)
    }
    this.setRiskState(items)
  }

  // 告警条只在有风险时才露出来
  setRiskState(items) {
    for (const item of items) {
      const btn = this.riskBtnMap.get(item.key)
      if (btn) btn.classList.toggle('is-active', item.active)
    }

    const active = items.filter((item) => item.active)
    this.riskBanner.hidden = active.length === 0
    this.riskBanner.innerHTML = active.length
      ? `<span class="risk-banner-dot"></span>风险模拟进行中　${active
          .map((item) => item.label)
          .join('　·　')}`
      : ''
  }

  setRiskStatus(text) {
    if (this.riskStatus) this.riskStatus.textContent = text
  }

  // 应急广播状态行：待命 / 火警播报 / 警报解除…
  setBroadcastStatus(text) {
    if (!this.broadcastStatus) return
    const label = (text || '待命').replace(/^应急广播\s*[·•]\s*/, '')
    this.broadcastStatus.textContent = `应急广播：${label}`
    this.broadcastStatus.classList.toggle('is-live', label !== '待命')
  }

  bindRiskClear(handler) {
    this.btnRiskClear.addEventListener('click', handler)
  }

  renderMeasureButtons(items, handler) {
    if (!this.measureButtons) return
    this.measureButtons.innerHTML = ''
    this.measureBtnMap.clear()
    for (const item of items) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tool-btn measure-btn'
      btn.textContent = item.label
      btn.dataset.key = item.key
      btn.addEventListener('click', () => handler(item.key))
      this.measureButtons.appendChild(btn)
      this.measureBtnMap.set(item.key, btn)
    }
    this.setMeasureState(items)
  }

  setMeasureState(items) {
    for (const item of items) {
      const btn = this.measureBtnMap.get(item.key)
      if (btn) btn.classList.toggle('is-active', item.active)
    }
  }

  // 人员模型没起来就把整块置灰
  disablePeople(reason) {
    if (!this.peoplePanel) return
    this.peoplePanel.classList.add('is-disabled')
    if (this.peopleZones) this.peopleZones.innerHTML = ''
    if (this.peopleModels) this.peopleModels.textContent = reason || '人员系统不可用'
    if (this.peopleOnSite) this.peopleOnSite.textContent = '—'
    if (this.peopleEvac) this.peopleEvac.textContent = '—'
    if (this.peopleSafe) this.peopleSafe.textContent = '—'
    if (this.peopleReturn) this.peopleReturn.textContent = '—'
    if (this.peopleRisk) this.peopleRisk.textContent = '—'
    if (this.peopleTemp) this.peopleTemp.textContent = '—'
    if (this.peopleTotal) this.peopleTotal.textContent = '0'
    if (this.btnPeopleVisible) this.btnPeopleVisible.disabled = true
  }

  bindPeopleVisibility(handler) {
    if (this.btnPeopleVisible) this.btnPeopleVisible.addEventListener('click', handler)
  }

  setPeopleVisible(visible) {
    setToggle(this.btnPeopleVisible, visible, '显示', '隐藏')
  }

  // stats 来自 People.getStats()
  updatePeople(stats, info = {}) {
    if (!this.peoplePanel || !stats) return
    const baseC = info.tempC ?? 0
    const zoneTemps = info.zoneTemps || {}

    if (this.peopleTotal) this.peopleTotal.textContent = String(stats.total)
    if (this.peopleOnSite) this.peopleOnSite.textContent = String(stats.onSite)
    if (this.peopleEvac) this.peopleEvac.textContent = String(stats.evacuating)
    if (this.peopleSafe) this.peopleSafe.textContent = String(stats.safe)
    if (this.peopleReturn) this.peopleReturn.textContent = String(stats.returning ?? 0)
    if (this.peopleTemp) {
      // 取受影响分区里升温最大的那个
      const maxHeat = Math.max(0, ...Object.values(zoneTemps))
      this.peopleTemp.textContent = `${Math.round(baseC)} °C${maxHeat > 1 ? `　↑${Math.round(maxHeat)}` : ''}`
    }
    if (this.peopleRisk) this.peopleRisk.textContent = info.riskText || '当前无风险，工地运行正常'

    if (this.peopleModels && stats.models) {
      this.peopleModels.innerHTML = stats.models
        .filter((m) => m.count > 0)
        .map((m) => `<span>${m.label}<em>${m.count}</em></span>`)
        .join('')
    }
    if (this.peopleNote) {
      this.peopleNote.textContent = stats.visible
        ? '隐藏仅影响显示，人数仍按实际状态统计'
        : '已隐藏全部人员；人数仍按实际状态统计'
    }

    if (this.peopleZones) {
      this.peopleZones.innerHTML = stats.zones
        .map((z) => {
          const heat = zoneTemps[z.key] || 0
          const heatTag = heat > 1 ? `<b class="zone-heat">${Math.round(baseC + heat)} °C</b>` : ''
          return `<li><span>${z.label}</span><em>${z.count} 人</em>${heatTag}</li>`
        })
        .join('')
    }
  }

  bindInfoClose(handler) {
    this.btnInfoClose.addEventListener('click', handler)
  }

  showInfo(info) {
    if (!info) {
      this.hideInfo()
      return
    }
    this.infoTitle.textContent = info.title
    this.infoType.textContent = info.type

    const parts = []
    if (info.desc) parts.push(`<p class="info-desc">${info.desc}</p>`)
    if (info.params && info.params.length) {
      parts.push(
        `<ul class="info-params">${info.params
          .map(([k, v]) => `<li><span>${k}</span><em>${v}</em></li>`)
          .join('')}</ul>`
      )
    }
    if (info.pos) {
      parts.push(`<p class="info-pos">位置　X ${info.pos[0]}　Z ${info.pos[1]}</p>`)
    }
    this.infoBody.innerHTML = parts.join('')
    this.infoCard.hidden = false
  }

  hideInfo() {
    this.infoCard.hidden = true
  }

  // 指针锁定必须用户点一下，脚本直接锁会被浏览器拒
  bindOverlayClick(handler) {
    this.overlay.addEventListener('click', handler)
  }
}

function formatSpeed(v) {
  return `${Number(v).toFixed(1)}×`
}

// 开关类按钮：样式、aria 与右侧状态文字一起改
function setToggle(btn, on, onText, offText) {
  if (!btn) return
  const active = !!on
  const key = `${active}|${onText}|${offText}`
  if (btn.dataset.toggleKey === key) return
  btn.dataset.toggleKey = key
  btn.classList.toggle('is-active', active)
  btn.setAttribute('aria-pressed', String(active))
  const state = btn.querySelector('.btn-state')
  if (state) state.textContent = active ? onText : offText
}

// 每帧都会回写面板状态，内容没变就不碰 DOM，避免无谓的重排
function setText(el, text) {
  if (!el) return
  const s = String(text)
  if (el.textContent !== s) el.textContent = s
}

function setRangeValue(el, value) {
  if (!el) return
  const s = String(value)
  if (el.value !== s) el.value = s
  setRangeFill(el)
}

// 滑块已填充的部分靠这个变量画，值一改就要跟着刷新
function setRangeFill(el) {
  if (!el) return
  const min = Number(el.min || 0)
  const max = Number(el.max || 100)
  const v = Number(el.value)
  const pct = max > min ? ((v - min) / (max - min)) * 100 : 0
  const fill = `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`
  if (el.dataset.fill === fill) return
  el.dataset.fill = fill
  el.style.setProperty('--fill', fill)
}
