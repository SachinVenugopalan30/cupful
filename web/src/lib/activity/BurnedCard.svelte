<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  BurnedCard — Google Health's total calories for the day (resting + active). Read only: it is
  shown beside the budget and never changes it. Today's value is a running total, so it names the
  sync time. Props: ctl: ActivityDay (the loaded day, the window and the Google status).
-->
<script lang="ts">
	import CountUp from '#lib/motion/CountUp.svelte';
	import { session, today } from '#lib/session.svelte.ts';
	import type { ActivityDay } from './day.svelte.ts';
	import { burnedAsOf } from './logic.ts';

	let { ctl }: { ctl: ActivityDay } = $props();
	const d = $derived(ctl.data!);
	const burned = $derived(d.burned_kcal ?? null);
	const tz = $derived(session.profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
	const asOf = $derived(burnedAsOf(d, today(), tz));
</script>

<section class="card stat" aria-labelledby="burned-h" data-testid="burned-card">
	<div class="card-head">
		<h2 id="burned-h">Burned</h2>
		<span class="chip">{burned === null ? 'Not synced' : 'Google'}</span>
	</div>
	<p class="figure">
		{#if burned !== null}<span class="value"><CountUp value={burned} /></span>{:else}<span class="value muted">–</span>{/if}
		<span class="unit">kcal</span>
	</p>
	<p class="note">Resting + active, from Google Health{asOf ? `, ${asOf}` : ''}.</p>
	{#if ctl.burnedAvg !== null}
		<p class="note">7-day average <span class="num">{Math.round(ctl.burnedAvg).toLocaleString()}</span></p>
	{/if}
</section>

<style>
	.stat {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}
	.figure {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
		min-height: var(--touch);
		margin: 0;
	}
	.value {
		font-family: var(--font-display);
		font-size: 2.25rem;
		font-weight: 800;
		line-height: 1;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.muted {
		color: var(--text-muted);
	}
	.unit {
		color: var(--text-muted);
		font-size: var(--text-md);
		font-weight: 600;
	}
	.note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--text-muted);
	}
	.note .num {
		color: var(--text);
		font-weight: var(--weight-bold);
	}
</style>
