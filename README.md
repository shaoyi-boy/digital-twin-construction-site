# 基于数字孪生的建筑工地三维可视化管控漫游系统

浏览器里跑的建筑工地三维场景，配套后端服务、SQLite 数据库、仿真数据集与管理后台。
场地按 `src/config/layout.js` 的布置表装配，塔吊、工程机械、人员、风险处置都能实时操作，温度、人员、风险三块数据互相联动；管理员可在后台维护进度、触发风险与广播，实时同步到所有在线前端。

## 运行

### 开发模式（前端 + 后端一起启动）

```bash
npm install
npm run dev
```

`npm run dev` 会同时启动后端（3001）和 Vite 前端（5301）；`npm run dev:all` 是同一个命令的别名。只想单独启动 Vite 时用 `npm run dev:web`（必须另开终端跑 `npm run server`，否则登录会提示后端未启动）。

Windows 下最省事的方式：直接双击项目根目录的 `start-dev.cmd`。它会同时启动后端 3001 和前端 5301，等页面就绪后自动打开浏览器登录页；如果服务已在运行，则只打开浏览器，不会重复启动。使用完关闭该黑色窗口即可停止服务。

如果 PowerShell 提示“禁止运行脚本 / npm.ps1 无法加载”，可在 PowerShell 里执行：

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

也可以绕过脚本策略直接运行 `npm.cmd run dev`。不要用编辑器的 Live Server（如 5500 端口）预览页面，前端与后台需要通过 `npm run dev`（5301）或 `npm start`（3001）访问。

- 三维前端：http://localhost:5301/
- 登录页：http://localhost:5301/login.html
- 管理后台：http://localhost:5301/admin/
- 后端接口与 WebSocket：`http://localhost:3001`（由 Vite 代理 `/api`、`/socket.io`）

也可以分两个终端分别执行 `npm run server` 与 `npm run dev:web`。

### 生产模式（一个进程同时托管前后端）

```bash
npm run build
npm start
```

打开 http://localhost:3001/ 。Node 服务同时提供前端页面、管理后台、REST 接口和 Socket.IO，数据库为 `server/data/site.db`（首次启动自动建表并写入初始仿真数据集）。

登录页会先探测后端服务：如果提示“未连接到后端服务”，说明 `npm run dev` / `npm start` 没有运行成功，或访问的不是 5301 / 3001 这两个入口。用其它静态服务器或 IDE 预览打开发布产物时，前端会自动尝试直连本机 3001 后端，但后端仍需先启动。

### 演示账号

| 角色 | 账号 | 密码 | 登录后进入 |
| --- | --- | --- | --- |
| 管理员 | `admin` | `admin123` | `/admin/` 管理后台（也可从右上角进入前端大屏） |
| 普通用户 | `user` | `user123` | `/` 三维前端，仅浏览/漫游，控制操作只在本机生效 |

重置数据库与仿真数据集：`npm run seed`（会清空现有记录并重新生成）。

注意必须通过 http 访问。直接双击 `index.html` 用 `file://` 打开，浏览器会拦掉 ES Module 和 GLB 请求。

## 目录

- `index.html` 三维前端入口，右侧控制面板、左上角账号条在这里
- `login.html` 统一登录页（`src/auth/`）
- `admin/` 管理后台页面（原生 JS，风格与前端控制台一致）
- `server/` Node 后端：Express + Socket.IO + Node 内置 SQLite
  - `server/index.js` 接口、鉴权、静态托管、WebSocket
  - `server/site-service.js` 全局风险状态机、人员/设备状态、进度、广播、仿真数据
  - `server/seed.js` 固定种子的仿真数据集（人员、设备、7 天环境数据、历史事件）
  - `server/auth.js` bcrypt + JWT（httpOnly Cookie）与角色校验
- `public/models/` 模型库，31 个 GLB
- `src/config/` 场地布置表 `layout.js`、对象台账 `info.js`
- `src/core/` 渲染视口、模型加载器
- `src/scene/` 场地装配、时间环境、塔吊、机械、人员、风险、车辆灯光、大门与围挡
- `src/controls/` 第一人称漫游、射线拾取
- `src/ui/` 控制面板逻辑
- `src/api/siteClient.js` 前端 Socket.IO 客户端（接收后台下发的全局状态与广播）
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

### 后端、数据库与管理后台

- 统一登录与角色权限：管理员进入后台，普通用户进入三维前端；接口与 WebSocket 都校验身份
- 管理后台：现场总览、风险与应急广播控制、施工进度与楼栋维护、人员与设备、环境监测与告警、事件记录、账号管理
- 管理员触发风险后，后端状态机按 7/11/15/19/23 秒自动展开处置、明火扑灭与解除，并实时同步到所有在线前端；大屏进度、广播通知同样实时同步
- 普通用户在前端的控制只作用于本机，不写入全局状态、不影响其他用户与后台
- SQLite 持久化：项目概况、楼栋进度、36 名作业人员、设备台账、风险/广播/操作日志、环境告警与 7 天逐小时仿真数据；实时仿真每 5 秒追加一条采样并按阈值生成告警
- 数据来源明确标注为“仿真数据集”，使用固定随机种子生成，数值范围与工地作息、作业分区、现场进度保持一致

## 技术栈

前端：Three.js · WebGL · Vite · 原生 ES Module · glTF / GLB · Socket.IO Client
后端：Node.js · Express · Socket.IO · Node 内置 SQLite · bcryptjs · JWT（httpOnly Cookie）
建模：Blender 4.5（Python 程序化建模）
