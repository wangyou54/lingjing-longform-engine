import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  contestedTargets,
  controlsAt,
  createMap,
  deleteMap,
  draftFromWork,
  ensureDefaultMap,
  locationDossier,
  mapState,
  readerView,
  runMapChecks,
  saveFaction,
  saveLocation,
  saveRegion,
  saveRoute,
  setControl,
  setRelation,
  updateMap,
} from '../lib/map';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function seed(chapterCount = 10) {
  const userId = (
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', '地图', 'user', 'free', 0) RETURNING id`)
      .get(`map-${uniq()}@test.local`) as { id: number }
  ).id;
  const workId = (
    db.prepare(`INSERT INTO works (user_id, title, genre, synopsis) VALUES (?, ?, '玄幻', '简介') RETURNING id`).get(userId, `地图测试-${uniq()}`) as {
      id: number;
    }
  ).id;
  const volumeId = (
    db.prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`).get(workId) as { id: number }
  ).id;
  const chapterIds: number[] = [];
  for (let i = 1; i <= chapterCount; i++) {
    chapterIds.push(
      (
        db
          .prepare(`INSERT INTO chapters (work_id, volume_id, idx, title) VALUES (?, ?, ?, ?) RETURNING id`)
          .get(workId, volumeId, i, `第 ${i} 章`) as { id: number }
      ).id
    );
  }
  return { userId, workId, chapterIds };
}

test('地图：默认世界地图只在缺失时创建', () => {
  const { workId } = seed();
  const a = ensureDefaultMap(workId);
  const b = ensureDefaultMap(workId);
  assert.equal(a.id, b.id, '重复调用不能重复建图');
  assert.equal(a.level, 'world');
  assert.equal(mapState(workId).maps.length, 1);
});

test('地图：锁定后拒绝改地点，解锁可写', () => {
  const { workId } = seed();
  const map = ensureDefaultMap(workId);
  const loc = saveLocation(workId, { mapId: map.id, name: '青石城', x: 100, y: 100 });
  assert.equal(loc.ok, true);

  assert.equal(updateMap(workId, map.id, { locked: true, status: 'confirmed' }).ok, true);
  const blocked = saveLocation(workId, { mapId: map.id, id: loc.id!, name: '改名' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error!, /锁定/);

  updateMap(workId, map.id, { locked: false });
  assert.equal(saveLocation(workId, { mapId: map.id, id: loc.id!, name: '改名' }).ok, true);
});

test('路线：端点必须是本作品地点，且检查行程速度', () => {
  const { workId } = seed();
  const map = ensureDefaultMap(workId);
  const a = saveLocation(workId, { mapId: map.id, name: '甲城' });
  const b = saveLocation(workId, { mapId: map.id, name: '乙城' });
  assert.equal(saveRoute(workId, { mapId: map.id, fromId: a.id!, toId: a.id! }).ok, false, '同一地点不能连线');

  const other = seed();
  const otherMap = ensureDefaultMap(other.workId);
  const foreign = saveLocation(other.workId, { mapId: otherMap.id, name: '外地' });
  assert.equal(saveRoute(workId, { mapId: map.id, fromId: a.id!, toId: foreign.id! }).ok, false, '跨作品地点不能连');

  const r = saveRoute(workId, { mapId: map.id, fromId: a.id!, toId: b.id!, distanceKm: 3000, days: 1 });
  assert.equal(r.ok, true);
  const checks = runMapChecks(mapState(workId, map.id));
  assert.ok(checks.some((c) => c.code === 'route_speed'), '一天 3000 公里应被判为行程过快');
});

test('控制权：区间命中、争议检测与缺证据提示', () => {
  const { workId } = seed(10);
  const map = ensureDefaultMap(workId);
  const region = saveRegion(workId, { mapId: map.id, name: '北境', boundary: [[0, 0], [100, 0], [100, 100]] });
  const f1 = saveFaction(workId, { name: '青云宗' });
  const f2 = saveFaction(workId, { name: '血刀门' });

  setControl(workId, { factionId: f1.id!, targetType: 'region', targetId: region.id!, control: 'direct', fromChapterIdx: 1, toChapterIdx: 5 });
  setControl(workId, { factionId: f2.id!, targetType: 'region', targetId: region.id!, control: 'occupied', fromChapterIdx: 6 });

  const st = mapState(workId, map.id);
  assert.equal(controlsAt(st.controls, 3).length, 1, '第 3 章只有一方');
  assert.equal(controlsAt(st.controls, 8)[0].faction_id, f2.id, '第 8 章换成另一方');

  // 同一章被两方直接控制 → 争议
  setControl(workId, { factionId: f1.id!, targetType: 'region', targetId: region.id!, control: 'direct', fromChapterIdx: 8, evidence: '第 8 章反攻' });
  const contested = contestedTargets(mapState(workId, map.id).controls, 8);
  assert.equal(contested.length, 1);
  assert.equal(contested[0].ids.length, 2);

  const checks = runMapChecks(mapState(workId, map.id));
  assert.ok(checks.some((c) => c.code === 'control_overlap'));
  assert.ok(checks.some((c) => c.code === 'control_no_evidence'), '没写证据的控制要提示');
});

test('读者视图：隐藏地点、隐藏路线与未公开势力都被过滤', () => {
  const { workId } = seed();
  const map = ensureDefaultMap(workId);
  const open = saveLocation(workId, { mapId: map.id, name: '公开城' });
  const secret = saveLocation(workId, { mapId: map.id, name: '密道入口', hidden: true, kind: 'secret' });
  saveRoute(workId, { mapId: map.id, fromId: open.id!, toId: secret.id!, distanceKm: 20, days: 1 });
  const hiddenFaction = saveFaction(workId, { name: '暗影会', hidden: true });

  const author = mapState(workId, map.id);
  assert.equal(author.locations.length, 2);

  const reader = readerView(author);
  assert.equal(reader.locations.length, 1);
  assert.equal(reader.locations[0].name, '公开城');
  assert.equal(reader.routes.length, 0, '连着秘密地点的路线要一起隐藏');
  assert.equal(reader.factions.some((f) => f.id === hiddenFaction.id), false);

  const checks = runMapChecks(author);
  assert.ok(checks.some((c) => c.code === 'secret_leak'), '秘密地点被公开路线连接要报警');
});

test('势力关系：不能自关联，也不能跨作品', () => {
  const { workId } = seed();
  const a = saveFaction(workId, { name: '甲宗' });
  const b = saveFaction(workId, { name: '乙宗' });
  assert.equal(setRelation(workId, { aId: a.id!, bId: a.id!, relation: 'ally' }).ok, false);

  const other = seed();
  const c = saveFaction(other.workId, { name: '外宗' });
  assert.equal(setRelation(workId, { aId: a.id!, bId: c.id!, relation: 'enemy' }).ok, false);
  assert.equal(setRelation(workId, { aId: a.id!, bId: b.id!, relation: 'enemy' }).ok, true);

  const st = mapState(workId);
  assert.equal(st.relations.length, 1);
  assert.equal(st.relations[0].relation, 'enemy');
});

test('地点档案：带出章节、区域、路线、控制与事件', () => {
  const { workId, chapterIds } = seed(5);
  const map = ensureDefaultMap(workId);
  const region = saveRegion(workId, { mapId: map.id, name: '南域' });
  const f = saveFaction(workId, { name: '南王府' });
  const city = saveLocation(workId, { mapId: map.id, name: '临江城', regionId: region.id!, chapterId: chapterIds[2] });
  const other = saveLocation(workId, { mapId: map.id, name: '渡口' });
  saveRoute(workId, { mapId: map.id, fromId: city.id!, toId: other.id!, distanceKm: 40, days: 1 });
  setControl(workId, { factionId: f.id!, targetType: 'location', targetId: city.id!, control: 'direct', fromChapterIdx: 3, evidence: '第 3 章受降' });

  const d = locationDossier(workId, city.id!);
  assert.ok(d);
  assert.equal(d!.chapterIdx, 3);
  assert.equal(d!.region?.name, '南域');
  assert.equal(d!.routes.length, 1);
  assert.equal(d!.routes[0].other?.name, '渡口');
  assert.equal(d!.controls.length, 1);
  assert.equal(d!.controls[0].faction?.name, '南王府');
});

test('从设定生成草稿：无实体时明确拒绝，有实体时进候选区', () => {
  const empty = seed();
  const none = draftFromWork(empty.workId);
  assert.equal(none.ok, false);
  assert.match(none.error!, /还没有已确认的地点或组织/);

  const { workId } = seed();
  db.prepare(`INSERT INTO story_entities (work_id, type, name) VALUES (?, 'place', '落霞城')`).run(workId);
  db.prepare(`INSERT INTO story_entities (work_id, type, name) VALUES (?, 'place', '黑水关')`).run(workId);
  db.prepare(`INSERT INTO story_entities (work_id, type, name) VALUES (?, 'org', '青云宗')`).run(workId);

  const r = draftFromWork(workId);
  assert.equal(r.ok, true);
  assert.equal(r.locations, 2);
  assert.equal(r.factions, 1);

  const st = mapState(workId, r.mapId!);
  assert.equal(st.map?.status, 'candidate', 'AI/规则生成的结果必须先进候选区');
  assert.equal(st.locations.length, 2);
  assert.ok(st.locations.every((l) => l.x >= 0 && l.x <= 1000 && l.y >= 0 && l.y <= 1000), '坐标要落在画布内');
});

test('地图：子地图存在时不能删父地图', () => {
  const { workId } = seed();
  const parent = createMap(workId, { level: 'world', title: '世界' });
  const child = createMap(workId, { level: 'city', title: '王城', parentId: parent.id! });
  assert.equal(child.ok, true);
  const blocked = deleteMap(workId, parent.id!);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error!, /子地图/);
});
