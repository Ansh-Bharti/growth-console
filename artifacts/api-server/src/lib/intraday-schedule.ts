// Turns a run's per-keyword intraday demand curve (Supabase
// `mi_intraday_interest`) into a Google Ads ad-schedule: the hours of the
// day when there's real search demand, so a campaign only serves then.
//
// The intraday table stores many samples per (keyword, hour_of_day) — one
// per day of the trailing week's hourly Google Trends pull. The date part of
// `hour_key` is not reliable enough to split by weekday, so we aggregate by
// `hour_of_day` only and apply the resulting hour windows to all seven days.

import type { SupabaseClient } from "@supabase/supabase-js";

const DAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;
export type ScheduleDayOfWeek = (typeof DAYS)[number];

export interface IntradayHourScore {
  hour: number; // 0-23
  score: number; // 0-1, union of per-keyword demand normalised to each keyword's own peak
}

export interface AdScheduleBlock {
  day_of_week: ScheduleDayOfWeek;
  start_hour: number; // 0-23
  end_hour: number; // 1-24, exclusive
}

export interface DerivedIntradaySchedule {
  has_data: boolean;
  keywords: string[];
  hourly: IntradayHourScore[]; // always 24 entries, hour 0..23
  active_hours: number[]; // hours kept, sorted
  windows: Array<{ start_hour: number; end_hour: number; score: number }>; // per-day windows, before fan-out
  blocks: AdScheduleBlock[]; // windows × 7 days — ready for CampaignTargetingSpec.adSchedule
}

interface IntradayRow {
  keyword: string;
  hour_of_day: number | null;
  interest: number | null;
  estimated_searches: number | null;
}

export interface DeriveOptions {
  /** An hour is "active" when its (smoothed) union score is at least this fraction of peak. Default 0.45. */
  threshold?: number;
  /** Bridge inactive gaps up to this many hours between two active windows. Default 2. */
  mergeGap?: number;
  /** If fewer than this many hours clear the threshold, fall back to the top hours by score. Default 3. */
  minActiveHours?: number;
  /** Drop windows shorter than this (in hours) when at least one longer window remains. Default 2. */
  minWindowHours?: number;
  /** Which column drives the curve. Default "interest" (Trends 0-100 relative). */
  metric?: "interest" | "estimated_searches";
}

/** 3-point moving average (clamped at the ends) — kills isolated spikes/dips so windows come out clean. */
function smooth(curve: number[]): number[] {
  return curve.map((_, h) => {
    const lo = Math.max(0, h - 1);
    const hi = Math.min(curve.length - 1, h + 1);
    let sum = 0;
    for (let i = lo; i <= hi; i++) sum += curve[i];
    return sum / (hi - lo + 1);
  });
}

