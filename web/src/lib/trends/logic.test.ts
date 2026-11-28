// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { TrendDay } from '../api';
import {
	axisLabels,
	averageNote,
	averages,
	consistency,
	consistencyColumns,
	formatNumber,
	goalRemaining,
	intakeReadout,
	loadRange,
	mealShares,
	rangeDates,
	rollingAverage,
	saveRange,
	shortDate,
	signedWeightDelta,
	stepsStats,
	stepsReadout,
	tickDates,
	weightStats,
	weightReadout,
	budgetRuns,
	burnedNote,
	burnedReadout,
	burnedStats,
	chartBars,
	weekCells
} from './logic';

const d = (date: string, o: Partial<TrendDay> = {}): TrendDay => ({
	date,
	eaten_kcal: null,
	budget_kcal: null,
	weight_kg: null,
	steps: null,
	gym_minutes: null,
	burned_kcal: null,
	...o
});

describe('rangeDates', () => {
	it('ends today and spans exactly n days', () => {
		expect(rangeDates(7, '2026-10-29')).toEqual({ from: '2026-10-23', to: '2026-10-29' });
		expect(rangeDates(30, '2026-03-01').from).toBe('2026-01-31');
		expect(rangeDates(365, '2026-10-29').from).toBe('2025-10-30');
	});
});

describe('rollingAverage', () => {
	it('averages the values present in the trailing window, skipping gaps', () => {
		expect(rollingAverage([80, null, 82, null, null], 3)).toEqual([80, 80, 81, 82, 82]);
	});
	it('is null until a value has been seen, and when the window is empty', () => {
		expect(rollingAverage([null, 70, null, null, null], 2)).toEqual([null, 70, 70, null, null]);
	});
	it('drops values that leave the window', () => {
		expect(rollingAverage([60, 70, 80], 2)).toEqual([60, 65, 75]);
	});
});

describe('averages', () => {
	it('uses only days with meals, for intake and for the budget it is compared with', () => {
		const days = [
			d('a', { eaten_kcal: 2000, budget_kcal: 2200 }),
			d('b', { budget_kcal: 9999 }), // nothing logged: not a zero-calorie day
			d('c', { eaten_kcal: 1600, budget_kcal: 2000 }),
			d('d', { eaten_kcal: 1800 }) // before the first profile: no budget
		];
		expect(averages(days)).toMatchObject({ days: 3, intake: 1800, budget: 2100 });
	});
	it('is null when nothing is logged', () => {
		expect(averages([d('a')])).toEqual({ days: 0, intake: null, budget: null, steps: null });
	});
	it('averages steps over days that have them', () => {
		expect(averages([d('a', { steps: 4000 }), d('b'), d('c', { steps: 8000 })]).steps).toBe(6000);
	});
});

describe('tickDates', () => {
	it('keeps about n evenly spaced dates, always the last', () => {
		const dates = Array.from({ length: 30 }, (_, i) => `x${i}`);
		const t = tickDates(dates, 5);
		expect(t.length).toBeLessThanOrEqual(5);
		expect(t.at(-1)).toBe('x29');
		expect(t[0]).toBe('x0');
	});
	it('keeps all when few', () => {
		expect(tickDates(['a', 'b'], 5)).toEqual(['a', 'b']);
	});
});

describe('readouts', () => {
	const today = '2026-10-29';
	it('intake says left or over in words', () => {
		expect(intakeReadout(d('2026-10-29', { eaten_kcal: 1820, budget_kcal: 2100 }), today)).toBe(
			'Today: 1820 kcal eaten of 2100 kcal, 280 left.'
		);
		expect(intakeReadout(d('2026-10-28', { eaten_kcal: 2300, budget_kcal: 2100 }), today)).toBe(
			'Yesterday: 2300 kcal eaten of 2100 kcal, 200 over.'
		);
	});
	it('intake handles no meals and no budget', () => {
		expect(intakeReadout(d('2026-10-29'), today)).toBe('Today: no meals logged.');
		expect(intakeReadout(d('2026-10-29', { eaten_kcal: 900 }), today)).toBe('Today: 900 kcal eaten.');
	});
	it('weight uses the display unit and says what is missing', () => {
		expect(weightReadout(d('2026-10-29', { weight_kg: 80 }), 80.5, today, 'kg')).toBe(
			'Today: 80 kg weighed in, 80.5 kg 7-day average.'
		);
		expect(weightReadout(d('2026-10-29'), null, today, 'kg')).toBe('Today: no weigh-in.');
	});
	it('steps mention gym minutes only when there are some', () => {
		expect(stepsReadout(d('2026-10-29', { steps: 9000, gym_minutes: 45 }), today)).toBe(
			'Today: 9000 steps, gym 45 min.'
		);
		expect(stepsReadout(d('2026-10-29'), today)).toBe('Today: no steps recorded.');
	});
});

