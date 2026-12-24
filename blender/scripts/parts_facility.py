# -*- coding: utf-8 -*-
"""临建与场地类模型：活动板房、工地大门、彩钢围挡、材料堆场、场地与道路。"""

import math

import bpy
from mathutils import Vector, Euler, Matrix

from utils import MeshBuilder, make_object, parent_to
import config as C


# 弧形雨棚：seg 段小平板拼出圆弧，内缘埋进墙面 0.10m；sgn 控制外挑方向
def _arc_canopy(b, cx, width, z0, radius, deg, seg, y0, sgn=-1.0,
                mat="roof_blue", edge="steel_gray"):
    dth = math.radians(deg) / seg
    facet = radius * dth + 0.03
    for k in range(seg):
        th = (k + 0.5) * dth
        py = y0 + sgn * (0.10 + radius * math.sin(th))
        pz = z0 - radius * (1.0 - math.cos(th))
        b.box((width, facet, 0.07), (cx, py, pz),
              rotation=(-sgn * th, 0.0, 0.0), mat=mat)
        for sx in (cx - width / 2.0 + 0.06, cx + width / 2.0 - 0.06):
            b.box((0.11, facet, 0.10), (sx, py, pz + 0.02),
                  rotation=(-sgn * th, 0.0, 0.0), mat=edge)


# 宿舍坡屋顶：两块屋面板 + 屋脊盖板 + 山墙三角填补 + 檐口封边，脊线严丝合缝
def _dorm_roof(b, cxx, cyy, hx, hy, wall_top, rise,
               roof_mat="roof_blue", gable_mat="wall_white",
               edge_mat="steel_gray", wall_t=0.10):
    half = hy / 2.0
    pitch = math.atan(rise / half)
    cos_p, sin_p = math.cos(pitch), math.sin(pitch)
    slope = math.hypot(half, rise)          # 屋脊到檐口的坡面长度

    eave_out = 0.12                         # 檐口（长边）水平出挑
    gable_out = 0.12                        # 山墙（短边）水平出挑
    plate_t = 0.10                          # 屋面板厚
    ext = eave_out / cos_p                  # 沿坡面越过檐口的长度
    plate_len = slope + ext

    # 屋面板，正面朝 +Y 绕 X 转 -pitch（-Y 侧镜像）
    for sgn in (1.0, -1.0):
        t_c = plate_len / 2.0
        cy_ = cyy + sgn * t_c * cos_p
        cz_ = wall_top + rise - t_c * sin_p
        b.box((hx + 2.0 * gable_out, plate_len, plate_t),
              (cxx, cy_, cz_), rotation=(-sgn * pitch, 0.0, 0.0), mat=roof_mat)

    # 屋脊盖板，挡住脊线处的窄缝
    b.box((hx + 2.0 * gable_out, 0.24, 0.12), (cxx, cyy, wall_top + rise),
          mat=roof_mat)

    # 山墙三角填补，逐级踏步上沿取坡面宽度
    n_steps = 16
    step = rise / float(n_steps)
    for gx in (cxx - hx / 2.0 + wall_t / 2.0, cxx + hx / 2.0 - wall_t / 2.0):
        for k in range(n_steps):
            w = hy * (1.0 - k / float(n_steps))
            b.box((wall_t, w, step + 0.006),
                  (gx, cyy, wall_top + (k + 0.5) * step), mat=gable_mat)

    # 檐口封边，下沿压住墙顶 0.10m
    for sgn in (1.0, -1.0):
        b.box((hx + 2.0 * gable_out, 0.06, 0.24),
              (cxx, cyy + sgn * (half + eave_out - 0.03), wall_top + 0.02),
              mat=edge_mat)


# 活动板房（箱式房，可拼成宿舍 / 办公区）
def build_prefab_house(collection=None):
    b = MeshBuilder("PrefabHouse")
    hx, hy, hz = C.HOUSE_SIZE
    count = C.HOUSE_COUNT
    rise = C.HOUSE_ROOF_H
    wall_t = 0.10

    for i in range(count):
        ox = i * (hx + 0.15)          # 每间之间留 15cm 缝
        cxx = ox + hx / 2.0

        # 底盘
        b.box((hx, hy, 0.16), (cxx, 0, 0.08), mat="steel_gray")

        # 四面墙：背面整墙，正面留门洞（两段墙 + 门楣）
        b.box((hx, wall_t, hz), (cxx, -hy / 2.0, 0.16 + hz / 2.0), mat="wall_white")

        door_w = 0.95
        front_len = (hx - door_w) / 2.0
        for seg_x in (ox + front_len / 2.0, ox + hx - front_len / 2.0):
            b.box((front_len, wall_t, hz), (seg_x, hy / 2.0, 0.16 + hz / 2.0),
                  mat="wall_white")

        b.box((wall_t, hy, hz), (ox + wall_t / 2.0, 0, 0.16 + hz / 2.0), mat="wall_white")
        b.box((wall_t, hy, hz), (ox + hx - wall_t / 2.0, 0, 0.16 + hz / 2.0),
              mat="wall_white")

        wall_top = 0.16 + hz
        face_y = hy / 2.0 + wall_t / 2.0 + 0.03       # 门窗贴在外墙面上

        # 门楣（门洞上方）
        b.box((door_w, wall_t, hz * 0.28), (ox + hx / 2.0, hy / 2.0,
                                            wall_top - hz * 0.14), mat="wall_white")

        # 门扇
        b.box((door_w, 0.05, hz * 0.72), (ox + hx / 2.0, face_y, 0.16 + hz * 0.36),
              mat="door_gray")

        # 窗
        for wx in (ox + hx * 0.18, ox + hx * 0.82):
            b.box((0.9, 0.06, 0.9), (wx, face_y, wall_top - 0.9), mat="glass")

        # 坡屋顶
        _dorm_roof(b, cxx, 0.0, hx, hy, wall_top, rise)

        # 门头雨棚（悬挑到走廊上方）
        ply = hy / 2.0 + 0.42
        b.box((door_w + 0.5, 0.8, 0.05), (ox + hx / 2.0, ply, wall_top + 0.32),
              mat="roof_blue")
        for sx in (ox + hx / 2.0 - door_w / 2.0 - 0.2, ox + hx / 2.0 + door_w / 2.0 + 0.2):
            b.beam((sx, hy / 2.0, wall_top + 0.05), (sx, ply + 0.36, wall_top + 0.30),
                   0.035, mat="galvanized")

        # 空调外机（背面悬挂）
        ac_x = ox + hx * 0.75
        ac_z = 0.16 + hz * 0.55
        b.box((0.8, 0.35, 0.55), (ac_x, -hy / 2.0 - 0.24, ac_z), mat="wall_white")
        b.box((0.86, 0.06, 0.06), (ac_x, -hy / 2.0 - 0.06, ac_z), mat="steel_gray")

        # 门牌 / 房号牌
        b.box((0.44, 0.05, 0.28), (ox + hx / 2.0 + 0.78, face_y, wall_top - 0.32),
              mat="board_blue")

        # 屋脊通风帽
        b.box((0.5, 0.5, 0.28), (cxx, 0.0, wall_top + rise + 0.14), mat="steel_gray")

    # 走廊（做一条通长走廊 + 栏杆）
    total_x = count * (hx + 0.15) - 0.15
    corr_y = hy / 2.0 + 1.1
    b.box((total_x, 2.0, 0.12), (total_x / 2.0, corr_y, 0.16), mat="steel_gray")
    b.beam((0.0, corr_y + 1.0, 0.16), (total_x, corr_y + 1.0, 0.16), 0.06, mat="steel_blue")
    b.beam((0.0, corr_y + 1.0, 1.06), (total_x, corr_y + 1.0, 1.06), 0.06, mat="steel_blue")
    step = 1.2
    k = 0
    while k * step <= total_x:
        b.beam((k * step, corr_y + 1.0, 0.16), (k * step, corr_y + 1.0, 1.06),
               0.05, mat="steel_blue")
        k += 1

    return b.build(collection)


# 大门门扇（单扇）：原点在竖向铰链轴，沿 direction*X 伸出，leaf 为扇长。
# direction=+1 左扇、-1 右扇；建好后前端只需转局部 Y 轴即可开合。
def _gate_leaf(direction, leaf):
    b = MeshBuilder("SiteGate_Leaf")

    def put(size, x_off, z, mat):
        b.box(size, (direction * x_off, 0.0, z), mat=mat)

    put((leaf, 0.07, 2.35), leaf / 2.0, 1.23, "fence_blue")           # 门板
    for zz in (0.11, 2.36):                                           # 上下横档
        put((leaf, 0.11, 0.13), leaf / 2.0, zz, "steel_gray")
    put((leaf, 0.11, 0.10), leaf / 2.0, 1.32, "steel_gray")           # 中横档
    for x_off in (0.06, leaf - 0.06):                                 # 两端竖梃
        put((0.12, 0.11, 2.5), x_off, 1.27, "steel_gray")
    b.cylinder(0.03, 0.3, (direction * (leaf - 0.2), 0.0, 1.32),      # 把手
               mat="galvanized", segments=6)
    return b


# 工地大门：门柱 + 门楣招牌 + 对开蓝门扇 + 减速带 + 人行通道 + 门卫室。
# 局部 x=0 为车道中心，+y 指向工地内侧；两扇门是独立节点 SiteGate_LeafL/LeafR。
def build_site_gate(collection=None):
    b = MeshBuilder("SiteGate")
    gw = C.GATE_WIDTH
    pw = C.GATE_PILLAR_W
    ph = C.GATE_HEIGHT
    px = gw / 2.0 + pw / 2.0

    # 门柱
    for sx in (-px, px):
        # 两级基座
        b.box((pw + 0.62, pw + 0.62, 0.35), (sx, 0.0, 0.175), mat="concrete_dark")
        b.box((pw + 0.4, pw + 0.4, 0.55), (sx, 0.0, 0.62), mat="concrete")
        b.box((pw + 0.2, pw + 0.2, 0.16), (sx, 0.0, 0.98), mat="concrete_dark")
        # 柱身砌体
        body_z0, body_z1 = 1.06, ph - 0.55
        b.box((pw, pw, body_z1 - body_z0), (sx, 0.0, (body_z0 + body_z1) / 2.0),
              mat="brick")
        zz = body_z0 + 0.62
        while zz < body_z1 - 0.15:
            b.box((pw + 0.05, pw + 0.05, 0.035), (sx, 0.0, zz), mat="concrete")
            zz += 0.62
        # 柱顶腰线 + 双层压顶
        b.box((pw + 0.28, pw + 0.28, 0.2), (sx, 0.0, ph - 0.45), mat="concrete")
        b.box((pw + 0.55, pw + 0.55, 0.34), (sx, 0.0, ph - 0.18), mat="concrete")
        b.box((pw + 0.32, pw + 0.32, 0.18), (sx, 0.0, ph + 0.09), mat="concrete_dark")
        # 柱顶庭院灯
        b.cylinder(0.075, 0.46, (sx, 0.0, ph + 0.41), mat="steel_gray", segments=8)
        b.box((0.32, 0.32, 0.16), (sx, 0.0, ph + 0.72), mat="lamp_white")
        b.box((0.36, 0.36, 0.06), (sx, 0.0, ph + 0.82), mat="concrete_dark")
        # 监控摄像头（挑臂 + 机身，朝工地外侧）
        b.beam((sx, -(pw / 2.0), ph - 1.5), (sx, -(pw / 2.0 + 0.62), ph - 1.28),
               0.06, mat="galvanized")
        b.box((0.2, 0.34, 0.2), (sx, -(pw / 2.0 + 0.78), ph - 1.25), mat="wall_white")
        b.box((0.12, 0.12, 0.12), (sx, -(pw / 2.0 + 1.0), ph - 1.25), mat="rail_black")
        # 柱脚防撞护角（反光）
        for cx in (sx - pw / 2.0, sx + pw / 2.0):
            b.box((0.10, 0.10, 1.0), (cx, -pw / 2.0, 0.5), mat="hazard_yellow")

    # 门楣横梁 + 招牌
    lintel_w = gw + pw * 2.0 + 0.4
    b.box((lintel_w, 0.66, 0.5), (0.0, 0.0, ph - 0.25), mat="concrete")
    b.box((lintel_w + 0.1, 0.3, 0.12), (0.0, -0.45, ph - 0.42), mat="concrete_dark")
    sign_w, sign_h = gw + 0.9, 1.2
    b.box((sign_w, 0.2, sign_h), (0.0, 0.0, ph + 0.82), mat="board_blue")
    for zz in (ph + 0.82 + sign_h / 2.0 + 0.08, ph + 0.82 - sign_h / 2.0 - 0.08):
        b.box((sign_w + 0.22, 0.12, 0.16), (0.0, -0.1, zz), mat="steel_gray")
    for sx in (-(sign_w + 0.22) / 2.0, (sign_w + 0.22) / 2.0):
        b.box((0.16, 0.12, sign_h + 0.32), (sx, -0.1, ph + 0.82), mat="steel_gray")
    for sx in (-(gw / 2.0 - 0.5), gw / 2.0 - 0.5):
        b.box((0.18, 0.18, 0.24), (sx, 0.0, ph + 0.12), mat="steel_gray")

    # 车道减速带
    b.box((gw, 0.36, 0.10), (0.0, 2.4, 0.05), mat="hazard_yellow")           # 减速带
    b.box((gw, 0.36, 0.10), (0.0, 3.6, 0.05), mat="hazard_yellow")

    # 人脸识别人行通道
    ped_w = 2.2
    ped_cx = gw / 2.0 + pw + ped_w / 2.0            # 5.0 ~ 7.2
    ped_h = 2.85
    for sx in (ped_cx - ped_w / 2.0, ped_cx + ped_w / 2.0):                 # 通道门架立柱
        b.box((0.34, 0.34, 0.26), (sx, 0.0, 0.13), mat="concrete")
        b.beam((sx, 0.0, 0.26), (sx, 0.0, ped_h), 0.22, mat="steel_gray")
        b.box((0.44, 0.44, 0.08), (sx, 0.0, ped_h + 0.04), mat="steel_blue")
    b.box((ped_w + 0.5, 0.16, 0.12), (ped_cx, 0.0, ped_h), mat="steel_blue")  # 通道顶梁
    # 通道小顶棚（与工具房同款弧形棚面）
    _arc_canopy(b, ped_cx, ped_w + 0.6, 2.42, 1.35, 34.0, 6, 0.15)
    # 人脸识别终端（底座落地 + 立柱 + 屏幕 + 摄像头，不悬空）
    b.box((0.30, 0.30, 0.12), (ped_cx - ped_w / 2.0 + 0.30, 0.0, 0.06),
          mat="steel_gray")
    b.beam((ped_cx - ped_w / 2.0 + 0.30, 0.0, 0.12),
           (ped_cx - ped_w / 2.0 + 0.30, 0.0, 1.52), 0.12, mat="steel_gray")
    b.box((0.20, 0.30, 0.40), (ped_cx - ped_w / 2.0 + 0.30, -0.04, 1.42),
          mat="board_blue")
    b.box((0.16, 0.12, 0.10), (ped_cx - ped_w / 2.0 + 0.30, -0.04, 1.68),
          mat="rail_black")
    # 三辊闸 / 翼闸（两片翼板 + 机箱，机箱落地）
    b.box((0.26, 0.60, 0.90), (ped_cx + ped_w / 2.0 - 0.24, 0.0, 0.45),
          mat="steel_gray")
    b.box((0.42, 0.10, 0.34), (ped_cx + ped_w / 2.0 - 0.24, 0.0, 1.06),
          mat="board_blue")
    for sy in (-0.22, 0.22):
        b.box((0.90, 0.05, 0.42), (ped_cx - 0.12, sy, 0.86), mat="glass")
    # 地面标线
    walk_w = ped_w - 0.16
    for k in range(3):
        b.box((walk_w - 0.3, 0.16, 0.02), (ped_cx, 0.4 + k * 0.5, 0.075),
              mat="hazard_yellow")
    b.box((0.5, 0.8, 0.02), (ped_cx, 2.7, 0.075), mat="line_white")
    b.box((0.9, 0.5, 0.02), (ped_cx, 3.3, 0.075), mat="line_white")

    # 门卫室（旋转 90°，门窗朝西）
    hx, hy, hz = C.GATE_HOUSE_SIZE
    hcx = 9.6                       # 大门轴线以东，让开人行通道与路灯
    hcy = 3.6                       # 退到围墙内侧
    base_z = 0.39
    hw = hy / 2.0                   # 旋转后沿 X 的半宽
    hd = hx / 2.0                   # 旋转后沿 Y 的半深
    b.box((hy + 0.6, hx + 0.6, 0.28), (hcx, hcy, 0.14), mat="concrete")
    b.box((hy + 0.3, hx + 0.3, 0.12), (hcx, hcy, 0.33), mat="concrete_dark")
    b.box((hy, hx, hz), (hcx, hcy, base_z + hz / 2.0), mat="wall_white")
    b.box((hy + 0.06, hx + 0.06, 0.3), (hcx, hcy, base_z + 0.15), mat="concrete_dark")
    win_z = base_z + hz * 0.62
    # 值班窗（朝西）+ 侧窗（朝南）
    b.box((0.07, 1.40, 1.0), (hcx - hw - 0.04, hcy - 0.55, win_z), mat="glass")
    b.box((0.10, 1.52, 0.09), (hcx - hw - 0.04, hcy - 0.55, win_z - 0.54), mat="concrete")
    b.box((0.10, 1.52, 0.08), (hcx - hw - 0.04, hcy - 0.55, win_z + 0.54), mat="concrete")
    b.box((0.09, 0.07, 1.04), (hcx - hw - 0.04, hcy - 0.55, win_z), mat="steel_gray")
    b.box((hy * 0.6, 0.07, 1.0), (hcx, hcy - hd - 0.04, win_z), mat="glass")
    b.box((hy * 0.66, 0.10, 0.09), (hcx, hcy - hd - 0.04, win_z - 0.54), mat="concrete")
    b.box((hy * 0.66, 0.10, 0.08), (hcx, hcy - hd - 0.04, win_z + 0.54), mat="concrete")
    b.box((0.07, 0.09, 1.04), (hcx, hcy - hd - 0.04, win_z), mat="steel_gray")
    # 门（朝西）
    b.box((0.07, 1.0, 2.0), (hcx - hw - 0.05, hcy + 0.9, base_z + 1.0), mat="door_gray")
    b.box((0.10, 1.12, 0.12), (hcx - hw - 0.05, hcy + 0.9, base_z + 2.04),
          mat="steel_gray")
    b.cylinder(0.028, 0.26, (hcx - hw - 0.12, hcy + 0.54, base_z + 1.05),
               mat="galvanized", segments=6)
    # 屋面
    b.box((hy + 0.5, hx + 0.5, 0.14), (hcx, hcy, base_z + hz + 0.07), mat="roof_blue")

    gate = b.build(collection)

    # 两扇蓝色门扇：各自独立节点，原点在自身铰链轴上，铰链从门洞两端内收 0.40m，
    # 这样转到任意角度（含 90°）都不会插进门柱基座。闭合时正好盖住 7m 车行道。
    hinge_x = gw / 2.0 - 0.40
    leaf = hinge_x
    make_object(_gate_leaf(1.0, leaf), "SiteGate_LeafL", collection,
                location=(-hinge_x, 0.0, 0.0))
    make_object(_gate_leaf(-1.0, leaf), "SiteGate_LeafR", collection,
                location=(hinge_x, 0.0, 0.0))
    return gate


