/**
 * Keeps the permission prompt from being decided by input that was meant for something else.
 *
 * A page can request a permission at a moment it chooses: on the first keystroke in its own
 * form, or between the two clicks of a double-click it asked for. The prompt then opens
 * focused, under the cursor or the keyboard, and the next click or Enter would decide it
 * (keyjacking, double-click-jacking). Browsers guard their own dialogs the same way, for
 * example Firefox's security.dialog_enable_delay.
 *
 * Decisions count only once the prompt has been visible and focused for `delayMs` without a
 * break; losing focus or visibility starts the wait again, and so does every key press that is
 * not itself a decision (restart()). Someone still typing into the page underneath therefore
 * cannot Tab their way to "Allow Always" and press it with the Enter that ends their input. A
 * press (pointerdown or keydown) that began before the prompt was armed does not count either,
 * even if its click arrives afterwards. A click with no press before it (assistive technology,
 * `element.click()`) counts once the prompt is armed.
 */

export const PROMPT_ARM_DELAY_MS = 750;

type Timer = unknown;

export type PromptArmingOptions = {
  delayMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  onChange?: (armed: boolean) => void;
};

export class PromptArming {
  private readonly delayMs: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => Timer;
  private readonly clearTimer: (timer: Timer) => void;
  private readonly onChange: (armed: boolean) => void;

  private focused = false;
  private visible = false;
  private timer: Timer | null = null;
  private armedAt: number | null = null;
  private pressStartedAt: number | null = null;

  constructor(opts: PromptArmingOptions = {}) {
    this.delayMs = opts.delayMs ?? PROMPT_ARM_DELAY_MS;
    this.now = opts.now ?? (() => performance.now());
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.onChange = opts.onChange ?? (() => {});
  }

  get armed(): boolean {
    return this.armedAt !== null;
  }

  setFocused(focused: boolean): void {
    this.focused = focused;
    this.update();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.update();
  }

  /**
   * Starts the wait again. Call on every key press that is not itself a decision: typing, Tab,
   * arrows. Only Enter and Space, which press the focused button, are left out.
   */
  restart(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.armedAt !== null) {
      this.armedAt = null;
      this.onChange(false);
    }
    this.update();
  }

  /** Call on pointerdown and keydown of the decision controls. */
  notePressStart(): void {
    this.pressStartedAt = this.now();
  }

  /**
   * Whether the click that is being handled may decide the prompt. Consumes the press it
   * belongs to.
   */
  mayDecide(): boolean {
    const pressStartedAt = this.pressStartedAt;
    this.pressStartedAt = null;
    if (this.armedAt === null) return false;
    return pressStartedAt === null || pressStartedAt >= this.armedAt;
  }

  private update(): void {
    if (this.focused && this.visible) {
      if (this.armedAt !== null || this.timer !== null) return;
      this.timer = this.setTimer(() => {
        this.timer = null;
        this.armedAt = this.now();
        this.onChange(true);
      }, this.delayMs);
      return;
    }
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.armedAt !== null) {
      this.armedAt = null;
      this.onChange(false);
    }
  }
}
