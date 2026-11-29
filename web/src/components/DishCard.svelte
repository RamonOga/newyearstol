<script lang="ts">
  import type { Dish, Member } from '../lib/types';
  import { dishStatusHint, dishStatusLabel, plural } from '../lib/status';

  interface Props {
    dish: Dish;
    members: Member[];
    onedit: () => void;
    ondelete: () => void;
    oncycle: () => void;
  }

  let { dish, members, onedit, ondelete, oncycle }: Props = $props();

  const cookName = $derived(
    members.find((member) => member.id === dish.cookId)?.name ?? 'повар не назначен',
  );
</script>

<article class="card">
  <div class="card-head">
    <h3>{dish.title}</h3>
    <button
      type="button"
      class="status status-{dish.status}"
      onclick={oncycle}
      title={dishStatusHint(dish.status)}
      aria-label="Сменить статус: {dishStatusLabel(dish.status)}. {dishStatusHint(dish.status)}"
    >
      {dishStatusLabel(dish.status)}
    </button>
  </div>

  <p class="meta">
    {cookName} · {dish.portions}
    {plural(dish.portions, 'порция', 'порции', 'порций')}
  </p>

  {#if dish.note}
    <p class="note">{dish.note}</p>
  {/if}

  <div class="card-actions">
    <button type="button" class="ghost" onclick={onedit}>Изменить</button>
    <button type="button" class="ghost danger" onclick={ondelete}>Удалить</button>
  </div>
</article>
