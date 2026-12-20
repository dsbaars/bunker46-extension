import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { PromptArming, PROMPT_ARM_DELAY_MS } from './prompt-arming';

describe('PromptArming', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const onChange = vi.fn();
    const arming = new PromptArming({ now: () => Date.now(), onChange });
    return { arming, onChange };
  }

  it('arms only after being visible and focused for the whole delay', () => {
    const { arming, onChange } = setup();
    arming.setVisible(true);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS * 2);
    expect(arming.armed).toBe(false);

    arming.setFocused(true);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS - 1);
    expect(arming.armed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(arming.armed).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('starts the wait again after losing focus or visibility', () => {
    const { arming, onChange } = setup();
    arming.setVisible(true);
    arming.setFocused(true);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS - 100);
    arming.setFocused(false);
    arming.setFocused(true);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS - 100);
    expect(arming.armed).toBe(false);
    vi.advanceTimersByTime(100);
    expect(arming.armed).toBe(true);

    arming.setVisible(false);
    expect(arming.armed).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('refuses decisions before it is armed', () => {
    const { arming } = setup();
    arming.setVisible(true);
    arming.setFocused(true);
    arming.notePressStart();
    expect(arming.mayDecide()).toBe(false);
    expect(arming.mayDecide()).toBe(false);
  });

  it('refuses a press that began before arming, even when its click comes after', () => {
    const { arming } = setup();
    arming.setVisible(true);
    arming.setFocused(true);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS - 10);
    arming.notePressStart();
    vi.advanceTimersByTime(20);
    expect(arming.armed).toBe(true);
    expect(arming.mayDecide()).toBe(false);
  });

  it('accepts a press that began after arming, and a click without a press', () => {
    const { arming } = setup();
    arming.setVisible(true);
    arming.setFocused(true);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS);
    arming.notePressStart();
    expect(arming.mayDecide()).toBe(true);
    // Assistive technology or element.click(): no pointerdown or keydown first.
    expect(arming.mayDecide()).toBe(true);
  });

  it('a key press starts the wait again, so typing keeps the prompt unarmed', () => {
    const { arming, onChange } = setup();
    arming.setVisible(true);
    arming.setFocused(true);
    // Typing faster than the delay never lets it arm.
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS - 50);
      arming.restart();
    }
    expect(arming.armed).toBe(false);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS);
    expect(arming.armed).toBe(true);

    // Once armed, a key press disarms it again until the next quiet moment.
    arming.restart();
    expect(arming.armed).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
    arming.notePressStart();
    expect(arming.mayDecide()).toBe(false);
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS);
    expect(arming.armed).toBe(true);
  });

  it('a key press does not arm a prompt that is not focused', () => {
    const { arming } = setup();
    arming.setVisible(true);
    arming.restart();
    vi.advanceTimersByTime(PROMPT_ARM_DELAY_MS * 2);
    expect(arming.armed).toBe(false);
  });
});
