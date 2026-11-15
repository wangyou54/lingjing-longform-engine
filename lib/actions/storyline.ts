'use server';

import { revalidatePath } from 'next/cache';
import { assertWorkOwner, getCurrentUser } from '../auth';
import {
  buildStorylineSkeleton,
  createNode,
  createStoryline,
  deleteNode,
  deleteStoryline,
  moveNode,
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
