# 基于数字孪生的建筑工地三维可视化管控漫游系统

浏览器里跑的建筑工地三维场景。场地按 `src/config/layout.js` 的布置表装配，塔吊、工程机械、人员、风险处置都能实时操作，温度、人员、风险三块数据互相联动。

## 运行

```bash
npm install
npm run dev
```

打开 http://localhost:5173 。

不想装依赖也可以，`index.html` 里用 importmap 直接指向 node_modules，起个静态服务器就行：

```bash
npx http-server . -p 8081 -c-1
```

注意必须走 http。直接双击 `index.html` 用 `file://` 打开，浏览器会拦掉 ES Module 和 GLB 请求。

## 目录

- `index.html` 页面入口，右侧控制面板的 DOM 也在这里
- `public/models/` 模型库，31 个 GLB
- `src/config/` 场地布置表 `layout.js`、对象台账 `info.js`
- `src/core/` 渲染视口、模型加载器
- `src/scene/` 场地装配、时间环境、塔吊、机械、人员、风险、车辆灯光、大门与围挡
- `src/controls/` 第一人称漫游、射线拾取
- `src/ui/` 控制面板逻辑
- `blender/scripts/` Blender 建模脚本（4.5 + Python）
- `tools/` Node 端建模脚本，大门、绿化带等几个模型用它生成

## 建模

`blender/scripts/` 里用 `MeshBuilder` 把盒子、梁、圆柱、锥体拼成模型，按材质合批后导出 glTF。尺寸集中在 `config.py`，材质在 `materials.py`。

- `parts_structure.py` 楼栋、塔吊、脚手架、基坑
- `parts_machine.py` 挖掘机、翻斗车、搅拌车、路灯
- `parts_facility.py` 生活区、大门、围挡、堆场、仓库、道路、休息棚、工人
- `build_models.py` 批量生成入口

```bash
# 在 blender/scripts 目录下执行，生成全部模型
blender --background --python build_models.py

# 只生成指定的几个
blender --background --python build_models.py -- labor_camp tower_crane
```

输出在 `blender/output/glb/`，复制到 `public/models/` 前端就能用。

`tools/` 下是后来补的 Node 版建模脚本，用于 Blender 不方便改的模型（工地大门、三栋楼、绿化带），直接 `node tools/xxx.mjs` 生成到 `public/models/`。

## 功能

- 场地、道路、围挡按布置表铺满，场景对象 78 个
- 在建楼栋与基坑、四道外脚手架，4 号楼带玻璃幕墙，门能开
- 塔吊回转、小车变幅、吊钩升降，带速度倍率和自动模式
- 挖掘机、自卸车、搅拌车动画；工地大门与人行翼闸可开合
- 36 名工人分 7 个作业区，六种工种模型，支持一键显隐
- 失火蔓延、断电、机械故障三类风险，配五项处置措施
- 起火后分区升温、人员撤到集合点，处置完再回岗
- 清晨、正午、夜晚、凌晨四套光照，一键恢复默认

## 技术栈

Three.js · WebGL · Vite · 原生 ES Module · glTF / GLB · Blender 4.5（Python 程序化建模）