describe('remembered range', () => {
	const store = (init?: string) => {
		const m = new Map<string, string>(init ? [['cupful-trends-range', init]] : []);
		return {
			getItem: (k: string) => m.get(k) ?? null,
			setItem: (k: string, v: string) => void m.set(k, v)
		} as Storage;
	};
	it('defaults to 30 and ignores junk', () => {
		expect(loadRange(store())).toBe(30);
		expect(loadRange(store('12'))).toBe(30);
	});
	it('round-trips', () => {
		const s = store();
		saveRange(90, s);
		expect(loadRange(s)).toBe(90);
	});
	it('survives storage that throws', () => {
		const bad = {
			getItem: () => {
				throw new Error('x');
			},
			setItem: () => {
				throw new Error('x');
			}
		} as unknown as Storage;
		expect(loadRange(bad)).toBe(30);
		expect(() => saveRange(7, bad)).not.toThrow();
	});
});

describe('numbers and dates', () => {
	it('groups thousands', () => {
		expect(formatNumber(1762)).toBe('1,762');
		expect(formatNumber(999)).toBe('999');
		expect(formatNumber(1234567)).toBe('1,234,567');
	});
	it('labels axes as short dates', () => {
		expect(shortDate('2026-10-02')).toBe('Oct 2');
		expect(shortDate('2026-01-31')).toBe('Jan 31');
	});
});

describe('consistency', () => {
	it('counts within, over, no log and logged-but-unscored days', () => {
		const days = [
			d('a', { eaten_kcal: 2000, budget_kcal: 2200 }),
			d('b', { eaten_kcal: 2300, budget_kcal: 2200 }),
			d('c'),
			d('d', { eaten_kcal: 1800 }) // before any profile: no budget
		];
		const c = consistency(days);
		expect(c.cells.map((x) => x.kind)).toEqual(['in', 'over', 'none', 'unknown']);
		expect(c).toMatchObject({ in: 1, over: 1, none: 1, unknown: 1, logged: 3 });
	});
	it('treats an exact budget as within', () => {
		expect(consistency([d('a', { eaten_kcal: 2200, budget_kcal: 2200 })]).in).toBe(1);
	});
	it('caps the grid at 30 columns', () => {
		expect(consistencyColumns(7)).toBe(7);
		expect(consistencyColumns(30)).toBe(10);
		expect(consistencyColumns(90)).toBe(15);
		expect(consistencyColumns(365)).toBe(30);
		expect(consistencyColumns(0)).toBe(1);
	});
});

describe('weight', () => {
	const days = [
		d('2026-09-20', { weight_kg: 81 }),
		d('2026-09-25', { weight_kg: 80.5 }),
		d('2026-10-01', { weight_kg: 80.2 }),
		d('2026-10-15', { weight_kg: 79.8 }),
		d('2026-10-29', { weight_kg: 78.8 })
	];
	it('reports the range change and the trailing month change', () => {
		const w = weightStats(days);
		expect(w.count).toBe(5);
		expect(w.change).toBeCloseTo(-2.2);
		expect(w.monthChange).toBeCloseTo(-1.4); // Oct 1 to Oct 29
		expect(w.latest).toBe(78.8);
	});
	it('has no change with one weigh-in', () => {
		expect(weightStats([d('2026-10-01', { weight_kg: 80 })]).change).toBe(null);
	});
	it('signs a change with the render minus sign and the display unit', () => {
		expect(signedWeightDelta(-1.4, 'kg')).toBe('−1.4 kg');
		expect(signedWeightDelta(0.5, 'kg')).toBe('+0.5 kg');
		expect(signedWeightDelta(0, 'kg')).toBe('0 kg');
		expect(signedWeightDelta(-0.45359237, 'lb')).toBe('−1 lb');
	});
	it('says what is left to the goal', () => {
		expect(goalRemaining(79.4, 75, 'kg')).toBe('4.4 kg to goal');
		expect(goalRemaining(74, 75, 'kg')).toBe('Goal reached');
		expect(goalRemaining(79.4, null, 'kg')).toBe(null);
	});
});

