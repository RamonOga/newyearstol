<script lang="ts">
  import CommentThread from './CommentThread.svelte';
  import type { Comment, Dish, Member, Product } from '../lib/types';
  import { plural, productStatusHint, productStatusLabel } from '../lib/status';

  interface Props {
    product: Product;
    members: Member[];
    linked: Dish[];
    available: Dish[];
    comments: Comment[];
    myMemberId: number | null;
    onedit: () => void;
    ondelete: () => void;
    oncycle: () => void;
    onlink: (dishId: number) => void;
    onunlink: (dishId: number) => void;
    oncomment: (text: string) => Promise<boolean>;
    onremovecomment: (id: number) => void;
  }

  let {
    product,
    members,
    linked,
    available,
    comments,
    myMemberId,
    onedit,
    ondelete,
    oncycle,
    onlink,
    onunlink,
    oncomment,
    onremovecomment,
  }: Props = $props();

  let target = $state('');

  const buyerName = $derived(
    members.find((member) => member.id === product.buyerId)?.name ?? 'покупатель не назначен',
  );

  function link(): void {
    if (target === '') {
      return;
    }
    onlink(Number(target));
    target = '';
  }
</script>

<article class="card">
  <div class="card-head">
    <h3>{product.title}</h3>
    <button
      type="button"
      class="status status-{product.status}"
      onclick={oncycle}
      title={productStatusHint(product.status)}
      aria-label="Сменить статус: {productStatusLabel(product.status)}. {productStatusHint(product.status)}"
    >
      {productStatusLabel(product.status)}
    </button>
  </div>

  <p class="meta">
    {product.qty} {product.unit} · {buyerName}
  </p>

  {#if product.note}
    <p class="note">{product.note}</p>
  {/if}

  <div class="links">
    {#if linked.length > 0}
      <p class="links-label">
        Для {plural(linked.length, 'блюда', 'блюд', 'блюд')}:
      </p>
      <div class="tags">
        {#each linked as dish (dish.id)}
          <button
            type="button"
            class="tag"
            onclick={() => onunlink(dish.id)}
            title="Отвязать «{dish.title}»"
          >
            {dish.title}
            <span aria-hidden="true">×</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if available.length > 0}
      <div class="link-add">
        <select bind:value={target} aria-label="Блюдо для привязки">
          <option value="">Привязать к блюду…</option>
          {#each available as dish (dish.id)}
            <option value={String(dish.id)}>{dish.title}</option>
          {/each}
        </select>
        <button type="button" class="ghost" onclick={link} disabled={target === ''}>
          Привязать
        </button>
      </div>
    {:else if linked.length === 0}
      <p class="muted small">Пока не привязан ни к одному блюду.</p>
    {/if}
  </div>

  <CommentThread
    {comments}
    {members}
    {myMemberId}
    onadd={oncomment}
    onremove={onremovecomment}
  />

  <div class="card-actions">
    <button type="button" class="ghost" onclick={onedit}>Изменить</button>
    <button type="button" class="ghost danger" onclick={ondelete}>Удалить</button>
  </div>
</article>
