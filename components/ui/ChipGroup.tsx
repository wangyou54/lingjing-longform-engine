'use client';

import { cn } from '@/lib/utils';

export interface ChipOption {
  value: string;
  label: string;
  /** 次要说明，鼠标悬停或读屏时补充 */
  hint?: string;
  disabled?: boolean;
}

type BaseProps = {
  options: ChipOption[];
  ariaLabel?: string;
  className?: string;
  /** 胶囊内文字最大宽度，超出单行省略 */
  maxLabelWidth?: number;
};

type SingleProps = BaseProps & {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
};

type MultiProps = BaseProps & {
  multiple: true;
  value: string[];
  onChange: (value: string[]) => void;
};

/**
 * 胶囊筛选/多选组。全站统一尺寸、圆角、选中态与触摸目标。
 * 选中：深色底；未选中：浅底 + 描边；键盘焦点由全局 :focus-visible 提供。
 */
export function ChipGroup(props: SingleProps | MultiProps) {
  const { options, ariaLabel, className, maxLabelWidth = 168 } = props;
  const multi = props.multiple === true;

  const isOn = (v: string) => (multi ? props.value.includes(v) : props.value === v);

  const toggle = (v: string) => {
    if (multi) {
      const next = props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v];
      props.onChange(next);
    } else {
      props.onChange(v);
    }
  };

  return (
    <div role="group" aria-label={ariaLabel} className={cn('flex flex-wrap items-center gap-1', className)}>
      {options.map((opt) => {
        const on = isOn(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            role={multi ? 'checkbox' : undefined}
            aria-checked={multi ? on : undefined}
            aria-pressed={multi ? undefined : on}
            disabled={opt.disabled}
            title={opt.hint ?? opt.label}
            onClick={() => toggle(opt.value)}
            className={cn(
              'inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 text-[10.5px] transition max-sm:min-h-[40px]',
              opt.disabled
                ? 'cursor-not-allowed bg-ink-900/[0.04] text-ink-300'
                : on
                  ? 'bg-ink-900 font-medium text-white shadow-sm hover:bg-ink-800'
                  : 'bg-white/55 text-ink-500 hairline hover:bg-white hover:text-ink-800'
            )}
          >
            {on && <span aria-hidden>✓</span>}
            <span className="truncate" style={{ maxWidth: maxLabelWidth }}>
              {opt.label}
            </span>
            {opt.hint && <span className={cn('shrink-0 text-[9px]', on ? 'text-white/55' : 'text-ink-400')}>{opt.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}