describe('steps', () => {
	it('averages the recorded days and finds the best', () => {
		const s = stepsStats(
			[d('a', { steps: 6000 }), d('b'), d('c', { steps: 10000 })],
			8000
		);
		expect(s.count).toBe(2);
		expect(s.avg).toBe(8000);
		expect(s.best).toBe(10000);
		expect(s.diff).toBe(0);
	});
	it('has no average without steps', () => {
		expect(stepsStats([d('a')], 8000)).toMatchObject({ count: 0, avg: null, best: null });
	});
});

describe('mealShares', () => {
	it('turns average kcal into whole percentages that add to 100', () => {
		const shares = mealShares({ breakfast: 388, lunch: 670, dinner: 528, snack: 176 })!;
		expect(shares.map((s) => s.pct)).toEqual([22, 38, 30, 10]);
		expect(shares.reduce((a, s) => a + s.pct, 0)).toBe(100);
		expect(shares.map((s) => s.label)).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Snack']);
	});
	it('is null for no mix', () => {
		expect(mealShares(null)).toBe(null);
		expect(mealShares({ breakfast: 0, lunch: 0, dinner: 0, snack: 0 })).toBe(null);
	});
});

describe('axisLabels', () => {
	const dates = ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'];
	it('gives start, middle and end, and calls today Today', () => {
		expect(axisLabels(dates, '2026-10-18')).toEqual(['Oct 14', 'Oct 16', 'Today']);
		expect(axisLabels(dates, '2026-11-01')).toEqual(['Oct 14', 'Oct 16', 'Oct 18']);
		expect(axisLabels([], '2026-11-01')).toEqual([]);
	});
});

describe('averageNote', () => {
	it('says under, over, or nothing', () => {
		expect(averageNote({ intake: 1860, budget: 2002 })).toBe('142 kcal under your 2,002 kcal budget on average');
		expect(averageNote({ intake: 2100.4, budget: 2002 })).toBe('98 kcal over your 2,002 kcal budget on average');
		expect(averageNote({ intake: 1900, budget: null })).toBe('');
		expect(averageNote({ intake: null, budget: 2000 })).toBe('');
	});
});

describe('chartBars', () => {
	const run = (n: number) =>
		Array.from({ length: n }, (_, i) => d(`2026-01-${String(i + 1).padStart(2, '0')}`, { eaten_kcal: 100 * (i + 1), steps: i % 2 ? null : 1000 }));

	it('keeps one bar per day up to 31 days', () => {
		const bars = chartBars(run(30));
		expect(bars).toHaveLength(30);
		expect(bars[0]).toMatchObject({ date: '2026-01-01', end: '2026-01-01', eaten_kcal: 100 });
	});

	it('averages weeks counted back from the last day, leaving any short week first', () => {
		const days = [...run(31), d('2026-02-01'), d('2026-02-02', { eaten_kcal: 500, budget_kcal: 400, gym_minutes: 30 })];
		const bars = chartBars(days);
		expect(bars).toHaveLength(5);
		expect(bars[0]).toMatchObject({ date: '2026-01-01', end: '2026-01-05' });
		// Jan 27 to Feb 2: meals on Jan 27-31 and Feb 2, steps on Jan 27, 29, 31.
		expect(bars[4]).toMatchObject({ date: '2026-01-27', end: '2026-02-02', steps: 1000, gym_minutes: 30, budget_kcal: 400 });
		expect(bars[4].eaten_kcal).toBeCloseTo((2700 + 2800 + 2900 + 3000 + 3100 + 500) / 6);
	});

	it('leaves a week with nothing logged empty, not zero', () => {
		const days = [...run(28), ...Array.from({ length: 7 }, (_, i) => d(`2026-02-0${i + 1}`))];
		expect(chartBars(days).at(-1)).toMatchObject({ eaten_kcal: null, steps: null, budget_kcal: null, gym_minutes: null });
	});

	it('reads a week out as a range with daily averages', () => {
		const week = { ...d('2026-01-05', { eaten_kcal: 1800, budget_kcal: 2000, steps: 9000 }), end: '2026-01-11' };
		expect(intakeReadout(week, '2026-03-01')).toBe('Jan 5 to Jan 11: 1800 kcal a day eaten of 2000 kcal, 200 left.');
		expect(stepsReadout(week, '2026-03-01')).toBe('Jan 5 to Jan 11: 9000 steps a day.');
	});
});

