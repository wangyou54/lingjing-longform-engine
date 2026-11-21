'use server';

import { revalidatePath } from 'next/cache';
import { assertWorkOwner, getCurrentUser } from '../auth';
import {
  buildStorylineSkeleton,
  createNode,
  createStoryline,
  deleteNode,
  deleteStoryline,
  deleteStorylineVersion,
  listStorylineVersions,
  mergeNodes,
  moveNode,
  restoreStorylineVersion,
  snapshotStorylines,
  splitNode,
  updateNode,
  updateStoryline,
  type NodeInput,
  type StorylineInput,
} from '../storyline';

async function requireUser() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

export async function buildStorylineSkeletonAction(workId: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const result = buildStorylineSkeleton(workId);
    if (result.ok) invalidate(workId);
    return result;
  } catch (e) {
    return fail(e, '生成故事线骨架失败');
  }
}

export async function createStorylineAction(workId: number, input: StorylineInput) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const { id } = createStoryline(workId, input);
    invalidate(workId);
    return { ok: true as const, id };
  } catch (e) {
    return fail(e, '新建故事线失败');
  }
}

export async function updateStorylineAction(workId: number, id: number, patch: StorylineInput) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    updateStoryline(workId, id, patch);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '保存故事线失败');
  }
}

export async function deleteStorylineAction(workId: number, id: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    deleteStoryline(workId, id);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除故事线失败');
  }
}

export async function createNodeAction(workId: number, storylineId: number, input: NodeInput) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const { id } = createNode(workId, storylineId, input);
    invalidate(workId);
    return { ok: true as const, id };
  } catch (e) {
    return fail(e, '新建节点失败');
  }
}

export async function updateNodeAction(workId: number, id: number, patch: NodeInput) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    updateNode(workId, id, patch);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '保存节点失败');
  }
}

export async function deleteNodeAction(workId: number, id: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    deleteNode(workId, id);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除节点失败');
  }
}

export async function moveNodeAction(workId: number, id: number, delta: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    moveNode(workId, id, delta);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '移动节点失败');
  }
}

export async function splitNodeAction(workId: number, id: number, atChapter: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    splitNode(workId, id, atChapter);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '拆分节点失败');
  }
}

export async function mergeNodesAction(workId: number, ids: number[]) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    mergeNodes(workId, ids);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '合并节点失败');
  }
}

export async function listStorylineVersionsAction(workId: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    return { ok: true as const, versions: listStorylineVersions(workId) };
  } catch (e) {
    return { ...fail(e, '读取版本失败'), versions: [] };
  }
}

export async function saveStorylineVersionAction(workId: number, label: string) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const id = snapshotStorylines(workId, (label || '').trim() || '手动留档');
    if (!id) return { ok: false as const, error: '与上一个版本内容一致，无需重复留档' };
    invalidate(workId);
    return { ok: true as const, id };
  } catch (e) {
    return fail(e, '保存版本失败');
  }
}

export async function restoreStorylineVersionAction(workId: number, versionId: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const res = restoreStorylineVersion(workId, versionId);
    invalidate(workId);
    return { ok: true as const, ...res };
  } catch (e) {
    return fail(e, '恢复版本失败');
  }
}

export async function deleteStorylineVersionAction(workId: number, versionId: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    deleteStorylineVersion(workId, versionId);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除版本失败');
  }
}