# 生活区洗漱池：台面沿 X 布置，龙头朝 +Y，原点在台面中心
def build_camp_basin(collection=None):
    b = MeshBuilder("CampBasin")
    L = 9.6                                    # 台面长度
    # 地面铺装 + 排水明沟
    b.box((L + 1.6, 2.4, 0.08), (0.0, 0.55, 0.04), mat="concrete_dark")
    b.box((L + 0.4, 0.20, 0.06), (0.0, -0.75, 0.06), mat="steel_gray")
    # 水池台面（面砖 + 前裙 + 挡水沿）
    b.box((L, 1.0, 0.72), (0.0, 0.0, 0.36), mat="concrete")
    b.box((L + 0.10, 1.06, 0.08), (0.0, 0.0, 0.76), mat="wall_white")
    b.box((L + 0.06, 0.10, 0.12), (0.0, 0.53, 0.74), mat="wall_white")
    b.box((L, 0.10, 0.30), (0.0, -0.52, 0.62), mat="wall_white")
    # 6 只水槽 + 6 只龙头
    for i in range(6):
        xx = -L / 2.0 + 0.95 + i * 1.55
        b.box((1.15, 0.62, 0.14), (xx, 0.06, 0.68), mat="water")
        b.cylinder(0.045, 0.42, (xx, 0.40, 0.98), mat="galvanized", segments=6)
        b.beam((xx, 0.40, 1.16), (xx, 0.06, 1.16), 0.04, mat="galvanized")
    # 背墙（面砖 + 镜面 + 挂杆）
    b.box((L, 0.16, 1.30), (0.0, 0.66, 1.45), mat="wall_white")
    b.box((L - 0.6, 0.06, 0.50), (0.0, 0.74, 1.30), mat="glass")
    b.beam((-L / 2.0, 0.86, 1.85), (L / 2.0, 0.86, 1.85), 0.045,
           mat="galvanized")
    # 雨棚（立柱 + 纵梁 + 棚板 + 斜撑）
    for sx in (-(L / 2.0 - 0.5), 0.0, L / 2.0 - 0.5):
        b.beam((sx, 1.15, 0.02), (sx, 1.15, 2.55), 0.07, mat="galvanized")
        b.beam((sx, 1.15, 2.55), (sx, 0.55, 2.75), 0.05, mat="galvanized")
    b.beam((-L / 2.0 - 0.3, 1.15, 2.62), (L / 2.0 + 0.3, 1.15, 2.62), 0.06,
           mat="galvanized")
    b.box((L + 0.8, 1.9, 0.07), (0.0, 0.62, 2.80), mat="tarp_blue")
    return b.build(collection)


# 装配式彩钢围挡：沿局部 +X 排布，单段 18m = 6 块 3m 板
def build_fence(collection=None):
    b = MeshBuilder("Fence")
    pw = C.FENCE_PANEL_W
    fh = C.FENCE_HEIGHT
    post = C.FENCE_POST
    count = C.FENCE_COUNT

    total = pw * count
    # 条形基础（挡水台）+ 立柱独立基础墩
    b.box((total + post, 0.52, 0.28), (total / 2.0 - post / 2.0, 0, 0.14),
          mat="concrete_dark")
    b.box((total + post + 0.06, 0.58, 0.10), (total / 2.0 - post / 2.0, 0, 0.31),
          mat="concrete")
    for i in range(count + 1):
        x = i * pw - post / 2.0
        b.box((0.62, 0.66, 0.20), (x, 0, 0.40), mat="concrete")

    # 底座通长槽钢
    b.box((total, 0.10, 0.12), (total / 2.0 - post / 2.0, 0.02, 0.52),
          mat="steel_gray")

    for i in range(count):
        x0 = i * pw
        cx = x0 + pw / 2.0
        pan_h = fh - 0.46                       # 面板高度
        # 压型彩钢板（内嵌，和立柱分开）
        b.box((pw - post * 2, 0.055, pan_h), (cx, 0.0, 0.58 + pan_h / 2.0),
              mat="fence_green")
        # 密排竖楞（每块 7 道，做出压型板的波纹）
        for k in range(1, 7):
            xr = x0 + pw * k / 7.0
            b.beam((xr, 0.055, 0.60), (xr, 0.055, 0.58 + pan_h - 0.02), 0.045,
                   mat="fence_blue")
        # 板缝压条（相邻两块之间）
        if i > 0:
            b.beam((x0, 0.06, 0.58), (x0, 0.06, 0.58 + pan_h), 0.06, mat="fence_blue")
        # 上下横梁（冷弯薄壁型钢）
        b.box((pw - post * 2, 0.09, 0.10), (cx, 0.055, 0.66), mat="steel_gray")
        b.box((pw - post * 2, 0.09, 0.10), (cx, 0.055, 0.58 + pan_h - 0.06),
              mat="steel_gray")
        # 反光警示带
        b.box((pw - post * 2, 0.02, 0.16), (cx, 0.05, 0.58 + pan_h * 0.42),
              mat="hazard_yellow")
        # 顶部收边压顶（蓝色收口 + 滴水线）
        b.box((pw - post * 2 + 0.04, 0.16, 0.12), (cx, 0.0, 0.58 + pan_h + 0.05),
              mat="fence_blue")
        b.box((pw - post * 2 + 0.10, 0.14, 0.05), (cx, 0.0, 0.58 + pan_h + 0.13),
              mat="roof_blue")

    # 每 6 块挂一块安全生产标识牌
    b.box((0.90, 0.06, 1.10), (2.05, 0.06, 1.30), mat="board_blue")
    b.box((0.76, 0.04, 0.34), (2.05, 0.10, 1.62), mat="line_white")
    b.box((0.76, 0.04, 0.24), (2.05, 0.10, 1.18), mat="hazard_yellow")

    # 立柱
    n_posts = count + 1
    for i in range(n_posts):
        x = i * pw - post / 2.0
        b.beam((x, 0, 0.44), (x, 0, 0.58 + fh - 0.46 + 0.10), post, mat="steel_gray")
        b.box((post + 0.10, post + 0.10, 0.05), (x, 0, 0.58 + fh - 0.46 + 0.13),
              mat="steel_gray")
        b.box((post + 0.14, post + 0.14, 0.05), (x, 0, 0.44), mat="steel_gray")

    # 斜撑，隔一块在背面加固
    for i in range(0, count, 2):
        x = i * pw - post / 2.0
        b.beam((x, -0.12, 0.55), (x + pw, -0.12, 0.55 + fh * 0.55), 0.05,
               mat="steel_gray")
        b.beam((x, -0.12, 0.55), (x, -0.30, 0.20), 0.045, mat="steel_gray")

    return b.build(collection)


# 材料堆场（钢筋堆 / 砂石堆 / 砖堆 / 钢管堆）
def build_material_yard(collection=None):
    b = MeshBuilder("MaterialYard")

    # 前后两排堆放
    row_a, row_b = 0.0, 7.0

    # 钢筋堆：三捆，三角形码放
    for bundle in range(3):
        by = row_a + (bundle - 1) * 1.55
        for row in range(3):
            for col in range(3 - row):
                yy = by + (col - (2 - row) / 2.0) * 0.44
                z = 0.16 + row * 0.40
                b.cylinder(0.20, 8.0, (-6.0, yy, z), rotation=(0, math.pi / 2.0, 0),
                           mat="rebar", segments=8)

    # 钢管堆：两层码放
    for row in range(2):
        for col in range(4 - row):
            yy = row_b + (col - (3 - row) / 2.0) * 0.36
            z = 0.16 + row * 0.32
            b.cylinder(0.16, 6.0, (-6.0, yy, z), rotation=(0, math.pi / 2.0, 0),
                       mat="pipe_steel", segments=8)

    # 砖堆：两垛，多层错缝
    for sx in (3.0, 7.5):
        for layer in range(4):
            rows = 4 - layer
            for r in range(rows):
                yy = row_a + (r - (rows - 1) / 2.0) * 0.62
                b.box((2.4, 0.55, 0.24), (sx, yy, 0.12 + layer * 0.25), mat="brick")

    # 木方堆
    for layer in range(3):
        for r in range(2):
            yy = row_b + (r - 0.5) * 0.42
            b.box((3.0, 0.34, 0.28), (4.5, yy, 0.14 + layer * 0.30), mat="wood")

    # 砂石堆：圆锥料堆
    b.cone(3.0, 0.35, 1.8, (13.0, row_a + 1.5, 0.9), mat="sand", segments=14)
    b.cone(2.4, 0.30, 1.5, (13.0, row_b + 1.5, 0.75), mat="gravel", segments=14)

    # 砂石堆挡墙，防止散料外溢
    b.box((0.30, 7.4, 0.85), (9.5, row_a + 1.5, 0.42), mat="concrete_dark")
    b.box((0.30, 6.2, 0.85), (10.1, row_b + 1.5, 0.42), mat="concrete_dark")

    # 木方堆顶篷布
    b.box((3.2, 1.0, 0.10), (4.5, row_b, 0.93), mat="tarp_blue")

    # 材料标识牌
    for (sx, sy) in ((-9.8, row_a - 3.4), (5.2, row_b - 2.8), (12.0, row_a + 4.4)):
        b.cylinder(0.05, 2.2, (sx, sy, 1.1), mat="galvanized", segments=6)
        b.box((1.4, 0.06, 0.9), (sx, sy, 1.75), mat="board_blue")

    # 场地照明灯杆
    for (lx, ly) in ((-10.5, -4.5), (14.5, 9.0)):
        pole_h = 8.0
        b.box((0.6, 0.6, 0.4), (lx, ly, 0.20), mat="concrete")
        b.cylinder(0.12, pole_h, (lx, ly, 0.4 + pole_h / 2.0), mat="galvanized", segments=8)
        b.beam((lx, ly, 0.4 + pole_h), (lx + 1.4, ly, 0.4 + pole_h), 0.08, mat="galvanized")
        b.box((0.55, 0.38, 0.20), (lx + 1.5, ly, 0.4 + pole_h - 0.08), mat="lamp_white")

    return b.build(collection)


# 开挖土堆：主堆 + 侧坡 + 坡脚散土 + 土块 + 车辙
def _dirt_pile(b, cx, cy, r, h):
    skirt = r * 1.75

    # 坡脚铺散的松土
    b.cone(skirt, skirt, r * 0.05, (cx, cy, r * 0.025), mat="dirt", segments=20)
    # 主堆，顶面削平
    b.cone(r, r * 0.34, h, (cx, cy, h / 2.0), mat="dirt_dark", segments=20)
    # 顶部干土棱
    for (dx, dy, k, hk, m) in ((0.10, 0.06, 0.30, 0.20, "soil_dry"),
                               (-0.20, 0.18, 0.23, 0.15, "dirt_dark"),
                               (0.18, -0.18, 0.21, 0.13, "soil_dry")):
        b.cone(r * k, r * k * 0.35, h * hk, (cx + dx * r, cy + dy * r,
                                             h * (0.94 + hk / 2.0)),
               mat=m, segments=12)
    # 错落的侧坡
    for (fx, fy, k, hk) in ((0.70, 0.42, 0.62, 0.58),
                            (-0.62, 0.66, 0.54, 0.50),
                            (-0.34, -0.78, 0.66, 0.62),
                            (0.58, -0.60, 0.46, 0.44)):
        rr, hh = r * k, h * hk
        b.cone(rr, rr * 0.30, hh, (cx + fx * r, cy + fy * r, hh / 2.0),
               mat="dirt_dark", segments=14)
    # 坡脚更矮更碎的小土包
    for (fx, fy, k) in ((0.95, 0.10, 0.34), (-0.86, -0.30, 0.30),
                        (0.10, 0.92, 0.28), (-0.20, -0.95, 0.32)):
        rr = r * k
        b.cone(rr, rr * 0.35, r * 0.22, (cx + fx * r, cy + fy * r, r * 0.11),
               mat="dirt", segments=12)
    # 干土块 / 土坷垃
    for (dx, dy, m) in ((0.30, 0.60, "soil_dry"), (-0.52, 0.28, "dirt_dark"),
                        (0.66, -0.30, "soil_dry"), (-0.26, -0.58, "dirt_dark")):
        dd = math.hypot(dx, dy)
        b.sphere(r * 0.15, (cx + dx * r, cy + dy * r, max(0.18 * r, h * (1.0 - dd) * 0.82)),
                 mat=m, subdiv=1, scale=(1.0, 1.0, 0.55))
    # 坡脚车辙，绕竖直轴铺平
    for (dx, dy, ang) in ((0.00, 1.32, 0.00), (1.26, 0.52, 1.15), (-1.22, -0.52, -1.15)):
        b.box((r * 1.00, r * 0.12, r * 0.015), (cx + dx * r, cy + dy * r, r * 0.065),
              rotation=(0.0, 0.0, ang), mat="dirt_dark")


def build_dirt_pile(collection=None):
    """单堆开挖土（单位尺寸：底半径 1m、堆高 1m），摆放时按实际尺寸缩放。"""
    b = MeshBuilder("DirtPile")
    _dirt_pile(b, 0.0, 0.0, 1.0, 1.0)
    return b.build(collection)


# 基坑：四面坑壁 + 坑底 + 集水井 + 临边防护，中心在坑的平面中心
def _pit(b, pw, pd, depth, wall, edge_h=1.2):
    aw, ad = pw / 2.0, pd / 2.0

    # 四面坑壁
    b.box((pw + 2 * wall, wall, depth), (0.0, -ad - wall / 2.0, -depth / 2.0),
          mat="dirt_dark")
    b.box((pw + 2 * wall, wall, depth), (0.0, ad + wall / 2.0, -depth / 2.0),
          mat="dirt_dark")
    b.box((wall, pd, depth), (-aw - wall / 2.0, 0.0, -depth / 2.0), mat="dirt_dark")
    b.box((wall, pd, depth), (aw + wall / 2.0, 0.0, -depth / 2.0), mat="dirt_dark")

    # 坑底 + 集水井
    b.box((pw + 0.4, pd + 0.4, 0.3), (0.0, 0.0, -depth + 0.15), mat="dirt_dark")
    b.box((4.0, 4.0, 0.45), (-aw + 4.5, -ad + 4.5, -depth + 0.55), mat="concrete_dark")
    b.box((3.0, 3.0, 0.10), (-aw + 4.5, -ad + 4.5, -depth + 0.72), mat="water")

    # 临边防护，红白栏杆
    for yy in (-ad, ad):
        n = max(2, int(pw / 2.5))
        for k in range(n + 1):
            xx = -aw + pw * k / float(n)
            b.beam((xx, yy, 0.0), (xx, yy, edge_h), 0.06, mat="paint_red")
        for zz in (edge_h, edge_h * 0.5):
            b.beam((-aw, yy, zz), (aw, yy, zz), 0.05, mat="paint_red")
    for xx in (-aw, aw):
        n = max(2, int(pd / 2.5))
        for k in range(n + 1):
            yy = -ad + pd * k / float(n)
            b.beam((xx, yy, 0.0), (xx, yy, edge_h), 0.06, mat="paint_red")
        for zz in (edge_h, edge_h * 0.5):
            b.beam((xx, -ad, zz), (xx, ad, zz), 0.05, mat="paint_red")


def build_pit(collection=None):
    """基坑（按 17m × 22m 建模，摆放时按各自宽度在 X 向缩放）。"""
    b = MeshBuilder("Pit")
    _pit(b, 17.0, 22.0, C.PIT_DEPTH, C.PIT_WALL)
    return b.build(collection)


# 基坑边的零星建筑材料
def build_pit_materials(collection=None):
    """基坑边的零星建筑材料：钢筋捆 / 砖垛 / 水泥袋三小堆，占地约 6×4m。"""
    b = MeshBuilder("PitMaterials")
    sg = "steel_gray"

    # 一小块硬化地面
    b.box((6.0, 4.0, 0.08), (0.0, 0.0, 0.04), mat="concrete_dark")

    # ① 钢筋捆（3 捆 + 2 根垫木）
    for k in range(3):
        b.cylinder(0.15, 3.0, (-0.30 + k * 0.34, -1.35, 0.30 + k * 0.05),
                   rotation=(math.pi / 2.0, 0.0, 0.0), mat="rebar", segments=10)
    for dx in (-1.25, 0.85):
        b.box((0.10, 0.80, 0.20), (dx, -1.35, 0.10), mat="wood")

    # ② 砖垛（两层，各一块托板）
    for lv in range(2):
        b.box((1.80, 1.05, 0.36), (-1.55, 1.05, 0.26 + lv * 0.44), mat="brick")
        b.box((1.92, 1.15, 0.06), (-1.55, 1.05, 0.47 + lv * 0.44), mat="wood")

    # ③ 水泥袋垛（3 层 × 3 袋）
    for lv in range(3):
        for k in range(3):
            b.box((0.66, 0.44, 0.17), (1.75, -0.55 + (k - 1) * 0.70,
                                       0.16 + lv * 0.18), mat="wall_white")

    return b.build(collection)


def build_site_ground(collection=None):
    b = MeshBuilder("SiteGround")
    size = C.SITE_SIZE
    half = size / 2.0
    rw = C.ROAD_WIDTH
    t = C.GROUND_THICKNESS

    def slab(x0, x1, y0, y1, mat="dirt"):
        if x1 - x0 < 0.01 or y1 - y0 < 0.01:
            return
        b.box((x1 - x0, y1 - y0, t), ((x0 + x1) / 2.0, (y0 + y1) / 2.0, -t / 2.0),
              mat=mat)

    # 素土面，有基坑就把坑挖空
    if C.PIT_ENABLE and C.PITS:
        # 按坑边界切网格，跳过坑里的格子
        xs = sorted({-half, half} | {p[0] for p in C.PITS} | {p[1] for p in C.PITS})
        ys = sorted({-half, half} | {p[2] for p in C.PITS} | {p[3] for p in C.PITS})
        for i in range(len(xs) - 1):
            for j in range(len(ys) - 1):
                gx0, gx1 = xs[i], xs[i + 1]
                gy0, gy1 = ys[j], ys[j + 1]
                gmx, gmy = (gx0 + gx1) / 2.0, (gy0 + gy1) / 2.0
                if any(p[0] <= gmx <= p[1] and p[2] <= gmy <= p[3] for p in C.PITS):
                    continue
                slab(gx0, gx1, gy0, gy1)
        # 坑壁等改成独立模型 pit
    else:
        slab(-half, half, -half, half)

    # 土堆是独立模型 dirt_pile

    # 道路
    road_x = -half + 16.0          # 南北主路（大门进出）
    road_y = -half + 18.0          # 东西主路
    b.box((rw, size, 0.06), (road_x, 0.0, 0.03), mat="asphalt")
    b.box((size, rw, 0.06), (0.0, road_y, 0.03), mat="asphalt")

    # 工人生活区铺装
    b.box((40.0, 31.5, 0.08), (35.0, 39.75, 0.04), mat="concrete")

    # 绿化带（北侧一条）
    b.box((size - 6.0, 2.4, 0.10), (0.0, half - 1.8, 0.05), mat="grass")

    # 主干道中心虚线
    for k in range(-8, 9):
        b.box((0.18, 3.0, 0.03), (road_x, k * 6.0, 0.07), mat="line_white")
        b.box((3.0, 0.18, 0.03), (k * 6.0, road_y, 0.07), mat="line_white")

    # 支路，在基坑与北侧建筑之间的走廊正中
    nx0, nx1 = road_x - rw / 2.0, road_x + rw / 2.0      # 南北主路的横向范围
    ny0, ny1 = road_y - rw / 2.0, road_y + rw / 2.0      # 东西主路的纵向范围
    br_y = 25.5                    # 支路中心线
    br_w = 4.6                     # 支路车道宽
    br_x0 = nx1                    # 西端接南北主路东缘
    br_x1 = 13.0                   # 东端止于开挖区东缘，不越进生活区
    b.box((br_x1 - br_x0, br_w, 0.06), ((br_x0 + br_x1) / 2.0, br_y, 0.03),
          mat="asphalt")
    for sy in (br_y - br_w / 2.0 + 0.15, br_y + br_w / 2.0 - 0.15):   # 两侧边线
        b.box((br_x1 - br_x0, 0.12, 0.03), ((br_x0 + br_x1) / 2.0, sy, 0.07),
              mat="line_white")
    xk = br_x0 + 3.0                                                  # 中心虚线
    while xk <= br_x1 - 1.5:
        b.box((3.0, 0.18, 0.03), (xk, br_y, 0.07), mat="line_white")
        xk += 6.0

    # 排水沟，每条主路两侧各一条
    # 遇路口断开，交叉口中间不留灰带
    br_y0, br_y1 = br_y - br_w / 2.0, br_y + br_w / 2.0
    for sx in (nx1 + 0.5, nx0 - 0.5):
        b.box((0.5, ny0 + half, 0.08), (sx, (ny0 - half) / 2.0, 0.04), mat="concrete_dark")
        if sx > road_x:            # 东侧排水沟在支路路口处断开
            b.box((0.5, br_y0 - ny1, 0.08), (sx, (ny1 + br_y0) / 2.0, 0.04),
                  mat="concrete_dark")
            b.box((0.5, half - br_y1, 0.08), (sx, (br_y1 + half) / 2.0, 0.04),
                  mat="concrete_dark")
        else:
            b.box((0.5, half - ny1, 0.08), (sx, (ny1 + half) / 2.0, 0.04),
                  mat="concrete_dark")
    for sy in (ny1 + 0.5, ny0 - 0.5):
        b.box((nx0 + half, 0.5, 0.08), ((-half + nx0) / 2.0, sy, 0.04), mat="concrete_dark")
        b.box((half - nx1, 0.5, 0.08), ((nx1 + half) / 2.0, sy, 0.04), mat="concrete_dark")

    return b.build(collection)


