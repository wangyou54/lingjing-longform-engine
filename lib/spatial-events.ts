'use client';

export function emitSpatialHover(active: boolean) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('lj:spatial-hover', { detail: { active } }));
}

export function emitSpatialPulse(kind: 'ai' | 'warn' | 'ok' = 'ai') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('lj:spatial-pulse', { detail: { kind } }));
}
