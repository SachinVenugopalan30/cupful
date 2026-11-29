// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure helpers for the Trends screen.

import type { MealMix, TrendDay } from '../api';
import { addDays, dayLabel } from '../date';
import { formatWeight, kgToWeight, round, type WeightUnit } from '../format';

export const RANGES = [7, 30, 90, 365] as const;
export type Range = (typeof RANGES)[number];

const KEY = 'cupful-trends-range';

export function loadRange(storage: Storage = localStorage): Range {
	try {
		const v = Number(storage.getItem(KEY));
		return RANGES.find((r) => r === v) ?? 30;
	} catch {
		return 30;
	}
}

export function saveRange(range: Range, storage: Storage = localStorage): void {
	try {
		storage.setItem(KEY, String(range));
	} catch {
		// Private mode: the choice lasts for this page only.
	}
}

/** The last `n` days ending at `today`, inclusive. */
export function rangeDates(n: number, today: string): { from: string; to: string } {
	return { from: addDays(today, -(n - 1)), to: today };
}

/** Mean of the values present in the trailing `window` entries; null where the window has none. */
export function rollingAverage(values: (number | null)[], window = 7): (number | null)[] {
	return values.map((_, i) => {
		const seen = values.slice(Math.max(0, i - window + 1), i + 1).filter((v) => v !== null);
		return seen.length ? seen.reduce((a, b) => a + b, 0) / seen.length : null;
	});
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Whole numbers with grouped thousands: 1,762. */
export const formatNumber = (n: number) => String(round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** An axis label in the render's style: "Oct 2". */
export function shortDate(iso: string): string {
	const [, month, day] = iso.split('-').map(Number);
	return `${MONTHS[month - 1]} ${day}`;
}

/**
 * Averages for the summary. Intake and budget are both taken over the days that have meals, so
 * they compare like with like; a day with nothing logged is unknown, not zero.
 */
export function averages(days: TrendDay[]) {
	const logged = days.filter((d) => d.eaten_kcal !== null);
	return {
		days: logged.length,
		intake: mean(logged.map((d) => d.eaten_kcal!)),
		budget: mean(logged.filter((d) => d.budget_kcal !== null).map((d) => d.budget_kcal!)),
		steps: mean(days.filter((d) => d.steps !== null).map((d) => d.steps!))
	};
}

// ---- words for the line under a chart title (tap) ----

const kcal = (n: number) => `${round(n)} kcal`;

/** A chart bar: one day, or a week of daily averages from `date` to `end`. */
export type Bar = TrendDay & { end: string };

/** Ranges longer than a month draw a bar a week, so 90 and 365 days stay readable on a phone. */
const WEEKLY_AFTER = 31;

/**
 * The bars for the intake and steps charts. Up to 31 days, one per day. Longer, weeks counted
 * back from the last day (any short week comes first), each the mean over the days that have a
 * value. Budget is averaged over the days with meals, like `averages`, so a bar compares like with
 * like; a week with no meals takes its days' budget so the line runs on. Gym minutes are summed.
 */
export function chartBars(days: TrendDay[]): Bar[] {
	if (days.length <= WEEKLY_AFTER) return days.map((d) => ({ ...d, end: d.date }));
	const bars: Bar[] = [];
	for (let end = days.length; end > 0; end -= 7) {
		const week = days.slice(Math.max(0, end - 7), end);
		const logged = week.filter((d) => d.eaten_kcal !== null);
		const gym = week.filter((d) => d.gym_minutes !== null).map((d) => d.gym_minutes!);
		bars.unshift({
			date: week[0].date,
			end: week.at(-1)!.date,
			eaten_kcal: mean(logged.map((d) => d.eaten_kcal!)),
			budget_kcal: mean((logged.length ? logged : week).filter((d) => d.budget_kcal !== null).map((d) => d.budget_kcal!)),
			weight_kg: null,
			steps: mean(week.filter((d) => d.steps !== null).map((d) => d.steps!)),
			gym_minutes: gym.length ? gym.reduce((a, b) => a + b, 0) : null,
			burned_kcal: mean(week.filter((d) => d.burned_kcal != null).map((d) => d.burned_kcal!))
		});
	}
	return bars;
}

/**
 * The budget line as SVG polyline runs, one bar wide each in a 0-100 tall plot: an unknown budget
 * breaks the line rather than dropping it to zero, and a lone point is drawn as a tick across its
 * bar (a one-point polyline draws nothing).
 */
export function budgetRuns(bars: { budget_kcal: number | null }[], max: number): string[] {
	const out: string[] = [];
	let run: [number, number][] = [];
	const flush = () => {
		if (run.length === 1) run = [[run[0][0] - 0.38, run[0][1]], [run[0][0] + 0.38, run[0][1]]];
		if (run.length) out.push(run.map(([x, y]) => `${round(x, 2)},${round(y, 2)}`).join(' '));
		run = [];
	};
	bars.forEach((b, i) => {
		if (b.budget_kcal === null) flush();
		else run.push([i + 0.5, 100 - (b.budget_kcal / max) * 100]);
	});
	flush();
	return out;
}

/** "Thu 26 Nov" for a day; "Jan 5 to Jan 11" for a week, whose values are daily averages. */
function barLabel(d: TrendDay & { end?: string }, today: string): { day: string; each: string } {
	return d.end && d.end !== d.date
		? { day: `${shortDate(d.date)} to ${shortDate(d.end)}`, each: ' a day' }
		: { day: dayLabel(d.date, today), each: '' };
}

/** What a tapped bar says about intake: eaten, budget and the difference, in words. */
export function intakeReadout(d: TrendDay & { end?: string }, today: string): string {
	const { day, each } = barLabel(d, today);
	if (d.eaten_kcal === null) return `${day}: no meals logged.`;
	if (d.budget_kcal === null) return `${day}: ${kcal(d.eaten_kcal)}${each} eaten.`;
	const diff = round(d.budget_kcal - d.eaten_kcal);
	const rest = diff >= 0 ? `${diff} left` : `${-diff} over`;
	return `${day}: ${kcal(d.eaten_kcal)}${each} eaten of ${kcal(d.budget_kcal)}, ${rest}.`;
}

export function weightReadout(d: TrendDay, avg: number | null, today: string, unit: WeightUnit): string {
	const day = dayLabel(d.date, today);
	const parts = [];
	if (d.weight_kg !== null) parts.push(`${formatWeight(d.weight_kg, unit)} weighed in`);
	if (avg !== null) parts.push(`${formatWeight(avg, unit)} 7-day average`);
	return parts.length ? `${day}: ${parts.join(', ')}.` : `${day}: no weigh-in.`;
}

export function stepsReadout(d: TrendDay & { end?: string }, today: string): string {
	const { day, each } = barLabel(d, today);
	const gym = d.gym_minutes ? `, gym ${d.gym_minutes} min` : '';
	return d.steps === null ? `${day}: no steps recorded${gym}.` : `${day}: ${round(d.steps)} steps${each}${gym}.`;
}

/** What a tapped bar says about burn, with what was eaten beside it. */
export function burnedReadout(d: TrendDay & { end?: string }, today: string): string {
	const { day, each } = barLabel(d, today);
	if (d.burned_kcal == null) return `${day}: not synced.`;
	const eaten = d.eaten_kcal === null ? '' : `, ${round(d.eaten_kcal)} eaten`;
	return `${day}: ${kcal(d.burned_kcal)}${each} burned${eaten}.`;
}

/** About `n` evenly spaced dates for an x axis, always including the first and last. */
export function tickDates(dates: string[], n: number): string[] {
	if (dates.length <= n) return dates;
	if (n <= 1) return [dates.at(-1)!];
	const out = [dates[0]];
	for (let i = 1; i < n - 1; i++) {
		out.push(dates[Math.round((i * (dates.length - 1)) / (n - 1))]);
	}
	out.push(dates.at(-1)!);
	return [...new Set(out)];
}

// ---- consistency ----

/**
 * `none` is a day with no meals. `unknown` has meals but no budget (before the first profile):
 * it is logged, but there is nothing to compare it with.
 */
export type ConsistencyKind = 'in' | 'over' | 'none' | 'unknown';

function consistencyKind(d: TrendDay): ConsistencyKind {
	if (d.eaten_kcal === null) return 'none';
	if (d.budget_kcal === null) return 'unknown';
	return d.eaten_kcal > d.budget_kcal ? 'over' : 'in';
}

export function consistency(days: TrendDay[]) {
	const cells = days.map((d) => ({ date: d.date, kind: consistencyKind(d) }));
	const count = (kind: ConsistencyKind) => cells.filter((c) => c.kind === kind).length;
	return {
		cells,
		in: count('in'),
		over: count('over'),
		none: count('none'),
		unknown: count('unknown'),
		logged: days.filter((d) => d.eaten_kcal !== null).length
	};
}

/**
 * The phone's weekly consistency cells past 31 days: each week's average intake against its
 * average budget (the same weeks as `chartBars`). Empty for shorter ranges.
 */
export function weekCells(days: TrendDay[]): { date: string; end: string; kind: ConsistencyKind }[] {
	if (days.length <= WEEKLY_AFTER) return [];
	return chartBars(days).map((b) => ({ date: b.date, end: b.end, kind: consistencyKind(b) }));
}

/** Columns for the consistency calendar: a week wide for 7 days, then 10, 15 and 30 across. */
export const consistencyColumns = (n: number) => (n <= 7 ? Math.max(n, 1) : n <= 30 ? 10 : n <= 90 ? 15 : 30);

/** Axis labels for a chart: start, middle and end, with the last day called "Today". */
export function axisLabels(dates: string[], today: string): string[] {
	return tickDates(dates, 3).map((d) => (d === today ? 'Today' : shortDate(d)));
}

/** The line under the average: how far it sits from the average budget. Empty when unknown. */
export function averageNote(a: { intake: number | null; budget: number | null }): string {
	if (a.intake === null || a.budget === null) return '';
	const left = Math.round(a.budget - a.intake);
	const budget = formatNumber(a.budget);
	return left >= 0
		? `${formatNumber(left)} kcal under your ${budget} kcal budget on average`
		: `${formatNumber(-left)} kcal over your ${budget} kcal budget on average`;
}

// ---- weight ----

/** Change between the first and latest weigh-in, plus the change over the trailing 30 days. */
export function weightStats(days: TrendDay[]) {
	const weighed = days.filter((d) => d.weight_kg !== null);
	const first = weighed[0]?.weight_kg ?? null;
	const latest = weighed.at(-1)?.weight_kg ?? null;
	const lastDate = days.at(-1)?.date;
	const cutoff = lastDate ? addDays(lastDate, -29) : '';
	const month = weighed.filter((d) => d.date >= cutoff);
	const monthFirst = month[0]?.weight_kg ?? null;
	const monthLatest = month.at(-1)?.weight_kg ?? null;
	return {
		count: weighed.length,
		first,
		latest,
		change: weighed.length > 1 ? latest! - first! : null,
		monthChange: month.length > 1 ? monthLatest! - monthFirst! : null
	};
}

/** A signed change in the display unit, with the render's minus sign: "−1.4 kg". */
export function signedWeightDelta(kg: number, unit: WeightUnit): string {
	const v = round(kgToWeight(kg, unit), 1);
	if (v === 0) return `0 ${unit}`;
	return `${v < 0 ? '−' : '+'}${formatWeight(Math.abs(kg), unit)}`;
}

/** What is left to the goal, in the display unit. Null without a goal. */
export function goalRemaining(
	latestKg: number | null,
	goalKg: number | null,
	unit: WeightUnit
): string | null {
	if (latestKg === null || goalKg === null) return null;
	const left = latestKg - goalKg;
	return left > 0 ? `${formatWeight(left, unit)} to goal` : 'Goal reached';
}

// ---- steps ----

/** Average, best day and the gap to the profile's typical day. */
export function stepsStats(days: TrendDay[], typical: number | null) {
	const steps = days.filter((d) => d.steps !== null).map((d) => d.steps!);
	const avg = mean(steps);
	return {
		count: steps.length,
		avg,
		best: steps.length ? Math.max(...steps) : null,
		diff: avg !== null && typical !== null ? avg - typical : null
	};
}

// ---- burned ----

/**
 * Average burn over the days Google reported, and how far it sat above what was eaten, over the
 * days that have both (a day with no meals is unknown, not a day of eating nothing).
 */
export function burnedStats(days: TrendDay[]) {
	const burned = days.filter((d) => d.burned_kcal != null);
	const both = burned.filter((d) => d.eaten_kcal !== null);
	return {
		count: burned.length,
		avg: mean(burned.map((d) => d.burned_kcal!)),
		diff: mean(both.map((d) => d.burned_kcal! - d.eaten_kcal!))
	};
}

/** The line under the burn average: how it compares with intake. */
export function burnedNote(diff: number | null): string {
	if (diff === null) return '';
	const n = Math.round(diff);
	if (n === 0) return 'on average about what you ate';
	return `on average ${formatNumber(Math.abs(n))} kcal ${n > 0 ? 'more' : 'less'} than you ate`;
}

// ---- meal mix ----

export type MealShare = { key: keyof MealMix; label: string; kcal: number; pct: number };

const MEAL_ROWS: { key: keyof MealMix; label: string }[] = [
	{ key: 'breakfast', label: 'Breakfast' },
	{ key: 'lunch', label: 'Lunch' },
	{ key: 'dinner', label: 'Dinner' },
	{ key: 'snack', label: 'Snack' }
];

/** Whole percentages that still add up to 100, by largest remainder. */
function largestRemainder(values: number[], total: number): number[] {
	const floors = values.map((v) => Math.floor(v));
	let left = total - floors.reduce((a, b) => a + b, 0);
	const order = values
		.map((v, i) => ({ i, frac: v - Math.floor(v) }))
		.sort((a, b) => b.frac - a.frac);
	for (const { i } of order) {
		if (left <= 0) break;
		floors[i] += 1;
		left -= 1;
	}
	return floors;
}

/** Meal shares of the average eaten kcal. Null when there is no mix to show. */
export function mealShares(mix: MealMix | null): MealShare[] | null {
	if (!mix) return null;
	const kcal = MEAL_ROWS.map((r) => mix[r.key]);
	const total = kcal.reduce((a, b) => a + b, 0);
	if (total <= 0) return null;
	const pcts = largestRemainder(
		kcal.map((k) => (k / total) * 100),
		100
	);
	return MEAL_ROWS.map((row, i) => ({ ...row, kcal: kcal[i], pct: pcts[i] }));
}
