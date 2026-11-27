<script lang="ts">
  // Browse an installed pack: units, their phrases, dialogue and texts, with audio playback.
  // Phase 2 view for checking content on the phone; lessons arrive in Phase 3.
  import { loadPack, playAudio, type Item, type Pack, type Unit } from '../lib/pack'

  let { lang, version, onBack }: { lang: string; version: string; onBack: () => void } = $props()

  let pack = $state<Pack | null>(null)
  let error = $state('')
  let unit = $state<Unit | null>(null)
  let rate = $state(1)

  $effect(() => {
    loadPack(lang, version).then((p) => (pack = p)).catch((e) => (error = String(e.message ?? e)))
  })

  const KIND_ORDER = ['chunk', 'filler', 'reduction', 'word', 'sentence'] as const
  const KIND_LABEL: Record<string, string> = { chunk: 'Key phrases', filler: 'Conversational glue', reduction: 'Fast-speech forms', word: 'Words', sentence: 'Real sentences' }

  function itemsOf(u: Unit): [string, Item[]][] {
    const list = u.itemIds.map((id) => pack!.items.get(id)).filter((i): i is Item => !!i)
    return KIND_ORDER.map((k) => [k, list.filter((i) => i.kind === k)] as [string, Item[]]).filter(([, l]) => l.length)
  }

  function play(item: { audio?: Item['audio'] } | { audio?: NonNullable<Item['audio']>[number] }) {
    const ref = Array.isArray(item.audio) ? item.audio[0] : item.audio
    if (ref) playAudio(lang, version, ref, rate).catch(() => {})
  }
</script>

<button class="back" onclick={() => (unit ? (unit = null) : onBack())}>‹ {unit ? 'Units' : 'Back'}</button>

{#if error}
  <p class="bad">{error}</p>
{:else if !pack}
  <p class="muted">Loading pack…</p>
{:else if !unit}
  <h1>Spanish pack</h1>
  <p class="muted small">
    v{pack.manifest.version} · {pack.manifest.counts.sentence} sentences · {pack.manifest.counts.word} words ·
    {pack.manifest.counts.chunk} phrases · {pack.manifest.counts.units} units
  </p>
  <ul class="units">
    {#each pack.units as u (u.id)}
      <li>
        <button onclick={() => (unit = u)}>
          <span class="cefr">{u.cefr}</span>
          <span class="text"><strong>{u.title}</strong><span class="muted small">{u.situation}</span></span>
        </button>
      </li>
    {/each}
  </ul>
  <h2>Sources</h2>
  <ul class="sources small muted">
    {#each pack.manifest.sources as s (s.id)}<li>{s.name}: {s.license}</li>{/each}
  </ul>
{:else}
  <h1>{unit.title}</h1>
  <p class="muted small">{unit.situation} · {unit.cefr}</p>
  <label class="rate small">Speed {rate.toFixed(2)}× <input type="range" min="0.6" max="1.25" step="0.05" bind:value={rate} /></label>

  {#each unit.grammar ?? [] as g (g.id)}
    <section class="card"><strong>{g.title}</strong><p class="small">{g.explanation}</p></section>
  {/each}

  {#each itemsOf(unit) as [kind, list] (kind)}
    <h2>{KIND_LABEL[kind]}</h2>
    <ul class="items">
      {#each list as it (it.id)}
        <li>
          <button class="item" onclick={() => play(it)} disabled={!it.audio}>
            <span class="text">
              <span>{it.text} {#if it.variant}<em class="tag">Spain</em>{/if}</span>
              <span class="muted small">{it.translations.join('; ')}{it.note ? ` · ${it.note}` : ''}</span>
              {#if it.falseFriendOf}<span class="warn small">⚠ Not “{it.falseFriendOf[0].word}”: means {it.falseFriendOf[0].actually}</span>{/if}
            </span>
            {#if it.audio}<span class="play" title={it.audio[0].origin === 'native' ? `Native: ${it.audio[0].speaker}` : 'Synthetic voice'}>{it.audio[0].origin === 'native' ? '▶' : '▷'}</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
  {/each}

  {@const d = pack.dialogues.get(unit.dialogueId)}
  {#if d}
    <h2>Role-play: {d.title}</h2>
    <p class="small muted">{d.setting}</p>
    {#each Object.entries(d.nodes) as [id, n] (id)}
      <section class="card">
        <button class="item" onclick={() => play(n.npc)}>
          <span class="text"><span><strong>{d.roles.npc}:</strong> {n.npc.text}</span><span class="muted small">{n.npc.translation}</span></span>
          <span class="play">▷</span>
        </button>
        <ul class="small replies">
          {#each n.responses as r, i (i)}<li><em>{r.intent}:</em> {r.accepted.join(' / ')}</li>{/each}
        </ul>
      </section>
    {/each}
  {/if}

  {#each unit.textIds ?? [] as tid (tid)}
    {@const t = pack.texts.get(tid)}
    {#if t}
      <h2>Read: {t.title}</h2>
      <section class="card">
        <pre class="body">{t.body}</pre>
        {#if t.audio}<button onclick={() => play(t)}>▷ Listen</button>{/if}
      </section>
    {/if}
  {/each}
{/if}

<style>
  .back {
    min-height: 44px;
    padding: 0 12px;
    margin-bottom: 4px;
    background: none;
    border: 0;
    color: var(--accent);
  }
  .units,
  .items,
  .sources {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 8px;
  }
  .units button,
  .item {
    width: 100%;
    min-height: 60px;
    justify-content: flex-start;
    text-align: left;
    background: var(--surface);
    font-weight: 400;
    gap: 12px;
    padding: 10px 14px;
  }
  .item:disabled {
    opacity: 1;
  }
  .text {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: 2px;
  }
  .cefr {
    font-weight: 700;
    color: var(--accent);
    width: 2.2em;
  }
  .play {
    color: var(--accent);
    font-size: 20px;
  }
  .tag {
    font-size: 12px;
    color: var(--warn);
  }
  .rate {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .rate input {
    flex: 1;
  }
  .replies {
    margin: 8px 0 0;
    padding-left: 18px;
  }
  .body {
    white-space: pre-wrap;
    font: inherit;
    margin: 0 0 8px;
  }
  .card .item {
    border: 0;
    padding: 0;
    min-height: 0;
  }
</style>
