'use client';

import React, { useState } from 'react';
import { formatAudioTimestamp, parseAudioTimestamp, validAudioTimestamp } from '@/lib/audio-timestamp';

interface Props {
  label: string;
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  tone?: 'amber' | 'cyan';
  onChange: (seconds: number) => void;
}

/** Both editable representations share the EDL seconds value; partial/invalid input never mutates it. */
export function DualAudioTimestampField({ label, value, min = 0, max = Infinity, disabled, tone = 'amber', onChange }: Props) {
  const [editing, setEditing] = useState<{ field: 'seconds' | 'time'; text: string } | null>(null);
  const timeText = formatAudioTimestamp(value);
  const secondsText = String(value);
  const parsed = editing?.field === 'time'
    ? parseAudioTimestamp(editing.text)
    : editing && editing.text.trim() !== '' ? Number(editing.text) : null;
  const invalid = editing !== null && !validAudioTimestamp(parsed, min, max);
  const color = tone === 'cyan' ? 'text-cyan-200' : 'text-amber-300';
  const style = 'w-24 rounded bg-black/50 border border-white/15 px-1.5 py-0.5 disabled:opacity-50 ' + color;
  function edit(field: 'seconds' | 'time', text: string) {
    setEditing({ field, text });
    const next = field === 'time' ? parseAudioTimestamp(text) : text.trim() === '' ? null : Number(text);
    if (validAudioTimestamp(next, min, max) && next !== value) onChange(next);
  }
  return (
    <div className="flex flex-col gap-1">
      <label className="inline-flex items-center gap-1 text-white/75">
        <span>{label} (s):</span>
        <input type="number" min={min} max={Number.isFinite(max) ? max : undefined} step="any"
          disabled={disabled} value={editing?.field === 'seconds' ? editing.text : secondsText}
          onChange={(e) => edit('seconds', e.target.value)} onBlur={() => setEditing(null)}
          aria-label={label + ' in seconds'} aria-invalid={editing?.field === 'seconds' && invalid}
          className={style} />
      </label>
      <label className="inline-flex items-center gap-1 justify-between text-white/55">
        <span className="text-[10px]">MM:SS.ss</span>
        <input type="text" inputMode="text" spellCheck={false} disabled={disabled}
          value={editing?.field === 'time' ? editing.text : timeText}
          onChange={(e) => edit('time', e.target.value)} onBlur={() => setEditing(null)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
          aria-label={label + ' in minutes and seconds'} aria-invalid={editing?.field === 'time' && invalid}
          className={style} />
      </label>
      {invalid && <span role="alert" className="text-[10px] text-red-300 max-w-48">
        Enter a valid time within {formatAudioTimestamp(min)}{Number.isFinite(max) ? ' to ' + formatAudioTimestamp(max) : ' or later'}. Last valid value retained.
      </span>}
    </div>
  );
}
