import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { KEEPALIVE_INTERVAL_MS, PendingKeepalive, startKeepalive } from '@/lib/keepalive';

describe('startKeepalive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pings well within the 30 s idle timeout', () => {
    expect(KEEPALIVE_INTERVAL_MS).toBeLessThanOrEqual(15_000);
  });

  it('pings every interval until stopped', () => {
    const ping = vi.fn();
    const stop = startKeepalive(ping, { intervalMs: 10_000, maxMs: 600_000 });

    vi.advanceTimersByTime(9_999);
    expect(ping).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ping).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20_000);
    expect(ping).toHaveBeenCalledTimes(3);

    stop();
    vi.advanceTimersByTime(60_000);
    expect(ping).toHaveBeenCalledTimes(3);
  });

  it('stops by itself at the bound', () => {
    const ping = vi.fn();
    startKeepalive(ping, { intervalMs: 10_000, maxMs: 35_000 });
    vi.advanceTimersByTime(120_000);
    expect(ping).toHaveBeenCalledTimes(3);
  });

  it('can be stopped more than once', () => {
    const stop = startKeepalive(vi.fn(), { maxMs: 1_000 });
    stop();
    expect(() => stop()).not.toThrow();
  });
});

describe('PendingKeepalive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function make(maxMs = 300_000) {
    const ping = vi.fn();
    const onTick = vi.fn();
    const keepalive = new PendingKeepalive({ ping, onTick, intervalMs: 10_000, maxMs });
    return { keepalive, ping, onTick };
  }

  it('does nothing while no request is pending', () => {
    const { ping } = make();
    vi.advanceTimersByTime(60_000);
    expect(ping).not.toHaveBeenCalled();
  });

  it('pings once per interval however many requests are pending', () => {
    const { keepalive, ping, onTick } = make();
    keepalive.begin('a');
    keepalive.begin('b');

    vi.advanceTimersByTime(10_000);
    expect(ping).toHaveBeenCalledTimes(1);
    expect(onTick).toHaveBeenLastCalledWith(['a', 'b']);

    keepalive.end('a');
    vi.advanceTimersByTime(10_000);
    expect(ping).toHaveBeenCalledTimes(2);
    expect(onTick).toHaveBeenLastCalledWith(['b']);
  });

  it('stops once the last request ends, and starts again with the next one', () => {
    const { keepalive, ping } = make();
    keepalive.begin('a');
    keepalive.end('a');
    vi.advanceTimersByTime(60_000);
    expect(ping).not.toHaveBeenCalled();

    keepalive.begin('b');
    vi.advanceTimersByTime(10_000);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('counts each request for at most maxMs from its start', () => {
    const { keepalive, ping, onTick } = make(25_000);
    keepalive.begin('stuck');
    vi.advanceTimersByTime(20_000);
    keepalive.begin('fresh');
    expect(ping).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(10_000); // t=30 s: "stuck" is past its bound
    expect(onTick).toHaveBeenLastCalledWith(['fresh']);
    expect(keepalive.pending).toEqual(['fresh']);

    vi.advanceTimersByTime(30_000); // "fresh" expires at t=45 s
    expect(keepalive.pending).toEqual([]);
    const pings = ping.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(ping).toHaveBeenCalledTimes(pings);
  });

  it('ignores the end of a request it does not know', () => {
    const { keepalive, ping } = make();
    keepalive.begin('a');
    keepalive.end('unknown');
    vi.advanceTimersByTime(10_000);
    expect(ping).toHaveBeenCalledTimes(1);
  });
});
