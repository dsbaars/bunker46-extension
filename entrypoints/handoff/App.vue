<script lang="ts" setup>
/**
 * Confirmation before a nostrconnect: link clicked on a web page goes to the user's Bunker46
 * (lib/handoff.ts). It shows the one thing the bunker cannot know, the site the link came
 * from, next to what the link claims about itself.
 */
import { computed, nextTick, onMounted, ref } from 'vue';
import Button from '@/components/ui/Button.vue';
import { EyeOff, Lock, LockOpen, PlugZap, TriangleExclamationPoint } from '@lucide/vue';
import { getMethodLabel, t } from '@/lib/i18n';
import { claimedUrlMatchesOrigin, describePerm } from '@/lib/handoff';
import { kindInfo } from '@/lib/kinds';
import type { NostrConnectRequest } from '@/lib/nostrconnect';
import { PromptArming } from '@/lib/prompt-arming';
import { isTabSurface } from '@/lib/prompt-surface';
import { revealInvisible } from '@/lib/reveal-invisible';

type Handoff = {
  origin: string;
  /** Clicked in a private window; this page opens in a normal one. */
  incognito?: boolean;
  request: NostrConnectRequest | null;
  target: string | null;
};

const handoff = ref<Handoff | null>(null);
const loaded = ref(false);
const decided = ref(false);
const inTab = isTabSurface(window.location.search);

const origin = computed(() => handoff.value?.origin ?? '');
const isInsecureOrigin = computed(() => origin.value.startsWith('http://'));
const originScheme = computed(() => /^[a-z]+:\/\//.exec(origin.value)?.[0] ?? '');
const originRest = computed(() => origin.value.slice(originScheme.value.length));
const request = computed(() => handoff.value?.request ?? null);
const urlMismatch = computed(
  () => !!request.value?.url && !claimedUrlMatchesOrigin(request.value.url, origin.value)
);

/** Requested permissions with the labels and kind names the prompt uses. */
const perms = computed(() =>
  (request.value?.perms ?? []).map((perm) => {
    const described = describePerm(perm);
    if ('raw' in described) return { label: revealInvisible(described.raw), spec: undefined };
    const info = described.kind !== undefined ? kindInfo(described.kind) : undefined;
    return {
      label: info?.name
        ? `${getMethodLabel(described.method)} · ${info.name}`
        : getMethodLabel(described.method),
      spec: info?.spec?.label,
    };
  })
);

/** Same guard as the permission prompt: no decision from input meant for the page. */
const armed = ref(false);
const arming = new PromptArming({ onChange: (value) => (armed.value = value) });
window.addEventListener('focus', () => arming.setFocused(true));
window.addEventListener('blur', () => arming.setFocused(false));
document.addEventListener('visibilitychange', () =>
  arming.setVisible(document.visibilityState === 'visible')
);
// As in the prompt: keys typed into the page this confirmation opened over must not reach
// "Open" and press it, so any key other than Enter or Space starts the wait again.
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
/** Holds the initial focus, so a stray Enter cancels. */
const cancelButton = ref<{ $el?: HTMLElement } | null>(null);

function respond(decision: 'open' | 'cancel'): void {
  if (decided.value) return;
  if (decision === 'open' && !arming.mayDecide()) return;
  decided.value = true;
  void Promise.resolve(chrome.runtime.sendMessage({ type: 'HANDOFF_RESPONSE', decision })).catch(
    () => {}
  );
  // A tab is closed by the background; closing it from here is only a fallback.
  setTimeout(() => window.close(), inTab ? 1500 : 100);
}

function resizeWindowToContent(): void {
  if (inTab) return;
  try {
    const frameHeight = window.outerHeight - window.innerHeight;
    const height = Math.min(
      Math.max(document.documentElement.scrollHeight + frameHeight, 280),
      680
    );
    chrome.windows?.getCurrent?.((win: { id?: number } | null) => {
      if (win?.id != null) chrome.windows?.update?.(win.id, { height: Math.round(height) });
    });
  } catch {
    /* ignore */
  }
}

onMounted(async () => {
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'GET_HANDOFF' })) as
      { handoff?: Handoff | null } | undefined;
    handoff.value = res?.handoff ?? null;
  } catch {
    handoff.value = null;
  }
  loaded.value = true;
  await nextTick();
  resizeWindowToContent();
  cancelButton.value?.$el?.focus();
  arming.setVisible(document.visibilityState === 'visible');
  arming.setFocused(document.hasFocus());
});
</script>