/** Reads all `mi_intraday_interest` rows for a run (optionally limited to given keywords). */
export async function fetchIntradayRows(
  supabase: SupabaseClient,
  runId: string,
  keywords?: string[],
): Promise<IntradayRow[]> {
  const rows: IntradayRow[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 50_000; from += pageSize) {
    let query = supabase
      .from("mi_intraday_interest")
      .select("keyword, hour_of_day, interest, estimated_searches")
      .eq("run_id", runId)
      .range(from, from + pageSize - 1);
    if (keywords && keywords.length > 0) query = query.in("keyword", keywords);

    const { data, error } = await query;
    if (error) throw new Error(`mi_intraday_interest query failed: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...(data as IntradayRow[]));
    if (data.length < pageSize) break;
  }
  return rows;
}

const emptyHourly = (): IntradayHourScore[] =>
  Array.from({ length: 24 }, (_, hour) => ({ hour, score: 0 }));

/**
 * Peak demand hour (0-23, IST) per keyword — the hour-of-day with the highest
 * mean `interest` across the run's intraday samples. Returns null for a
 * keyword with no rows.
 */
export function peakHourByKeyword(
  rows: Array<{ keyword: string; hour_of_day: number | null; interest: number | null }>,
): Record<string, number | null> {
  const sum: Record<string, number[]> = {};
  const count: Record<string, number[]> = {};
  for (const r of rows) {
    const h = r.hour_of_day;
    if (h == null || h < 0 || h > 23) continue;
    (sum[r.keyword] ??= new Array(24).fill(0))[h] += r.interest ?? 0;
    (count[r.keyword] ??= new Array(24).fill(0))[h] += 1;
  }
  const out: Record<string, number | null> = {};
  for (const kw of Object.keys(sum)) {
    const mean = sum[kw].map((s, h) => (count[kw][h] ? s / count[kw][h] : 0));
    const peak = Math.max(...mean);
    out[kw] = peak > 0 ? mean.indexOf(peak) : null;
  }
  return out;
}

export function deriveIntradaySchedule(
  rows: IntradayRow[],
  opts: DeriveOptions = {},
): DerivedIntradaySchedule {
  const threshold = opts.threshold ?? 0.45;
  const mergeGap = opts.mergeGap ?? 2;
  const minActiveHours = opts.minActiveHours ?? 3;
  const minWindowHours = opts.minWindowHours ?? 2;
  const metric = opts.metric ?? "interest";

  const keywords = [...new Set(rows.map((r) => r.keyword))].sort();

  if (rows.length === 0) {
    return {
      has_data: false,
      keywords,
      hourly: emptyHourly(),
      active_hours: [],
      windows: [],
      blocks: [],
    };
  }

  // Mean value per (keyword, hour-of-day).
  const sum: Record<string, number[]> = {};
  const count: Record<string, number[]> = {};
  for (const r of rows) {
    const h = r.hour_of_day;
    if (h == null || h < 0 || h > 23) continue;
    const value = metric === "interest" ? r.interest ?? 0 : r.estimated_searches ?? 0;
    (sum[r.keyword] ??= new Array(24).fill(0))[h] += value;
    (count[r.keyword] ??= new Array(24).fill(0))[h] += 1;
  }

  // Normalise each keyword's curve to its own peak so a low-volume keyword
  // still contributes its shape, then union = the max across keywords.
  const rawUnion = new Array(24).fill(0);
  for (const kw of Object.keys(sum)) {
    const mean = sum[kw].map((s, h) => (count[kw][h] ? s / count[kw][h] : 0));
    const peak = Math.max(...mean, 0);
    if (peak <= 0) continue;
    for (let h = 0; h < 24; h++) rawUnion[h] = Math.max(rawUnion[h], mean[h] / peak);
  }

  // Smooth, then re-normalise so the threshold is still relative to the peak.
  const smoothed = smooth(rawUnion);
  const smoothPeak = Math.max(...smoothed, 0);
  const union = smoothPeak > 0 ? smoothed.map((v) => v / smoothPeak) : smoothed;

  const hourly: IntradayHourScore[] = union.map((score, hour) => ({
    hour,
    score: Number(score.toFixed(3)),
  }));

  let active = union
    .map((s, h) => ({ h, on: s >= threshold }))
    .filter((x) => x.on)
    .map((x) => x.h);

  if (active.length < minActiveHours) {
    active = [...union.keys()]
      .sort((a, b) => union[b] - union[a])
      .slice(0, Math.max(minActiveHours, 8))
      .sort((a, b) => a - b);
  }

  // Everything is busy → no restriction is the honest answer.
  if (active.length >= 24) {
    return {
      has_data: true,
      keywords,
      hourly,
      active_hours: [...Array(24).keys()],
      windows: [],
      blocks: [],
    };
  }

  const on = new Array(24).fill(false);
  for (const h of active) on[h] = true;

  // Bridge short inactive gaps between two active stretches.
  for (let h = 1; h < 23; h++) {
    if (on[h]) continue;
    let j = h;
    while (j < 24 && !on[j]) j++;
    if (on[h - 1] && j < 24 && on[j] && j - h <= mergeGap) {
      for (let k = h; k < j; k++) on[k] = true;
    }
    h = j - 1;
  }

  // Extract contiguous windows.
  let windows: Array<{ start_hour: number; end_hour: number; score: number }> = [];
  let start = -1;
  for (let h = 0; h < 24; h++) {
    if (on[h] && start === -1) start = h;
    if (!on[h] && start !== -1) {
      windows.push(windowScore(start, h, union));
      start = -1;
    }
  }
  if (start !== -1) windows.push(windowScore(start, 24, union));

  // Drop short slivers (e.g. a lone active hour) once a real window exists.
  const hasRealWindow = windows.some((w) => w.end_hour - w.start_hour >= minWindowHours);
  if (hasRealWindow) {
    windows = windows.filter((w) => w.end_hour - w.start_hour >= minWindowHours);
  }

  // Google Ads allows at most 6 ad-schedule entries per day.
  if (windows.length > 6) {
    windows = [...windows].sort((a, b) => b.score - a.score).slice(0, 6).sort((a, b) => a.start_hour - b.start_hour);
  }

  const blocks: AdScheduleBlock[] = windows.flatMap((w) =>
    DAYS.map((day) => ({ day_of_week: day, start_hour: w.start_hour, end_hour: w.end_hour })),
  );

  const activeHours: number[] = [];
  for (const w of windows) for (let h = w.start_hour; h < w.end_hour; h++) activeHours.push(h);

  return {
    has_data: true,
    keywords,
    hourly,
    active_hours: activeHours,
    windows,
    blocks,
  };
}

function windowScore(startHour: number, endHour: number, union: number[]) {
  const slice = union.slice(startHour, endHour);
  const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
  return { start_hour: startHour, end_hour: endHour, score: Number(avg.toFixed(3)) };
}
