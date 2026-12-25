// 初始化数据库并写入一套可复现的仿真数据集（项目、楼栋进度、人员、设备、
// 近 7 天环境监测序列、历史风险事件与广播记录、演示账号）
import { db, migrate, nowIso, setSetting, addAudit } from './db.js'
import { hashPassword } from './auth.js'

function mulberry32(seed) {
  let a = seed >>> 0
  return function rand() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pad = (n) => String(n).padStart(2, '0')
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const localIsoAt = (daysAgo, hour, minute = 0) => {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

// 与 src/scene/zones.js 的人员分布保持一致（共 36 人）
const ZONE_WORKERS = [
  {
    key: 'structure', label: '主体结构楼层内',
    list: [
      ['王建国', '钢筋班组', '钢筋工'], ['李志强', '钢筋班组', '钢筋工'], ['张海峰', '钢筋班组', '钢筋工'],
      ['刘海涛', '木工班组', '木工'], ['陈国庆', '木工班组', '木工'], ['赵永刚', '木工班组', '木工'],
      ['孙立军', '架子班组', '架子工'], ['周文斌', '架子班组', '架子工'],
      ['吴春华', '技术组', '技术员'], ['郑晓东', '项目管理部', '施工班组长'],
    ],
  },
  {
    key: 'crane', label: '塔吊作业区',
    list: [
      ['冯胜利', '塔吊班组', '塔吊司机'], ['褚明辉', '塔吊班组', '信号司索工'],
      ['卫红兵', '塔吊班组', '信号司索工'], ['蒋大勇', '设备维保组', '安装维保工'],
      ['沈卫东', '安全管理部', '专职安全员'],
    ],
  },
  {
    key: 'pit', label: '基坑区',
    list: [
      ['韩建平', '土方班组', '普工'], ['杨振华', '土方班组', '普工'], ['朱金明', '土方班组', '普工'],
      ['秦晓峰', '土方班组', '运料工'], ['许国良', '土方班组', '运料工'],
      ['何志强', '技术组', '测量员'],
    ],
  },
  {
    key: 'material', label: '材料堆场 / 钢筋加工区',
    list: [
      ['吕建军', '材料班组', '木工'], ['施海明', '材料班组', '木工'], ['张立新', '材料班组', '材料员'],
      ['孔祥瑞', '材料班组', '装卸工'], ['曹永军', '材料班组', '装卸工'],
    ],
  },
  {
    key: 'warehouse', label: '仓库内',
    list: [
      ['严文华', '仓储管理', '仓管员'], ['华建忠', '仓储管理', '库工'], ['金晓明', '仓储管理', '库工'],
    ],
  },
  {
    key: 'camp', label: '生活区',
    list: [
      ['魏国强', '后勤保障', '保洁员'], ['陶志远', '后勤保障', '食堂厨师'],
      ['姜海涛', '后勤保障', '后勤维修'], ['戚建国', '后勤保障', '后勤维修'],
    ],
  },
  {
    key: 'gate', label: '大门口',
    list: [
      ['谢永华', '门卫班组', '门卫'], ['邹立新', '门卫班组', '门卫'], ['喻国平', '项目管理部', '值班员'],
    ],
  },
]

const BROADCAST_TEXT = {
  fire: '火警！火警！仓库区域发生火情，请全体人员立即停止作业，做好撤离准备。',
  power: '断电！断电！现场供电中断，应急照明已启动，请全体人员远离配电箱，有序撤离至安全区域。',
  machine: '机械故障！挖掘机 1 号发生故障，请操作人员立即停机，无关人员远离材料堆场作业区。',
  plan: '应急预案已启动，现场处置小组请立即到位。',
  evac: '广播疏散开始，请全体人员立即撤离至南大门内侧集合点，各班组清点人数。',
  cordon: '警戒隔离已设置，请勿靠近危险区域。',
  spray: '消防灭火已展开，水枪正在压制火势。',
  powercut: '电源已切断，现场启用应急照明。',
  fireOut: '明火已扑灭，现场正在排烟降温。',
}

export function seedDatabase({ force = false } = {}) {
  migrate()
  if (force) {
    for (const t of [
      'users', 'project_profile', 'progress', 'buildings', 'workers', 'devices',
      'site_state', 'risk_events', 'broadcast_logs', 'audit_logs', 'telemetry',
      'alarm_records', 'sim_settings',
    ]) {
      db.exec(`DELETE FROM ${t}`)
    }
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('users','risk_events','broadcast_logs','audit_logs','telemetry','alarm_records')")
  }

  const now = new Date()
  const nowStr = now.toISOString()
  const rand = mulberry32(20261225)

  // ---------- 账号 ----------
  const insertUser = db.prepare(
    `INSERT INTO users (username, password_hash, display_name, role, crew, title, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
  )
  insertUser.run('admin', hashPassword('admin123'), '邵毅', 'admin', '项目管理部', '项目管理员', localIsoAt(60, 9))
  insertUser.run('user', hashPassword('user123'), '周明', 'user', '建设单位', '普通用户', localIsoAt(45, 10))

  // ---------- 项目概况 ----------
  // 项目工期：2026 年 9 月 — 2027 年 6 月（273 天）
  db.prepare(
    `INSERT INTO project_profile
      (id, name, short_name, address, contractor, supervisor, manager, start_date, planned_days, status, description, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, 273, ?, ?, ?)`
  ).run(
    '杭州绿地项目',
    '杭州绿地',
    '浙江省杭州市滨江区江陵路与滨盛路交叉口',
    '浙江绿地集团第一工程公司',
    '杭州绿地工程监理有限公司',
    '邵毅',
    '2026-09-01',
    '主体施工',
    '总建筑面积约 6.8 万平方米，包含 1#~4# 住宅楼及一层地下车库；目前 4 栋楼主体结构同步施工，4 号楼已封顶进入屋面施工。',
    nowStr
  )

  // ---------- 施工进度与楼栋 ----------
  db.prepare(
    `INSERT INTO progress (id, overall, plan_days, days_done, node, updated_at, updated_by)
     VALUES (1, 52, 273, 115, ?, ?, ?)`
  ).run('4 号楼主体封顶，屋面待浇筑层施工中', nowStr, '邵毅')

  const insertBuilding = db.prepare(
    `INSERT INTO buildings (id, code, name, floors_done, floors_total, pct, stage, color, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  insertBuilding.run(1, 'B1', '1 号楼（加高）', 5, 10, 50, '主体结构 5 / 10 层', '#4fd8c4', 1)
  insertBuilding.run(2, 'B2', '2 号楼', 3, 10, 30, '主体结构 3 / 10 层', '#4fd8c4', 2)
  insertBuilding.run(3, 'B3', '3 号楼', 3, 10, 30, '主体结构 3 / 10 层', '#4fd8c4', 3)
  insertBuilding.run(4, 'B4', '4 号楼', 10, 10, 100, '主体结构 10 / 10 层 · 屋面施工', '#ffd166', 4)

  // ---------- 作业人员 ----------
  const insertWorker = db.prepare(
    `INSERT INTO workers (id, name, crew, role, zone_key, zone_label, status, status_since)
     VALUES (?, ?, ?, ?, ?, ?, '在岗', ?)`
  )
  let wid = 1
  for (const zone of ZONE_WORKERS) {
    for (const [name, crew, role] of zone.list) {
      insertWorker.run(wid, name, crew, role, zone.key, zone.label, nowStr)
      wid += 1
    }
  }

  // ---------- 设备台账 ----------
  const insertDevice = db.prepare(
    `INSERT INTO devices (code, name, category, zone, status, detail, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  const devices = [
    ['tower_crane', '塔吊（TC-01）', '起重设备', '塔吊作业区', '运行正常', '当前幅度 21.6 m · 吊重 1.8 t'],
    ['site_gate', '工地大门', '出入口', '大门口', '关闭', '两扇门扇闭合'],
    ['ped_gate', '人行通道闸机', '出入口', '大门口', '就绪', '3 组翼闸在线'],
    ['truck_2', '2 号自卸翻斗车', '运输车辆', '场内道路', '待命', '停放于车位'],
    ['building4_door', '4 号楼施工楼层门', '出入口', '主体结构', '关闭', '楼层门闭合'],
    ['emergency_broadcast', '应急广播系统', '应急设备', '全场地', '待命', '4 套号角喇叭在线'],
    ['temp_power', '临时用电系统', '临电设备', '全场地', '正常', '负荷 186 kW'],
    ['fire_system', '消防系统', '应急设备', '仓库 / 材料堆场', '正常', '灭火器 24 具 · 消防水带就位'],
    ['env_monitor', '环境监测站', '监测设备', '大门口', '在线', 'PM2.5 / 噪声 / 风速 / 温湿度'],
    ['info_screen', '现场信息大屏', '展示设备', '南侧围挡', '在线', '施工进度实时发布'],
  ]
  for (const d of devices) insertDevice.run(...d, nowStr)

  // ---------- 近 7 天逐小时环境仿真数据 ----------
  const telemetryRows = []
  const endHour = new Date(now)
  endHour.setMinutes(0, 0, 0)
  const totalHours = 7 * 24
  for (let i = totalHours - 1; i >= 0; i -= 1) {
    const ts = new Date(endHour.getTime() - i * 3600 * 1000)
    const h = ts.getHours() + ts.getMinutes() / 60
    let work = 0.08
    if (h >= 7 && h < 11.5) work = 1
    else if (h >= 11.5 && h < 13) work = 0.55
    else if (h >= 13 && h < 18) work = 1
    else if (h >= 18 && h < 20) work = 0.35

    const temp = +(9 + 5 * Math.sin(((h - 8) / 24) * Math.PI * 2) + (rand() - 0.5) * 2.4).toFixed(1)
    const humidity = Math.round(Math.min(86, Math.max(46, 68 - (temp - 9) * 2.2 + (rand() - 0.5) * 10)))
    const pm25 = +(34 + work * 23 + (rand() - 0.5) * 12).toFixed(1)
    const noise = +(53 + work * 18 + (rand() - 0.5) * 8).toFixed(1)
    const wind = +(2.2 + Math.sin(i / 9) * 0.7 + rand() * 2.2).toFixed(1)
    const power = Math.round(70 + work * 150 + (rand() - 0.5) * 22)
    const onsite = work > 0.8 ? 34 + Math.floor(rand() * 3) : work > 0.5 ? 22 + Math.floor(rand() * 4) : 5 + Math.floor(rand() * 4)
    telemetryRows.push({ ts: ts.toISOString(), temp, humidity, pm25, noise, wind, power, onsite })
  }

  // 在历史序列里埋三次真实超标，供告警表引用
  const pickIdx = (daysAgo, hour) => {
    const target = new Date(endHour)
    target.setDate(target.getDate() - daysAgo)
    target.setHours(hour, 0, 0, 0)
    let best = 0
    let bestDiff = Infinity
    telemetryRows.forEach((r, i) => {
      const d = Math.abs(new Date(r.ts).getTime() - target.getTime())
      if (d < bestDiff) { bestDiff = d; best = i }
    })
    return best
  }
  const idxPm = pickIdx(2, 10)
  const idxNoise = pickIdx(4, 14)
  const idxWind = pickIdx(5, 16)
  telemetryRows[idxPm].pm25 = 88.6
  telemetryRows[idxNoise].noise = 79.4
  telemetryRows[idxWind].wind = 11.2

  const insertTelemetry = db.prepare(
    `INSERT INTO telemetry (ts, temp_c, humidity, pm25, noise_db, wind_ms, power_kw, workers_onsite, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sim')`
  )
  for (const r of telemetryRows) {
    insertTelemetry.run(r.ts, r.temp, r.humidity, r.pm25, r.noise, r.wind, r.power, r.onsite)
  }

  const insertAlarm = db.prepare(
    `INSERT INTO alarm_records (ts, metric, value, unit, level, threshold, message, zone, status, handled_by, handled_at, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'handled', ?, ?, ?)`
  )
  const handledAt = (r) => new Date(new Date(r.ts).getTime() + 12 * 60000).toISOString()
  insertAlarm.run(
    telemetryRows[idxPm].ts, 'pm25', telemetryRows[idxPm].pm25, 'μg/m³', '提示', 85,
    'PM2.5 浓度偏高，建议开启围挡喷淋', '大门口', '系统', handledAt(telemetryRows[idxPm]),
    '已开启围挡喷淋，1 小时后恢复正常'
  )
  insertAlarm.run(
    telemetryRows[idxNoise].ts, 'noise_db', telemetryRows[idxNoise].noise, 'dB', '提示', 78,
    '施工噪声超过 78 dB，注意控制产生噪声的作业', '材料堆场', '系统', handledAt(telemetryRows[idxNoise]),
    '已暂停切割作业，调整至室内加工区'
  )
  insertAlarm.run(
    telemetryRows[idxWind].ts, 'wind_ms', telemetryRows[idxWind].wind, 'm/s', '重要', 10.8,
    '风速达到 6 级，塔吊应停止吊装作业', '塔吊作业区', '系统', handledAt(telemetryRows[idxWind]),
    '已通知塔吊班组停止吊装并落钩固定'
  )

  // ---------- 历史风险事件 / 广播记录 / 操作日志 ----------
  const insertRiskEvent = db.prepare(
    'INSERT INTO risk_events (ts, risk_type, action, detail, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?)'
  )
  const insertBroadcast = db.prepare(
    'INSERT INTO broadcast_logs (ts, kind, risk_type, text, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?)'
  )
  const adminId = 1

  // 26 天前：消防应急演练（含 7/11/15/19/23 秒自动处置、明火扑灭、解除）
  const fireBase = new Date(localIsoAt(26, 9, 12)).getTime()
  const at = (sec) => new Date(fireBase + sec * 1000).toISOString()
  insertRiskEvent.run(at(0), 'fire', 'trigger', '失火：仓库内 起火', adminId, '邵毅')
  insertBroadcast.run(at(0), 'alarm', 'fire', BROADCAST_TEXT.fire, adminId, '邵毅')
  const fireSteps = [
    [7, 'plan', BROADCAST_TEXT.plan], [11, 'evac', BROADCAST_TEXT.evac],
    [15, 'cordon', BROADCAST_TEXT.cordon], [19, 'spray', BROADCAST_TEXT.spray],
    [23, 'powercut', BROADCAST_TEXT.powercut],
  ]
  for (const [sec, key, text] of fireSteps) {
    insertRiskEvent.run(at(sec), 'fire', 'measure', `自动展开处置：${key}`, adminId, '系统')
    insertBroadcast.run(at(sec), 'measure', 'fire', text, adminId, '邵毅')
  }
  insertRiskEvent.run(at(32), 'fire', 'extinguish', '明火已扑灭，现场余烟与蒸汽待散', adminId, '系统')
  insertBroadcast.run(at(32), 'fire_out', 'fire', BROADCAST_TEXT.fireOut, adminId, '邵毅')
  insertRiskEvent.run(at(38), 'fire', 'resolve', '余烟散尽，火情自动解除，人员返岗', adminId, '系统')
  addAudit({ id: adminId, displayName: '邵毅' }, '消防演练', '09:12 组织仓库区域消防应急演练，09:13 演练结束')

  // 18 天前：临时断电
  const powerBase = new Date(localIsoAt(18, 15, 40)).getTime()
  insertRiskEvent.run(new Date(powerBase).toISOString(), 'power', 'trigger', '断电：现场供电中断', adminId, '邵毅')
  insertBroadcast.run(new Date(powerBase).toISOString(), 'alarm', 'power', BROADCAST_TEXT.power, adminId, '邵毅')
  insertRiskEvent.run(new Date(powerBase + 120000).toISOString(), 'power', 'resolve', '配电箱检修完成，恢复供电', adminId, '邵毅')
  addAudit({ id: adminId, displayName: '邵毅' }, '风险处置', '记录临时断电事件并完成恢复确认')

  // 9 天前：机械故障
  const machineBase = new Date(localIsoAt(9, 10, 25)).getTime()
  insertRiskEvent.run(new Date(machineBase).toISOString(), 'machine', 'trigger', '机械故障：挖掘机 1 号（作业）停机检修', adminId, '邵毅')
  insertBroadcast.run(new Date(machineBase).toISOString(), 'alarm', 'machine', BROADCAST_TEXT.machine, adminId, '邵毅')
  insertRiskEvent.run(new Date(machineBase + 45 * 60000).toISOString(), 'machine', 'resolve', '液压管路更换完成，设备恢复正常', adminId, '邵毅')
  addAudit({ id: adminId, displayName: '邵毅' }, '风险处置', '机械故障登记与解除')

  // 日常广播与账号操作记录
  insertBroadcast.run(localIsoAt(2, 7, 30), 'notice', null, '今日风力较大，请塔吊班组严格按照吊装方案作业，六级以上大风停止吊装。', adminId, '邵毅')
  insertBroadcast.run(localIsoAt(6, 7, 20), 'notice', null, '今日班前会重点提醒：进入施工现场请正确佩戴安全帽、系好安全带。', adminId, '邵毅')
  addAudit({ id: adminId, displayName: '邵毅' }, '登录', '管理员登录后台')
  addAudit({ id: 2, displayName: '周明' }, '登录', '普通用户登录前端')
  addAudit({ id: adminId, displayName: '邵毅' }, '施工进度维护', '更新施工进度：4 号楼主体封顶，整体进度 52%')

  // ---------- 全局状态初始值 ----------
  db.prepare(
    `INSERT INTO site_state (id, version, risks, measures, notes, updated_at, updated_by)
     VALUES (1, 1, ?, ?, ?, ?, ?)`
  ).run(
    JSON.stringify({ fire: false, power: false, machine: false }),
    JSON.stringify({ plan: false, evac: false, cordon: false, spray: false, powercut: false }),
    JSON.stringify({ fire: '', power: '', machine: '', measures: '' }),
    nowStr,
    '系统'
  )
  setSetting('simulator_running', '1')
}

let invokedDirectly = false
try {
  invokedDirectly = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('server/seed.js')
} catch {}

if (invokedDirectly) {
  const force = process.argv.includes('--reset')
  seedDatabase({ force })
  const counts = {
    users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
    workers: db.prepare('SELECT COUNT(*) AS n FROM workers').get().n,
    telemetry: db.prepare('SELECT COUNT(*) AS n FROM telemetry').get().n,
    riskEvents: db.prepare('SELECT COUNT(*) AS n FROM risk_events').get().n,
    broadcasts: db.prepare('SELECT COUNT(*) AS n FROM broadcast_logs').get().n,
    alarms: db.prepare('SELECT COUNT(*) AS n FROM alarm_records').get().n,
  }
  console.log('数据库初始化完成：', counts)
}
