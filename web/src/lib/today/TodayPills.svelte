<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  TodayPills — a row under the page head: the day's steps (opens /activity), Google Health's total
  calories burned, and a Sync button. Burn and Sync show only once Google Health is connected (or
  the day already has a synced burn); steps show for everyone. Burn is shown, never budgeted.
  Props:
    date: string        YYYY-MM-DD, the selected day
    refreshKey: number  bumped after a write; refetch when it changes
    onSynced: () => void  a sync finished; the page refreshes its cards
-->
<script lang="ts">
	import { errorMessage, getDay, google, type Day, type GoogleStatus } from '#lib/api.ts';
	import { burnedAsOf, syncMessage } from '#lib/activity/logic.ts';
	import { formatKcal } from '#lib/format.ts';
	import { timeZone, today } from '#lib/session.svelte.ts';
	import { dataVersion } from '../offline/state.svelte.ts';

	let { date, refreshKey, onSynced }: { date: string; refreshKey: number; onSynced: () => void } = $props();

	let d = $state<Day | null>(null);
	let status = $state<GoogleStatus | null>(null);
	let syncing = $state(false);
	let note = $state('');

	$effect(() => {
		const shown = date;
		void refreshKey;
		void dataVersion.n;
		if (!shown) return;
		let stale = false;
		getDay(shown).then(
			(x) => !stale && (d = x),
			() => !stale && (d = null)
		);
		return () => (stale = true);
	});
	// 404 when the server has no Google client configured: no burn, no sync.
	$effect(() => {
		google.status().then(
			(s) => (status = s),
			() => (status = null)
		);
	});

	const connected = $derived(status?.configured === true && status.connected);
	const reconnect = $derived(status?.configured === true && status.connected && status.needs_reconnect);
	const burned = $derived(d?.burned_kcal ?? null);
	const showBurn = $derived(connected || burned !== null);
	const asOf = $derived(d ? burnedAsOf(d, today(), timeZone()) : '');

	async function sync() {
		syncing = true;
		note = '';
		try {
			const r = await google.sync();
			note = syncMessage(r);
			onSynced();
		} catch (e) {
			note = errorMessage(e);
			// A revoked connection is stored server side; re-read it so Reconnect replaces Sync.
			google.status().then(
				(s) => (status = s),
				() => {}
			);
		} finally {
			syncing = false;
		}
	}
</script>

<!-- Only the selected day's read: while another day loads, the previous day's numbers stay hidden. -->
{#if d && d.date === date}
	<div class="pills" role="group" aria-label="Today's activity">
		<a class="pill" href="/activity" data-testid="steps-pill">
			<svg viewBox="0 0 24 24" aria-hidden="true"><path class="steps" d="M3 20h5v-5h5v-5h5V5h3" /></svg>
			<span><span class="num">{d.steps === null ? '–' : d.steps.toLocaleString('en-US')}</span> steps</span>
		</a>
		{#if showBurn}
			<span class="pill" data-testid="burned-pill">
				<svg viewBox="0 0 24 24" aria-hidden="true"
					><path class="flame" d="M12 21c-3.9 0-7-2.8-7-6.6 0-3.1 2.1-5.3 3.9-7.4.4 1.9 1.4 3.2 2.6 3.6C11.8 7 13 4.6 15.5 3c-.3 2.6.8 4.4 2 6 .9 1.3 1.5 2.8 1.5 4.6 0 4.4-3.1 7.4-7 7.4Z" /></svg
				>
				{#if burned === null}<span>Burn not synced</span>
				{:else}<span
						><span class="num">{formatKcal(burned)}</span> kcal<span class="long">{' burned'}</span>{#if asOf}<small class="long"
								>{` · ${asOf}`}</small
							>{/if}</span
					>{/if}
			</span>
		{/if}
		{#if reconnect}
			<a class="pill" href="/settings#google-h">Reconnect Google Health</a>
		{:else if connected && date <= today()}
			<button type="button" class="pill pill-btn" onclick={sync} disabled={syncing}>
				<svg viewBox="0 0 24 24" aria-hidden="true" class:spin={syncing}><path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" /></svg>
				{syncing ? 'Syncing…' : 'Sync'}
			</button>
		{/if}
		{#if note}<span class="note" role="status">{note}</span>{/if}
	</div>
{/if}

<style>
	.pills {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.pill {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2.25rem;
		padding: 0 var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-pill);
		background: var(--surface);
		color: var(--text-muted);
		font-size: var(--text-sm);
		text-decoration: none;
		white-space: nowrap;
	}
	.pill .num {
		color: var(--text);
		font-weight: var(--weight-bold);
	}
	a.pill:hover,
	.pill-btn:hover:not(:disabled) {
		border-color: var(--border-strong);
		color: var(--text);
	}
	.pill-btn {
		font: inherit;
		font-size: var(--text-sm);
		color: var(--accent-text);
		cursor: pointer;
	}
	.pill-btn:disabled {
		opacity: 0.7;
		cursor: progress;
	}
	.pill:focus-visible {
		outline: 3px solid var(--focus-ring);
		outline-offset: 2px;
	}
	svg {
		inline-size: 1rem;
		block-size: 1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.steps {
		stroke: var(--steps);
	}
	.flame {
		stroke: var(--burned);
	}
	/* Phones: the pills fit one row. The flame says "burned", the sync time is read out only, and
	   a sync note takes its own line. */
	@media (max-width: 29.99rem) {
		.pill {
			padding: 0 var(--space-2);
			gap: var(--space-1);
		}
		.long {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.note {
			flex-basis: 100%;
		}
	}
	.note {
		font-size: var(--text-xs);
		color: var(--text-muted);
	}
	@media (prefers-reduced-motion: no-preference) {
		.spin {
			animation: spin 0.9s linear infinite;
		}
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
