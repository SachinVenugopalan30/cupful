<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  TodayActivity — the Gym tile under the jug (minutes and trained parts), read from the day read;
  it opens /activity. Steps live in the pill row (TodayPills). Hidden until the day has gym
  minutes, so people who do not track the gym see no empty tile.
  Props:
    date: string        YYYY-MM-DD, the selected day
    refreshKey: number  bumped after a write; refetch when it changes
-->
<script lang="ts">
	import { getDay, type Day } from '#lib/api.ts';
	import CountUp from '#lib/motion/CountUp.svelte';
	import { dataVersion } from '../offline/state.svelte.ts';
	import { capitalize } from './meal.ts';

	let { date, refreshKey }: { date: string; refreshKey: number } = $props();

	let d = $state<Day | null>(null);

	$effect(() => {
		const shown = date;
		void refreshKey;
		void dataVersion.n;
		if (!shown) return;
		let stale = false;
		getDay(shown).then(
			(x) => !stale && (d = x),
			// Tiles are a convenience; the Activity page has the full story and the errors.
			() => !stale && (d = null)
		);
		return () => (stale = true);
	});

	const gym = $derived(d?.gym_minutes ?? null);
	const trained = $derived((d?.trained ?? []).map(capitalize).join(', '));
</script>

{#if d && gym !== null}
	<section class="tiles" aria-label="Activity">
		<a class="tile gym rise" href="/activity" style="--n: 0">
			<svg viewBox="0 0 24 24" aria-hidden="true"
				><path d="M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12" /></svg
			>
			<p class="fig"><CountUp value={gym} /><small> min</small></p>
			<p class="note">{trained ? `gym · ${trained}` : 'gym'}</p>
		</a>
	</section>
{/if}

<style>
	.tiles {
		display: grid;
		gap: var(--space-3);
	}
	.tile {
		padding: var(--space-4);
		gap: 0.125rem;
	}
	.tile .fig {
		font-size: 1.75rem;
		line-height: 1.1;
	}
	.note {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	svg {
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin-block-end: 0.375rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.gym svg {
		color: var(--protein);
	}
	.tile:focus-visible {
		outline: 3px solid var(--focus-ring);
		outline-offset: 2px;
	}
</style>
