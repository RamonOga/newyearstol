<script lang="ts">
  import DishCard from './components/DishCard.svelte';
  import Editor from './components/Editor.svelte';
  import ProductCard from './components/ProductCard.svelte';
  import { api, ApiError } from './lib/api';
  import { authMode, currentTelegramUserId } from './lib/auth';
  import { groupByCategory, nextDishStatus, nextProductStatus } from './lib/status';
  import type { Comment, CommentTargetType, Dish, Product, StatePayload } from './lib/types';

  type Editing = { kind: 'dish'; item?: Dish } | { kind: 'product'; item?: Product };

  // Режим фиксируется один раз при загрузке: initData из Telegram (заголовок),
  // dev-ID (локальная разработка) или ничего — тогда показываем экран.
  const mode = authMode();
  // Чей это участник: по ID SPA понимает, какие комментарии можно удалять.
  const myTgUserId = currentTelegramUserId();

  let state = $state<StatePayload>({
    members: [],
    dishes: [],
    products: [],
    links: [],
    comments: [],
  });
  let tab = $state<'dishes' | 'products'>('dishes');
  let loading = $state(mode !== 'none');
  let error = $state('');
  let accessDenied = $state(false);
  let editing = $state<Editing | null>(null);
  let inFlight: Promise<void> | null = null;

  const dishGroups = $derived(groupByCategory(state.dishes));
  const productGroups = $derived(groupByCategory(state.products));
  const myMemberId = $derived(
    myTgUserId === null
      ? null
      : (state.members.find((member) => member.tgUserId === myTgUserId)?.id ?? null),
  );
  const linksByProduct = $derived.by(() => {
    const map = new Map<number, number[]>();
    for (const link of state.links) {
      const list = map.get(link.productId);
      if (list) {
        list.push(link.dishId);
      } else {
        map.set(link.productId, [link.dishId]);
      }
    }
    return map;
  });

  function errorMessage(cause: unknown): string {
    if (cause instanceof ApiError) {
      return cause.message;
    }
    if (cause instanceof TypeError) {
      return 'Не удалось связаться с API. Сервер запущен?';
    }
    return cause instanceof Error ? cause.message : 'Неизвестная ошибка';
  }

  async function refresh(): Promise<void> {
    if (inFlight) {
      await inFlight;
    }
    inFlight = (async () => {
      try {
        state = await api.state();
        error = '';
        accessDenied = false;
      } catch (cause) {
        // 401 — это не «сервер упал», а «вас нет в списке»: отдельный экран,
        // без пустого списка и без технических подробностей.
        if (cause instanceof ApiError && cause.status === 401) {
          accessDenied = true;
          error = '';
        } else {
          error = errorMessage(cause);
        }
      } finally {
        loading = false;
        inFlight = null;
      }
    })();
    await inFlight;
  }

  async function mutate(action: () => Promise<unknown>): Promise<void> {
    error = '';
    try {
      await action();
      await refresh();
    } catch (cause) {
      error = errorMessage(cause);
    }
  }

  $effect(() => {
    // Без Telegram и без dev-режима запросов не делаем: всё равно 401.
    if (mode === 'none') {
      return;
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  });

  function linkedDishes(productId: number): Dish[] {
    const ids = linksByProduct.get(productId) ?? [];
    return ids
      .map((id) => state.dishes.find((dish) => dish.id === id))
      .filter((dish): dish is Dish => dish !== undefined);
  }

  function availableDishes(productId: number): Dish[] {
    const linkedIds = new Set(linksByProduct.get(productId) ?? []);
    return state.dishes.filter((dish) => !linkedIds.has(dish.id));
  }

  function openDishEditor(dish?: Dish): void {
    editing = { kind: 'dish', item: dish };
  }

  function openProductEditor(product?: Product): void {
    editing = { kind: 'product', item: product };
  }

  function saved(): void {
    editing = null;
    void refresh();
  }

  function cycleDish(dish: Dish): void {
    void mutate(() => api.updateDish(dish.id, { status: nextDishStatus(dish.status) }));
  }

  function cycleProduct(product: Product): void {
    void mutate(() => api.updateProduct(product.id, { status: nextProductStatus(product.status) }));
  }

  function removeDish(dish: Dish): void {
    if (!window.confirm(`Удалить блюдо «${dish.title}»?`)) {
      return;
    }
    void mutate(() => api.deleteDish(dish.id));
  }

  function removeProduct(product: Product): void {
    if (!window.confirm(`Удалить продукт «${product.title}»?`)) {
      return;
    }
    void mutate(() => api.deleteProduct(product.id));
  }

  function linkDish(productId: number, dishId: number): void {
    void mutate(() => api.createLink(dishId, productId));
  }

  function unlinkDish(productId: number, dishId: number): void {
    void mutate(() => api.deleteLink(dishId, productId));
  }

  /** Комментарии одного треда; состояние опрашивается, поэтому фильтр живой. */
  function commentsFor(targetType: CommentTargetType, targetId: number): Comment[] {
    return state.comments.filter(
      (comment) => comment.targetType === targetType && comment.targetId === targetId,
    );
  }

  async function addComment(
    targetType: CommentTargetType,
    targetId: number,
    text: string,
  ): Promise<boolean> {
    error = '';
    try {
      await api.createComment(targetType, targetId, text);
      await refresh();
      return true;
    } catch (cause) {
      error = errorMessage(cause);
      return false;
    }
  }

  function removeComment(id: number): void {
    if (!window.confirm('Удалить комментарий?')) {
      return;
    }
    void mutate(() => api.deleteComment(id));
  }
</script>

<svelte:head>
  <title>Стол — Новый год 2027</title>
</svelte:head>

{#if mode === 'none'}
  <div class="screen">
    <h1>Стол</h1>
    <p>Откройте приложение из Телеграма.</p>
    <p class="muted small">
      Вход — по подписи Telegram, обычная ссылка в браузере доступа не даёт. Если вы
      разработчик, включите dev-режим (см. README, раздел «Доступ»).
    </p>
  </div>
{:else if accessDenied}
  <div class="screen" role="alert">
    <h1>Нет доступа</h1>
    <p>Это приложение только для участников праздника.</p>
    <p class="muted small">
      Попросите добавить ваш Telegram ID в список разрешённых. Проверка идёт при каждом
      запросе — после добавления страницу можно просто обновить.
    </p>
  </div>
{:else}
<div class="app">
  <header class="topbar">
    <div>
      <h1>Стол</h1>
      <p class="muted small">Новый год 2027</p>
    </div>
    <button
      type="button"
      class="primary add"
      onclick={() => (tab === 'dishes' ? openDishEditor() : openProductEditor())}
    >
      + {tab === 'dishes' ? 'Блюдо' : 'Продукт'}
    </button>
  </header>

  <nav class="tabs" aria-label="Списки">
    <button
      type="button"
      class={tab === 'dishes' ? 'tab active' : 'tab'}
      aria-pressed={tab === 'dishes'}
      onclick={() => (tab = 'dishes')}
    >
      Блюда <span class="count">{state.dishes.length}</span>
    </button>
    <button
      type="button"
      class={tab === 'products' ? 'tab active' : 'tab'}
      aria-pressed={tab === 'products'}
      onclick={() => (tab = 'products')}
    >
      Продукты <span class="count">{state.products.length}</span>
    </button>
  </nav>

  {#if error}
    <div class="error" role="alert">
      <span>{error}</span>
      <button type="button" class="icon" onclick={() => (error = '')} aria-label="Скрыть">
        ×
      </button>
    </div>
  {/if}

  <main>
    {#if loading}
      <p class="empty-box">Загружаю списки…</p>
    {:else if tab === 'dishes'}
      {#if state.dishes.length === 0}
        <div class="empty-box">
          <p>Пока пусто — добавьте первое блюдо.</p>
          <button type="button" class="primary" onclick={() => openDishEditor()}>
            Добавить блюдо
          </button>
        </div>
      {:else}
        {#each dishGroups as group (group.category)}
          <section class="group">
            <h2>
              {group.category}
              <span class="count">{group.items.length}</span>
            </h2>
            <div class="cards">
              {#each group.items as dish (dish.id)}
                <DishCard
                  {dish}
                  members={state.members}
                  comments={commentsFor('dish', dish.id)}
                  {myMemberId}
                  onedit={() => openDishEditor(dish)}
                  ondelete={() => removeDish(dish)}
                  oncycle={() => cycleDish(dish)}
                  oncomment={(text) => addComment('dish', dish.id, text)}
                  onremovecomment={removeComment}
                />
              {/each}
            </div>
          </section>
        {/each}
      {/if}
    {:else}
      {#if state.products.length === 0}
        <div class="empty-box">
          <p>Пока пусто — добавьте первый продукт.</p>
          <button type="button" class="primary" onclick={() => openProductEditor()}>
            Добавить продукт
          </button>
          {#if state.dishes.length === 0}
            <p class="muted small">
              Сначала можно добавить блюдо: продукты привязываются к ним.
            </p>
          {/if}
        </div>
      {:else}
        {#each productGroups as group (group.category)}
          <section class="group">
            <h2>
              {group.category}
              <span class="count">{group.items.length}</span>
            </h2>
            <div class="cards">
              {#each group.items as product (product.id)}
                <ProductCard
                  {product}
                  members={state.members}
                  linked={linkedDishes(product.id)}
                  available={availableDishes(product.id)}
                  comments={commentsFor('product', product.id)}
                  {myMemberId}
                  onedit={() => openProductEditor(product)}
                  ondelete={() => removeProduct(product)}
                  oncycle={() => cycleProduct(product)}
                  onlink={(dishId) => linkDish(product.id, dishId)}
                  onunlink={(dishId) => unlinkDish(product.id, dishId)}
                  oncomment={(text) => addComment('product', product.id, text)}
                  onremovecomment={removeComment}
                />
              {/each}
            </div>
          </section>
        {/each}
      {/if}
    {/if}
  </main>

  <footer class="footer muted small">
    Нажмите на статус, чтобы переключить его. Данные — SQLite, обновление раз в 3 секунды.
  </footer>
</div>
{/if}

{#if editing}
  {#key editing}
    <Editor {editing} members={state.members} onclose={() => (editing = null)} onsaved={saved} />
  {/key}
{/if}
