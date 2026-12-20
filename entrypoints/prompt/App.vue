<script lang="ts" setup>
import { ref, onMounted, computed, nextTick, watch } from 'vue';
import Button from '@/components/ui/Button.vue';
import Badge from '@/components/ui/Badge.vue';
import Separator from '@/components/ui/Separator.vue';
import {
  ShieldAlert,
  Lock,
  LockOpen,
  FileSignature,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  EyeOff,
  TriangleExclamationPoint,
  UserRound,
} from '@lucide/vue';
import { t, getMethodLabel } from '@/lib/i18n';
import { tokenizeJson } from '@/lib/json-highlight';
import { isTabSurface } from '@/lib/prompt-surface';
import { PROMPT_KEEPALIVE_MAX_MS, startKeepalive } from '@/lib/keepalive';
import { PromptArming } from '@/lib/prompt-arming';
import { kindDetails, kindInfo } from '@/lib/kinds';
import { revealInvisible } from '@/lib/reveal-invisible';
import { isFutureDated } from '@/lib/nip07/event-template';
import { npubEncode } from 'nostr-tools/nip19';

type GroupedRequest = { requestId: string; event: unknown; peer?: string | null };

/** Requesting origin (`https://example.com`, `http://localhost:5173`): the scope of the rule. */
const origin = ref('');
/** Plain http: the page and anything on the network path can be someone else. */
const isInsecureOrigin = computed(() => origin.value.startsWith('http://'));
/** "https://" / "http://", shown apart so the scheme cannot be overlooked. */
const originScheme = computed(() => {
  const match = /^[a-z]+:\/\//.exec(origin.value);
  return match ? match[0] : '';
});
const originRest = computed(() => origin.value.slice(originScheme.value.length));
const method = ref('');
const eventKind = ref<number | null>(null);
const decided = ref(false);
/** The decision reached a background with nothing waiting for it: it was not taken. */
const notApplied = ref(false);
/** signEvent: the event is shown unless the user folds it away. */
const rawMessageExpanded = ref(true);

/** "npub1abcd…wxyz": enough to tell identities apart. */
function shortNpub(pubkey: string): string {
  try {
    const npub = npubEncode(pubkey);
    return `${npub.slice(0, 10)}…${npub.slice(-6)}`;
  } catch {
    return pubkey.slice(0, 12);
  }
}

/** The profile and identity this prompt decides for (set by the background, not the page). */
const identity = ref<{ name: string | null; pubkey: string } | null>(null);
/** Whether "always" may be chosen here: not in a private window, no allow on plain http. */
const allowAlwaysOffered = ref(true);
const denyAlwaysOffered = ref(true);
/** Made from a private window. The prompt itself opens in a normal one, so it says so. */
const fromPrivateWindow = ref(false);

/**
 * Decisions count only after the prompt has been visible and focused for a moment without a
 * key being typed, and not from a click or key press that began before that
 * (lib/prompt-arming.ts).
 */
const armed = ref(false);
const arming = new PromptArming({ onChange: (value) => (armed.value = value) });
window.addEventListener('focus', () => arming.setFocused(true));
window.addEventListener('blur', () => arming.setFocused(false));
document.addEventListener('visibilitychange', () =>
  arming.setVisible(document.visibilityState === 'visible')
);
// Keys typed into the page this prompt opened over must not walk focus to a decision and press
// it: any key other than Enter or Space starts the wait again.
window.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') arming.restart();
  },
  true
);
function notePress(e: PointerEvent | KeyboardEvent): void {
  if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
  arming.notePressStart();
}
/** "Deny" holds the initial focus, so a stray Enter declines instead of granting. */
const denyOnceButton = ref<{ $el?: HTMLElement } | null>(null);

/** All requests the prompt decides on at once: same client, same permission scope. */
const requests = ref<GroupedRequest[]>([]);
const pageIndex = ref(0);
/** Requests the user took out of the batch; they are denied when the decision is sent. */
const skipped = ref<string[]>([]);

