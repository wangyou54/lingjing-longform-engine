# 地图与势力（方案 6.44 / 6.50）

> 定位：地图是**创作资产**，不是插图。地点、路线、势力控制都挂章节，写作时能作为硬约束被读取。

## 1. 数据模型

| 表 | 作用 | 关键字段 |
|---|---|---|
| `map_projects` | 一张地图一个项目，`parent_id` 串起「世界 → 区域 → 城市 → 战场」 | `level`（world/region/city/battle/dungeon/time）、`status`（candidate/draft/confirmed）、`locked`、`base_image` |
| `map_locations` | 地点 | `x`/`y`（0–1000 固定坐标系）、`kind`、`region_id`、`chapter_id`、`hidden`、`locked` |
| `map_regions` | 区域 | `terrain`/`climate`/`resources`/`safety`、`boundary`（JSON 多边形） |
| `map_routes` | 路线 | `distance_km`、`days`、`transport`、`danger`、`open`、`hidden` |
| `factions` | 势力（国家/宗门/家族/商会/军团/帮派/种族/机构） | `color`、`public_goal`、`secret_goal`、`status`、`strength`、`min` 无、`first_chapter_idx` |
| `faction_controls` | 控制权 | `control`（direct/nominal/disputed/occupied/lost）、`from_chapter_idx` / `to_chapter_idx`、`evidence`、`event_id` |
| `faction_relations` | 势力间关系 | `relation`（ally/enemy/vassal/trade/rival/truce/unknown） |
| `map_events` | 事件与势力行动 | `chapter_idx`、`kind`（war/seize/ally/trade/migrate/rebel/ban/resource/disaster） |

**硬约束**：势力只面向集体力量，**不建人物关系网、不建人物卡**。

## 2. 状态与确认

| 状态 | 含义 | 能做什么 |
|---|---|---|
| `candidate` | AI / 规则生成或用户导入，未确认 | 查看、编辑、采纳、删除 |
| `draft` | 已加入作品，未锁定 | 拖拽、改属性、记录控制 |
| `confirmed` + `locked=1` | 正式地理设定 | 只读；改动需先解锁 |

「从设定生成草稿」（`draftFromWork`）是**本地规则**，不调模型、不扣积分：把 `story_entities` 里的 `place` 排成黄金角螺旋坐标，`org` 变成势力，结果一律进候选区。

## 3. 控制权时间线

控制权按「从第几章到第几章」记录，不是覆盖式更新：

```
controlsAt(controls, chapterIdx)   // from ≤ 章 ≤ to（to 为空表示至今）
contestedTargets(controls, chapterIdx) // 同一目标同章被多势力控制 → 争议
```

界面的时间滑块就是滚 `chapterIdx`，据此重着色地点/区域。

## 4. 质量检查（纯规则，零成本）

`runMapChecks(state)` 输出的问题都带定位目标，点一下能跳到对应对象：

| code | 级别 | 说明 |
|---|---|---|
| `loc_dup_name` | warn | 同一地图上地点重名 |
| `loc_no_chapter` | info | 地点未关联章节，无法从地图点回原文 |
| `route_broken` | error | 路线端点被删，距离耗时不再可信 |
| `route_speed` | warn | 超过 800 公里/天，正文赶路时间会对不上 |
| `route_no_distance` | info | 缺距离，无法校验章节时间连续性 |
| `control_overlap` | error | 同章被两方直接控制却没标「争议」 |
| `control_no_evidence` | warn | 控制变化没有证据事件，像凭空易主 |
| `control_out_of_range` | info | 控制起始章超出当前进度（属于未来规划） |
| `event_out_of_range` | info | 事件章超出当前进度 |
| `faction_no_first_chapter` | warn | 已有控制却缺首次出场章节 |
| `secret_leak` | error | 隐藏地点被公开路线连接，导出会暴露 |

## 5. 作者视图 / 读者视图

`readerView(state)` 过滤隐藏地点、隐藏区域、隐藏路线、未公开势力及其控制与关系。
`GET /api/maps/:id?view=reader` 与只读成员（`role=viewer`）自动走读者视图。

## 6. 接口

| 接口 | 用途 |
|---|---|
| `GET /api/maps/:id` | 一次返回地图与全部图层，支持 `?view=reader&chapter=30` |
| `GET /api/maps/:id/timeline` | 势力控制时间线：卷起点、每次控制变化、是否有证据 |

写入走 server actions（`lib/actions/map.ts`），全部要求 owner/editor 权限；删除地图时若有子地图会被拒绝。
