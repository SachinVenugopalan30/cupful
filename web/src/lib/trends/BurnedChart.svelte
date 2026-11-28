<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  BurnedChart — Google Health's total calories a day (a bar a week past 31 days), with how the
  average compares with what was eaten. Shown only, never budgeted. Bars grow on mount and replay
  when the range changes; tap a bar to read it with that day's intake.
-->
<script lang="ts">
	import type { TrendDay } from '../api';
	import CountUp from '#lib/motion/CountUp.svelte';
	import ChartCard from './ChartCard.svelte';
	import { axisLabels, burnedNote, burnedReadout, burnedStats, chartBars, type Bar } from './logic.ts';

	let { days, today }: { days: TrendDay[]; today: string } = $props();

	const s = $derived(burnedStats(days));
	const bars = $derived(chartBars(days));
	const max = $derived(Math.max(1, ...bars.map((b) => b.burned_kcal ?? 0)) * 1.05);
	const labels = $derived(
		axisLabels(
			bars.map((b) => b.end),
			today
		)
	);

	let selected = $state<Bar | null>(null);
	$effect(() => {
		void days; // new data (a range change or a refetch) clears the tapped day
		selected = null;
	});
</script>

<ChartCard
	title="Burned"
	label="Calories burned"
	aside={s.count ? `${s.count} days synced` : ''}
	empty={s.count ? '' : 'Nothing synced from Google Health in this range yet.'}
	readout={selected ? burnedReadout(selected, today) : ''}
	summary="Total calories burned each day from Google Health, {days.length} days. {s.count} days synced, average {Math.round(s.avg ?? 0)} kcal. {burnedNote(s.diff)}."
>
	{#snippet figure()}
		{#if s.avg !== null}<CountUp value={s.avg} /> <small>kcal a day</small>{/if}
	{/snippet}
	{#snippet note()}{burnedNote(s.diff)}{/snippet}
	{#snippet legend()}
		<span class="key"><i class="swatch" style="--c: var(--burned)"></i>Burned, resting + active</span>
	{/snippet}
	<div class="chart-wrap">
		{#key days.length}
			<svg class="chart" viewBox="0 0 {bars.length} 100" preserveAspectRatio="none" aria-hidden="true">
				{#each bars as d, i (d.date)}
					{#if d.burned_kcal != null}
						<!-- Pointer readout only; the card's summary is the keyboard path (design.md). -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<rect
							role="presentation"
							class="bar grow-y"
							x={i + 0.12}
							y={100 - (d.burned_kcal / max) * 100}
							width={0.76}
							height={(d.burned_kcal / max) * 100}
							style:--n={Math.min(i, 24) * 0.5}
							onpointerenter={() => (selected = d)}
							onpointerdown={() => (selected = d)}
							onclick={() => (selected = d)}
						/>
					{/if}
				{/each}
			</svg>
		{/key}
		<div class="axis" aria-hidden="true">
			{#each labels as l}<span>{l}</span>{/each}
		</div>
	</div>
</ChartCard>

<style>
	.bar {
		fill: var(--burned);
		opacity: 0.85;
	}
</style>