const isSignEvent = computed(() => method.value === 'signEvent');
const isGroup = computed(() => requests.value.length > 1);
const currentRequest = computed<GroupedRequest | null>(
  () => requests.value[pageIndex.value] ?? null
);
const currentEvent = computed(() => currentRequest.value?.event ?? null);
/** Only signEvent carries a payload worth stepping through. */
const canReviewIndividually = computed(
  () => isGroup.value && requests.value.some((r) => r.event != null)
);
const isCurrentSkipped = computed(
  () => currentRequest.value != null && skipped.value.includes(currentRequest.value.requestId)
);

/** Name, registry entry, defining NIP and warning for the requested kind (lib/kinds.ts). */
const kind = computed(() => (eventKind.value !== null ? kindInfo(eventKind.value) : null));

/** From the request on screen: where a login is valid, or what a change for every app changes. */
const details = computed(() =>
  eventKind.value !== null
    ? kindDetails(eventKind.value, currentEvent.value)
    : { rows: [], more: 0 }
);

/**
 * Open documentation without leaving the prompt. In a tab (Firefox for Android) the new tab
 * opens in the background: switching tabs would cancel the prompt.
 */
function openDoc(url: string): void {
  try {
    chrome.tabs.create({ url, active: !inTab });
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/**
 * The furthest date among the group's events, when one is dated in the future: signed now, it
 * outranks later versions of a replaceable kind until then (lib/nip07/event-template.ts).
 */
const futureDate = computed(() => {
  let latest = 0;
  for (const r of requests.value) {
    const createdAt = (r.event as { created_at?: unknown } | null)?.created_at;
    if (typeof createdAt === 'number' && isFutureDated(createdAt) && createdAt > latest) {
      latest = createdAt;
    }
  }
  if (!latest) return null;
  // The background refuses dates a Date cannot hold; should one get here anyway, show the raw
  // timestamp rather than let the formatter's error blank the whole prompt.
  try {
    return new Intl.DateTimeFormat(chrome.i18n?.getUILanguage?.() ?? undefined, {
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(new Date(latest * 1000));
  } catch {
    return String(latest);
  }
});

/** Decrypting what the user encrypted for themselves: its own scope (lib/permissions.ts). */
const isSelfDecrypt = computed(() => method.value.endsWith(':self'));

/** NIP-04/NIP-44: the other parties of this group, with how many requests each. */
const peers = computed(() => {
  const counts = new Map<string, number>();
  for (const r of requests.value) {
    if (typeof r.peer === 'string') counts.set(r.peer, (counts.get(r.peer) ?? 0) + 1);
  }
  return [...counts].map(([pubkey, count]) => ({ npub: shortNpub(pubkey), count }));
});

/** One line per request of a group, so nothing in it goes unseen. */
function memberSummary(r: GroupedRequest): string {
  const event = r.event as { content?: unknown; kind?: unknown } | null;
  if (event && eventKind.value !== null) {
    const detail = kindDetails(eventKind.value, event).rows[0];
    if (detail) return revealInvisible(`${detail.name} ${detail.value}`);
  }
  const content = typeof event?.content === 'string' ? event.content : '';
  const flat = revealInvisible(content.replace(/\s+/g, ' ').trim());
  return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat || '—';
}

const rawEventJson = computed(() => {
  if (currentEvent.value == null) return '';
  return revealInvisible(JSON.stringify(currentEvent.value, null, 2).trim());
});
const rawEventTokens = computed(() => (rawEventJson.value ? tokenizeJson(rawEventJson.value) : []));

/**
 * The group is frozen by the background once this window opens, so a single successful
 * load is authoritative. Retry once: an empty list would deny every request.
 */
async function loadGroup(retries = 1): Promise<void> {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_PERMISSION_GROUP' });
    const list = Array.isArray(res?.requests) ? (res.requests as GroupedRequest[]) : [];
    if (!list.length && retries > 0) {
      await new Promise((r) => setTimeout(r, 150));
      return loadGroup(retries - 1);
    }
    requests.value = list;
    // What is asked, from the background: the prompt's URL carries only its random id.
    if (typeof res?.origin === 'string') origin.value = res.origin;
    if (typeof res?.method === 'string') method.value = res.method;
    // Exactly a kind as the background stores it; anything else names no kind.
    eventKind.value =
      Number.isInteger(res?.eventKind) && res.eventKind >= 0 && res.eventKind <= 65535
        ? res.eventKind
        : null;
    identity.value = res?.identity && typeof res.identity.pubkey === 'string' ? res.identity : null;
    allowAlwaysOffered.value = res?.allowAlways !== false;
    denyAlwaysOffered.value = res?.denyAlways !== false;
    fromPrivateWindow.value = res?.incognito === true;
    if (pageIndex.value > list.length - 1) pageIndex.value = Math.max(0, list.length - 1);
    skipped.value = skipped.value.filter((id) => list.some((r) => r.requestId === id));
  } catch {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 150));
      return loadGroup(retries - 1);
    }
    /* background may be restarting; keep whatever is on screen */
  }
}

