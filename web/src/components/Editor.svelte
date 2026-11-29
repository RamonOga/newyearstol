<script lang="ts">
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import {
    DISH_STATUS_LABELS,
    PRODUCT_STATUS_LABELS,
    nextDishStatus,
    nextProductStatus,
  } from '../lib/status';
  import {
    DISH_STATUSES,
    PRODUCT_STATUSES,
    type Dish,
    type DishInput,
    type DishStatus,
    type Member,
    type Product,
    type ProductInput,
    type ProductStatus,
  } from '../lib/types';

  type Editing = { kind: 'dish'; item?: Dish } | { kind: 'product'; item?: Product };

  interface Props {
    editing: Editing;
    members: Member[];
    onclose: () => void;
    onsaved: () => void;
  }

  let { editing, members, onclose, onsaved }: Props = $props();

  // Снимок на момент открытия: компонент пересоздаётся через {#key editing},
  // поэтому дальнейшие изменения prop не должны перетирать форму.
  const initial = untrack(() => editing);
  const isDish = initial.kind === 'dish';
  const existingDish: Dish | undefined = initial.kind === 'dish' ? initial.item : undefined;
  const existingProduct: Product | undefined =
    initial.kind === 'product' ? initial.item : undefined;
  const existing = existingDish ?? existingProduct;

  let title = $state(existing?.title ?? '');
  let category = $state(existing?.category ?? '');
  let note = $state(existing?.note ?? '');
  let status = $state<string>(
    existing?.status ?? (isDish ? 'idea' : 'need'),
  );
  let cookId = $state(existingDish?.cookId != null ? String(existingDish.cookId) : '');
  let portions = $state(existingDish?.portions ?? 2);
  let qty = $state(existingProduct?.qty ?? 1);
  let unit = $state(existingProduct?.unit ?? 'шт');
  let buyerId = $state(
    existingProduct?.buyerId != null ? String(existingProduct.buyerId) : '',
  );
  let saving = $state(false);
  let error = $state('');

  function handleKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      onclose();
    }
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = '';

    if (title.trim() === '') {
      error = 'Название не может быть пустым.';
      return;
    }

    if (isDish) {
      if (!Number.isInteger(Number(portions)) || Number(portions) < 1) {
        error = 'Порции: целое число не меньше 1.';
        return;
      }
    } else if (!Number.isFinite(Number(qty)) || Number(qty) < 0) {
      error = 'Количество: число не меньше 0.';
      return;
    }

    saving = true;
    try {
      if (isDish) {
        const input: DishInput = {
          title: title.trim(),
          category: category.trim(),
          cookId: cookId === '' ? null : Number(cookId),
          status: status as DishStatus,
          portions: Number(portions),
          note,
        };
        if (existingDish) {
          await api.updateDish(existingDish.id, input);
        } else {
          await api.createDish(input);
        }
      } else {
        const input: ProductInput = {
          title: title.trim(),
          qty: Number(qty),
          unit: unit.trim() === '' ? 'шт' : unit.trim(),
          category: category.trim(),
          buyerId: buyerId === '' ? null : Number(buyerId),
          status: status as ProductStatus,
          note,
        };
        if (existingProduct) {
          await api.updateProduct(existingProduct.id, input);
        } else {
          await api.createProduct(input);
        }
      }
      onsaved();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Не удалось сохранить.';
      saving = false;
    }
  }
</script>

<svelte:window onkeydown={handleKey} />

<div class="overlay">
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="editor-title">
    <div class="modal-head">
      <h2 id="editor-title">
        {#if existing}
          {isDish ? 'Блюдо' : 'Продукт'}: {existing.title}
        {:else}
          {isDish ? 'Новое блюдо' : 'Новый продукт'}
        {/if}
      </h2>
      <button type="button" class="icon" onclick={onclose} aria-label="Закрыть">×</button>
    </div>

    <form onsubmit={submit}>
      {#if error}
        <p class="form-error" role="alert">{error}</p>
      {/if}

      <label>
        Название
        <input bind:value={title} required maxlength="120" placeholder={isDish ? 'Оливье' : 'Картофель'} />
      </label>

      <label>
        Категория
        <input
          bind:value={category}
          maxlength="60"
          placeholder={isDish ? 'салаты, горячее…' : 'овощи, соусы…'}
        />
      </label>

      {#if isDish}
        <label>
          Кто готовит
          <select bind:value={cookId}>
            <option value="">Не назначен</option>
            {#each members as member (member.id)}
              <option value={String(member.id)}>{member.name}</option>
            {/each}
          </select>
        </label>

        <div class="row">
          <label>
            Порций
            <input type="number" bind:value={portions} min="1" step="1" inputmode="numeric" />
          </label>

          <label>
            Статус
            <select bind:value={status}>
              {#each DISH_STATUSES as value (value)}
                <option {value}>{DISH_STATUS_LABELS[value]}</option>
              {/each}
            </select>
          </label>
        </div>
      {:else}
        <div class="row">
          <label>
            Количество
            <input type="number" bind:value={qty} min="0" step="0.1" inputmode="decimal" />
          </label>

          <label>
            Единица
            <input bind:value={unit} maxlength="20" placeholder="шт, кг, г" />
          </label>
        </div>

        <label>
          Кто покупает
          <select bind:value={buyerId}>
            <option value="">Не назначен</option>
            {#each members as member (member.id)}
              <option value={String(member.id)}>{member.name}</option>
            {/each}
          </select>
        </label>

        <label>
          Статус
          <select bind:value={status}>
            {#each PRODUCT_STATUSES as value (value)}
              <option {value}>{PRODUCT_STATUS_LABELS[value]}</option>
            {/each}
          </select>
        </label>
      {/if}

      <label>
        Заметка
        <textarea bind:value={note} rows="3" maxlength="500" placeholder="Необязательно"></textarea>
      </label>

      <div class="modal-actions">
        <button type="button" class="ghost" onclick={onclose} disabled={saving}>Отмена</button>
        <button type="submit" class="primary" disabled={saving}>
          {saving ? 'Сохраняю…' : 'Сохранить'}
        </button>
      </div>

      {#if isDish}
        <p class="muted small hint">
          Подсказка: при следующем нажатии на статус блюдо перейдёт
          в «{DISH_STATUS_LABELS[nextDishStatus(status as DishStatus)]}».
        </p>
      {:else}
        <p class="muted small hint">
          Подсказка: при следующем нажатии на статус продукт перейдёт
          в «{PRODUCT_STATUS_LABELS[nextProductStatus(status as ProductStatus)]}».
        </p>
      {/if}
    </form>
  </div>
</div>