describe('weekCells', () => {
	const day = (i: number, o: Partial<TrendDay> = {}) => d(`2026-01-${String(i).padStart(2, '0')}`, o);

	it('is empty up to 31 days, where the daily grid is used everywhere', () => {
		expect(weekCells(Array.from({ length: 31 }, (_, i) => day(i + 1)))).toEqual([]);
	});

	it('marks each week by its average intake against its average budget', () => {
		const days = Array.from({ length: 32 }, (_, i) => day((i % 31) + 1));
		days[31] = d('2026-02-01', { eaten_kcal: 2500, budget_kcal: 2000 }); // last week: over
		days[30] = day(31, { eaten_kcal: 1000, budget_kcal: 2000 }); // averages to 1750 of 2000: within
		days[24] = day(25, { eaten_kcal: 1800 }); // logged, no budget
		expect(weekCells(days).map((c) => c.kind)).toEqual(['none', 'none', 'none', 'unknown', 'in']);
		days[30] = day(31);
		expect(weekCells(days).at(-1)).toEqual({ date: '2026-01-26', end: '2026-02-01', kind: 'over' });
	});
});

describe('weekly budget and the budget line', () => {
	it('a week with no meals still carries its days\' budget, so the line does not break', () => {
		const days = Array.from({ length: 35 }, (_, i) =>
			d(`2026-01-${String(i + 1).padStart(2, '0')}`, { budget_kcal: 2000 + i, eaten_kcal: i < 28 ? 1800 : null })
		);
		const last = chartBars(days).at(-1)!;
		expect(last.eaten_kcal).toBeNull();
		expect(last.budget_kcal).toBe(2031); // mean of 2028..2034
		// A week with meals keeps the meal-day average the readout and colours compare against.
		days[0] = { ...days[0], eaten_kcal: null };
		expect(chartBars(days)[0].budget_kcal).toBe(2003.5); // Jan 1-7, meals on Jan 2-7: 2001..2006
	});

	it('splits the line at unknown budgets and draws a lone point as a tick across its bar', () => {
		const b = (budget: number | null) => ({ budget_kcal: budget });
		expect(budgetRuns([b(50), b(100), b(null), b(50)], 100)).toEqual(['0.5,50 1.5,0', '3.12,50 3.88,50']);
		expect(budgetRuns([b(null)], 100)).toEqual([]);
	});
});

describe('burned', () => {
	it('weekly bars average the days Google reported', () => {
		const days = Array.from({ length: 35 }, (_, i) =>
			d(`2026-01-${String(i + 1).padStart(2, '0')}`, { burned_kcal: i >= 28 ? 2000 + (i % 2) * 400 : null })
		);
		const bars = chartBars(days);
		expect(bars.at(-1)!.burned_kcal).toBeCloseTo((2000 * 4 + 2400 * 3) / 7);
		expect(bars[0].burned_kcal).toBeNull();
		expect(chartBars(days.slice(0, 3))[0].burned_kcal).toBeNull();
	});

	it('averages burn and compares it with intake only on days with both', () => {
		const days = [
			d('2026-01-01', { burned_kcal: 2400, eaten_kcal: 1800 }),
			d('2026-01-02', { burned_kcal: 2200 }),
			d('2026-01-03', { eaten_kcal: 3000 }),
			d('2026-01-04', { burned_kcal: 2000, eaten_kcal: 2200 })
		];
		expect(burnedStats(days)).toEqual({ count: 3, avg: 2200, diff: 200 });
		expect(burnedStats([d('2026-01-01')])).toEqual({ count: 0, avg: null, diff: null });
	});

	it('says how burn compares with what was eaten', () => {
		expect(burnedNote(590.4)).toBe('on average 590 kcal more than you ate');
		expect(burnedNote(-1200)).toBe('on average 1,200 kcal less than you ate');
		expect(burnedNote(0.3)).toBe('on average about what you ate');
		expect(burnedNote(null)).toBe('');
	});

	it('reads a bar out with what was eaten', () => {
		const week = { ...d('2026-01-05', { burned_kcal: 2310, eaten_kcal: 1720 }), end: '2026-01-11' };
		expect(burnedReadout(week, '2026-03-01')).toBe('Jan 5 to Jan 11: 2310 kcal a day burned, 1720 eaten.');
		expect(burnedReadout({ ...week, eaten_kcal: null }, '2026-03-01')).toBe('Jan 5 to Jan 11: 2310 kcal a day burned.');
		expect(burnedReadout({ ...week, burned_kcal: null }, '2026-03-01')).toBe('Jan 5 to Jan 11: not synced.');
	});
});
