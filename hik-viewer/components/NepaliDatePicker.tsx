"use client";

import { BS_MONTH_NAMES, type BsDate, daysInBsMonth, bsYearOptions } from "@/lib/nepaliDate";

interface NepaliDatePickerProps {
  value: BsDate;
  onChange: (value: BsDate) => void;
  granularity?: "day" | "month" | "year";
}

const selectClass =
  "rounded-md border border-black/[.12] bg-white px-2 py-1.5 text-sm text-black focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50";

export function NepaliDatePicker({
  value,
  onChange,
  granularity = "day",
}: NepaliDatePickerProps) {
  const years = bsYearOptions();
  const maxDay = daysInBsMonth(value.year, value.month);
  const days = Array.from({ length: maxDay }, (_, i) => i + 1);

  const setYear = (year: number) => {
    const maxDayForYear = daysInBsMonth(year, value.month);
    onChange({ ...value, year, day: Math.min(value.day, maxDayForYear) });
  };

  const setMonth = (month: number) => {
    const maxDayForMonth = daysInBsMonth(value.year, month);
    onChange({ ...value, month, day: Math.min(value.day, maxDayForMonth) });
  };

  const setDay = (day: number) => onChange({ ...value, day });

  return (
    <div className="flex gap-2">
      <select
        aria-label="BS Year"
        className={selectClass}
        value={value.year}
        onChange={(e) => setYear(Number(e.target.value))}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>

      {granularity !== "year" && (
        <select
          aria-label="BS Month"
          className={selectClass}
          value={value.month}
          onChange={(e) => setMonth(Number(e.target.value))}
        >
          {BS_MONTH_NAMES.map((name, index) => (
            <option key={name} value={index}>
              {name}
            </option>
          ))}
        </select>
      )}

      {granularity === "day" && (
        <select
          aria-label="BS Day"
          className={selectClass}
          value={value.day}
          onChange={(e) => setDay(Number(e.target.value))}
        >
          {days.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
