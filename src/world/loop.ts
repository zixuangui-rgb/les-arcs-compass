/**
 * Draws on demand. Nothing runs while the picture is still: no permanent animation loop exists,
 * a frame is only ever requested by invalidate() or by a movement that has not finished.
 */
export interface LoopHost {
  requestFrame(run: (now: number) => void): number;
  cancelFrame(id: number): void;
  hidden(): boolean;
}

export interface LoopOptions {
  /** Advance every animation to `now`; true while something still moves. */
  step(now: number): boolean;
  render(now: number, moving: boolean): void;
  host?: LoopHost;
}

const browser: LoopHost = {
  requestFrame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  hidden: () => document.hidden
};

export class RenderLoop {
  private dirty = false;
  private raf: number | null = null;
  private frames = 0;
  private stopped = false;
  private readonly host: LoopHost;

  constructor(private readonly options: LoopOptions) {
    this.host = options.host ?? browser;
  }

  invalidate(): void {
    this.dirty = true;
    this.schedule();
  }

  /** Call on visibilitychange: hidden cancels at once, visible draws what was missed. */
  visibilityChanged(): void {
    if (this.host.hidden()) this.cancel();
    else if (this.dirty) this.schedule();
  }

  /** Lost context: nothing is drawn until resume(). */
  pause(): void {
    this.stopped = true;
    this.cancel();
  }

  resume(): void {
    this.stopped = false;
    this.invalidate();
  }

  /** Frames drawn so far. Must not grow while the picture is still. */
  getFrameCount(): number {
    return this.frames;
  }

  get running(): boolean {
    return this.raf !== null;
  }

  private schedule(): void {
    if (this.raf === null && !this.stopped && !this.host.hidden()) this.raf = this.host.requestFrame(this.tick);
  }

  private cancel(): void {
    if (this.raf === null) return;
    this.host.cancelFrame(this.raf);
    this.raf = null;
    // The cancelled frame is still owed.
    this.dirty = true;
  }

  private readonly tick = (now: number): void => {
    this.raf = null;
    const moving = this.options.step(now);
    // Cleared first, so that an invalidate() from inside render() is not lost.
    this.dirty = false;
    this.frames++;
    this.options.render(now, moving);
    if (moving || this.dirty) this.schedule();
  };
}
