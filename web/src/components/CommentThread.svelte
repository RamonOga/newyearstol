<script lang="ts">
  import type { Comment, Member } from '../lib/types';

  interface Props {
    comments: Comment[];
    members: Member[];
    myMemberId: number | null;
    onadd: (text: string) => Promise<boolean>;
    onremove: (id: number) => void;
  }

  let { comments, members, myMemberId, onadd, onremove }: Props = $props();

  let text = $state('');
  let sending = $state(false);

  function authorName(comment: Comment): string {
    if (comment.memberId === null) {
      return 'Участник';
    }
    return members.find((member) => member.id === comment.memberId)?.name ?? 'Участник';
  }

  /** ISO с сервера → локальное «ДД.ММ, ЧЧ:ММ»; битое значение показываем как есть. */
  function formatTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return date.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const value = text.trim();
    if (value === '' || sending) {
      return;
    }
    sending = true;
    const ok = await onadd(value);
    if (ok) {
      text = '';
    }
    sending = false;
  }
</script>

<section class="thread" aria-label="Обсуждение">
  {#if comments.length > 0}
    <ul class="thread-list">
      {#each comments as comment (comment.id)}
        <li class="thread-item">
          <div class="thread-head">
            <span class="thread-author">{authorName(comment)}</span>
            <time class="thread-time" datetime={comment.createdAt}>{formatTime(comment.createdAt)}</time>
            {#if myMemberId !== null && comment.memberId === myMemberId}
              <button
                type="button"
                class="icon thread-delete"
                onclick={() => onremove(comment.id)}
                aria-label="Удалить свой комментарий"
                title="Удалить"
              >
                ×
              </button>
            {/if}
          </div>
          <p class="thread-text">{comment.text}</p>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="thread-empty muted small">Комментариев пока нет.</p>
  {/if}

  <form class="thread-form" onsubmit={submit}>
    <input
      bind:value={text}
      maxlength="500"
      placeholder="Написать комментарий…"
      aria-label="Новый комментарий"
    />
    <button type="submit" class="ghost" disabled={sending || text.trim() === ''}>
      Отправить
    </button>
  </form>
</section>
