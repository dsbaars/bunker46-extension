import type { Event, Filter } from 'nostr-tools';
import type { SubCloser, SubscribeManyParams } from 'nostr-tools/abstract-pool';

type Subscriber = {
  subscribe(relays: string[], filter: Filter, params: SubscribeManyParams): SubCloser;
};

/** NIP-01: of two versions of a replaceable event, the newer wins, and on a tie the lower id. */
function newer(a: Event, b: Event | null): boolean {
  if (!b) return true;
  return a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);
}

/**
 * The newest event matching `filter` that the relays deliver before all of them have finished
 * (EOSE, closed or failed), or before `deadlineMs` has passed, whichever comes first. One slow
 * relay can delay the answer to the deadline, but never throw away what the others already
 * sent. The pool has verified each event and checked it against the filter.
 */
export function newestEventWithin(
  pool: Subscriber,
  relays: string[],
  filter: Filter,
  deadlineMs: number
): Promise<Event | null> {
  return new Promise((resolve) => {
    let best: Event | null = null;
    let done = false;
    let sub: SubCloser | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        sub?.close();
      } catch {
        /* already closed */
      }
      resolve(best);
    };
    const timer = setTimeout(finish, deadlineMs);
    try {
      sub = pool.subscribe(relays, filter, {
        onevent: (event) => {
          if (newer(event, best)) best = event;
        },
        oneose: finish,
        onclose: finish,
      });
    } catch {
      finish();
    }
    if (done) sub?.close();
  });
}