onMounted(async () => {
  // The background finds this prompt's group by the id in its own URL; the prompt never
  // sends it back.
  await loadGroup();

  await nextTick();
  resizeWindowToContent();
  denyOnceButton.value?.$el?.focus();
  arming.setVisible(document.visibilityState === 'visible');
  arming.setFocused(document.hasFocus());
});

/**
 * Opened as a tab where the browser has no windows API (Firefox for Android). Then the
 * window around this page is the user's browser window: never resize it, and leave closing
 * the tab to the background.
 */
const inTab = isTabSurface(window.location.search);

/**
 * The background is stopped after ~30 s without events (Firefox's event page, Chrome's
 * service worker), and with it the pending request: the page would get "Receiving end does
 * not exist" while this prompt still shows. Ping it until the user decides (bounded).
 *
 * The answer says whether this prompt's group is still pending. If the background restarted
 * meanwhile (Firefox for Android pauses the app in the background), nobody waits for this
 * prompt any more: it closes without answering (a tab is also closed by the background).
 */
function pingBackground(): void {
  try {
    void Promise.resolve(chrome.runtime.sendMessage({ type: 'PROMPT_KEEPALIVE' }))
      .then((res) => {
        if ((res as { active?: boolean } | undefined)?.active === false) closeStale();
      })
      .catch(() => {});
  } catch {
    /* extension context gone */
  }
}

function closeStale(): void {
  if (decided.value) return;
  decided.value = true;
  stopKeepalive();
  window.close();
}

const stopKeepalive = startKeepalive(pingBackground, { maxMs: PROMPT_KEEPALIVE_MAX_MS });
window.addEventListener('pagehide', stopKeepalive);
// Back in view after a while (e.g. the app was in the background): check right away.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !decided.value) pingBackground();
});

/** Resize the prompt window to fit content (no scrollbar). */
function resizeWindowToContent(): void {
  if (inTab) return;
  try {
    const frameHeight = window.outerHeight - window.innerHeight;
    const contentHeight = document.documentElement.scrollHeight;
    const newHeight = Math.min(Math.max(contentHeight + frameHeight, 280), 600);
    chrome.windows?.getCurrent?.((win: { id?: number } | null) => {
      if (win?.id != null) chrome.windows?.update?.(win.id, { height: Math.round(newHeight) });
    });
  } catch {
    /* ignore */
  }
}

watch([requests, rawMessageExpanded, skipped], () => {
  nextTick(() => resizeWindowToContent());
});

function step(delta: number): void {
  const next = pageIndex.value + delta;
  if (next < 0 || next > requests.value.length - 1) return;
  pageIndex.value = next;
}

function toggleSkip(): void {
  const current = currentRequest.value;
  if (!current) return;
  skipped.value = skipped.value.includes(current.requestId)
    ? skipped.value.filter((id) => id !== current.requestId)
    : [...skipped.value, current.requestId];
}

async function respond(decision: string): Promise<void> {
  if (decided.value) return;
  if (!arming.mayDecide()) return;
  decided.value = true;
  stopKeepalive();
  // Send what was actually shown and not skipped. The background denies anything in the
  // group that is missing from this list, so a decision can never cover more than the
  // user saw.
  const approved = requests.value
    .map((r) => r.requestId)
    .filter((id) => !skipped.value.includes(id));
  let reply: { applied?: boolean } | undefined;
  try {
    reply = await chrome.runtime.sendMessage({ type: 'PERMISSION_RESPONSE', decision, approved });
  } catch {
    reply = { applied: false };
  }
  if (reply?.applied === false) {
    // Nothing waits for this prompt any more: say that the choice was not saved rather than
    // close as if it had been.
    notApplied.value = true;
    return;
  }
  // A tab is closed by the background once it has the decision; closing it from here is
  // only a fallback, and may be refused for a tab the page did not open itself.
  setTimeout(() => window.close(), inTab ? 1500 : 100);
}