<template>
  <div class="flex flex-col items-center p-4 gap-3 w-full max-w-md mx-auto">
    <div class="flex flex-col items-center gap-1.5">
      <div class="flex items-center justify-center size-10 rounded-full bg-primary/15">
        <PlugZap class="size-5 text-primary" />
      </div>
      <h1 class="text-sm font-semibold">{{ t('handoffTitle') }}</h1>
    </div>

    <p
      v-if="loaded && !request"
      class="text-xs text-muted-foreground text-center"
      data-testid="handoff-expired"
    >
      {{ t('handoffExpired') }}
    </p>

    <template v-if="request">
      <!-- Where the link really came from: reported by the browser, not by the page -->
      <div class="flex flex-col items-center gap-1.5 w-full">
        <div
          class="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-card border border-border w-full justify-center min-h-0"
        >
          <LockOpen
            v-if="isInsecureOrigin"
            class="size-4 text-destructive shrink-0"
            aria-hidden="true"
          />
          <Lock v-else class="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
          <span
            class="text-sm font-medium min-w-0 break-all text-center"
            :title="origin"
            data-testid="handoff-origin"
            ><span
              :class="isInsecureOrigin ? 'text-destructive font-semibold' : 'text-muted-foreground'"
              >{{ originScheme }}</span
            >{{ originRest }}</span
          >
        </div>
        <p
          v-if="handoff?.incognito"
          class="flex items-center gap-1.5 text-xs font-medium text-amber-500"
          data-testid="handoff-private-window"
        >
          <EyeOff class="size-3.5 shrink-0" aria-hidden="true" />
          {{ t('privateWindowRequest') }}
        </p>
        <p class="text-xs text-muted-foreground text-center">{{ t('handoffWantsToConnect') }}</p>
      </div>

      <!-- What the link says about itself: chosen by the page -->
      <div
        class="flex flex-col gap-1 px-3 py-2.5 rounded-lg bg-secondary/50 w-full min-h-0"
        data-testid="handoff-claim"
      >
        <span class="text-[11px] text-muted-foreground">{{ t('handoffClaimedApp') }}</span>
        <span class="text-sm font-medium break-all" dir="auto">{{
          request.name ? revealInvisible(request.name) : t('handoffUnnamed')
        }}</span>
        <span v-if="request.url" class="text-xs font-mono break-all text-muted-foreground">{{
          revealInvisible(request.url)
        }}</span>
        <p
          v-if="urlMismatch"
          class="flex items-center gap-1.5 text-xs text-amber-500"
          data-testid="handoff-url-mismatch"
        >
          <TriangleExclamationPoint class="size-3.5 shrink-0" aria-hidden="true" />
          {{ t('handoffUrlMismatch') }}
        </p>
      </div>

      <div v-if="perms.length" class="w-full flex flex-col gap-1 px-1" data-testid="handoff-perms">
        <span class="text-[11px] text-muted-foreground">{{ t('handoffPerms') }}</span>
        <ul class="flex flex-col gap-0.5 text-xs">
          <li v-for="(perm, i) in perms" :key="i" class="flex justify-between gap-2">
            <span class="break-all">{{ perm.label }}</span>
            <span v-if="perm.spec" class="text-muted-foreground shrink-0">{{ perm.spec }}</span>
          </li>
        </ul>
      </div>

      <div class="w-full flex flex-col gap-1 px-1">
        <span class="text-[11px] text-muted-foreground">{{ t('handoffRelays') }}</span>
        <ul class="flex flex-col gap-0.5 text-[11px] font-mono" data-testid="handoff-relays">
          <li v-for="relay in request.relays" :key="relay" class="break-all">
            {{ revealInvisible(relay) }}
          </li>
        </ul>
      </div>

      <div v-if="handoff?.target" class="w-full flex flex-col gap-1 px-1">
        <span class="text-[11px] text-muted-foreground">{{ t('handoffOpensIn') }}</span>
        <span class="text-xs font-mono break-all" data-testid="handoff-target">{{
          handoff.target
        }}</span>
      </div>
    </template>

    <!-- Not `disabled` while unarmed: a disabled button cannot hold focus. -->
    <div
      class="grid grid-cols-2 gap-2 w-full shrink-0 transition-opacity mt-1"
      :class="{ 'opacity-60': request && !armed }"
      data-testid="handoff-decisions"
      :data-armed="armed"
      @pointerdown.capture="notePress"
      @keydown.capture="notePress"
    >
      <Button ref="cancelButton" variant="outline" class="w-full" @click="respond('cancel')">
        {{ request ? t('cancel') : t('close') }}
      </Button>
      <Button
        v-if="request && handoff?.target"
        variant="default"
        class="w-full"
        :aria-disabled="!armed"
        @click="respond('open')"
      >
        {{ t('handoffOpen') }}
      </Button>
    </div>
  </div>
</template>
