// 工地平面布置表，坐标按 three.js：Y 向上、地面是 XZ 平面，填的是模型原点
// Blender 导 glTF 会把 (X,Y,Z) 变成 (X,Z,-Y)，所以这里等于 Blender 的 (x,z,-y)；+Z 是南门方向

// 得跟 Blender 那边 config.py 的 SITE_SIZE 对上
export const SITE_SIZE = 110

// file 是 public/models 里的文件名；label 既显示也当三维对象的 name
// position 是 [x,y,z]，y 基本都填 0；rotationY 是弧度；interactive 的会跑动画
export const PLACEMENTS = [
  // 场地
  {
    file: 'site_ground.glb',
    label: '场地与道路',
    position: [0, 0, 0],
    castShadow: false,
  },
  // 西侧绿化带
  { file: 'green_belt.glb', label: '绿化带', position: [0, 0, 0] },

  // 出入口：南侧大门，门柱压在围墙线上，总宽 12.2m，跟围墙缺口 -44 ~ -31.8 等宽
  { file: 'site_gate.glb', label: '工地大门', position: [-39, 0, 55] },

  // 主体结构区：2×2 柱网，东列 x=-3、西列 x=-30，前 z=-2、后 z=28，1 号楼多 2 层
  { file: 'building_frame_tall.glb', label: '在建楼层 1 号（加高）', position: [-3, 0, -2] },
  { file: 'building_frame.glb', label: '在建楼层 2 号', position: [-3, 0, 28] },
  { file: 'building_frame.glb', label: '在建楼层 3 号', position: [-30, 0, 28] },
  { file: 'building_frame_plus.glb', label: '在建楼层 4 号', position: [-30, 0, -2] },
  // 塔吊在 1 号楼东侧，大臂转 180° 朝 -X，位置又往 -X 挪了 2.5m 贴楼
  { file: 'tower_crane.glb', label: '塔吊', position: [22.5, 0, -11], rotationY: Math.PI },
  // 南面两道转 180°、北面两道不转；模型原点在西端，向东伸 7.75m
  { file: 'scaffolding.glb', label: '外脚手架 南一', position: [6, 0, -1.9], rotationY: Math.PI },
  { file: 'scaffolding.glb', label: '外脚手架 南二', position: [13.5, 0, -1.9], rotationY: Math.PI },
  { file: 'scaffolding.glb', label: '外脚手架 北', position: [-1.5, 0, -20.1] },
  { file: 'scaffolding.glb', label: '外脚手架 北2', position: [6, 0, -20.1] },

  // 工人生活区：东北角 6 排宿舍，楼在模型里已经转过 180°，门窗朝南对着大门
  { file: 'labor_camp.glb', label: '工人生活区 A', position: [16, 0, -27.8] },
  { file: 'labor_camp.glb', label: '工人生活区 B', position: [36, 0, -27.8] },
  // 洗漱池加长到 9.6m，仍在 B 区院内
  { file: 'camp_basin.glb', label: '生活区洗漱池', position: [45, 0, -27.4] },
  { file: 'camp_gate.glb', label: '生活区大门', position: [35, 0, -24] },

  // 土方作业区：东南角，避开东西主路；1 号挖机有动画，转 135°，铲斗对着西北土堆
  { file: 'excavator.glb', label: '挖掘机 1 号（作业）', position: [38, 0, 19], rotationY: Math.PI * 0.75, interactive: 'excavator' },
  // 1 号翻斗车也有动画，车厢朝西倒
  { file: 'dump_truck.glb', label: '自卸翻斗车 1 号（作业）', position: [38, 0, 28], rotationY: 0, interactive: 'truck' },

  // 东侧开挖区：三台挖机 + 场地设施，右栏「动画控制」能单独启停
  // 三台间隔 ≥14m，都避开主挖机 (38,19) 的摆臂扇区；2 号转 90°，铲斗对 4 号土堆 (22,20)
  { file: 'excavator.glb', label: '挖掘机 2 号', position: [24, 0, 13], rotationY: -Math.PI / 2, interactive: 'excavator' },
  { file: 'excavator.glb', label: '挖掘机 3 号', position: [52, 0, 16], rotationY: -Math.PI / 2, interactive: 'excavator' },
  // 临时仓库：门式轻钢，卷帘门朝南，门前是装卸区；东边线和工具房对齐
  { file: 'warehouse.glb', label: '临时仓库', position: [44, 0, -9] },
  // 临时办公与工具房，退到仓库前方，不挡仓库正面
  { file: 'site_office.glb', label: '现场临时办公与工具房', position: [46, 0, 6], rotationY: Math.PI },
  // 休息棚 4 座一字排开，间距 2m
  { file: 'rest_shed.glb', label: '休息棚（茶水亭）1 号', position: [21, 0, -19.2] },
  { file: 'rest_shed.glb', label: '休息棚（茶水亭）2 号', position: [30.5, 0, -19.2] },
  { file: 'rest_shed.glb', label: '休息棚（茶水亭）3 号', position: [40, 0, -19.2] },
  { file: 'rest_shed.glb', label: '休息棚（茶水亭）4 号', position: [49.5, 0, -19.2] },

  // 开挖土堆：按底半径 / 堆高缩放，各自独立可点选
  { file: 'dirt_pile.glb', label: '土堆 1 号', position: [48, 0, 26], scale: [3.2, 1.9, 3.2] },
  { file: 'dirt_pile.glb', label: '土堆 2 号', position: [28, 0, 2], scale: [2.4, 1.3, 2.4] },
  { file: 'dirt_pile.glb', label: '土堆 3 号', position: [34, 0, 10], scale: [2.6, 1.6, 2.6] },
  { file: 'dirt_pile.glb', label: '土堆 4 号', position: [22, 0, 20], scale: [2.6, 1.7, 2.6] },
  { file: 'dirt_pile.glb', label: '土堆 5 号', position: [28, 0, 28], scale: [2.2, 1.4, 2.2] },
  { file: 'dirt_pile.glb', label: '土堆 6 号', position: [32, 0, 21], scale: [2.0, 1.2, 2.0] },

  // 基坑：独立可点选，1 号东边和 4 号楼东边线对齐
  { file: 'pit.glb', label: '基坑 1 号', position: [-22, 0, -40], scale: [20 / 17, 1, 1] },
  { file: 'pit.glb', label: '基坑 2 号', position: [3.5, 0, -40] },

  // 基坑浇筑：两台搅拌车缩到跟翻斗车同尺寸，停在两坑之间
  // 车长 9.6×0.9≈8.6m，南北向排在 7m 条带上，间距 11m 刚好不重叠
  { file: 'mixer_truck.glb', label: '水泥搅拌车 1 号', position: [-8.5, 0, -33.5], rotationY: Math.PI / 2, scale: [0.9, 0.9, 0.9], interactive: 'mixer' },
  { file: 'mixer_truck.glb', label: '水泥搅拌车 2 号', position: [-8.5, 0, -44.5], rotationY: Math.PI / 2, scale: [0.9, 0.9, 0.9], interactive: 'mixer' },

  // 马路对面南侧空地停一整排翻斗车，2~16 号间距 5m，以 x=13 居中
  { file: 'dump_truck.glb', label: '自卸翻斗车 2 号（停放）', position: [-22, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 3 号（停放）', position: [-17, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 4 号（停放）', position: [-12, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 5 号（停放）', position: [-7, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 6 号（停放）', position: [-2, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 7 号（停放）', position: [3, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 8 号（停放）', position: [8, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 9 号（停放）', position: [13, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 10 号（停放）', position: [18, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 11 号（停放）', position: [23, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 12 号（停放）', position: [28, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 13 号（停放）', position: [33, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 14 号（停放）', position: [38, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 15 号（停放）', position: [43, 0, 46], rotationY: -Math.PI / 2 },
  { file: 'dump_truck.glb', label: '自卸翻斗车 16 号（停放）', position: [48, 0, 46], rotationY: -Math.PI / 2 },
]

// 围挡走向，SiteBuilder 沿每段生成立柱和板面，端点按实际坐标对接
// out 是外侧法线，决定竖楞、广告位朝哪面
// 南侧缺口对着大门实体：门柱基座外沿 -44.31，人行通道顶棚外沿 -31.5
export const FENCE_RUNS = [
  { from: [-55, 55], to: [-44.31, 55], out: [0, 1] }, // 南侧，大门以西
  // 南侧大门东侧前 14m 是大门缓冲段，不挂广告
  { from: [-31.5, 55], to: [55, 55], out: [0, 1], noAdStart: 14 },
  { from: [55, 55], to: [55, -55], out: [1, 0] }, // 东侧
  { from: [-55, 55], to: [-55, -55], out: [-1, 0] }, // 西侧
  { from: [-55, -55], to: [55, -55], out: [0, -1] }, // 北侧
  // 生活区隔离墙只做西侧和南侧，北端退到围墙内侧，别插进外墙板面
  { from: [15, -54.68], to: [15, -24], out: [-1, 0] }, // 生活区西侧
  { from: [15, -24], to: [31.5, -24], out: [0, 1] }, // 生活区南侧，大门以西
  { from: [38.5, -24], to: [55, -24], out: [0, 1] }, // 生活区南侧，大门以东
]

// 广告位规则：幅宽 12m（4 块板），起点间隔 36m，每段起点和转角留 14m 净空
// 大门西侧那段太短、生活区内部隔离墙都不设
export const BILLBOARD_RULE = {
  spacing: 36,
  width: 12,
  edgeMargin: 14,
  skipRuns: [0, 5, 6, 7],
}

// 路灯只沿围墙走一圈，场内道路不另摆；灯臂自动朝向场内
export const LAMP_MODEL = 'lamp_post.glb'
export const LAMP_SPACING = 24
export const LAMP_RUNS = [
  { from: [-53, 53], to: [53, 53] }, // 南侧围墙
  { from: [53, -53], to: [-53, -53] }, // 北侧围墙
  { from: [-53, 53], to: [-53, -53] }, // 西侧围墙
  { from: [53, 53], to: [53, -53] }, // 东侧围墙
]

// 要预加载的模型文件，围挡是 Fence.js 直接生成的，没有 fence.glb
export const MODEL_FILES = [
  ...new Set([...PLACEMENTS.map((p) => p.file), LAMP_MODEL]),
]

// 出生点在场内大门内侧，正对场内；yaw 0 朝 -Z，出门方向被围挡和封板挡住
export const ROAM_SPAWN = {
  position: [-39, 0.02, 50],
  yaw: 0,
}