# 生活区大门：门柱 + 门楣 + 门牌
def build_camp_gate(collection=None):
    b = MeshBuilder("CampGate")
    gw = 5.8                 # 门洞净宽
    pw = 0.6                 # 门柱宽度
    ph = 2.9                 # 门柱高度
    px = gw / 2.0 + pw / 2.0

    # 门柱
    for sx in (-px, px):
        b.box((pw + 0.34, pw + 0.34, 0.22), (sx, 0.0, 0.11), mat="concrete")
        b.box((pw, pw, ph), (sx, 0.0, 0.22 + ph / 2.0), mat="brick")
        for zz in (1.28, 2.10):
            b.box((pw + 0.05, pw + 0.05, 0.04), (sx, 0.0, zz), mat="concrete")
        b.box((pw + 0.22, pw + 0.22, 0.18), (sx, 0.0, 0.22 + ph + 0.09), mat="concrete")
        b.box((pw + 0.10, pw + 0.10, 0.08), (sx, 0.0, 0.22 + ph + 0.22), mat="concrete_dark")

    # 门楣 + 门牌
    b.box((gw + pw * 2.0 + 0.2, 0.42, 0.4), (0.0, 0.0, 0.22 + ph - 0.2), mat="concrete")
    b.box((gw - 0.9, 0.14, 0.62), (0.0, 0.0, 0.22 + ph + 0.42), mat="board_blue")
    b.box((gw - 0.76, 0.06, 0.06), (0.0, -0.1, 0.22 + ph + 0.42), mat="steel_gray")

    # 门柱内侧壁灯
    for sx in (-px + pw / 2.0 + 0.1, px - pw / 2.0 - 0.1):
        b.box((0.14, 0.14, 0.22), (sx, 0.0, 0.22 + ph - 0.62), mat="lamp_white")

    # 门柱顶灯
    for sx in (-px, px):
        b.cylinder(0.05, 0.3, (sx, 0.0, 0.22 + ph + 0.41), mat="steel_gray", segments=8)
        b.box((0.2, 0.2, 0.1), (sx, 0.0, 0.22 + ph + 0.61), mat="lamp_white")

    return b.build(collection)


# 工人生活区：宿舍排屋 + 晾衣架 + 垃圾桶
def build_labor_camp(collection=None):
    b = MeshBuilder("LaborCamp")
    hx, hy, hz = C.HOUSE_SIZE          # 6.0 × 3.0 × 2.8
    rows = C.CAMP_ROWS
    rooms = C.CAMP_ROOMS
    rise = C.HOUSE_ROOF_H
    wall_t = 0.10
    row_pitch = 9.5                    # 排间距
    wall_top_off = 0.16 + hz

    total_x = rooms * (hx + 0.15) - 0.15
    base_top = 1.0                     # 下裙顶标高

    def wall_stack(sx, sy, cx, cy, z0, z1):
        """一段墙：跨下裙线时分成灰色下裙 + 白色上身。"""
        if z1 - z0 < 0.02:
            return
        zb = min(max(base_top, z0), z1)
        if zb - z0 > 0.02:
            b.box((sx, sy, zb - z0), (cx, cy, (z0 + zb) / 2.0), mat="concrete")
        if z1 - zb > 0.02:
            b.box((sx, sy, z1 - zb), (cx, cy, (zb + z1) / 2.0), mat="wall_white")

    def front_seg(ax0, ax1, az0, az1, yy):
        """前墙分片砌筑，绕开门洞窗洞。"""
        if ax1 - ax0 < 0.02 or az1 - az0 < 0.02:
            return
        wall_stack(ax1 - ax0, wall_t, (ax0 + ax1) / 2.0, yy, az0, az1)

    for r in range(rows):
        oy = r * row_pitch
        for i in range(rooms):
            ox = i * (hx + 0.15)
            cxx = ox + hx / 2.0
            cyy = oy + hy / 2.0

            b.box((hx, hy, 0.16), (cxx, cyy, 0.08), mat="steel_gray")       # 底盘
            # 背墙 + 两侧山墙
            wall_stack(hx, wall_t, cxx, oy + wall_t / 2.0, 0.16, 0.16 + hz)
            wall_stack(wall_t, hy, ox + wall_t / 2.0, cyy, 0.16, 0.16 + hz)
            wall_stack(wall_t, hy, ox + hx - wall_t / 2.0, cyy, 0.16, 0.16 + hz)

            # 前墙，按门窗洞拆分砌筑
            fy = oy + hy - wall_t / 2.0
            door_w, door_h = 0.95, hz * 0.72
            win_w, win_z0, win_h = 0.90, 1.10, 1.00
            win_cx = (ox + hx * 0.18, ox + hx * 0.82)
            holes = [(cxx - door_w / 2.0, cxx + door_w / 2.0)]
            for wc in win_cx:
                holes.append((wc - win_w / 2.0, wc + win_w / 2.0))
            holes.sort()
            xa = ox
            for (ax0, ax1) in holes:
                front_seg(xa, ax0, 0.16, 0.16 + hz, fy)
                xa = ax1
            front_seg(xa, ox + hx, 0.16, 0.16 + hz, fy)
            for wc in win_cx:
                front_seg(wc - win_w / 2.0, wc + win_w / 2.0, 0.16, win_z0, fy)
                front_seg(wc - win_w / 2.0, wc + win_w / 2.0, win_z0 + win_h,
                          0.16 + hz, fy)
            front_seg(cxx - door_w / 2.0, cxx + door_w / 2.0, 0.16 + door_h,
                      0.16 + hz, fy)

            # 门
            dy = fy + wall_t / 2.0 + 0.015
            for jx in (cxx - door_w / 2.0 + 0.045, cxx + door_w / 2.0 - 0.045):
                b.beam((jx, dy, 0.16), (jx, dy, 0.16 + door_h - 0.05), 0.09,
                       mat="steel_gray")
            b.beam((cxx - door_w / 2.0 + 0.045, dy, 0.16 + door_h - 0.05),
                   (cxx + door_w / 2.0 - 0.045, dy, 0.16 + door_h - 0.05), 0.09,
                   mat="steel_gray")
            b.box((door_w - 0.20, 0.05, door_h - 0.12),
                  (cxx, dy + 0.02, 0.16 + door_h / 2.0 - 0.02), mat="door_gray")
            for zz in (0.16 + door_h * 0.46, 0.16 + door_h * 0.78):
                b.box((door_w - 0.20, 0.035, 0.06), (cxx, dy + 0.055, zz),
                      mat="steel_gray")
            b.cylinder(0.028, 0.2, (cxx + door_w / 2.0 - 0.2, dy + 0.09, 1.02),
                       mat="galvanized", segments=6)
            b.box((door_w + 0.5, 0.6, 0.14), (cxx, dy + 0.28, 0.07), mat="concrete")
            b.box((door_w + 0.56, 0.76, 0.06), (cxx, dy + 0.42, 0.16 + door_h + 0.3),
                  mat="roof_blue")
            for sx in (cxx - door_w / 2.0 - 0.16, cxx + door_w / 2.0 + 0.16):
                b.beam((sx, dy + 0.74, 0.16 + door_h + 0.04),
                       (sx, dy + 0.74, 0.16 + door_h + 0.27), 0.04, mat="galvanized")
            b.box((0.14, 0.14, 0.2),
                  (cxx - door_w / 2.0 - 0.28, dy, 0.16 + door_h + 0.04),
                  mat="lamp_white")

            # 窗
            for wc in win_cx:
                b.box((win_w + 0.3, 0.2, 0.1), (wc, dy + 0.05, win_z0 - 0.05),
                      mat="concrete")
                b.box((win_w + 0.34, 0.14, 0.1), (wc, dy + 0.03, win_z0 + win_h + 0.05),
                      mat="concrete")
                for jx in (wc - win_w / 2.0 + 0.04, wc + win_w / 2.0 - 0.04):
                    b.beam((jx, dy, win_z0), (jx, dy, win_z0 + win_h), 0.08,
                           mat="steel_gray")
                for jz in (win_z0 + 0.04, win_z0 + win_h - 0.04):
                    b.beam((wc - win_w / 2.0, dy, jz), (wc + win_w / 2.0, dy, jz),
                           0.08, mat="steel_gray")
                b.beam((wc, dy, win_z0), (wc, dy, win_z0 + win_h), 0.05,
                       mat="steel_gray")
                b.box((win_w - 0.14, 0.03, win_h - 0.14),
                      (wc, dy - 0.035, win_z0 + win_h / 2.0), mat="glass")

            # 坡屋顶
            _dorm_roof(b, cxx, cyy, hx, hy, wall_top_off, rise)
            # 空调外机
            acx = ox + hx * 0.75
            b.box((0.88, 0.06, 0.06), (acx, oy - 0.40, 0.16 + hz * 0.28), mat="steel_gray")
            b.box((0.8, 0.35, 0.55), (acx, oy - 0.22, 0.16 + hz * 0.55), mat="wall_white")
            b.box((0.8, 0.05, 0.42), (acx, oy - 0.01, 0.16 + hz * 0.55), mat="steel_gray")
            b.beam((acx + 0.34, oy - 0.16, 0.16 + hz * 0.28),
                   (acx + 0.34, oy - 0.16, 0.16), 0.05, mat="galvanized")
            # 门牌
            b.box((0.34, 0.05, 0.22), (cxx + door_w / 2.0 + 0.42, dy, 0.16 + door_h * 0.82),
                  mat="board_blue")

        # 每排前面的走廊 + 栏杆
        corr_y = oy + hy + 1.0
        b.box((total_x, 1.8, 0.10), (total_x / 2.0, corr_y, 0.16), mat="steel_gray")
        for zz in (1.06, 0.16):
            b.beam((0.0, corr_y + 0.85, zz), (total_x, corr_y + 0.85, zz), 0.05,
                   mat="steel_blue")
        k = 0.0
        while k <= total_x:
            b.beam((k, corr_y + 0.85, 0.16), (k, corr_y + 0.85, 1.06), 0.04,
                   mat="steel_blue")
            k += 1.5

    # 晾衣架（宿舍之间的院子）
    for r in range(rows - 1):
        y0 = r * row_pitch + hy + 3.4
        for sx in (2.0, total_x - 2.0):
            for dy in (-0.5, 0.5):
                b.beam((sx, y0 + dy, 0.0), (sx, y0 + dy, 1.95), 0.06, mat="galvanized")
            b.beam((sx, y0 - 0.5, 1.95), (sx, y0 + 0.5, 1.95), 0.05, mat="galvanized")
        for zz in (1.90, 1.50):
            for dy in (-0.5, 0.5):
                b.beam((2.0, y0 + dy, zz), (total_x - 2.0, y0 + dy, zz), 0.045,
                       mat="galvanized")
        for i in range(6):
            xx = 3.0 + i * 2.2
            b.box((0.55, 0.06, 0.75), (xx, y0 - 0.5, 1.50),
                  mat="tarp_blue" if i % 2 else "paint_red")

    # 洗漱池是独立模型 camp_basin

    # 分类垃圾桶
    for (bx, by, mat) in ((0.6, 1.4, "safety_green"),
                          (total_x - 0.6, 1.4, "board_blue")):
        b.cylinder(0.32, 0.9, (bx, by, 0.45), mat=mat, segments=10)

    # 场地指示牌
    b.beam((total_x / 2.0 - 1.6, -1.6, 0.0), (total_x / 2.0 - 1.6, -1.6, 2.6),
           0.07, mat="galvanized")
    b.beam((total_x / 2.0 + 1.6, -1.6, 0.0), (total_x / 2.0 + 1.6, -1.6, 2.6),
           0.07, mat="galvanized")
    b.box((3.4, 0.10, 0.9), (total_x / 2.0, -1.6, 2.25), mat="board_blue")

    obj = b.build(collection)

    # 整座生活区绕平面中心旋转 180°，门窗由朝 -Y 转为朝 +Y（工地大门方向）。
    # 旋转中心取模型平面中心，所以占地轮廓不变。
    y_lo = -1.6 - 0.035                                   # 指示牌立柱外缘
    y_hi = rows * row_pitch - 2.0 + 0.32                  # 最北侧垃圾桶外缘
    obj.rotation_euler = (0.0, 0.0, math.pi)
    obj.location = (total_x, y_lo + y_hi, 0.0)
    return obj


# 绿化带（场地西侧长条）：草坪 + 路缘石 + 绿篱 + 两排乔木 + 灌木球与花境
def _tree(b, x, y, trunk_h=2.4, crown=1.35, leaf="leaf_mid"):
    """一棵低模乔木：树干 + 三团深浅不同的树冠。"""
    b.cylinder(0.16, trunk_h, (x, y, trunk_h / 2.0), mat="tree_trunk", segments=6)
    b.sphere(crown, (x, y, trunk_h + crown * 0.55), mat=leaf, subdiv=2,
             scale=(1.0, 1.0, 0.92))
    b.sphere(crown * 0.74, (x - crown * 0.55, y + crown * 0.48,
                            trunk_h + crown * 0.88), mat="leaf_light",
             subdiv=1, scale=(1.0, 1.0, 0.86))
    b.sphere(crown * 0.68, (x + crown * 0.58, y - crown * 0.42,
                            trunk_h + crown * 0.80), mat="leaf_deep",
             subdiv=1, scale=(1.0, 1.0, 0.86))


def _tree_line(b, y0, y1, x, pitch, offset, trunk_h=2.4, crown=1.35):
    """沿 y 方向，从 y0+offset 起每隔 pitch 栽一棵。"""
    y = y0 + offset
    while y <= y1:
        _tree(b, x, y, trunk_h=trunk_h, crown=crown)
        y += pitch


def _shrub_line(b, y0, y1, x, pitch, offset):
    """一列压扁的灌木球，三种绿色交替。"""
    y = y0 + offset
    k = 0
    mats = ("leaf_deep", "leaf_mid", "leaf_light")
    while y <= y1:
        r = 0.72 + 0.10 * (k % 3)
        b.sphere(r, (x, y, 0.16 + r * 0.58), mat=mats[k % 3], subdiv=2,
                 scale=(1.0, 1.0, 0.60))
        y += pitch
        k += 1


def _flowerbed(b, x, y, r=0.55, mat="flower_red"):
    """花境：种植土圆盘 + 上面一层花色。"""
    b.cylinder(r + 0.12, 0.10, (x, y, 0.17), mat="soil", segments=10)
    b.cylinder(r, 0.10, (x, y, 0.24), mat=mat, segments=10)


def build_green_belt(collection=None):
    b = MeshBuilder("GreenBelt")

    X0, X1 = -54.2, -44.6            # 带宽
    cx = (X0 + X1) / 2.0
    wide = X1 - X0

    # 被东西主路断开，分南北两段
    for (y0, y1) in ((-53.6, -42.0), (-32.0, 51.4)):
        long_ = y1 - y0
        cy = (y0 + y1) / 2.0

        # 草坪基底
        b.box((wide, long_, 0.16), (cx, cy, 0.08), mat="grass")

        # 路缘石（临马路 + 两端封边）
        b.box((0.30, long_, 0.26), (X1 - 0.15, cy, 0.13), mat="concrete")
        for yy in (y0 + 0.15, y1 - 0.15):
            b.box((wide, 0.30, 0.26), (cx, yy, 0.13), mat="concrete")

        # 修剪绿篱，缘石内侧
        hx = X1 - 0.62
        nseg = max(1, int(long_ / 2.2))
        segl = long_ / nseg
        for i in range(nseg):
            sy = y0 + segl * (i + 0.5)
            b.box((0.62, segl * 0.94, 0.86), (hx, sy, 0.59), mat="hedge")
            b.box((0.50, segl * 0.86, 0.10), (hx, sy, 1.05), mat="leaf_mid")

        # 三排乔木，主排 5.5m 一株
        _tree_line(b, y0 + 1.8, y1 - 1.8, -49.4, 5.5, 0.0)
        _tree_line(b, y0 + 1.8, y1 - 1.8, -47.0, 11.0, 2.75,
                   trunk_h=2.0, crown=1.15)
        _tree_line(b, y0 + 3.0, y1 - 3.0, -52.4, 13.0, 0.0,
                   trunk_h=1.8, crown=0.95)

        # 靠围墙侧灌木球列
        _shrub_line(b, y0 + 1.2, y1 - 1.2, -51.8, 3.6, 0.0)
        _shrub_line(b, y0 + 3.4, y1 - 3.4, -50.6, 7.0, 0.0)
        _shrub_line(b, y0 + 2.2, y1 - 2.2, -48.2, 9.0, 4.5)

        # 花境
        yf = y0 + 3.4
        k = 0
        while yf <= y1 - 3.0:
            _flowerbed(b, -50.2, yf, r=0.55,
                       mat="flower_red" if k % 2 == 0 else "flower_gold")
            yf += 6.5
            k += 1

    return b.build(collection)


