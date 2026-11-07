'use client';

import { AlertTriangle, Quote } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import type { StyleExample, StyleProfileData, StyleStats } from '@/lib/styles';

function pct(n: number) {
  return `${(n * 100).toFixed(1)}%`;
}

export function StyleProfileDetail({
  profile,
  stats,
  examples,
  instruction,
}: {
  profile: StyleProfileData;
  stats: StyleStats;
  examples: StyleExample[];
  instruction: string;
}) {
  const rows: { label: string; value: string }[] = [
    { label: '句式', value: profile.sentence || '—' },
    { label: '平均句长', value: `${stats.avgSentenceLen} 字（统计）` },
    { label: '长短句比例', value: profile.shortLongRatio || `短句 ${pct(stats.shortSentenceRatio)} / 长句 ${pct(stats.longSentenceRatio)}` },
    { label: '节奏', value: profile.rhythm || stats.rhythm },
    { label: '人称与视角', value: profile.person || stats.person.dominant },
    { label: '对话占比', value: pct(stats.dialogueRatio) },
    { label: '段落长度', value: profile.paragraphPattern || `平均每段 ${stats.avgParagraphLen} 字` },
    { label: '标点习惯', value: profile.punctuation || `逗号 ${stats.punctuation.comma} / 千字` },
    { label: '情绪基调', value: profile.tone || profile.tones.join('、') || '—' },
  ];

  return (
    <div className="space-y-4">
      {profile.summary && (
        <p className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[12px] leading-relaxed text-ink-600">{profile.summary}</p>
      )}

      {(profile.genres.length > 0 || profile.tones.length > 0 || profile.subjects.length > 0) && (
        <div className="flex flex-wrap gap-1">
          {profile.genres.map((g) => <Badge key={`g-${g}`}>{g}</Badge>)}
          {profile.tones.map((t) => <Badge key={`t-${t}`} tone="amber">{t}</Badge>)}
          {profile.subjects.map((s) => <Badge key={`s-${s}`} tone="green">{s}</Badge>)}
        </div>
      )}

      <div className="grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
        {rows.map((r) => (
          <div key={r.label} className="flex items-start justify-between gap-3 border-b border-ink-900/[0.05] py-1.5 text-[11.5px]">
            <span className="shrink-0 text-ink-400">{r.label}</span>
            <span className="text-right leading-relaxed text-ink-700">{r.value}</span>
          </div>
        ))}
      </div>

      {profile.rhetoric.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-medium text-ink-600">修辞偏好</p>
          <div className="flex flex-wrap gap-1">
            {profile.rhetoric.map((r) => <Badge key={r}>{r}</Badge>)}
          </div>
        </div>
      )}

      {profile.vocabulary && (
        <div>
          <p className="mb-1 text-[11px] font-medium text-ink-600">词汇与语感</p>
          <p className="text-[11.5px] leading-relaxed text-ink-600">{profile.vocabulary}</p>
        </div>
      )}

      {profile.conflicts?.length > 0 && (
        <div className="rounded-xl bg-[#fdf8ec] px-3 py-2.5 text-[10px] leading-relaxed text-[#8a6417]">
          <div className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle size={12} /> 统计校验</div>
          {profile.conflicts.map((c, i) => <p key={i}>· {c}</p>)}
        </div>
      )}

      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-ink-600">
          写作指令 <span className="text-[9.5px] font-normal text-ink-400">{instruction.length} / 600 字，生成时独立注入</span>
        </p>
        <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3 text-[11px] leading-[1.85] text-ink-600">
          {instruction}
        </pre>
      </div>

      {examples.length > 0 && (
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-ink-600"><Quote size={12} /> 原文例证</p>
          <div className="space-y-2">
            {examples.map((e, i) => (
              <div key={i} className="rounded-xl border-l-2 border-ink-900/15 bg-white/60 px-3 py-2">
                <p className="text-[11px] leading-relaxed text-ink-700">“{e.quote}”</p>
                {e.note && <p className="mt-1 text-[9.5px] text-ink-400">{e.note}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 text-[10px] text-ink-400 sm:grid-cols-4">
        <span>段落 {stats.paragraphs}</span>
        <span>句子 {stats.sentences}</span>
        <span>短段 {stats.paragraphDistribution.short}</span>
        <span>长段 {stats.paragraphDistribution.long}</span>
      </div>
    </div>
  );
}
