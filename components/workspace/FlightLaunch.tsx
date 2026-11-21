'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { Rocket } from 'lucide-react';
import type { FlightChapter } from './ChapterFlightScene';

// 星轨飞行只在点击后加载，避免 three 场景进入写作台首屏包
const ChapterFlight = dynamic(() => import('./ChapterFlight').then((m) => m.ChapterFlight), {
  ssr: false,
  loading: () => null,
});

/** 星轨飞行入口按钮 + 全屏 overlay。任意有章节数据的地方可挂。 */
export function FlightLaunch({
  workId,
  workTitle,
  genre,
  chapters,
  className = 'btn-ghost whitespace-nowrap',
}: {
  workId: number;
  workTitle: string;
  genre: string;
  chapters: FlightChapter[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        <Rocket size={13} /> 星轨飞行
      </button>
      {open && (
        <ChapterFlight workId={workId} workTitle={workTitle} genre={genre} chapters={chapters} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