# 临时仓库：门式刚架轻钢结构 + 彩钢围护 + 卷帘门 + 室内货架 / 物料 / 叉车 / 单轨吊车
def build_warehouse(collection=None):
    b = MeshBuilder("Warehouse")
    sg = "steel_gray"
    blue = "steel_blue"
    galv = "galvanized"

    # —— 设计参数（统一 z=0 为室外地面）——
    L, D = 24.0, 15.0          # 长 × 深（X × Y）
    HW, HD = L / 2.0, D / 2.0  # 半长、半深
    EAVE = 5.50                 # 檐口（室外地面起）
    RISE = 1.80                 # 屋脊起坡
    FIN = 0.15                  # 室内地坪厚度
    PAD = 0.10                  # 柱脚基础顶高出室外地面
    door_w, door_h = 5.0, 4.50
    wall_t = 0.10               # 墙板厚度

    # 刚架
    NF = 7
    frames = [-HW + L / (NF - 1) * i for i in range(NF)]   # 沿 X 均匀分布

    # —— 场地硬化 + 室内地坪 + 室外排水沟 ——
    b.box((L + 4.0, D + 4.0, 0.20), (0, 0, 0.10), mat="concrete_dark")
    b.box((L + 0.4, D + 0.4, FIN), (0, 0, FIN / 2.0), mat="concrete")
    for sy in (-HD - 0.15, HD + 0.15):
        b.box((L + 0.8, 0.30, 0.20), (0, sy, 0.10), mat="concrete_dark")
        b.box((L + 0.8, 0.26, 0.04), (0, sy, 0.21), mat=sg)       # 篦子
    # 门前装卸坡道（-Y 方向）
    b.box((6.0, 1.5, 0.08), (0, -HD - 0.80, 0.04), mat="concrete")
    b.box((6.0, 2.5, 0.06), (0, -HD - 2.80, 0.03), mat="concrete_dark")

    # —— 独立基础 + 钢柱 + 门式刚架 ——
    col_top = PAD + EAVE            # 柱顶 z = 0.10 + 5.50 = 5.60
    for fx in frames:
        for sy in (-HD, HD):
            b.box((1.20, 1.20, 0.50), (fx, sy, 0.25), mat="concrete")           # 基础
            b.box((0.60, 0.60, 0.10), (fx, sy, PAD + 0.05), mat=galv)           # 底板
            # H 形钢柱（腹板 + 两翼缘）
            b.box((0.34, 0.34, EAVE), (fx, sy, PAD + EAVE / 2.0), mat=blue)
            for dx in (-0.26, 0.26):
                b.box((0.10, 0.56, EAVE), (fx + dx, sy, PAD + EAVE / 2.0), mat=blue)
            # 吊车梁牛腿（仅 -Y 侧，突出内部 0.70m）
            b.box((0.30, 0.70, 0.28),
                  (fx, sy + (0.70 if sy < 0 else -0.70),
                   PAD + EAVE - 0.95), mat=sg)
        # 斜梁（每榀两根：-HD → 屋脊 → HD）
        b.beam((fx, -HD, col_top), (fx, 0, col_top + RISE), 0.20, mat=blue, depth=0.42)
        b.beam((fx, 0, col_top + RISE), (fx, HD, col_top), 0.20, mat=blue, depth=0.42)
        # 端榀柱间支撑不画：杆件与山墙板共面，露出来是一条闪烁的斜线
    # 屋脊贯通梁（只画一条！）
    b.beam((-HW, 0, col_top + RISE), (HW, 0, col_top + RISE), 0.12, mat=sg, depth=0.24)

    # —— 吊车梁（整根贯通，沿 X 方向）——
    rail_z = PAD + EAVE - 0.68            # 梁顶标高
    for sy in (-HD + 0.70, HD - 0.70):    # 两条
        b.beam((-HW + 0.3, sy, rail_z), (HW - 0.3, sy, rail_z), 0.12, mat=galv, depth=0.30)
        # 轨道（薄条）
        b.box((L - 0.6, 0.05, 0.06), (0, sy, rail_z + 0.18), mat=sg)

    # —— 檩条 + 双坡屋面 + 采光带 ——
    ang = math.atan2(RISE, HD)
    slp = math.sqrt(HD * HD + RISE * RISE) + 0.60
    # 檩条：沿坡度每 1.5m 一道（两端 + 屋脊）
    n_pur = int(round(HD / 1.5)) + 1
    for i in range(-n_pur, n_pur + 1):
        if i == 0: continue
        yy = i * HD / n_pur
        zz = col_top + RISE * (1.0 - abs(yy) / HD)
        b.box((L + 0.8, 0.12, 0.10), (0, yy, zz + 0.09), mat=sg)
    for sy, ra in ((-HD / 2.0, ang), (HD / 2.0, -ang)):
        b.box((L + 1.0, slp, 0.08), (0, sy, col_top + RISE / 2.0 + 0.14),
              rotation=(ra, 0, 0), mat="roof_blue")
    for sx in (-6.0, 0.0, 6.0):            # 每坡 3 条采光带
        for sy, ra in ((-HD / 2.0, ang), (HD / 2.0, -ang)):
            b.box((2.0, slp - 1.0, 0.05), (sx, sy, col_top + RISE / 2.0 + 0.20),
                  rotation=(ra, 0, 0), mat="glass")
    b.box((L + 1.0, 0.36, 0.14), (0, 0, col_top + RISE + 0.18), mat=sg)    # 屋脊收边
    for sy in (-HD - 0.08, HD + 0.08):                                    # 檐口 + 混凝土天沟
        b.box((L + 1.0, 0.30, 0.12), (0, sy, col_top + 0.10), mat=sg)
        b.box((L + 1.0, 0.24, 0.10), (0, sy + 0.07, col_top + 0.22), mat="concrete_dark")

    # —— 墙板（正面双门洞，用明确区间）——
    wall_y_front = -HD - wall_t / 2.0     # 前墙中心 y
    wall_y_back = HD + wall_t / 2.0
    wall_z0 = 0.0                          # 墙底 z = 室外地面
    wall_z1 = PAD + EAVE                   # 墙顶 z

    # 正面（从 -HW 到 HW，门洞打断）
    door_x = (-4.5, 4.5)
    # 左段：-HW 到 door_x[0] - door_w/2
    x0 = -HW
    x1 = door_x[0] - door_w / 2.0
    if x1 > x0 + 0.05:
        b.box((x1 - x0, wall_t, EAVE),
              ((x0 + x1) / 2.0, wall_y_front, PAD + EAVE / 2.0),
              mat="wall_white")
    # 中段：两个门之间 + 门上方
    x0 = door_x[0] + door_w / 2.0
    x1 = door_x[1] - door_w / 2.0
    b.box((x1 - x0, wall_t, EAVE),
          ((x0 + x1) / 2.0, wall_y_front, PAD + EAVE / 2.0),
          mat="wall_white")
    for dx in door_x:
        b.box((door_w, wall_t, EAVE - door_h),
              (dx, wall_y_front, PAD + door_h + (EAVE - door_h) / 2.0),
              mat="wall_white")
    # 右段：door_x[1] + door_w/2 到 HW
    x0 = door_x[1] + door_w / 2.0
    x1 = HW
    if x1 > x0 + 0.05:
        b.box((x1 - x0, wall_t, EAVE),
              ((x0 + x1) / 2.0, wall_y_front, PAD + EAVE / 2.0),
              mat="wall_white")
    # 后墙整面
    b.box((L, wall_t, EAVE), (0, wall_y_back, PAD + EAVE / 2.0), mat="wall_white")
    # 山墙（左右 + 阶梯三角）
    for sx in (-HW - wall_t / 2.0, HW + wall_t / 2.0):
        b.box((wall_t, D, EAVE), (sx, 0, PAD + EAVE / 2.0), mat="wall_white")
        for k in range(6):
            w = D * (1.0 - (k + 0.5) / 6.0)
            b.box((wall_t, w, RISE / 6.0),
                  (sx, 0, PAD + EAVE + (k + 0.5) * RISE / 6.0),
                  mat="wall_white")
    # 长边波纹肋（门洞处跳过）
    for sy in (wall_y_front, wall_y_back):
        face = -1.0 if sy < 0 else 1.0
        for k in range(int(L / 0.60) + 1):
            x = -HW + k * 0.60
            if sy == wall_y_front and any(abs(x - dx) < door_w / 2.0 + 0.15 for dx in door_x):
                continue
            b.box((0.07, 0.05, EAVE - 0.14),
                  (x, sy + face * 0.055, PAD + EAVE / 2.0), mat=sg)
    for sx in (-HW - wall_t / 2.0 - 0.02, HW + wall_t / 2.0 + 0.02):
        for k in range(int(D / 0.60) + 1):
            b.box((0.05, 0.07, EAVE - 0.14),
                  (sx, -HD + k * 0.60, PAD + EAVE / 2.0), mat=sg)
    # 后墙 + 山墙侧窗
    for k in range(4):
        b.box((1.80, 0.06, 0.90), (-6.0 + k * 4.0, wall_y_back + 0.06,
                                   PAD + EAVE - 1.00), mat="glass")
    for sx in (-HW, HW):
        for k in range(2):
            b.box((0.06, 1.30, 0.80), (sx, -2.5 + k * 5.0,
                                       PAD + EAVE - 1.10), mat="glass")

    # —— 双卷帘门（半开状态）+ 卷筒 + 门框 + 弧线雨棚 ——
    for dx in door_x:
        # 半开的卷帘（下部 5 片堆叠）
        b.box((door_w, 0.10, 1.20),
              (dx, wall_y_front - 0.07, PAD + door_h - 0.60),
              mat="steel_gray")
        for k in range(5):
            b.box((door_w, 0.05, 0.06),
                  (dx, wall_y_front - 0.13,
                   PAD + door_h - 1.10 + k * 0.32), mat="concrete_dark")
        # 卷筒
        b.box((door_w + 0.60, 0.34, 0.36),
              (dx, wall_y_front - 0.11, PAD + door_h + 0.18), mat=blue)
        # 门框立柱
        for sx in (dx - door_w / 2.0 - 0.16, dx + door_w / 2.0 + 0.16):
            b.box((0.18, 0.24, door_h + 0.40),
                  (sx, wall_y_front - 0.07, PAD + (door_h + 0.40) / 2.0), mat=blue)
        # 弧形雨棚（向 -Y 方向伸）
        cw = door_w + 1.4
        cR = 4.8
        cdeg = 40.0
        cz0 = PAD + door_h + 0.60
        cseg = 12
        dth = math.radians(cdeg) / cseg
        for k in range(cseg):
            th = (k + 0.5) * dth
            # 墙外缘 y，向 -Y 走 sin(th)
            py = wall_y_front - 0.05 - cR * math.sin(th)
            pz = cz0 - cR * (1.0 - math.cos(th))
            facet = cR * dth + 0.03
            b.box((cw, facet, 0.08),
                  (dx, py, pz), rotation=(th, 0, 0), mat="roof_blue")
            for sx in (dx - cw / 2.0 + 0.07, dx + cw / 2.0 - 0.07):
                b.box((0.13, facet, 0.12),
                      (sx, py, pz + 0.02), rotation=(th, 0, 0), mat=sg)

    # —— 门前配电箱 + 监控杆 ——
    b.box((1.30, 0.65, 1.30), (-8.5, -HD - 2.30, 0.65), mat=blue)
    b.box((0.90, 0.50, 1.10), (8.5, -HD - 2.30, 0.55), mat=blue)
    b.cylinder(0.06, 4.50, (0, -HD - 4.5, 2.25), segments=8, mat=sg)
    b.box((0.12, 0.22, 0.08), (0, -HD - 4.28, 4.40), mat=sg)

    # —— 室内地面分色（中间宽通廊 + 两侧白线 + 箭头指向大门）——
    # 设计逻辑：大门在 -Y 侧，卸货后叉车进 → 货架在通廊两侧
    aisles = [(-5.0, 5.0)]                            # 中央主通廊 y 范围
    for y0, y1 in aisles:
        b.box((L - 2.0, y1 - y0, 0.01), (0, (y0 + y1) / 2, FIN + 0.015),
              mat="hazard_yellow")
    # 通廊两侧白线（前后各 2 条）
    for sy in (-5.0, 5.0, -2.5, 2.5, 0.0):
        w = 0.10 if sy in (-5.0, 5.0) else 0.14
        b.box((L - 2.0, w, 0.01), (0, sy, FIN + 0.015), mat="line_white")
    # 箭头（指向大门 -Y 方向，画 3 个）
    for ax in (-5.0, 0.0, 5.0):
        ay = -6.2
        b.box((1.20, 0.12, 0.01), (ax, ay, FIN + 0.02), mat="line_white")
        b.box((0.12, 0.28, 0.01), (ax - 0.54, ay, FIN + 0.02), mat="line_white")
        b.box((0.12, 0.28, 0.01), (ax + 0.54, ay, FIN + 0.02), mat="line_white")

    # —— 悬挂单轨（两条，沿 Y 方向通长，挂在屋顶脊线下方）——
    # 单独高度，不跟吊车梁混用
    hook_z = PAD + EAVE + RISE * 0.55 - 0.90   # ≈ 5.69m，脊线下 0.90m
    for rail_y in (-2.0, 2.0):
        b.box((0.10, D - 4.0, 0.14), (0, rail_y, hook_z), mat=galv)
        for fx in frames:
            b.beam((fx, rail_y, PAD + EAVE + RISE * 0.55),
                   (fx, rail_y, hook_z + 0.15), 0.04, mat=sg)

    # —— 室内货架：前组托盘堆（3 列 × 3 层整齐木箱）+ 后组二层走台 + 底层托盘 ——
    # 前组货架 sy=-2.2（y∈[-4.0, -0.4]）：3 列堆叠托盘
    front_y = -2.2
    for i, rx in enumerate((-7.0, 0.0, 7.0)):
        # 钢立柱（4 根，H 型，高 3.2m 到顶层托盘顶）
        for dy in (-1.2, 1.2):
            for dx in (-0.08, 0.08):
                b.box((0.06, 0.05, 3.20), (rx + dx, front_y + dy, FIN + 1.60),
                      mat=blue)
        # 层板（3 层）
        for lv in range(4):
            lz = FIN + 0.80 + lv * 0.80
            b.box((2.40, 2.40, 0.05), (rx, front_y, lz), mat="wood")
            # 横梁（四周钢框）
            for dy in (-1.2, 1.2):
                b.box((0.04, 0.04, 0.05), (rx, front_y + dy, lz), mat=sg)
            for dx in (-1.2, 1.2):
                b.box((0.04, 0.04, 0.05), (rx + dx, front_y, lz), mat=sg)
            # 顶层以上不放货，底层空着留给叉车
            if lv == 0:
                continue
            # 整齐堆货（每托 6 只蓝白箱子，2×3 排列 × 2 层）
            for row in range(2):
                for col in range(3):
                    b.box((0.38, 0.38, 0.32),
                          (rx - 0.76 + col * 0.76,
                           front_y - 0.76 + row * 0.76,
                           lz + 0.16), mat="board_blue")
                    b.box((0.36, 0.36, 0.18),
                          (rx - 0.76 + col * 0.76,
                           front_y - 0.76 + row * 0.76,
                           lz + 0.48), mat="line_white")
        # 编号牌
        b.box((0.40, 0.03, 0.30), (rx, front_y + 1.23, FIN + 3.00),
              mat="board_blue")

    # 后组 sy=2.0：底层托盘堆 + 二层镂空走台（钢格栅）+ 顶层放小货
    back_y = 2.0
    # 底层（地面）：4 列托盘水泥堆 + 上方 2.2m 二层走台
    # 二层走台范围：x∈[-10, 10], y∈[0.6, 3.4]，钢格栅镂空
    mezz_y = 2.0
    # 走台立柱（8 根，4 列 × 2 排）
    for rx in (-9.0, -3.0, 3.0, 9.0):
        for dy in (-1.4, 1.4):
            b.beam((rx, mezz_y + dy, FIN + 0.0),
                   (rx, mezz_y + dy, FIN + 2.20),
                   0.06, mat=sg)
    # 二层钢格栅平台（镂空网格）
    b.box((20.0, 2.80, 0.06),
          (0, mezz_y, FIN + 2.23), mat="steel_gray")
    # 格栅镂空（横向 20 条细钢条，留缝 0.10m）
    for k in range(20):
        yy = -1.4 + k * 0.15
        b.box((20.0, 0.05, 0.06),
              (0, mezz_y + yy + 0.07, FIN + 2.23), mat=sg)
    # 三层低护栏（钢栏杆，高 0.8m）
    for sx, sy in ((-10.0, mezz_y - 1.4), (10.0, mezz_y - 1.4),
                   (-10.0, mezz_y + 1.4), (10.0, mezz_y + 1.4)):
        b.beam((sx, sy, FIN + 2.23), (sx, sy, FIN + 3.00), 0.04, mat=sg)
    for sy in (mezz_y - 1.4, mezz_y + 1.4):
        b.beam((-10.0, sy, FIN + 3.00), (10.0, sy, FIN + 3.00), 0.03, mat=sg)
    for sx in (-10.0, 10.0):
        b.beam((sx, mezz_y - 1.4, FIN + 3.00),
               (sx, mezz_y + 1.4, FIN + 3.00), 0.03, mat=sg)
    # 二层楼梯（沿 -Y 方向从地面上来）
    tread_w = 0.28
    n_step = 8
    for k in range(n_step):
        zz = FIN + 0.28 + k * 0.265
        yy = mezz_y - 1.50 - k * tread_w + tread_w / 2
        b.box((0.80, tread_w, 0.04),
              (0, yy, zz), mat="wood")
        # 踏面黄边
        b.box((0.80, 0.05, 0.05),
              (0, yy + tread_w / 2, zz + 0.025), mat="hazard_yellow")
    # 二层护栏（楼梯上的 2 根立柱）
    b.beam((0, mezz_y - 1.50, FIN + 2.23), (0, mezz_y - 1.50, FIN + 3.00),
           0.04, mat=sg)

    # 走台上放 4 堆整齐托盘货（2×2 排列）
    for tx, ty in ((-6.0, -0.6), (6.0, -0.6),
                   (-6.0, 0.6), (6.0, 0.6)):
        b.box((1.40, 1.40, 0.12), (tx, mezz_y + ty, FIN + 2.33), mat="wood")
        for lv in range(3):
            b.box((1.20, 1.20, 0.25),
                  (tx, mezz_y + ty, FIN + 2.50 + lv * 0.28),
                  mat=("board_blue" if lv % 2 else "machine_orange"))
    # 二层走廊中间留出 1.2m 宽通道
    # 走台地面画黄线条示通道
    b.box((18.0, 0.12, 0.01), (0, mezz_y, FIN + 2.26), mat="hazard_yellow")
    b.box((0.12, 2.60, 0.01), (0, mezz_y, FIN + 2.26), mat="hazard_yellow")

    # 底层（地面）：后组 4 列 3 层托盘水泥（与前组对称）
    for i, rx in enumerate((-7.0, -3.0, 3.0, 7.0)):
        for lv in range(3):
            lz = FIN + 0.12 + lv * 0.30
            # 底层托盘（木）
            b.box((1.20, 1.10, 0.10), (rx, mezz_y - 1.4, lz if lv == 0 else lz),
                  mat="wood")
            b.box((1.20, 1.10, 0.10), (rx, mezz_y - 1.4, lz + 0.12),
                  mat="wood")
            # 上面 4 袋水泥（2×2 排列）
            for k in range(4):
                b.box((0.55, 0.50, 0.24),
                      (rx + (k % 2 - 0.5) * 0.55,
                       mezz_y - 1.4 + (k // 2 - 0.5) * 0.50,
                       FIN + 0.40 + lv * 0.60),
                      mat="wall_white")
            # 顶层封顶
            b.box((1.20, 1.10, 0.06),
                  (rx, mezz_y - 1.4, FIN + 0.40 + lv * 0.60 + 0.24 + 0.03),
                  mat=sg)

    # —— 物料堆放区（集中在后墙附近 y ∈ [4.0, 7.0]，不挡大门）——
    # 钢管堆（后墙中央，5 层交错）
    for row in range(5):
        for col in range(5 - row):
            b.cylinder(0.14, 8.0,
                       (0.0, HD - 2.5 + (col - (4 - row) / 2.0) * 0.30,
                        FIN + 0.14 + row * 0.28),
                       rotation=(0, math.pi / 2.0, 0), mat="pipe_steel", segments=10)
    for sx in (-2.0, 2.0):
        b.box((0.18, 0.90, 0.38), (sx, HD - 2.5, FIN + 0.18), mat="hazard_yellow")
    # 木模板垛（后墙偏右，两堆 6 层 + 木方垫墩）
    for px in (6.0, 9.0):
        for lv in range(6):
            b.box((3.00, 1.60, 0.09), (px, HD - 3.0, FIN + 0.16 + lv * 0.12), mat="wood")
        for sx in (px - 1.3, px + 1.3):
            for sy in (HD - 3.8, HD - 2.2):
                b.box((0.16, 0.16, 0.18), (sx, sy, FIN + 0.08), mat="wood")
    # 托盘货垛（后墙偏左，4 托盘 + 袋装水泥）
    for sx in (-10.0, -8.5, -7.0, -5.5):
        b.box((1.30, 1.10, 0.12), (sx, HD - 3.0, FIN + 0.13), mat="wood")
        b.box((1.30, 1.10, 0.12), (sx, HD - 3.0, FIN + 0.26), mat="wood")
        for k in range(4):
            b.box((0.60, 0.55, 0.22),
                  (sx + (k % 2 - 0.5) * 0.60,
                   HD - 3.0 + (k // 2 - 0.5) * 0.55,
                   FIN + 0.40 + (k % 2) * 0.30), mat="wall_white")
    # 安全网卷（后墙偏右，6 个立放）
    for k in range(6):
        b.cylinder(0.35, 0.25,
                   (12.0 + k * 0.70, HD - 3.0, FIN + 0.32),
                   rotation=(0, math.pi / 2.0, 0), mat="safety_green", segments=12)
    # 电缆盘（后墙最右，大 + 小 + 拖出电缆头）
    b.cylinder(1.20, 0.42, (-12.0, HD - 3.0, FIN + 0.21),
               rotation=(math.pi / 2, 0, 0), mat="cable_black", segments=16)
    b.cylinder(0.40, 1.10, (-12.0, HD - 3.0, FIN + 0.21),
               rotation=(math.pi / 2, 0, 0), mat=blue, segments=12)
    b.beam((-12.0, HD - 3.21, FIN + 0.42), (-12.0, HD - 2.70, FIN + 0.42),
           0.03, mat="cable_black")
    # O₂ / 乙炔 / N₂ 气瓶（后墙角 sy=HD-3.5 远离通道 + 钢瓶笼）
    for k, (m, px) in enumerate((("paint_red", -9.5), ("board_blue", -9.0), ("paint_yellow", -8.5))):
        b.cylinder(0.18, 1.35, (px, HD - 3.5, FIN + 0.68), mat=m, segments=12)
        b.cylinder(0.07, 0.14, (px, HD - 3.5, FIN + 1.42), mat=sg, segments=8)
    for sx in (-9.90, -8.10):
        b.beam((sx, HD - 4.20, 0), (sx, HD - 4.20, 1.80), 0.05, mat=galv)
    for zz in (0.55, 1.10, 1.60):
        b.beam((-9.90, HD - 4.20, FIN + zz), (-8.10, HD - 4.20, FIN + zz),
               0.045, mat=galv)
    # 工具箱（前墙角 sy=-HD+1.8）
    for tx in (10.0, 12.0):
        b.box((1.30, 0.60, 1.40), (tx, -HD + 1.8, FIN + 0.70), mat="machine_orange")
        b.box((1.32, 0.05, 1.42), (tx, -HD + 1.50, FIN + 1.40), mat=sg)
    # 灭火器（挂在门口附近钢柱上 sy=-HD+1.5 + 地面 4 只）
    for mx in door_x:
        for dx in (-1.2, 1.2):
            b.cylinder(0.13, 0.52, (mx + dx, -HD + 1.5, FIN + 0.32),
                       mat="paint_red", segments=8)
    # 标语牌（后墙大蓝底 + 门口两侧小牌）
    b.box((2.40, 0.05, 1.40), (0, HD - 0.40, PAD + EAVE - 1.50), mat="board_blue")
    b.box((2.20, 0.02, 0.28), (0, HD - 0.38, PAD + EAVE - 1.22), mat="line_white")
    b.box((0.90, 0.06, 0.62), (-HW + 0.8, -HD + 0.50, FIN + 1.80), mat="board_blue")
    b.box((0.90, 0.06, 0.62), (HW - 0.8, -HD + 0.50, FIN + 1.80), mat="board_blue")

    # —— 室内照明（吊杆 + 侧墙灯带）——
    for row_y in (-4.0, -1.5, 1.5, 4.0):
        for k in range(7):
            sx = -HW + 2.0 + k * (L - 4.0) / 6.0
            b.cylinder(0.02, 0.50, (sx, row_y, PAD + EAVE - 0.60),
                       mat=galv, segments=6)
            b.box((0.55, 0.30, 0.14), (sx, row_y, PAD + EAVE - 0.86), mat="lamp_white")
    for sy in (-HD + 0.20, HD - 0.20):
        b.box((L - 1.0, 0.12, 0.12), (0, sy, PAD + EAVE - 0.60), mat="lamp_white")

    # —— 电动叉车（中央通廊上，sy=-3.0 正在卸货）——
    fx, fy = 0.0, -4.5
    b.box((1.10, 0.75, 0.45), (fx, fy, FIN + 0.22), mat=blue)
    for dx, dy in ((-0.42, -0.35), (0.42, -0.35), (-0.42, 0.35), (0.42, 0.35)):
        b.cylinder(0.16, 0.10, (fx + dx, fy + dy, FIN + 0.16),
                   rotation=(0, 0, math.pi / 2), mat="steel_gray", segments=8)
    b.box((0.70, 0.65, 0.70), (fx - 0.10, fy + 0.10, FIN + 0.70), mat=blue)
    b.box((0.10, 0.55, 0.50), (fx + 0.40, fy, FIN + 0.70), mat="glass")
    b.beam((fx + 0.55, fy, FIN + 0.45), (fx + 0.55, fy, FIN + 2.00), 0.06, mat=sg)
    b.beam((fx + 0.55, fy - 0.22, FIN + 1.95),
           (fx + 0.55, fy + 0.22, FIN + 1.95), 0.05, mat=sg)
    b.box((0.05, 0.90, 0.05), (fx + 0.52, fy + 0.20, FIN + 1.85), mat=sg)
    b.box((0.05, 0.90, 0.05), (fx + 0.58, fy + 0.20, FIN + 1.85), mat=sg)

    return b.build(collection)


# 工地工人宿舍居民房：两层活动板房，上层 6 间宿舍 + 下层食堂 + 厨房 + 浴室 + 活动室
# 带阳台、晾晒区、空调外机、太阳能热水器、电线、路灯、花坛、垃圾箱
def build_worker_dorm(collection=None):
    b = MeshBuilder("WorkerDorm")
    sg = "steel_gray"
    blue = "steel_blue"
    galv = "galvanized"
    wall_t = 0.10

    # —— 尺寸设计 ——
    HX = 18.0               # 总长 X 方向
    HY = 6.0                # 总深 Y 方向
    FLOOR_H = 2.80          # 每层净高
    BASE = 0.10             # 底盘高度
    DORM_COUNT = 6          # 上层宿舍 6 间，每间 HX/6=3.0m
    DORM_W = HX / DORM_COUNT

    col_top1 = BASE + FLOOR_H                # 一层墙顶 z
    col_top2 = BASE + FLOOR_H * 2.0          # 二层墙顶 z
    roof_z = col_top2 + 0.15                 # 屋脊起坡起点
    RISE = 0.70

    # —— 硬化地面 + 门前人行道 ——
    b.box((HX + 4.0, HY + 4.0, 0.15), (0, 0, 0.08), mat="concrete_dark")
    b.box((HX + 0.4, HY + 0.4, 0.05), (0, 0, BASE - 0.03), mat="concrete")
    # 门前人行道（+Y 方向，走廊外再加 2m）
    b.box((HX + 0.8, 2.0, 0.06), (0, HY + 1.5, 0.03), mat="concrete")
    # 侧面小路
    b.box((1.5, HY + 2.0, 0.05), (-HX / 2 - 1.0, -0.5, 0.02), mat="concrete_dark")
    b.box((1.5, HY + 2.0, 0.05), (HX / 2 + 1.0, -0.5, 0.02), mat="concrete_dark")

    # —— 底层底盘 + 地板 ——
    b.box((HX, HY, 0.12), (0, 0, BASE + 0.06), mat=blue)          # 底盘钢梁骨架
    b.box((HX, HY, 0.04), (0, 0, BASE + 0.14), mat="wood")         # 地板

    # —— 一层外墙 ——
    y_front = HY / 2.0 + wall_t / 2.0
    y_back = -HY / 2.0 - wall_t / 2.0
    z0, z1 = BASE + 0.14, BASE + FLOOR_H + 0.14

    # 背面（-Y）整墙
    b.box((HX, wall_t, FLOOR_H), (0, y_back, z0 + FLOOR_H / 2.0), mat="wall_white")
    # 正面（+Y）底层大厅：落地窗（带铝合金窗框 + 竖挺 + 横挺，全部凸出墙面）
    # 洞口墙（两侧短墙）
    b.box((0.30, wall_t, FLOOR_H), (-HX / 2 + 0.15, y_front, z0 + FLOOR_H / 2.0), mat="wall_white")
    b.box((0.30, wall_t, FLOOR_H), (HX / 2 - 0.15, y_front, z0 + FLOOR_H / 2.0), mat="wall_white")
    # 玻璃（凸出墙面 0.06m）
    gl_y = y_front + 0.03 + wall_t / 2 + 0.06 / 2
    b.box((HX - 0.60, 0.06, FLOOR_H - 0.20),
          (0, gl_y, z0 + FLOOR_H / 2.0), mat="glass")
    # 铝合金窗框（四周凸出墙面）
    frame_t = 0.06    # 窗框厚度（凸出墙面）
    frame_w = 0.07    # 窗框宽度（沿 X 或 Z）
    # 上框（横向）
    b.box((HX - 0.60, frame_t, frame_w),
          (0, gl_y, z0 + FLOOR_H - 0.10), mat="galvanized")
    # 下框（横向，含窗台）
    b.box((HX - 0.60, frame_t, frame_w),
          (0, gl_y, z0 + 0.10), mat="galvanized")
    # 左右框（竖向）
    for sx in (-HX / 2 + 0.15, HX / 2 - 0.15):
        b.box((frame_w, frame_t, FLOOR_H - 0.20),
              (sx, gl_y, z0 + FLOOR_H / 2.0), mat="galvanized")
    # 竖挺（3 根，分成 4 大格，凸出玻璃）
    for sx in (-HX * 0.25, 0.0, HX * 0.25):
        b.box((0.05, frame_t + 0.02, FLOOR_H - 0.20),
              (sx, gl_y + 0.01, z0 + FLOOR_H / 2.0), mat=galv)
    # 横挺（2 根，分成 3 行）
    for sz in (z0 + 1.00, z0 + 1.80):
        b.box((HX - 0.60, frame_t + 0.02, 0.04),
              (0, gl_y + 0.01, sz), mat=galv)
    # 大厅立柱（3 根，紧贴窗框中间竖挺）
    for sx in (-HX * 0.25, 0.0, HX * 0.25):
        b.box((0.14, 0.14, FLOOR_H),
              (sx, y_front - 0.04, z0 + FLOOR_H / 2.0), mat=blue)
    # 侧面墙
    b.box((wall_t, HY, FLOOR_H), (-HX / 2 - wall_t / 2, 0, z0 + FLOOR_H / 2.0),
          mat="wall_white")
    b.box((wall_t, HY, FLOOR_H), (HX / 2 + wall_t / 2, 0, z0 + FLOOR_H / 2.0),
          mat="wall_white")

    # —— 二层外墙 ——
    z0_2 = col_top1 + 0.14    # 二层地面 z
    # 背面（-Y）整墙 + 每间一扇窗（带窗框 + 窗棂 + 窗台，全部凸出）
    b.box((HX, wall_t, FLOOR_H), (0, y_back, z0_2 + FLOOR_H / 2.0), mat="wall_white")
    for k in range(DORM_COUNT):
        wx = -HX / 2 + DORM_W * (k + 0.5)
        # 混凝土窗台（凸出墙面 0.10m，宽 1.20m）
        b.box((1.20, 0.10, 0.08),
              (wx, y_back - 0.05 - wall_t / 2 - 0.05, z0_2 + FLOOR_H - 0.78),
              mat="concrete")
        # 窗玻璃（凸出墙面）
        wy = y_back - 0.03 - wall_t / 2 - 0.08
        b.box((0.90, 0.06, 0.90),
              (wx, wy, z0_2 + FLOOR_H - 0.90), mat="glass")
        # 窗框（四周）
        fthick = 0.08
        fbw = 0.06
        fbh = 0.06
        b.box((0.90, fthick, fbh),   (wx, wy, z0_2 + FLOOR_H - 0.40 + 0.45 - 0.03), mat=galv)   # 上框
        b.box((0.90, fthick, fbh),   (wx, wy, z0_2 + FLOOR_H - 0.90 + 0.03), mat=galv)        # 下框
        b.box((fbw, fthick, 0.90),   (wx - 0.45, wy, z0_2 + FLOOR_H - 0.90 + 0.45), mat=galv)  # 左框
        b.box((fbw, fthick, 0.90),   (wx + 0.45, wy, z0_2 + FLOOR_H - 0.90 + 0.45), mat=galv)  # 右框
        # 十字窗棂（凸出玻璃面）
        b.box((0.90, fthick + 0.02, 0.03),
              (wx, wy + 0.01, z0_2 + FLOOR_H - 0.45), mat=sg)   # 横棂
        b.box((0.03, fthick + 0.02, 0.90),
              (wx, wy + 0.01, z0_2 + FLOOR_H - 0.90 + 0.45), mat=sg)   # 竖棂
    # 正面（+Y）阳台门洞 + 阳台（门洞加门套）
    for k in range(DORM_COUNT):
        wx = -HX / 2 + DORM_W * (k + 0.5)
        # 门洞两侧墙 + 门上方短墙
        dw = 0.95
        b.box((DORM_W / 2 - dw / 2, wall_t, FLOOR_H),
              (wx - DORM_W / 4, y_front, z0_2 + FLOOR_H / 2.0), mat="wall_white")
        b.box((DORM_W / 2 - dw / 2, wall_t, FLOOR_H),
              (wx + DORM_W / 4, y_front, z0_2 + FLOOR_H / 2.0), mat="wall_white")
        b.box((dw, wall_t, FLOOR_H * 0.28),
              (wx, y_front, z0_2 + FLOOR_H - FLOOR_H * 0.14), mat="wall_white")
        # —— 门套（凸出墙面 0.08m，从地面到门楣上方）——
        door_y = y_front + wall_t / 2 + 0.04
        mt_top_z = z0_2 + FLOOR_H * 0.72 + 0.08    # 门套顶
        mt_bot_z = z0_2 - 0.03                      # 门套底（地板下）
        mt_w = 0.08                                  # 门套宽
        mt_t = 0.08                                  # 门套凸出
        # 左侧套（L 形：竖 + 顶部横）
        b.box((mt_w, mt_t, mt_top_z - mt_bot_z),
              (wx - dw / 2 - mt_w / 2, door_y, (mt_top_z + mt_bot_z) / 2),
              mat="steel_gray")
        # 右侧套
        b.box((mt_w, mt_t, mt_top_z - mt_bot_z),
              (wx + dw / 2 + mt_w / 2, door_y, (mt_top_z + mt_bot_z) / 2),
              mat="steel_gray")
        # 顶部套（横）
        b.box((dw + mt_w * 2, mt_t, mt_w),
              (wx, door_y, mt_top_z + mt_w / 2),
              mat="steel_gray")
        # —— 门扇（凸出门套表面 0.04m）——
        door_zc = z0_2 + FLOOR_H * 0.36
        door_bot = z0_2
        door_top = z0_2 + FLOOR_H * 0.72
        b.box((dw - 0.04, 0.04, door_top - door_bot),
              (wx, door_y + mt_t / 2 + 0.02, (door_top + door_bot) / 2),
              mat="door_gray")
        # 门扇面板（凹凸效果，中间一块略凸）
        b.box((dw - 0.20, 0.06, door_top - door_bot - 0.30),
              (wx, door_y + mt_t / 2 + 0.04, door_zc),
              mat="door_gray")
        # 门把手（小圆球 + 细杆，装在门右侧 1.1m 高）
        b.cylinder(0.02, 0.04,
                   (wx + dw / 2 - 0.10, door_y + mt_t / 2 + 0.06,
                    z0_2 + 1.10),
                   rotation=(0, math.pi / 2, 0),
                   mat="galvanized", segments=8)
        b.box((0.02, 0.03, 0.03),
              (wx + dw / 2 - 0.06, door_y + mt_t / 2 + 0.08,
               z0_2 + 1.10),
              mat=sg)
        # 门底部踢脚线（木地板纹理）
        b.box((dw + 0.02, 0.03, 0.08),
              (wx, door_y + mt_t / 2 + 0.01, door_bot + 0.04),
              mat="wood")
        # 门牌 / 房号牌（凸出门套上方）
        b.box((0.40, 0.02, 0.26),
              (wx, door_y + mt_t + 0.04, mt_top_z + 0.16),
              mat="board_blue")
        b.box((0.36, 0.01, 0.22),
              (wx, door_y + mt_t + 0.055, mt_top_z + 0.16),
              mat="line_white")

        # 阳台（挑出 1.0m，宽 DORM_W + 0.10m）
        bal_y_front = HY / 2.0 + 0.5 + 0.50    # 阳台外缘
        b.box((DORM_W + 0.10, 1.00, 0.08),
              (wx, (y_front + wall_t / 2 + bal_y_front) / 2.0, z0_2 + 0.04),
              mat=sg)
        # 阳台围栏（钢管栏杆）
        b.beam((wx - DORM_W / 2 - 0.05, bal_y_front, z0_2 + 0.04),
               (wx + DORM_W / 2 + 0.05, bal_y_front, z0_2 + 0.04),
               0.03, mat=galv)
        b.beam((wx - DORM_W / 2 - 0.05, bal_y_front, z0_2 + 0.84),
               (wx + DORM_W / 2 + 0.05, bal_y_front, z0_2 + 0.84),
               0.03, mat=galv)
        # 中间横杆
        b.beam((wx - DORM_W / 2 - 0.05, bal_y_front, z0_2 + 0.44),
               (wx + DORM_W / 2 + 0.05, bal_y_front, z0_2 + 0.44),
               0.025, mat=galv)
        for sx in (wx - DORM_W / 2 - 0.05, wx - DORM_W / 4, wx,
                   wx + DORM_W / 4, wx + DORM_W / 2 + 0.05):
            b.beam((sx, bal_y_front, z0_2 + 0.04),
                   (sx, bal_y_front, z0_2 + 0.84), 0.025, mat=galv)
        # 阳台侧护栏
        b.beam((wx - DORM_W / 2 - 0.05, y_front + wall_t / 2, z0_2 + 0.04),
               (wx - DORM_W / 2 - 0.05, bal_y_front, z0_2 + 0.04),
               0.03, mat=galv)
        b.beam((wx + DORM_W / 2 + 0.05, y_front + wall_t / 2, z0_2 + 0.04),
               (wx + DORM_W / 2 + 0.05, bal_y_front, z0_2 + 0.04),
               0.03, mat=galv)
        # 阳台两侧立柱
        b.beam((wx - DORM_W / 2 - 0.05, y_front + wall_t / 2, z0_2 + 0.04),
               (wx - DORM_W / 2 - 0.05, y_front + wall_t / 2, z0_2 + 0.84),
               0.04, mat=sg)
        b.beam((wx + DORM_W / 2 + 0.05, y_front + wall_t / 2, z0_2 + 0.04),
               (wx + DORM_W / 2 + 0.05, y_front + wall_t / 2, z0_2 + 0.84),
               0.04, mat=sg)
        # 阳台顶部横向细杆（晾衣架 + 晒被子）
        b.beam((wx - DORM_W / 2 + 0.10, bal_y_front - 0.50, z0_2 + 0.90),
               (wx + DORM_W / 2 - 0.10, bal_y_front - 0.50, z0_2 + 0.90),
               0.015, mat=galv)
        # 被子（搭在晾衣架上，2 条）
        b.box((0.50, 0.03, 0.70),
              (wx - DORM_W / 4, bal_y_front - 0.50, z0_2 + 0.55),
              mat="machine_orange")
        b.box((0.50, 0.03, 0.65),
              (wx + DORM_W / 4, bal_y_front - 0.50, z0_2 + 0.60),
              mat="steel_blue")
        # 阳台角落盆栽（小圆柱 + 绿色）
        b.box((0.24, 0.24, 0.24),
              (wx - DORM_W / 2 + 0.30, bal_y_front - 0.30,
               z0_2 + 0.16), mat="concrete_dark")
        b.cylinder(0.15, 0.40,
                   (wx - DORM_W / 2 + 0.30, bal_y_front - 0.30,
                    z0_2 + 0.48),
                   mat="safety_green", segments=8)
    # 二层侧面墙
    b.box((wall_t, HY, FLOOR_H),
          (-HX / 2 - wall_t / 2, 0, z0_2 + FLOOR_H / 2.0), mat="wall_white")
    b.box((wall_t, HY, FLOOR_H),
          (HX / 2 + wall_t / 2, 0, z0_2 + FLOOR_H / 2.0), mat="wall_white")

    # —— 二层之间的楼板（压型钢板）——
    b.box((HX, HY, 0.10), (0, 0, col_top1 + 0.05), mat=galv)
    # 楼板下方吊顶（石膏板花纹效果，用波纹肋模拟）
    for k in range(int(HX / 0.40) + 1):
        b.box((0.04, HY, 0.02), (-HX / 2 + k * 0.40, 0, col_top1 - 0.02),
              mat=sg)

    # —— 楼梯（在西侧端头，沿 X 方向从一层到二层）——
    stair_x = -HX / 2 - 1.0
    stair_w = 1.20
    n_tread = 18
    tread_h = FLOOR_H / n_tread
    tread_d = 0.30
    # 楼梯平台（一层地面 → 楼梯起点）
    b.box((stair_w, tread_d * 2.0, 0.04),
          (stair_x, HY / 2 + tread_d, BASE + tread_h / 2), mat="wood")
    # 楼梯踏步
    for k in range(n_tread):
        lx = stair_x
        ly = HY / 2 + tread_d * (k + 1.5) - tread_d / 2
        lz = BASE + tread_h * (k + 1) / 2 + tread_h / 2
        b.box((stair_w, tread_d, tread_h * 0.7),
              (lx, ly, lz), mat="wood")
        b.box((stair_w, 0.04, tread_h * 0.08),
              (lx, ly + tread_d / 2, lz + tread_h * 0.35), mat="hazard_yellow")
    # 二层楼梯平台
    b.box((stair_w, tread_d * 2.5, 0.05),
          (stair_x, HY / 2 + tread_d * (n_tread + 1.5),
           col_top1 + 0.02), mat="wood")
    # 楼梯扶手（两侧栏杆）
    for sx in (stair_x - stair_w / 2, stair_x + stair_w / 2):
        b.beam((sx, HY / 2 + tread_d, BASE),
               (sx, HY / 2 + tread_d * (n_tread + 2), col_top1),
               0.035, mat=galv)
        for k in range(n_tread + 2):
            sy = HY / 2 + tread_d * (k + 1)
            sz = BASE + tread_h * k + 0.50
            b.beam((sx, sy, sz - 0.35), (sx, sy, sz), 0.02, mat=galv)

    # —— 双坡屋顶（整栋覆盖，带起坡）——
    ang = math.atan2(RISE, HY / 2.0)
    slp = math.sqrt((HY / 2.0) ** 2 + RISE ** 2) + 0.50
    for sy, ra in ((-HY / 4.0, ang), (HY / 4.0, -ang)):
        b.box((HX + 0.6, slp, 0.08),
              (0, sy, col_top2 + RISE / 2.0 + 0.12),
              rotation=(ra, 0, 0), mat="roof_blue")
    # 屋脊
    b.box((HX + 0.6, 0.30, 0.10),
          (0, 0, col_top2 + RISE + 0.12), mat=sg)
    # 屋檐收边（四周一圈）
    for sy in (-HY / 2 - 0.05, HY / 2 + 0.05):
        b.box((HX + 0.6, 0.15, 0.08),
              (0, sy, col_top2 + 0.10), mat=sg)
    # 山墙三角（左右两端）
    for sx in (-HX / 2 - wall_t / 2 - 0.05, HX / 2 + wall_t / 2 + 0.05):
        b.box((wall_t, HY, 0.10),
              (sx, 0, col_top2 + RISE / 2.0), mat="wall_white")
        for k in range(4):
            w = HY * (1.0 - (k + 0.5) / 4.0)
            b.box((wall_t, w, RISE / 4.0),
                  (sx, 0, col_top2 + (k + 0.5) * RISE / 4.0),
                  mat="wall_white")
    # 屋脊通风帽（3 只）
    for sx in (-HX * 0.33, 0, HX * 0.33):
        b.box((0.40, 0.40, 0.28), (sx, 0, col_top2 + RISE + 0.28), mat=sg)

    # —— 屋顶太阳能热水器（4 套，装在南侧斜坡上）——
    for k in range(4):
        sx = -HX * 0.38 + k * HX * 0.24
        # 储水箱（圆筒横放）
        b.cylinder(0.22, 1.80,
                   (sx, HY / 4.0 - 0.50, col_top2 + RISE / 2.0 + 0.70),
                   rotation=(ang, 0, 0), mat="galvanized", segments=10)
        # 集热管（6 根平行斜插）
        for ti in range(6):
            b.cylinder(0.04, 1.50,
                       (sx + 0.70, HY / 4.0 - 0.50 + ti * 0.20,
                        col_top2 + RISE / 2.0 - 0.20),
                       rotation=(ang, 0, 0), mat="steel_gray", segments=6)

    # —— 空调外机（二层背面 -Y 侧，每间一台）——
    for k in range(DORM_COUNT):
        wx = -HX / 2 + DORM_W * (k + 0.5)
        # 外机挂墙 + 三角支架
        b.box((0.70, 0.30, 0.50),
              (wx, y_back - 0.22, z0_2 + FLOOR_H * 0.45),
              mat=sg)
        b.box((0.74, 0.04, 0.04),
              (wx, y_back - 0.04, z0_2 + FLOOR_H * 0.45),
              mat=blue)     # 前面散热格栅
        # 支架
        b.beam((wx - 0.30, y_back - 0.12, z0_2 + FLOOR_H * 0.25),
               (wx - 0.30, y_back - 0.30, z0_2 + FLOOR_H * 0.40),
               0.03, mat=galv)
        b.beam((wx + 0.30, y_back - 0.12, z0_2 + FLOOR_H * 0.25),
               (wx + 0.30, y_back - 0.30, z0_2 + FLOOR_H * 0.40),
               0.03, mat=galv)

    # —— 电线（从屋顶沿背面墙拉到外机 + 到地面配电箱）——
    # 配电箱（左下角）
    b.box((0.40, 0.12, 0.55),
          (-HX / 2 - 0.50, y_back - 0.18, 0.55), mat=blue)
    # 空调铜管（从外机出来一根粗管 + 一根细管弯上屋顶）
    for k in range(DORM_COUNT):
        wx = -HX / 2 + DORM_W * (k + 0.5)
        # 粗管（走墙侧面拉上去）
        b.beam((wx, y_back - 0.30, z0_2 + FLOOR_H * 0.45),
               (wx, y_back - 0.35, z0_2 + FLOOR_H * 0.45 - 0.50),
               0.02, mat="galvanized")
        b.beam((wx, y_back - 0.35, z0_2 + FLOOR_H * 0.45 - 0.50),
               (wx, y_back - 0.35, z0 + FLOOR_H * 0.45),
               0.02, mat="galvanized")

    # —— 正面路灯（走廊两端各 1 根）——
    for sx in (-HX / 2 - 1.0, HX / 2 + 1.0):
        b.cylinder(0.04, 3.50,
                   (sx, HY + 2.50, 1.75),
                   segments=8, mat=sg)
        b.box((0.18, 0.14, 0.10),
              (sx, HY + 2.45, 3.30), mat="lamp_white")
        b.beam((sx, HY + 2.50, 3.50), (sx + 0.30, HY + 2.50, 3.35),
               0.02, mat=sg)

    # —— 小花坛（正面走廊下方，3 个长条花坛）——
    for k in range(3):
        cx = -HX / 2 + HX / 6.0 + k * HX / 3.0
        b.box((3.5, 0.40, 0.20),
              (cx, HY + 0.80, 0.10), mat="concrete")
        b.box((3.3, 0.30, 0.08),
              (cx, HY + 0.80, 0.24), mat="wood")
        # 花草（用小圆柱模拟）
        for i in range(8):
            fx = -1.60 + i * 0.40
            b.cylinder(0.08, 0.30,
                       (cx + fx, HY + 0.80, 0.39),
                       mat="safety_green", segments=6)
        # 花坛黄提示条
        b.box((3.60, 0.06, 0.06),
              (cx, HY + 0.95, 0.20), mat="hazard_yellow")

    # —— 垃圾箱（2 只分类桶）——
    b.box((0.50, 0.40, 0.80),
          (HX / 2 - 1.2, HY + 1.00, 0.40), mat="steel_blue")
    b.box((0.50, 0.40, 0.80),
          (HX / 2 + 0.6, HY + 1.00, 0.40), mat="machine_orange")
    # 垃圾桶盖
    for sx in (HX / 2 - 1.2, HX / 2 + 0.6):
        b.box((0.52, 0.42, 0.08),
              (sx, HY + 1.00, 0.84), mat="steel_gray")
    # 分类标识牌
    b.box((0.30, 0.02, 0.18),
          (HX / 2 - 1.2, HY + 1.21, 0.70), mat="line_white")
    b.box((0.30, 0.02, 0.18),
          (HX / 2 + 0.6, HY + 1.21, 0.70), mat="line_white")

    # —— 信箱 + 报刊栏（侧面）——
    b.box((0.35, 0.10, 0.50),
          (-HX / 2 - 1.2, 1.5, 1.10), mat=galv)
    b.beam((-HX / 2 - 1.2, 1.5, 0.0),
           (-HX / 2 - 1.2, 1.5, 0.80), 0.03, mat=sg)

    # —— 一层入口门（侧面西侧，带门套 + 门把手 + 雨棚）——
    door_w = 1.10
    door_x = -HX / 2 + 1.20
    # 门套（凸出侧面墙 +Y 方向）
    mt_w1 = 0.08
    mt_t1 = 0.08
    # 上方套（横）
    b.box((0.10, door_w + mt_w1 * 2, mt_w1),
          (door_x, HY / 2 + mt_t1, z1 + mt_w1 / 2), mat="steel_gray")
    # 左侧套（竖，靠 -X 侧）
    b.box((mt_w1, mt_t1, z1 - z0 + mt_w1),
          (door_x - door_w / 2 - mt_w1 / 2, HY / 2 + mt_t1 / 2, (z0 + z1) / 2 + mt_w1 / 2),
          mat="steel_gray")
    # 右侧套（竖，靠 +X 侧）
    b.box((mt_w1, mt_t1, z1 - z0 + mt_w1),
          (door_x + door_w / 2 + mt_w1 / 2, HY / 2 + mt_t1 / 2, (z0 + z1) / 2 + mt_w1 / 2),
          mat="steel_gray")
    # 门扇（凸出门套）
    b.box((door_w - 0.04, 0.04, FLOOR_H * 0.80),
          (door_x, HY / 2 + mt_t1 + 0.02, z0 + FLOOR_H * 0.40),
          mat="door_gray")
    # 门把手
    b.cylinder(0.02, 0.04,
               (door_x + door_w / 2 - 0.10, HY / 2 + mt_t1 + 0.06,
                z0 + 1.20),
               rotation=(0, math.pi / 2, 0),
               mat="galvanized", segments=8)
    b.box((0.02, 0.03, 0.03),
          (door_x + door_w / 2 - 0.06, HY / 2 + mt_t1 + 0.08,
           z0 + 1.20),
          mat=sg)
    # 楼梯间雨棚
    b.box((2.0, 1.20, 0.05),
          (-HX / 2 - 0.5, HY / 2 + 1.60, col_top1 + 0.40),
          mat="roof_blue")
    # 雨棚支撑（2 根角钢）
    for sx in (-HX / 2 - 1.2, -HX / 2 + 0.2):
        b.beam((sx, HY / 2 + 1.60, col_top1 + 0.40),
               (sx, HY / 2 + 0.50, z1 - 0.20),
               0.04, mat=galv)

    # —— 走廊顶（二层下方走廊顶 + 走廊栏杆）——
    corridor_y = HY / 2 + 1.00        # 走廊中心 y
    b.box((HX + 0.20, 1.80, 0.10),
          (0, corridor_y, col_top1 + 0.05), mat="steel_gray")    # 二层楼板外挑

    return b.build(collection)


# 三层双跑对折楼梯（U 形，Kenney 简洁风）
# 每层楼板整宽铺盖在下一层 Run1 上方，Run1 从本层楼板顶起步，全连通
def build_staircase(collection=None):
    b = MeshBuilder("Staircase")
    galv = "galvanized"

    # —— 参数 ——
    n_floor = 3
    floor_h = 3.00
    step_h = 0.15
    step_b = 0.30
    run_w = 1.30
    land_y = 1.20
    n_each = 10
    run_len = step_b * n_each     # 3.00m

    x1 = -1.00                    # Run1 中心（左）
    x2 = +1.00                    # Run2 中心（右）

    slab_w = run_w * 2 + 0.30     # 楼板整宽
    slab_d = run_len + land_y     # 楼板整深（Run1 区 + 转台 + Run2 落地区）

    # —— 底层地面 ——
    b.box((slab_w + 0.40, slab_d + 0.30, 0.15),
          (0, slab_d / 2 + 0.15, 0.08), mat="concrete")

    for floor in range(n_floor):
        base_z = floor * floor_h          # 本层起步 z（= 本层楼板顶）
        mid_z = base_z + floor_h / 2       # 中间转台 z
        top_z = base_z + floor_h           # 上层楼板顶 z

        # ========== 上层楼板（中间留洞让楼梯穿透！）==========
        # 洞刚好覆盖 Run1 + 转台 + Run2 区域，左右各留 0.80m 楼板
        hole_x0 = x1 - run_w / 2 - 0.10
        hole_x1 = x2 + run_w / 2 + 0.10
        # 左块
        b.box((hole_x0 - (-slab_w / 2), slab_d, 0.16),
              ((hole_x0 + (-slab_w / 2)) / 2, slab_d / 2,
               top_z + 0.08), mat="concrete")
        # 右块
        b.box((slab_w / 2 - hole_x1, slab_d, 0.16),
              ((slab_w / 2 + hole_x1) / 2, slab_d / 2,
               top_z + 0.08), mat="concrete")

        # ========== Run1（左 x1，+Y，从 base_z 爬到 mid_z）==========
        for k in range(n_each):
            yf = step_b * (k + 1)
            yb = step_b * k
            sz = base_z + step_h * (k + 1)
            b.box((run_w, step_b, step_h),
                  (x1, (yf + yb) / 2, sz - step_h / 2),
                  mat="concrete")

        # ========== 中间转台（横向跨两跑，z=mid_z）==========
        b.box((slab_w, land_y, 0.16),
              (0, run_len + land_y / 2, mid_z + 0.08), mat="concrete")

        # ========== Run2（右 x2，-Y，从 mid_z 爬到 top_z）==========
        for k in range(n_each):
            y_upp = run_len + land_y - step_b * k
            y_low = run_len + land_y - step_b * (k + 1)
            sz = mid_z + step_h * (k + 1)
            b.box((run_w, step_b, step_h),
                  (x2, (y_upp + y_low) / 2, sz - step_h / 2),
                  mat="concrete")

        # ========== 双扶手 ==========
        hand_h = 0.90

        # Run1 斜杆
        b.beam((x1 - run_w / 2 + 0.05, step_b / 2, base_z + step_h + hand_h),
               (x1 - run_w / 2 + 0.05, run_len - step_b / 2, mid_z + hand_h),
               0.03, mat=galv)
        b.beam((x1 + run_w / 2 - 0.05, step_b / 2, base_z + step_h + hand_h),
               (x1 + run_w / 2 - 0.05, run_len - step_b / 2, mid_z + hand_h),
               0.03, mat=galv)

        # Run2 斜杆
        b.beam((x2 - run_w / 2 + 0.05, run_len + land_y - step_b / 2,
                mid_z + step_h + hand_h),
               (x2 - run_w / 2 + 0.05, step_b / 2, top_z + hand_h),
               0.03, mat=galv)
        b.beam((x2 + run_w / 2 - 0.05, run_len + land_y - step_b / 2,
                mid_z + step_h + hand_h),
               (x2 + run_w / 2 - 0.05, step_b / 2, top_z + hand_h),
               0.03, mat=galv)

        # 中间转台前沿横栏杆（防坠落）
        b.beam((x1 - run_w / 2, run_len + land_y, mid_z + hand_h),
               (x2 + run_w / 2, run_len + land_y, mid_z + hand_h),
               0.03, mat=galv)

        # 立柱（每 2 步一根）
        for k in range(0, n_each + 1, 2):
            sy1 = step_b * k + step_b / 2
            sz1 = base_z + step_h * k
            for xoff in (x1 - run_w / 2 + 0.05, x1 + run_w / 2 - 0.05):
                b.beam((xoff, sy1, sz1), (xoff, sy1, sz1 + hand_h - 0.05),
                       0.025, mat="steel_gray")
            sy2 = run_len + land_y - step_b * k - step_b / 2
            sz2 = mid_z + step_h * k
            for xoff in (x2 - run_w / 2 + 0.05, x2 + run_w / 2 - 0.05):
                b.beam((xoff, sy2, sz2), (xoff, sy2, sz2 + hand_h - 0.05),
                       0.025, mat="steel_gray")

    return b.build(collection)


# 现场临时办公 / 工具房：两只集装箱拼成
def build_site_office(collection=None):
    b = MeshBuilder("SiteOffice")
    sg = "steel_gray"

    # 基础地坪 + 门前走道
    b.box((13.4, 5.6, 0.20), (0.0, 0.0, 0.10), mat="concrete_dark")
    b.box((12.0, 1.8, 0.08), (0.0, 2.70, 0.22), mat="concrete")

    for i, ox in enumerate((-3.4, 3.4)):
        # 箱体
        b.box((6.4, 2.6, 2.60), (ox, 0.0, 1.50), mat="wall_white")
        for k in range(10):                                              # 竖向波纹肋
            xx = ox - 2.9 + k * 0.645
            for sy in (-1.32, 1.32):
                b.box((0.10, 0.06, 2.42), (xx, sy, 1.50), mat=sg)
        for sx in (ox - 3.14, ox + 3.14):                                # 角柱
            for sy in (-1.24, 1.24):
                b.box((0.14, 0.14, 2.60), (sx, sy, 1.50), mat=sg)
        b.box((6.74, 2.94, 0.14), (ox, 0.0, 2.87), mat="roof_blue")      # 顶盖

        face = 1.38                                                      # 正面（+Y）外皮
        if i == 0:
            # 办公室：门 + 两扇窗 + 雨棚 + 台阶 + 空调
            b.box((1.00, 0.10, 2.00), (ox + 1.70, face, 1.25), mat="door_gray")
            b.box((0.12, 0.10, 0.10), (ox + 2.06, face + 0.06, 1.20), mat=sg)
            for wx in (ox - 1.90, ox - 0.50):
                b.box((1.05, 0.08, 0.90), (wx, face, 1.80), mat="glass")
                b.box((1.22, 0.06, 0.08), (wx, face + 0.05, 2.28), mat=sg)
                b.box((1.22, 0.06, 0.08), (wx, face + 0.05, 1.32), mat=sg)
            # 弧形雨棚，同仓库做法
            aw = 1.90                    # 雨棚宽度
            az0 = 2.44                   # 起弧高度（门楣上方）
            aR, adeg, aseg = 2.40, 38.0, 8
            adth = math.radians(adeg) / aseg
            afacet = aR * adth + 0.03
            for k in range(aseg):
                th = (k + 0.5) * adth
                py = 1.25 + aR * math.sin(th)        # 朝 +Y 外挑，内缘在箱体墙内
                pz = az0 - aR * (1.0 - math.cos(th))
                b.box((aw, afacet, 0.07), (ox + 1.70, py, pz),
                      rotation=(-th, 0.0, 0.0), mat="roof_blue")
                for sx in (ox + 1.70 - aw / 2.0 + 0.06, ox + 1.70 + aw / 2.0 - 0.06):
                    b.box((0.11, afacet, 0.10), (sx, py, pz + 0.02),
                          rotation=(-th, 0.0, 0.0), mat=sg)
            b.box((1.70, 1.10, 0.20), (ox + 1.70, 1.95, 0.10), mat="concrete")
            b.box((1.70, 0.42, 0.30), (ox + 1.70, 1.45, 0.15), mat="concrete")
            b.box((0.62, 0.06, 0.30), (ox + 1.70, face + 0.04, 1.95), mat="board_blue")
            b.box((0.86, 0.40, 0.58), (ox - 2.70, 1.50, 0.92), mat="wall_white")
            b.box((0.86, 0.06, 0.44), (ox - 2.70, 1.72, 0.92), mat=sg)
        else:
            # 工具房：卷帘门 + 小窗 + 灭火器
            b.box((2.70, 0.10, 2.15), (ox, face, 1.33), mat="steel_gray")
            for k in range(9):
                b.box((2.70, 0.06, 0.06), (ox, face + 0.05, 0.40 + k * 0.22),
                      mat="concrete_dark")
            b.box((1.05, 0.08, 0.85), (ox - 2.40, face, 1.80), mat="glass")
            b.box((1.22, 0.06, 0.08), (ox - 2.40, face + 0.05, 2.26), mat=sg)
            for mx in (ox + 2.20, ox + 2.58):
                b.cylinder(0.14, 0.55, (mx, face + 0.16, 0.48), mat="paint_red",
                           segments=8)
            b.box((2.70, 0.16, 0.06), (ox, face + 0.12, 2.34), mat="hazard_yellow")

    return b.build(collection)


# 休息棚 / 茶水亭（歇脚、饮水，含长凳、桌子）
def build_rest_shed(collection=None):
    b = MeshBuilder("RestShed")
    sg = "steel_gray"
    gal = "galvanized"

    # 地坪
    b.box((7.0, 5.0, 0.16), (0.0, 0.0, 0.08), mat="concrete_dark")

    # 钢架 + 彩钢顶棚
    h = 2.90
    for sx in (-3.0, 0.0, 3.0):
        for sy in (-2.1, 2.1):
            b.box((0.16, 0.16, h), (sx, sy, 0.16 + h / 2.0), mat=sg)
    for sy in (-2.1, 2.1):
        b.beam((-3.3, sy, 0.16 + h), (3.3, sy, 0.16 + h), 0.14, mat=sg)
    for sx in (-3.0, 0.0, 3.0):
        b.beam((sx, -2.35, 0.16 + h), (sx, 2.35, 0.16 + h), 0.12, mat=sg)
    b.box((7.4, 5.4, 0.10), (0.0, 0.0, 0.16 + h + 0.05), mat=sg)
    b.box((7.5, 0.16, 0.20), (0.0, -2.72, 0.16 + h + 0.06), mat=gal)

    z0 = 0.16                      # 地坪顶面标高

    # 两侧通长长凳（坐板条 + 靠背条 + 钢凳腿）
    seat_top, seat_d = z0 + 0.45, 0.42
    for sgn in (-1.0, 1.0):
        cy = sgn * 1.62
        back_y = cy + sgn * 0.19
        for lx in (-2.25, -0.75, 0.75, 2.25):
            b.box((0.06, 0.38, 0.45), (lx, cy, z0 + 0.225), mat=sg)              # 凳腿
        for dy in (-0.13, 0.0, 0.13):
            b.box((4.55, 0.11, 0.045), (0.0, cy + dy, seat_top - 0.0225),
                  mat="wood")                                                    # 坐板条
        for lx in (-2.25, -0.75, 0.75, 2.25):
            b.box((0.055, 0.05, 0.55), (lx, back_y, seat_top + 0.275), mat=sg)   # 靠背立柱
        for zz in (0.80, 0.97, 1.13):
            b.box((4.55, 0.05, 0.13), (0.0, back_y, zz), mat="wood")             # 靠背条

    # 中间方桌 + 四只圆凳
    b.box((1.75, 0.95, 0.06), (0.0, 0.0, z0 + 0.59), mat="wood")                 # 桌面
    b.box((1.55, 0.78, 0.07), (0.0, 0.0, z0 + 0.50), mat=sg)                     # 围裙
    for (lx, ly) in ((-0.72, -0.36), (0.72, -0.36), (-0.72, 0.36), (0.72, 0.36)):
        b.box((0.07, 0.07, 0.56), (lx, ly, z0 + 0.28), mat=sg)                   # 桌腿
    for (sx2, sy2) in ((-0.62, -0.82), (0.62, -0.82), (-0.62, 0.82), (0.62, 0.82)):
        b.cylinder(0.17, 0.05, (sx2, sy2, z0 + 0.42), mat="wood", segments=10)   # 凳面
        for (lx, ly) in ((-0.11, -0.11), (0.11, -0.11), (-0.11, 0.11), (0.11, 0.11)):
            b.beam((sx2 + lx, sy2 + ly, z0), (sx2 + lx * 0.55, sy2 + ly * 0.55,
                                              z0 + 0.40), 0.028, mat=sg)         # 凳腿

    # 西侧：饮水机 / 开水器 / 洗手池（一字排开）
    # 饮水机（带纯净水桶、出水嘴与纸杯架）
    dx, dy = -2.60, -1.15
    b.box((0.32, 0.32, 0.22), (dx, dy, z0 + 0.11), mat=sg)                       # 底座
    b.box((0.34, 0.34, 0.78), (dx, dy, z0 + 0.61), mat="wall_white")            # 机身
    b.cylinder(0.155, 0.40, (dx, dy, z0 + 1.36), mat="water", segments=12)      # 水桶
    b.cylinder(0.05, 0.10, (dx, dy, z0 + 0.98), mat=gal, segments=8)            # 瓶颈
    for ty in (dy - 0.09, dy + 0.09):
        b.cylinder(0.02, 0.10, (dx + 0.19, ty, z0 + 0.72),
                   rotation=(0.0, math.pi / 2.0, 0.0), mat=gal, segments=6)     # 出水嘴
    b.box((0.10, 0.28, 0.03), (dx + 0.20, dy, z0 + 0.60), mat=gal)              # 接水盘
    for oy in (-0.07, 0.0, 0.07):
        b.cylinder(0.028, 0.08, (dx + 0.20, dy + oy, z0 + 0.645),
                   mat="wall_white", segments=8)                               # 纸杯

    # 开水器（不锈钢，带出水嘴、接水盘与指示灯）
    bx, by = -2.60, 0.05
    b.box((0.32, 0.34, 0.50), (bx, by, z0 + 0.25), mat=sg)                      # 底柜
    b.box((0.34, 0.36, 0.55), (bx, by, z0 + 0.775), mat=gal)                   # 开水器外壳
    b.box((0.36, 0.38, 0.04), (bx, by, z0 + 1.07), mat=sg)                      # 顶盖
    b.cylinder(0.02, 0.12, (bx + 0.19, by, z0 + 0.56),
               rotation=(0.0, math.pi / 2.0, 0.0), mat=gal, segments=6)        # 出水嘴
    b.box((0.10, 0.24, 0.03), (bx + 0.19, by, z0 + 0.46), mat=gal)             # 接水盘
    b.box((0.02, 0.05, 0.10), (bx + 0.185, by - 0.12, z0 + 0.95), mat="paint_red")  # 指示灯

    # 洗手池（不锈钢水槽 + 挡水板 + 龙头）与地漏
    wx, wy = -2.62, 1.15
    b.box((0.44, 0.62, 0.16), (wx, wy, z0 + 0.72), mat=gal)                    # 水槽
    b.box((0.05, 0.62, 0.22), (wx + 0.225, wy, z0 + 0.66), mat=sg)             # 前沿板
    for oy in (-0.25, 0.25):
        b.box((0.06, 0.06, 0.58), (wx - 0.16, wy + oy, z0 + 0.29), mat=sg)      # 池腿
    b.box((0.05, 0.62, 0.26), (wx - 0.20, wy, z0 + 0.98), mat=gal)              # 挡水板
    b.cylinder(0.022, 0.22, (wx - 0.12, wy, z0 + 0.98), mat=gal, segments=8)    # 立管
    b.cylinder(0.018, 0.16, (wx - 0.05, wy, z0 + 1.09),
               rotation=(0.0, math.pi / 2.0, 0.0), mat=gal, segments=6)         # 龙头
    b.box((0.18, 0.18, 0.02), (-2.55, 1.72, z0 + 0.01), mat="concrete_dark")    # 地漏框
    for oy in (-0.055, 0.0, 0.055):
        b.box((0.16, 0.012, 0.02), (-2.55, 1.72 + oy, z0 + 0.021), mat=gal)     # 地漏格栅

    # 东侧：灭火器箱 / 垃圾桶
    # 灭火器箱
    fx, fy = 2.70, -1.55
    b.box((0.30, 0.55, 0.72), (fx, fy, z0 + 0.36), mat="paint_red")
    b.box((0.32, 0.57, 0.06), (fx, fy, z0 + 0.75), mat="hazard_yellow")
    b.box((0.02, 0.34, 0.34), (fx - 0.16, fy, z0 + 0.42), mat="glass")
    b.box((0.03, 0.06, 0.16), (fx - 0.17, fy + 0.20, z0 + 0.42), mat=gal)
    b.box((0.42, 0.10, 0.04), (fx, fy, z0 + 0.02), mat="hazard_yellow")

    # 垃圾桶（带桶盖）
    b.cylinder(0.24, 0.70, (2.66, 1.55, z0 + 0.35), mat="safety_green", segments=10)
    b.cylinder(0.25, 0.05, (2.66, 1.55, z0 + 0.72), mat=sg, segments=10)

    # 顶灯 / 通风百叶 / 绿植
    # 吸顶灯，带吊线
    for lx in (-1.7, 1.7):
        b.cylinder(0.012, 0.16, (lx, 0.0, z0 + h - 0.08), mat="cable_black", segments=6)
        b.cylinder(0.20, 0.10, (lx, 0.0, z0 + h - 0.20), mat="lamp_white", segments=12)
        b.cylinder(0.16, 0.03, (lx, 0.0, z0 + h - 0.26), mat="lamp_white", segments=12)

    # 高处通风百叶
    lv_y = 2.02
    for k in range(6):
        zz = z0 + h - 0.10 - k * 0.11
        b.box((2.0, 0.05, 0.07), (0.0, lv_y, zz), rotation=(0.5, 0.0, 0.0), mat=gal)
    for sx2 in (-1.05, 1.05):
        b.box((0.06, 0.06, 0.70), (sx2, lv_y, z0 + h - 0.38), mat=sg)

    # 绿植
    for (px, py) in ((-2.80, -1.80), (-2.80, 1.80)):
        b.cylinder(0.15, 0.24, (px, py, z0 + 0.12), mat="sand", segments=8)     # 花盆
        b.cylinder(0.13, 0.03, (px, py, z0 + 0.25), mat="soil", segments=8)     # 种植土
        b.sphere(0.22, (px, py, z0 + 0.52), mat="leaf_mid", subdiv=2,
                 scale=(1.0, 1.0, 1.15))
        b.sphere(0.14, (px + 0.10, py - 0.08, z0 + 0.68), mat="leaf_light",
                 subdiv=1, scale=(1.0, 1.0, 1.0))
    b.cylinder(0.09, 0.14, (0.55, 0.10, z0 + 0.69), mat="sand", segments=8)
    b.sphere(0.14, (0.55, 0.10, z0 + 0.84), mat="leaf_mid", subdiv=2,
             scale=(1.0, 1.0, 1.10))

    # 安全宣传栏按需求去掉

    return b.build(collection)


# 工人模型族：低模可动关节，供前端 People.js 程序化走路 / 跑动。
# 骨架：Worker 根 -> Worker_Body（躯干）/ LegL / LegR，Body 下挂 ArmL / ArmR；
# 身高约 1.72m，原点在双脚中心、正面朝 +X，各节点绕自身枢轴转即可摆姿态。
# 材质统一命名：安全帽 hazard_yellow、背心 machine_orange、工装 door_gray 等。

_W_HIP_Z = 0.90          # 髋关节高度
_W_SHO_Z = 1.40          # 肩关节高度
_W_LEG_Y = 0.105         # 左右腿中心偏移
_W_ARM_Y = 0.205         # 左右肩中心偏移
_W_UP = 0.30             # 上臂长
_W_FORE = 0.31           # 前臂长
_W_GRIP = 0.36           # 肩关节到掌心距离


def _w_hand_local(elbow):
    """手臂对象未加旋转时，掌心中心在手臂局部坐标里的位置（elbow 为肘弯角）。"""
    return Vector((_W_GRIP * math.sin(elbow), 0.0,
                   -_W_UP - _W_GRIP * math.cos(elbow)))


def _w_hand_world(shoulder, elbow, rot):
    """由肩关节位置、肘弯角、手臂对象欧拉角推算掌心在「模型坐标系」里的位置。"""
    m = Euler(rot, "XYZ").to_matrix()
    return Vector(shoulder) + (m @ _w_hand_local(elbow))


def _w_solve_arm(shoulder, elbow, target, span_f=1.35, span_i=0.85, n=28):
    """粗搜一组（内外摆 iota、前后摆 phi）让掌心最接近 target，返回欧拉角。"""
    tgt = Vector(target)
    best_rot, best_d = (0.0, 0.0, 0.0), None
    for a in range(n + 1):
        phi = -span_f + 2.0 * span_f * a / n
        for b in range(n + 1):
            iota = -span_i + 2.0 * span_i * b / n
            d = (_w_hand_world(shoulder, elbow, (iota, phi, 0.0)) - tgt).length
            if best_d is None or d < best_d:
                best_d, best_rot = d, (iota, phi, 0.0)
    return best_rot


def _w_fore_center(elbow):
    return (math.sin(elbow) * _W_FORE / 2.0, 0.0,
            -_W_UP - math.cos(elbow) * _W_FORE / 2.0)


def _w_arm_mesh(cloth, glove, elbow, w):
    """一条手臂：上臂 + 肘 + 前臂（带固定肘弯）+ 手掌，原点在肩关节。"""
    b = MeshBuilder("_arm")
    b.box((0.106 * w, 0.115, _W_UP), (0.0, 0.0, -_W_UP / 2.0), mat=cloth)
    b.box((0.116 * w, 0.12, 0.085), (0.0, 0.0, -_W_UP + 0.02), mat=cloth)      # 肘
    b.box((0.094 * w, 0.10, _W_FORE + 0.02), _w_fore_center(elbow),
          rotation=(0.0, -elbow, 0.0), mat=cloth)                              # 前臂
    h = _w_hand_local(elbow)
    b.box((0.10, 0.105, 0.115), (h.x, 0.0, h.z),
          rotation=(0.0, -elbow, 0.0), mat=glove)                              # 手
    return b


def _w_leg_mesh(cloth, dark, w):
    """一条腿：大腿 + 膝 + 小腿 + 裤脚 + 工作靴（鞋尖朝 +X），原点在髋关节。"""
    b = MeshBuilder("_leg")
    b.box((0.155 * w, 0.165, 0.42), (0.0, 0.0, -0.21), mat=cloth)              # 大腿
    b.box((0.15 * w, 0.16, 0.11), (0.0, 0.0, -0.445), mat=cloth)              # 膝
    b.box((0.132 * w, 0.142, 0.37), (0.0, 0.0, -0.665), mat=cloth)            # 小腿
    b.box((0.148 * w, 0.152, 0.10), (0.0, 0.0, -0.845), mat=cloth)            # 裤脚
    b.box((0.26, 0.155, 0.10), (0.055, 0.0, -0.85), mat=dark)                 # 工作靴
    b.box((0.10, 0.16, 0.075), (-0.055, 0.0, -0.825), mat=dark)               # 靴跟
    return b


def _w_torso_mesh(m, w, vest_on):
    """躯干 + 头 + 腰带（含工具袋），原点在髋关节高度。"""
    b = MeshBuilder("_body")
    b.box((0.245 * w, 0.34 * w, 0.16), (0.0, 0.0, -0.015), mat=m["cloth"])     # 髋 / 臀
    b.box((0.25 * w, 0.35 * w, 0.06), (0.0, 0.0, 0.055), mat=m["dark"])        # 腰带
    b.box((0.205 * w, 0.29 * w, 0.21), (0.0, 0.0, 0.195), mat=m["cloth"])      # 腰（收）
    b.box((0.24 * w, 0.37 * w, 0.25), (0.0, 0.0, 0.40), mat=m["cloth"])        # 胸
    b.box((0.20 * w, 0.41 * w, 0.09), (0.0, 0.0, 0.51), mat=m["cloth"])        # 肩
    if vest_on:
        b.box((0.262 * w, 0.385 * w, 0.37), (0.0, 0.0, 0.30), mat=m["vest"])   # 反光背心
        for oy in (-0.196 * w, 0.196 * w):
            b.box((0.272 * w, 0.024, 0.055), (0.0, oy, 0.25), mat=m["metal"])  # 前后反光条
        for oy in (-0.105 * w, 0.105 * w):
            b.box((0.032, 0.05, 0.33), (0.138 * w, oy, 0.30), mat=m["metal"])  # 背心肩带
    else:
        b.box((0.248 * w, 0.356 * w, 0.38), (0.0, 0.0, 0.30), mat=m["cloth"]) # 浅色衬衫
        for oy in (-0.194 * w, 0.194 * w):
            b.box((0.256 * w, 0.022, 0.045), (0.0, oy, 0.185), mat=m["metal"])
        for oy in (-0.10 * w, 0.10 * w):
            b.box((0.03, 0.045, 0.30), (0.136 * w, oy, 0.31), mat=m["metal"])
    b.cylinder(0.055, 0.11, (0.0, 0.0, 0.545), mat=m["skin"], segments=8)      # 颈
    b.box((0.155, 0.175, 0.20), (0.0, 0.0, 0.665), mat=m["skin"])              # 头
    b.box((0.035, 0.05, 0.035), (0.082, 0.0, 0.645), mat=m["skin"])            # 鼻
    for ey in (-0.045, 0.045):
        b.box((0.016, 0.032, 0.028), (0.081, ey, 0.686), mat=m["dark"])        # 眼
    for ey in (-0.092, 0.092):
        b.box((0.03, 0.022, 0.05), (0.0, ey, 0.66), mat=m["skin"])             # 耳
    b.box((0.10, 0.13, 0.16), (0.075, -0.20, 0.045), mat=m["dark"])            # 腰带工具袋
    b.cylinder(0.018, 0.18, (0.075, -0.20, 0.15), mat=m["metal"], segments=6)
    return b


def _w_helmet_mesh(b, mat, w):
    """安全帽（半球盔壳 + 帽檐 + 前檐）。"""
    b.sphere(0.148, (0.0, 0.0, 0.754), mat=mat, subdiv=2, scale=(1.0, 1.0, 0.45))
    b.box((0.226 * w, 0.238 * w, 0.026), (0.0, 0.0, 0.724), mat=mat)           # 帽檐
    b.box((0.13, 0.165, 0.022), (0.118, 0.0, 0.721), mat=mat)                  # 前檐


def _w_attach(collection, builder, name, parent, parent_matrix, loc, rot=(0.0, 0.0, 0.0)):
    """把道具挂到节点上；loc / rot 用模型坐标系，内部换算成父节点局部坐标。"""
    obj = builder.build(collection)
    obj.name = name
    obj.data.name = name
    obj.parent = parent
    obj.matrix_parent_inverse = Matrix.Identity(4)
    inv = parent_matrix.inverted()
    obj.location = inv @ Vector(loc)
    obj.rotation_euler = (inv.to_3x3() @ Euler(rot, "XYZ").to_matrix()).to_euler("XYZ")
    return obj


# 各工人的差异参数：材质、宽窄、肘弯角、可选的双手目标点
_W_PROFILES = {
    "worker": dict(
        helmet="hazard_yellow", vest="machine_orange", cloth="door_gray",
        skin="sand", dark="machine_dark", metal="galvanized",
        vest_on=True, w=1.0, elbow=(0.30, 0.30)),
    "hoe": dict(
        helmet="hazard_yellow", vest="machine_orange", cloth="door_gray",
        skin="sand", dark="machine_dark", metal="galvanized",
        vest_on=True, w=1.0, elbow=(0.45, 0.60),
        targetL=(0.46, 0.02, 1.18), targetR=(0.44, -0.08, 1.00)),
    "plan": dict(
        helmet="hazard_yellow", vest="machine_orange", cloth="door_gray",
        skin="sand", dark="machine_dark", metal="galvanized",
        vest_on=True, w=1.0, elbow=(0.30, 0.95),
        targetR=(0.60, -0.16, 1.16)),
    "cement": dict(
        helmet="hazard_yellow", vest="machine_orange", cloth="door_gray",
        skin="sand", dark="machine_dark", metal="galvanized",
        vest_on=True, w=1.0, elbow=(0.30, 0.55),
        targetR=(0.30, -0.46, 1.86)),
    "tech": dict(
        helmet="steel_blue", vest="machine_orange", cloth="wall_white",
        skin="sand", dark="machine_dark", metal="galvanized",
        vest_on=False, w=0.92, elbow=(0.80, 0.30),
        targetL=(0.58, 0.16, 1.20)),
    "foreman": dict(
        helmet="paint_red", vest="machine_orange", cloth="machine_dark",
        skin="sand", dark="machine_dark", metal="galvanized",
        vest_on=True, w=1.12, elbow=(0.30, 0.42),
        targetR=(0.54, -0.14, 1.00)),
}


def _w_build(collection, name, key):
    coll = collection or bpy.context.scene.collection
    p = _W_PROFILES[key]
    m = {k: p[k] for k in ("helmet", "vest", "cloth", "skin", "dark", "metal")}
    w = p["w"]
    elb_l, elb_r = p["elbow"]

    sho_l = Vector((0.0, _W_ARM_Y, _W_SHO_Z))
    sho_r = Vector((0.0, -_W_ARM_Y, _W_SHO_Z))

    rot_l = _w_solve_arm(sho_l, elb_l, p["targetL"]) if p.get("targetL") else (0.0, 0.0, 0.0)
    rot_r = _w_solve_arm(sho_r, elb_r, p["targetR"]) if p.get("targetR") else (0.0, 0.0, 0.0)
    hand_l = _w_hand_world(sho_l, elb_l, rot_l)
    hand_r = _w_hand_world(sho_r, elb_r, rot_r)

    # 各部件独立成对象，前端分别绕枢轴旋转
    torso = _w_torso_mesh(m, w, p["vest_on"])
    _w_helmet_mesh(torso, m["helmet"], w)
    body_obj = torso.build(coll)
    body_obj.name = "Worker_Body"
    body_obj.data.name = "Worker_Body"

    arm_l_obj = _w_arm_mesh(m["cloth"], m["dark"], elb_l, w).build(coll)
    arm_r_obj = _w_arm_mesh(m["cloth"], m["dark"], elb_r, w).build(coll)
    leg_l_obj = _w_leg_mesh(m["cloth"], m["dark"], w).build(coll)
    leg_r_obj = _w_leg_mesh(m["cloth"], m["dark"], w).build(coll)
    for obj, nm in ((arm_l_obj, "Worker_ArmL"), (arm_r_obj, "Worker_ArmR"),
                    (leg_l_obj, "Worker_LegL"), (leg_r_obj, "Worker_LegR")):
        obj.name = nm
        obj.data.name = nm

    # 枢轴落在关节：腿 / 躯干挂根节点，手臂挂躯干
    body_obj.location = Vector((0.0, 0.0, _W_HIP_Z))
    leg_l_obj.location = Vector((0.0, _W_LEG_Y, _W_HIP_Z))
    leg_r_obj.location = Vector((0.0, -_W_LEG_Y, _W_HIP_Z))
    arm_l_obj.location = Vector((0.0, _W_ARM_Y, _W_SHO_Z - _W_HIP_Z))
    arm_r_obj.location = Vector((0.0, -_W_ARM_Y, _W_SHO_Z - _W_HIP_Z))
    arm_l_obj.rotation_euler = Euler(rot_l, "XYZ")
    arm_r_obj.rotation_euler = Euler(rot_r, "XYZ")

    root = bpy.data.objects.new(name, None)
    root.empty_display_size = 0.25
    coll.objects.link(root)
    parent_to(body_obj, root)
    parent_to(leg_l_obj, root)
    parent_to(leg_r_obj, root)
    parent_to(arm_l_obj, body_obj)
    parent_to(arm_r_obj, body_obj)

    # 道具用模型坐标系定位，内部换算到父节点局部坐标
    body_mat = Matrix.Translation(Vector((0.0, 0.0, _W_HIP_Z)))
    arm_l_mat = Matrix.Translation(sho_l) @ Euler(rot_l, "XYZ").to_matrix().to_4x4()
    arm_r_mat = Matrix.Translation(sho_r) @ Euler(rot_r, "XYZ").to_matrix().to_4x4()

    if key == "hoe":
        # 锄头：木柄穿过双手，刃口朝下
        dn = hand_r - hand_l
        if dn.length < 1e-3:
            dn = Vector((0.10, -0.10, -0.30))
        dn.normalize()
        top = hand_l - dn * 0.24
        t = (hand_r.z - 0.11) / (-dn.z) if dn.z < -0.25 else 0.9
        bot = hand_r + dn * t
        mid = (top + bot) / 2.0
        hb = MeshBuilder("Worker_Hoe")
        hb.beam(tuple(bot - mid), tuple(top - mid), 0.05, mat="wood")
        hb.box((0.24, 0.17, 0.055),
               (bot.x - mid.x + 0.02, bot.y - mid.y, bot.z - mid.z - 0.01),
               rotation=(0.0, math.atan2(dn.x, -dn.z), 0.0), mat="galvanized")
        _w_attach(coll, hb, "Worker_Hoe", arm_r_obj, arm_r_mat, tuple(mid))

    elif key == "plan":
        # 打开图纸，一手举在胸前
        db = MeshBuilder("Worker_Drawing")
        db.box((0.02, 0.30, 0.40), (0.0, 0.0, 0.0), mat="wall_white")
        db.box((0.026, 0.075, 0.40), (0.0, 0.0, 0.0), mat="board_blue")
        _w_attach(coll, db, "Worker_Drawing", arm_r_obj, arm_r_mat,
                  tuple(hand_r + Vector((0.07, 0.0, 0.14))), (0.0, -0.45, 0.0))

    elif key == "cement":
        # 水泥袋：扛在右肩上
        bb = MeshBuilder("Worker_CementBag")
        bb.box((0.36, 0.26, 0.22), (0.0, 0.0, 0.0), mat="wall_white")
        bb.box((0.30, 0.02, 0.20), (0.0, 0.09, 0.0), mat="door_gray")
        _w_attach(coll, bb, "Worker_CementBag", body_obj, body_mat,
                  (0.04, -0.24, 1.56), (0.0, -0.06, 0.0))

    elif key == "tech":
        # 技术员：左手记事板，腰带挂卷尺
        cb = MeshBuilder("Worker_Clipboard")
        cb.box((0.022, 0.26, 0.34), (0.0, 0.0, 0.0), mat="board_blue")
        cb.box((0.012, 0.21, 0.28), (0.02, 0.0, 0.0), mat="wall_white")
        cb.cylinder(0.012, 0.14, (0.03, 0.10, -0.13), mat="machine_dark", segments=6)
        _w_attach(coll, cb, "Worker_Clipboard", arm_l_obj, arm_l_mat,
                  tuple(hand_l + Vector((0.07, 0.0, 0.07))), (0.0, -0.30, 0.0))
        tb = MeshBuilder("Worker_Tape")
        tb.cylinder(0.055, 0.05, (0.0, 0.0, 0.0), mat="galvanized", segments=10)
        _w_attach(coll, tb, "Worker_Tape", body_obj, body_mat,
                  (0.07, -0.175, 0.995), (math.pi / 2.0, 0.0, 0.0))

    elif key == "foreman":
        # 包工头：一手图纸卷，腰带挂对讲机
        rb = MeshBuilder("Worker_Roll")
        rb.cylinder(0.05, 0.48, (0.0, 0.0, 0.0), mat="wall_white", segments=10)
        rb.cylinder(0.052, 0.02, (0.0, 0.0, 0.21), mat="board_blue", segments=10)
        _w_attach(coll, rb, "Worker_Roll", arm_r_obj, arm_r_mat,
                  tuple(hand_r + Vector((0.05, 0.0, 0.0))), (0.0, 0.16, 0.0))
        wb = MeshBuilder("Worker_Radio")
        wb.box((0.055, 0.075, 0.16), (0.0, 0.0, 0.0), mat="machine_dark")
        wb.cylinder(0.008, 0.09, (0.0, 0.0, 0.12), mat="cable_black", segments=6)
        wb.box((0.05, 0.02, 0.05), (0.036, 0.0, 0.02), mat="galvanized")
        _w_attach(coll, wb, "Worker_Radio", body_obj, body_mat, (0.10, -0.185, 0.99))

    return root


def build_worker(collection=None):
    """普通工人：反光背心 + 安全帽，双手自然下垂。"""
    return _w_build(collection, "Worker", "worker")


def build_worker_hoe(collection=None):
    """持镐（锄头）工人：双手握柄、刃口朝下。"""
    return _w_build(collection, "WorkerHoe", "hoe")


def build_worker_plan(collection=None):
    """看图工人：一手举着打开的图纸。"""
    return _w_build(collection, "WorkerPlan", "plan")


def build_worker_cement(collection=None):
    """搬水泥工人：肩扛水泥袋。"""
    return _w_build(collection, "WorkerCement", "cement")


def build_worker_tech(collection=None):
    """技术员：白/蓝安全帽、浅色衬衫 + 小反光条、记事板与卷尺，身形略瘦。"""
    return _w_build(collection, "WorkerTech", "tech")


def build_worker_foreman(collection=None):
    """包工头：红安全帽、深色衬衫外罩背心、手持图纸卷、腰带挂对讲机，身形较宽。"""
    return _w_build(collection, "WorkerForeman", "foreman")


# —— 写实单株乔木（悬铃木 / 法桐 风格）——
def build_tree(collection=None):
    """
    一株约 7.5m 高的写实乔木：带锥度+自然弯曲的树干、3 级分叉树枝、
    末端叶团 + 树池。参数化生成，所有随机种子固定所以每次长得一样。
    """
    import random as _r
    _r.seed(42)   # 固定种子，确保每次构建结果一致

    b = MeshBuilder("Tree")
    trunk_mat = "tree_trunk"
    leaf_mats = ["leaf_mid", "leaf_deep", "leaf_light"]
    segs = 8       # 圆柱分段，比默认多一点让树干更圆

    # —— 树池（地面圆形种植土）——
    pool_r = 0.90
    b.cylinder(pool_r, 0.12, (0, 0, 0.06), mat="soil", segments=16)
    b.cylinder(pool_r + 0.05, 0.02, (0, 0, 0.13), mat="concrete", segments=16)  # 路缘

    # —— 树干参数 ——
    trunk_height = 4.20            # 树干总高（枝下高）
    base_r = 0.22                  # 根部半径
    top_r = 0.08                   # 顶部（分枝点）半径
    n_trunk = 10                   # 分几段画，每段带轻微弯曲

    # 每段的弯曲偏移（模拟自然生长不直——但幅度小）
    trunk_curve_x = [_r.uniform(-0.025, 0.025) for _ in range(n_trunk + 1)]
    trunk_curve_y = [_r.uniform(-0.025, 0.025) for _ in range(n_trunk + 1)]

    prev_top = Vector((0, 0, 0))
    for i in range(n_trunk):
        z0 = trunk_height * i / n_trunk
        z1 = trunk_height * (i + 1) / n_trunk
        r0 = base_r + (top_r - base_r) * i / n_trunk
        r1 = base_r + (top_r - base_r) * (i + 1) / n_trunk

        x0 = trunk_curve_x[i] * (i / n_trunk)
        y0 = trunk_curve_y[i] * (i / n_trunk)
        x1 = trunk_curve_x[i + 1] * ((i + 1) / n_trunk)
        y1 = trunk_curve_y[i + 1] * ((i + 1) / n_trunk)

        loc = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
        depth = z1 - z0
        r_avg = (r0 + r1) / 2
        b.cylinder(r_avg, depth, loc, mat=trunk_mat, segments=segs)

        # 用 beam 补一根连接，让这段带倾斜（cylinder 始终直立，beam 能斜）
        p0 = Vector((x0, y0, z0))
        p1 = Vector((x1, y1, z1))
        # 稍微加粗一点的 beam，模拟树干这一段
        thick = max(r0, r1) * 1.6
        b.beam(p0, p1, thick, mat=trunk_mat, depth=thick)

        if i == n_trunk - 1:
            prev_top = p1

    # —— 一级主枝（从树干顶部 / 倒数 3 段处分出）——
    # 分 5~6 个主枝，方向均匀分布但带随机偏移
    n_main = 6
    main_angles = [2 * math.pi * i / n_main + _r.uniform(-0.10, 0.10)
                   for i in range(n_main)]
    main_pitch = [_r.uniform(0.60, 0.90) for _ in range(n_main)]  # 仰角（弧度）
    main_len = [_r.uniform(2.4, 3.5) for _ in range(n_main)]
    main_r0 = [_r.uniform(0.08, 0.11) for _ in range(n_main)]

    for mi in range(n_main):
        az = main_angles[mi]
        pitch = main_pitch[mi]
        L = main_len[mi]
        r0 = main_r0[mi]

        # 主枝从树干顶部附近出发
        base = Vector((trunk_curve_x[-1], trunk_curve_y[-1], trunk_height))

        # 主枝分成 4 段画（自然弯曲 + 末端变细）
        n_seg = 4
        for si in range(n_seg):
            t0 = si / n_seg
            t1 = (si + 1) / n_seg
            r_seg = r0 * (1.0 - 0.40 * t1)   # 逐渐变细

            # 方向带轻微抖动
            jitter_x = _r.uniform(-0.06, 0.06)
            jitter_y = _r.uniform(-0.06, 0.06)

            dx0 = math.cos(pitch) * math.cos(az + jitter_x)
            dy0 = math.cos(pitch) * math.sin(az + jitter_x)
            dz0 = math.sin(pitch) + jitter_y

            dx1 = math.cos(pitch) * math.cos(az + jitter_x * 1.2)
            dy1 = math.cos(pitch) * math.sin(az + jitter_x * 1.2)
            dz1 = math.sin(pitch) + jitter_y * 1.2

            p0 = base + Vector((dx0 * L * t0, dy0 * L * t0, dz0 * L * t0))
            p1 = base + Vector((dx1 * L * t1, dy1 * L * t1, dz1 * L * t1))
            b.beam(p0, p1, r_seg * 1.9, mat=trunk_mat, depth=r_seg * 1.9)

            # 每段末端也挂叶团，让树枝"埋"在叶里，不留空隙
            if si >= 1:
                leaf_r = _r.uniform(0.40, 0.60)
                lmat = leaf_mats[_r.randint(0, 2)]
                b.sphere(leaf_r, p1, mat=lmat, subdiv=2,
                         scale=(1.0, 1.0, _r.uniform(0.82, 0.92)))

        # 主枝末端位置
        tip = base + Vector((math.cos(pitch) * math.cos(az) * L,
                             math.cos(pitch) * math.sin(az) * L,
                             math.sin(pitch) * L))

        # —— 二级侧枝（每根主枝上 4 根，从 40%~100% 处发出）——
        for _ in range(4):
            t = _r.uniform(0.40, 1.0)
            sx = math.cos(pitch) * math.cos(az) * L * t
            sy = math.cos(pitch) * math.sin(az) * L * t
            sz = math.sin(pitch) * L * t
            branch_base = base + Vector((sx, sy, sz))

            sub_az = az + _r.uniform(0.4, 1.1) * (1 if _ % 2 == 0 else -1)
            sub_pitch = pitch + _r.uniform(-0.25, 0.30)
            sub_L = _r.uniform(1.0, 1.8)
            sub_r = r0 * _r.uniform(0.45, 0.65)

            dx2 = math.cos(sub_pitch) * math.cos(sub_az)
            dy2 = math.cos(sub_pitch) * math.sin(sub_az)
            dz2 = math.sin(sub_pitch)
            sub_tip = branch_base + Vector((dx2 * sub_L, dy2 * sub_L, dz2 * sub_L))
            b.beam(branch_base, sub_tip, sub_r * 1.7, mat=trunk_mat,
                   depth=sub_r * 1.7)

            # 二级枝分 2 段，中段 + 末端都挂叶团
            leaf_r_mid = _r.uniform(0.35, 0.55)
            lmat_mid = leaf_mats[_r.randint(0, 2)]
            b.sphere(leaf_r_mid,
                     (branch_base + sub_tip) / 2, mat=lmat_mid, subdiv=1,
                     scale=(1.0, 1.0, _r.uniform(0.82, 0.92)))

            leaf_r_tip2 = _r.uniform(0.50, 0.75)
            lmat_tip2 = leaf_mats[_r.randint(0, 2)]
            b.sphere(leaf_r_tip2, sub_tip, mat=lmat_tip2, subdiv=2,
                     scale=(1.0, 1.0, _r.uniform(0.82, 0.92)))

        # 主枝末端挂大叶团
        leaf_r_tip = _r.uniform(0.75, 1.05)
        b.sphere(leaf_r_tip, tip, mat=leaf_mats[_r.randint(0, 2)], subdiv=2,
                 scale=(1.0, 1.0, 0.90))

    # —— 树冠：主轮廓壳 + 镶嵌小叶团，不再是散点堆 ——
    crown_center = Vector((trunk_curve_x[-1], trunk_curve_y[-1], trunk_height))

    # 树冠整体尺寸（压扁的椭球，像真实阔叶树）
    crown_rx = 3.2              # X 半径
    crown_ry = 2.8              # Y 半径
    crown_rz = 2.2              # Z 半径（更矮，扁）
    crown_top_offset = 1.2      # 树冠整体向上偏，底部留空给树干穿透

    # —— 主轮廓壳：2 个大 icosphere（细分更高、变形不规则）——
    # 外壳（受光面浅色）
    shell1_center = crown_center + Vector((0, 0, crown_top_offset))
    b.sphere(1.0, shell1_center, mat="leaf_light", subdiv=3,
             scale=(crown_rx, crown_ry, crown_rz))
    # 内壳（深绿色，稍微小一点 + 下移，模拟树冠有厚度）
    shell2_center = crown_center + Vector((0, 0, crown_top_offset - 0.3))
    b.sphere(0.88, shell2_center, mat="leaf_mid", subdiv=3,
             scale=(crown_rx, crown_ry, crown_rz * 0.85))

    # —— 树冠表面镶嵌叶团（按"簇"分布，每簇 2~4 个紧挨着）——
    # 在椭球表面上生成均匀分布的点，然后在每个点周围放一簇叶团
    def _ellipsoid_point(az, pol, rx, ry, rz, center, jitter=0.0):
        """球坐标转椭球坐标 + 随机抖动，让表面不太平。"""
        jx = _r.uniform(-jitter, jitter)
        jy = _r.uniform(-jitter, jitter)
        jz = _r.uniform(-jitter, jitter)
        x = rx * math.sin(pol) * math.cos(az) + jx
        y = ry * math.sin(pol) * math.sin(az) + jy
        z = rz * math.cos(pol) + jz
        return center + Vector((x, y, z))

    # 上半球 + 赤道密集铺点（树冠主要是上半球饱满）
    n_az = 14          # 方位角分 14 份
    n_pol = 5          # 极角（从顶 0° 到底 180°）分 5 份，但只用前 4 份 = 上 72°
    for pi in range(n_pol):
        pol = math.pi * (0.12 + 0.72 * pi / (n_pol - 1))   # 避开极顶奇点，集中上半球
        for ai in range(n_az):
            az = 2 * math.pi * ai / n_az + _r.uniform(-0.12, 0.12)

            # 主点位置（外壳表面）
            p_surface = _ellipsoid_point(az, pol,
                                         crown_rx * 0.92, crown_ry * 0.92,
                                         crown_rz * 0.92,
                                         shell1_center, jitter=0.18)

            # 每簇 2~4 个叶团，半径不同、颜色交替，挤在一起
            cluster_size = _r.randint(2, 4)
            for _ in range(cluster_size):
                lx = _r.uniform(-0.35, 0.35)
                ly = _r.uniform(-0.35, 0.35)
                lz = _r.uniform(-0.25, 0.25)
                lpos = p_surface + Vector((lx, ly, lz))

                leaf_r = _r.uniform(0.38, 0.72)
                lmat = leaf_mats[_r.randint(0, 2)]
                b.sphere(leaf_r, lpos, mat=lmat, subdiv=2,
                         scale=(1.0, 1.0, _r.uniform(0.78, 0.93)))

    # —— 树冠底部 / 树干周围：填一些叶团，让树冠不是"浮"在树干顶上 ——
    # 树干顶部附近的叶团（连接树冠和树干）
    n_trunk_top = 10
    for _ in range(n_trunk_top):
        angle = _r.uniform(0, 2 * math.pi)
        radius = _r.uniform(0.6, 1.6)
        height = _r.uniform(-0.3, 0.5)
        pos = crown_center + Vector((math.cos(angle) * radius,
                                     math.sin(angle) * radius,
                                     height))
        leaf_r = _r.uniform(0.35, 0.60)
        lmat = leaf_mats[_r.randint(0, 2)]
        b.sphere(leaf_r, pos, mat=lmat, subdiv=2,
                 scale=(1.0, 1.0, _r.uniform(0.82, 0.94)))

    # —— 树冠外沿：大而扁的叶团，形成饱满轮廓 ——
    n_rim = 10
    for _ in range(n_rim):
        az = _r.uniform(0, 2 * math.pi)
        pol = _r.uniform(math.pi * 0.30, math.pi * 0.55)   # 赤道附近（树冠外沿）
        p_rim = _ellipsoid_point(az, pol,
                                 crown_rx * 1.08, crown_ry * 1.08,
                                 crown_rz * 0.95,
                                 shell1_center, jitter=0.15)
        leaf_r = _r.uniform(0.80, 1.15)   # 大叶团
        lmat = leaf_mats[_r.randint(0, 2)]
        b.sphere(leaf_r, p_rim, mat=lmat, subdiv=2,
                 scale=(1.0, 1.0, _r.uniform(0.55, 0.75)))   # 更扁，形成外缘

    # —— 树冠顶部尖顶（模拟树的最高点）——
    top_tip_pos = shell1_center + Vector((_r.uniform(-0.15, 0.15),
                                          _r.uniform(-0.15, 0.15),
                                          crown_rz + 0.45))
    b.sphere(0.95, top_tip_pos, mat="leaf_light", subdiv=2,
             scale=(1.0, 1.0, 0.85))

    obj = b.build(collection)

    # FLAT_SHADING 强制 use_smooth=False，树的枝叶需要圆滑，单独开回来
    if obj.data is not None:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    return obj