/** Close a prompt whose decision was not taken. A tab is closed by the background. */
function closeNotApplied(): void {
  window.close();
  if (inTab)
    void Promise.resolve(chrome.runtime.sendMessage({ type: 'PROMPT_KEEPALIVE' })).catch(() => {});
}
</script>

<template>
  <div class="flex flex-col items-center p-4 gap-3 w-full max-w-md mx-auto">
    <!-- Icon + Title -->
    <div class="flex flex-col items-center gap-1.5">
      <div class="flex items-center justify-center size-10 rounded-full bg-primary/15">
        <ShieldAlert class="size-5 text-primary" />
      </div>
      <h1 class="text-sm font-semibold">{{ t('promptPermissionRequest') }}</h1>
    </div>

    <!-- Domain -->
    <div class="flex flex-col items-center gap-1.5 w-full">
      <div
        class="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-card border border-border w-full justify-center min-h-0"
      >
        <LockOpen
          v-if="isInsecureOrigin"
          class="size-4 text-destructive shrink-0"
          aria-hidden="true"
          data-testid="prompt-origin-insecure"
        />
        <Lock v-else class="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
        <!--
          Never truncate: everything that identifies a host lives in its suffix, so an
          ellipsis at the end hides the registrable domain. Long origins wrap and the
          window grows instead. The full origin is shown: a rule applies to this scheme,
          host and port only.
        -->
        <span
          class="text-sm font-medium min-w-0 break-all text-center"
          :title="origin"
          data-testid="prompt-origin"
          ><span
            :class="isInsecureOrigin ? 'text-destructive font-semibold' : 'text-muted-foreground'"
            >{{ originScheme }}</span
          >{{ originRest }}</span
        >
      </div>

      <p
        v-if="fromPrivateWindow"
        class="flex items-center gap-1.5 text-xs font-medium text-amber-500"
        data-testid="prompt-private-window"
      >
        <EyeOff class="size-3.5 shrink-0" aria-hidden="true" />
        {{ t('privateWindowRequest') }}
      </p>
      <p class="text-xs text-muted-foreground text-center">{{ t('promptWantsAccess') }}</p>
      <p
        v-if="identity"
        class="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0"
        data-testid="prompt-identity"
      >
        <UserRound class="size-3.5 shrink-0" aria-hidden="true" />
        <span v-if="identity.name" class="font-medium text-foreground truncate" dir="auto">{{
          revealInvisible(identity.name)
        }}</span>
        <span class="font-mono">{{ shortNpub(identity.pubkey) }}</span>
      </p>
    </div>

    <!-- Method info -->
    <div class="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-secondary/50 w-full min-h-0">
      <FileSignature class="size-4 text-muted-foreground shrink-0" />
      <div class="flex flex-col gap-0.5 min-w-0">
        <span class="text-sm font-medium">{{ getMethodLabel(method) }}</span>
        <span v-if="kind" class="text-xs text-muted-foreground" data-testid="prompt-kind">
          {{ t('promptEventKind', String(kind.kind)) }} ·
          <a
            :href="kind.registryUrl"
            class="underline underline-offset-2 hover:text-foreground"
            data-testid="prompt-kind-registry"
            @click.prevent="openDoc(kind.registryUrl)"
            >{{ kind.name ?? 'Registry of kinds'
            }}<ExternalLink class="inline size-3 ml-0.5 align-[-1px]" aria-hidden="true"
          /></a>
          <template v-if="kind.spec">
            ·
            <a
              :href="kind.spec.url"
              class="underline underline-offset-2 hover:text-foreground"
              data-testid="prompt-kind-spec"
              @click.prevent="openDoc(kind.spec.url)"
              >{{ kind.spec.label
              }}<ExternalLink class="inline size-3 ml-0.5 align-[-1px]" aria-hidden="true"
            /></a>
          </template>
        </span>
      </div>
      <Badge v-if="isGroup" class="ml-auto shrink-0">
        {{ t('promptRequestCount', String(requests.length)) }}
      </Badge>
    </div>

    <!-- What signing this kind means beyond the requesting site -->
    <div
      v-if="kind?.warning"
      role="note"
      class="flex gap-2 px-3 py-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 w-full min-h-0"
      data-testid="prompt-kind-warning"
      :data-warning="kind.warning"
    >
      <TriangleExclamationPoint class="size-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
      <div class="flex flex-col gap-1 min-w-0">
        <p class="text-xs">
          {{
            kind.warning === 'credential'
              ? t('promptKindWarningCredential')
              : t('promptKindWarningEverywhere')
          }}
        </p>
        <dl
          v-if="details.rows.length"
          class="grid grid-cols-[auto_1fr] gap-x-2 text-[11px] font-mono"
          data-testid="prompt-kind-details"
        >
          <template v-for="(entry, i) in details.rows" :key="i">
            <dt class="text-muted-foreground">{{ entry.name }}</dt>
            <dd class="break-all m-0">{{ revealInvisible(entry.value) }}</dd>
          </template>
          <template v-if="details.more > 0">
            <dt />
            <dd class="m-0 text-muted-foreground">+{{ details.more }}</dd>
          </template>
        </dl>
      </div>
    </div>

    <!-- Dated in the future: never covered by a standing approval, always asked -->
    <div
      v-if="futureDate"
      role="note"
      class="flex gap-2 px-3 py-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 w-full min-h-0"
      data-testid="prompt-future-warning"
    >
      <TriangleExclamationPoint class="size-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
      <p class="text-xs">{{ t('promptFutureDatedWarning', futureDate) }}</p>
    </div>

    <!-- Decrypting the user's own data (private lists, drafts, a wallet) -->
    <div
      v-if="isSelfDecrypt"
      role="note"
      class="flex gap-2 px-3 py-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 w-full min-h-0"
      data-testid="prompt-self-warning"
    >
      <TriangleExclamationPoint class="size-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
      <p class="text-xs">{{ t('promptDecryptSelfWarning') }}</p>
    </div>

    <!-- NIP-04/NIP-44: whose messages are encrypted or decrypted -->
    <ul
      v-if="peers.length"
      class="w-full flex flex-col gap-0.5 px-3 text-[11px] font-mono"
      data-testid="prompt-peers"
    >
      <li v-for="peer in peers" :key="peer.npub" class="flex justify-between gap-2">
        <span>{{ peer.npub }}</span>
        <span v-if="peer.count > 1" class="text-muted-foreground">×{{ peer.count }}</span>
      </li>
    </ul>

    <!-- Per-request pager (signEvent groups only) -->
    <div v-if="canReviewIndividually" class="flex items-center gap-1 w-full shrink-0">
      <Button
        variant="ghost"
        size="icon"
        class="size-7 shrink-0"
        :disabled="pageIndex === 0"
        :aria-label="t('promptPreviousRequest')"
        @click="step(-1)"
      >
        <ChevronLeft class="size-3.5" />
      </Button>
      <span
        class="flex-1 text-center text-xs text-muted-foreground"
        :class="{ 'line-through': isCurrentSkipped }"
      >
        {{ t('promptRequestPager', String(pageIndex + 1), String(requests.length)) }}
      </span>
      <Button
        variant="ghost"
        size="icon"
        class="size-7 shrink-0"
        :disabled="pageIndex >= requests.length - 1"
        :aria-label="t('promptNextRequest')"
        @click="step(1)"
      >
        <ChevronRight class="size-3.5" />
      </Button>
      <Button variant="outline" size="sm" class="h-7 shrink-0" @click="toggleSkip">
        {{ isCurrentSkipped ? t('promptIncludeRequest') : t('promptSkipRequest') }}
      </Button>
    </div>

    <!-- Every request of a group, so a decision never covers one the user did not see -->
    <ol
      v-if="canReviewIndividually"
      class="w-full max-h-28 overflow-auto flex flex-col gap-0.5 text-[11px]"
      data-testid="prompt-members"
    >
      <li v-for="(r, i) in requests" :key="r.requestId">
        <button
          type="button"
          class="w-full text-left px-2 py-0.5 rounded font-mono truncate hover:bg-accent"
          :class="{
            'bg-secondary': i === pageIndex,
            'line-through text-muted-foreground': skipped.includes(r.requestId),
          }"
          @click="pageIndex = i"
        >
          {{ i + 1 }}. {{ memberSummary(r) }}
        </button>
      </li>
    </ol>

    <!-- Raw message (signEvent only), collapsible -->
    <div v-if="isSignEvent && currentEvent != null" class="w-full flex flex-col gap-1.5 min-h-0">
      <Button
        variant="ghost"
        size="sm"
        class="w-full justify-between h-8 text-xs text-muted-foreground hover:text-foreground"
        @click="rawMessageExpanded = !rawMessageExpanded"
      >
        <span>{{
          rawMessageExpanded ? t('promptHideRawMessage') : t('promptViewRawMessage')
        }}</span>
        <ChevronDown v-if="!rawMessageExpanded" class="size-3.5 shrink-0" />
        <ChevronUp v-else class="size-3.5 shrink-0" />
      </Button>
      <div
        v-show="rawMessageExpanded"
        class="rounded-lg border border-border bg-card overflow-auto max-h-32 min-h-0 json-pre"
        :class="{ 'opacity-50': isCurrentSkipped }"
      >
        <pre class="p-3 text-xs whitespace-pre-wrap wrap-break-word m-0"><span
          v-for="(tok, i) in rawEventTokens"
          :key="i"
          :class="'json-' + tok.type"
        >{{ tok.text }}</span></pre>
      </div>
    </div>

    <Separator class="shrink-0" />

    <!-- The decision reached a background with nothing waiting for it. -->
    <div v-if="notApplied" class="flex flex-col gap-2 w-full" data-testid="prompt-not-applied">
      <p class="flex items-start gap-1.5 text-xs text-amber-500" role="status">
        <TriangleExclamationPoint class="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
        {{ t('promptNoLongerPending') }}
      </p>
      <Button variant="outline" class="w-full" @click="closeNotApplied">{{ t('close') }}</Button>
    </div>

    <!-- Decision buttons. Not `disabled` while unarmed: a disabled button cannot hold focus. -->
    <div
      v-else
      class="grid grid-cols-2 gap-2 w-full shrink-0 transition-opacity"
      :class="{ 'opacity-60': !armed }"
      data-testid="prompt-decisions"
      :data-armed="armed"
      @pointerdown.capture="notePress"
      @keydown.capture="notePress"
    >
      <Button
        v-if="allowAlwaysOffered"
        variant="default"
        class="w-full"
        :aria-disabled="!armed"
        @click="respond('allow_always')"
      >
        {{ t('promptAllowAlways') }}
      </Button>
      <Button
        variant="outline"
        class="w-full"
        :aria-disabled="!armed"
        @click="respond('allow_once')"
      >
        {{ t('promptAllowOnce') }}
      </Button>
      <Button
        ref="denyOnceButton"
        variant="outline"
        class="w-full"
        :aria-disabled="!armed"
        @click="respond('deny_once')"
      >
        {{ t('promptDenyOnce') }}
      </Button>
      <Button
        v-if="denyAlwaysOffered"
        variant="destructive"
        class="w-full"
        :aria-disabled="!armed"
        @click="respond('deny_always')"
      >
        {{ t('promptDenyAlways') }}
      </Button>
    </div>
    <div class="flex flex-col gap-0.5 w-full shrink-0">
      <p v-if="isGroup" class="text-[10px] text-muted-foreground text-center w-full">
        {{ t('promptAppliesToGroup') }}
      </p>
      <p
        v-if="skipped.length > 0"
        class="text-[10px] text-muted-foreground text-center w-full italic"
      >
        {{ t('promptSkippedNote') }}
      </p>
      <p
        v-if="isSignEvent && eventKind !== null && allowAlwaysOffered"
        class="text-[10px] text-muted-foreground text-center w-full"
      >
        {{ t('promptAllowAlwaysForKindHint') }}
      </p>
    </div>
  </div>
</template>
