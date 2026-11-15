import { notFound, redirect } from 'next/navigation';
import { canAccessWork, getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { buildMemoryBundle, buildChapterPrompt, memoryStats } from '@/lib/memory';
import { getTaskPrice, pickModel, MODEL_USABLE_SQL, MODEL_PICKER_ORDER_SQL } from '@/lib/billing';
import { estimateCost } from '@/lib/pricing';
import { parseJSON } from '@/lib/utils';
import { listSkills } from '@/lib/skills';
import { listChapterRuns } from '@/lib/run-trace';
import ChapterEditor from '@/components/editor/ChapterEditor';
import type { Chapter, Volume, Work } from '@/lib/types';

export default async function ChapterEditorPage({
  params,
}: {
  params: Promise<{ id: string; chapterId: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const { id, chapterId } = await params;
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(Number(id)) as Work | undefined;
  if (!work) notFound();
  if (!canAccessWork(work.id, user)) redirect('/app');
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(Number(chapterId), work.id) as Chapter | undefined;
  if (!chapter) notFound();
  const volume = db.prepare(`SELECT * FROM volumes WHERE id = ?`).get(chapter.volume_id) as Volume | undefined;
  const chapters = db.prepare(`SELECT id, idx, title, status FROM chapters WHERE work_id = ? ORDER BY idx`).all(work.id) as any[];
  const bundle = buildMemoryBundle(work.id, chapter.id);
  const built = buildChapterPrompt(bundle);
  const stats = memoryStats(bundle);
  const summary = db
    .prepare(`SELECT * FROM summaries WHERE chapter_id = ? ORDER BY id DESC LIMIT 1`)
    .get(chapter.id) as any;
  const versions = db
    .prepare(`SELECT id, label, created_at, substr(content, 1, 240) AS preview FROM chapter_versions WHERE chapter_id = ? ORDER BY id DESC LIMIT 20`)
    .all(chapter.id) as any[];
  const comments = db
    .prepare(
      `SELECT c.*, u.name AS user_name, u.email AS user_email
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.chapter_id = ? ORDER BY c.id ASC`
    )
    .all(chapter.id) as any[];
  const models = db
    .prepare(
      `SELECT id, provider, model_id, label, input_rate, output_rate, per1000, price_in, price_out, price_unit,
              kind, group_name, enabled, is_default, whitelist_only, notes
       FROM models WHERE kind = 'text' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`
    )
    .all() as any[];
  const writeTask = getTaskPrice('write_chapter');
  const summarizeTask = getTaskPrice('summarize_chapter');
  const polishTask = getTaskPrice('polish');
  const defaultModel = pickModel(work.locked_model);
  const estimate = defaultModel
    ? estimateCost(writeTask, defaultModel, user.plan, stats.tokens, work.chapter_words)
    : 0;
  const prev = chapters.find((c) => c.idx === chapter.idx - 1);
  const next = chapters.find((c) => c.idx === chapter.idx + 1);
  const characters = bundle.characters.map((c) => ({ name: c.name, profile: c.profile, tier: c.tier, current_state: c.current_state }));
  const workRole = workRoleFor(work.id, user);
  const readOnly = workRole === 'viewer';
  const canEdit = workRole === 'owner' || workRole === 'editor';
  const canReview = workRole === 'owner' || workRole === 'reviewer';
  const canFinalize = workRole === 'owner';
  // 生成时可选技能：默认勾选作品已挂载的，可临时增减
  const skillsPool = listSkills().map((s) => ({ key: s.key, name: s.name, description: s.description }));
  const mountedSkills = (
    db.prepare(`SELECT skill_key FROM work_skills WHERE work_id = ? ORDER BY id`).all(work.id) as { skill_key: string }[]
  ).map((r) => r.skill_key);

  return (
    <ChapterEditor
      work={{ id: work.id, title: work.title, tone: work.tone, pov: work.pov, chapter_words: work.chapter_words, locked_model: work.locked_model, platform: work.platform }}
      chapter={chapter}
      volume={volume ? { id: volume.id, title: volume.title, idx: volume.idx } : null}
      prev={prev ? { id: prev.id, idx: prev.idx, title: prev.title } : null}
      next={next ? { id: next.id, idx: next.idx, title: next.title } : null}
      blocks={built.blocks}
      prompt={built.prompt}
      templateVersion={built.template.version}
      stats={stats}
      summary={
        summary
          ? {
              id: summary.id,
              core_event: summary.core_event,
              confirmed: summary.confirmed,
              character_changes: parseJSON(summary.character_changes, []),
              entity_changes: parseJSON(summary.entity_changes, []),
              reveals: parseJSON(summary.reveals, []),
              foreshadowing_in: parseJSON(summary.foreshadowing_in, []),
              foreshadowing_out: parseJSON(summary.foreshadowing_out, []),
            }
          : null
      }
      versions={versions}
      comments={comments}
      runs={listChapterRuns(chapter.id, 6)}
      models={models}
      skillsPool={skillsPool}
      mountedSkills={mountedSkills}
      tasks={{ write: writeTask, summarize: summarizeTask, polish: polishTask }}
      defaultModelId={defaultModel?.id ?? null}
      estimate={estimate}
      user={{ name: user.name, role: user.role, plan: user.plan, points: user.points, quota: user.quota_points }}
      characters={characters}
      readOnly={readOnly}
      canEdit={canEdit}
      canReview={canReview}
      canFinalize={canFinalize}
      canDelete={work.user_id === user.id || user.role === 'admin'}
    />
  );
}
