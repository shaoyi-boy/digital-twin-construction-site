// 作业分区，人员系统和风险模拟都读这份

// rect = [中心x, 中心z, 半宽x, 半高z]，跟 layout.js 同一套坐标，+Z 朝大门
export const ZONES = [
  {
    key: 'structure',
    label: '主体结构楼层内',
    // 四栋楼各 18×18
    rects: [[-3, -2, 7.5, 7.5], [-3, 28, 7.5, 7.5], [-30, 28, 7.5, 7.5], [-30, -2, 7.5, 7.5]],
    flammable: true, // 密目网一点就着
    headcount: 10,
  },
  {
    key: 'crane',
    label: '塔吊作业区',
    rects: [[19, -11, 12, 10]],
    headcount: 5,
  },
  {
    key: 'pit',
    label: '基坑区',
    rects: [[-22, -40, 9, 10], [3.5, -40, 7.5, 10]],
    headcount: 6,
  },
  {
    key: 'material',
    label: '材料堆场 / 钢筋加工区',
    rects: [[30, 10, 12, 10]],
    flammable: true, // 木模板、方木、沥青，都是能烧的
    headcount: 5,
  },
  {
    key: 'warehouse',
    label: '仓库内',
    rects: [[44, -9, 7, 5]],
    flammable: true,
    headcount: 3,
  },
  {
    key: 'camp',
    label: '生活区',
    rects: [[16, -30, 8, 5], [36, -30, 8, 5]],
    headcount: 4,
  },
  {
    key: 'gate',
    label: '大门口',
    rects: [[-39, 49, 5, 4]],
    headcount: 3,
  },
]

export function zoneByKey(key) {
  return ZONES.find((z) => z.key === key)
}

// 撒点按面积加权
export function rectArea([, , hx, hz]) {
  return hx * hz * 4
}

// 紧急集合点，就在大门里面那条主路上
export const ASSEMBLY = { x: -39, z: 44, hx: 7, hz: 4 }
