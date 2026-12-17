"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCcw, Sparkles, X } from "lucide-react";
import type { Transaction } from "@/lib/api";
import { reviewYears, yearReview } from "@/lib/year-review";
import styles from "./year-stories.module.css";

const colors = ["#dfff59", "#ffaece", "#ff9763", "#baaaff", "#7ee6ff"];

function Mascot({ index }: { index: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 280 180" className={styles.art}>
      <g stroke="currentColor" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <path fill="white" d="M37 24q0 22 17 22-17 0-17 22 0-22-17-22 17 0 17-22ZM244 93q0 25 18 25-18 0-18 25 0-25-18-25 18 0 18-25Z"/>
        <g transform={`rotate(${index % 2 ? 10 : -10} 140 90)`}>
          <path fill="currentColor" transform="translate(5 8)" d="M67 28H213L228 138H155L140 114 125 138H52Z"/>
          <path fill={colors[(index+2)%5]} d="M67 28H213L228 138H155L140 114 125 138H52Z"/>
          <path fill="white" d="M67 28H213L216 48H64Z"/>
          <path fill="none" strokeWidth="3" strokeDasharray="4 7" d="M76 38H207M55 127H129M151 127H225"/>
          {index % 3 === 1 ? <path d="M86 68H194M92 68a20 20 0 0 0 40 0M148 68a20 20 0 0 0 40 0" fill="currentColor"/> :
            <path d="M112 70v10M168 70v10" strokeWidth="11"/>}
          <path fill="white" d={index % 3 === 2 ? "M132 96a8 10 0 1 0 16 0 8 10 0 1 0-16 0" : "M122 91h36q-18 28-36 0Z"}/>
        </g>
      </g>
    </svg>
  );
}

function Viewer({ rows, close }: { rows: Transaction[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef<number | null>(null);
  const years = useMemo(() => reviewYears(rows), [rows]);
  const [year, setYear] = useState(years[0]);
  const [index, setIndex] = useState(0);
  const slides = useMemo(() => yearReview(rows, year), [rows, year]);
  const slide = slides[index];
  const last = index === slides.length - 1;
  const previous = () => setIndex(Math.max(0, index - 1));
  const next = () => setIndex(last ? 0 : index + 1);

  return (
    <dialog ref={node => {
      dialog.current = node;
      if (node && !node.open) node.showModal();
    }} onClose={close} aria-label="Итоги года" className={styles.viewer}
      style={{ backgroundColor: colors[index % colors.length] }}
      onKeyDown={e => {
        if (e.target instanceof HTMLSelectElement) return;
        if (e.key === "ArrowLeft") previous();
        if (e.key === "ArrowRight") next();
      }}>
      <div className="flex gap-1" aria-hidden="true">
        {slides.map(({ title }, i) => <span key={title} className="h-1 flex-1 rounded-full bg-current" style={{ opacity: i <= index ? 1 : .18 }}/>)}
      </div>
      <header className="flex items-center gap-2 font-bold">
        <span className="mr-auto">семейные трусы</span>
        {years.length > 1 ? <select aria-label="Год" value={year} onChange={e => {
          setYear(Number(e.target.value));
          setIndex(0);
        }}>{years.map(y => <option key={y}>{y}</option>)}</select> : year}
        <button aria-label="Закрыть" onClick={() => dialog.current?.close()}><X/></button>
      </header>
      <article aria-live="polite" className={styles.content}
        onTouchStart={e => { start.current = e.touches[0].clientX; }}
        onTouchEnd={e => {
          if (start.current === null) return;
          const dx = e.changedTouches[0].clientX - start.current;
          start.current = null;
          if (Math.abs(dx) > 45) {
            e.preventDefault();
            if (dx < 0) next(); else previous();
          }
        }}
        onClick={e => e.clientX < e.currentTarget.getBoundingClientRect().left + e.currentTarget.clientWidth * .35 ? previous() : next()}>
        <div key={year + "-" + index} className={styles.page}>
          <Mascot index={index}/>
          <h2>{slide.title}</h2>
          <strong style={{ fontSize: `min(${Math.min(19, 146 / slide.value.length)}cqw, 11dvh)` }}>{slide.value}</strong>
          <p>{slide.joke}</p>
        </div>
      </article>
      <footer className="flex items-center justify-between font-bold">
        <button disabled={!index} aria-label="Назад" onClick={previous}><ArrowLeft/></button>
        {index + 1} / {slides.length}
        <button aria-label={last ? "Сначала" : "Далее"} onClick={next}>{last ? <RotateCcw/> : <ArrowRight/>}</button>
      </footer>
    </dialog>
  );
}

export function YearStories({ rows }: { rows: Transaction[] }) {
  const [snapshot, setSnapshot] = useState<Transaction[] | null>(null);
  if (!rows.some(t => !t.pending && Number.isFinite(Date.parse(t.occurredAt)))) return null;
  return <>
    <button className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-full bg-lime-300 px-2.5 py-1 text-xs font-semibold text-black hover:bg-lime-200" onClick={() => setSnapshot(rows)}>
      <Sparkles size={14}/> Итоги года
    </button>
    {snapshot && <Viewer rows={snapshot} close={() => setSnapshot(null)}/>}
  </>;
}
