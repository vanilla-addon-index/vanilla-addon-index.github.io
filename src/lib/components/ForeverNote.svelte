<script lang="ts">
 import { FOREVER_FORUM_URL, FOREVER_GATEWAY_URL } from '#lib/collections.ts';
 // In the list it sits inside the list panel; on a page it sits under the description panel.
 let { inList = false }: { inList?: boolean } = $props();
</script>
<!-- Forever addons look like ordinary addons; this says which client they are for. -->
<div class={['border-l-2 border-accent bg-accent/5 px-3 py-2 text-sm', inList ? 'm-2' : 'mt-2']} role="note">
 <p><span class="chip mr-1 align-middle">Beta</span> For the <strong>OctoWoW Forever client</strong> (WowB.exe 1.60.1), not the 1.12.1 client.
  These addons will not load in 1.12.1.</p>
 <p class="mt-1 text-muted">The Forever client reaches OctoWoW through the
  <a class="text-accent underline" href={FOREVER_GATEWAY_URL} target="_blank" rel="noopener noreferrer">Hybrid gateway</a>, a prototype now handed to the OctoWoW team
  (<a class="text-accent underline" href={FOREVER_FORUM_URL} target="_blank" rel="noopener noreferrer">forum thread</a>).</p>
</div>
