import type { PetLayout } from '../shared/types';

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
type Display = { bounds: Rect; workArea: Rect };
type Displays = () => readonly Display[];
type Move = (x: number, y: number) => void;
type Edge = 'left' | 'right' | 'bottom';
interface Frame {
  bounds: Rect;
  cursor: Point;
  layout: PetLayout;
  preferences: { idleWanderRange?: number; edgePeek?: boolean; reducedMotion: boolean };
  idle: boolean;
  interactive: boolean;
  displays: Displays;
  move: Move;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;
const painted = (position: Point, v: Rect): Rect => ({
  x: position.x + v.x, y: position.y + v.y, width: v.width, height: v.height,
});
const overlaps = (a: Rect, b: Rect) =>
  a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y;

/** Identify the display from the painted content, not the transparent margins. */
function nearest(rect: Rect, displays: readonly Display[]) {
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  let distance = Infinity, found: Display | undefined;
  for (const display of displays) {
    const area = display.workArea;
    const d = Math.hypot(x - clamp(x, area.x, right(area)), y - clamp(y, area.y, bottom(area)));
    if (d < distance) { found = display; distance = d; }
  }
  return found;
}

function fits(position: Point, visible: Rect, area: Rect): Point {
  return {
    x: Math.round(clamp(position.x, area.x - visible.x, right(area) - right(visible))),
    y: Math.round(clamp(position.y, area.y - visible.y, bottom(area) - bottom(visible))),
  };
}

const sameArea = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

interface Excursion {
  anchor: Point;
  target: Point;
  area: Rect;
  range: number;
  started: number;
  duration: number;
  lastCheck: number;
  pausedAt?: number;
}

/** A reversible excursion in logical DIPs, driven by the existing cursor stream. */
export class IdlePlacement {
  private now: () => number;
  private trip?: Excursion;
  private dock?: { edge: Edge; area: Rect };
  private nextAt?: number;
  private direction = -1;

  constructor(now = () => performance.now()) { this.now = now; }

  get transient() { return !!this.trip; }

  /** An always-on-top window must not draw or receive clicks over the taskbar. */
  clip(bounds: Rect): string {
    if (!this.dock || !this.trip) return '';
    const area = this.trip.area;
    const margins = [area.y - bounds.y, right(bounds) - right(area), bottom(bounds) - bottom(area), area.x - bounds.x];
    return 'inset(' + margins.map(v => Math.max(0, v) + 'px').join(' ') + ')';
  }

  /** The remembered foot anchor stays fixed even when quit occurs mid-trip. */
  savedPosition(bounds: Point, layout?: PetLayout | null): Point {
    if (!this.trip || !layout) return { x: bounds.x, y: bounds.y };
    const { anchor } = this.trip;
    return { x: Math.round(anchor.x - layout.anchorX), y: Math.round(anchor.y - layout.anchorY) };
  }

  private stop() {
    this.trip = undefined;
    this.nextAt = undefined;
  }

  private restore(layout: PetLayout | null, move: Move) {
    const home = this.trip && layout && this.savedPosition(this.trip.anchor, layout);
    this.stop();
    if (home) move(home.x, home.y);
  }

  reset(layout: PetLayout | null, move: Move) {
    this.dock = undefined;
    this.restore(layout, move);
  }

  /** A growing bubble or changed scale must be fitted from the durable anchor.
   * The visible rectangle alone varies slightly even while standing still. */
  restoreIfNeeded(old: PetLayout | null, next: PetLayout, move: Move) {
    if (!old || next.overlay || old.anchorX !== next.anchorX || old.anchorY !== next.anchorY ||
        old.width !== next.width || old.height !== next.height) this.restore(old, move);
  }

  /** Only a manual drag can dock. A restored position near a boundary cannot. */
  drag(next: Point, layout: PetLayout | null, enabled: boolean | undefined, displays: Displays) {
    this.stop();
    this.dock = undefined;
    if (!enabled || !layout) return;
    const rect = painted(next, layout.visible), area = nearest(rect, displays())?.workArea;
    if (!area) return;
    let edge: Edge | undefined;
    if (Math.abs(bottom(area) - bottom(rect)) <= 3) edge = 'bottom';
    else if (Math.abs(area.x - rect.x) <= 3) edge = 'left';
    else if (Math.abs(right(area) - right(rect)) <= 3) edge = 'right';
    if (edge) this.dock = { edge, area: { ...area } };
  }

  private begin(frame: Frame, now: number, range: number) {
    const { bounds, layout, displays } = frame, v = layout.visible;
    const screens = displays(), display = nearest(painted(bounds, v), screens);
    if (!display) return;
    const area = display.workArea;
    if (this.dock && !sameArea(this.dock.area, area)) {
      this.dock = undefined;
      return;
    }
    // Leave native rounding and small changes in the breathing pose alone.
    // Clamping every excursion to the latest pose would gradually shift home.
    const safe = fits(bounds, v, area);
    const home = Math.abs(safe.x - bounds.x) > 4 || Math.abs(safe.y - bounds.y) > 4 ? safe : bounds;
    const target = { x: home.x, y: home.y };
    let duration: number;
    if (this.dock) {
      const { edge } = this.dock;
      if (edge === 'bottom') target.y = Math.round(bottom(area) - v.y - v.height * .64);
      if (edge === 'left') target.x = Math.round(area.x - v.x - v.width * .36);
      if (edge === 'right') target.x = Math.round(right(area) - v.x - v.width * .64);
      const peek = painted(target, v);
      if (screens.some(other => other !== display && overlaps(peek, other.bounds))) {
        this.dock = undefined;
        return;
      }
      duration = 360;
    } else {
      const roomLeft = home.x + v.x - area.x, roomRight = right(area) - home.x - right(v);
      if (roomLeft < range && roomRight > roomLeft) this.direction = 1;
      else if (roomRight < range && roomLeft > roomRight) this.direction = -1;
      target.x = fits({ x: home.x + this.direction * range, y: home.y }, v, area).x;
      if (Math.abs(target.x - home.x) < 8) return;
      this.direction *= -1;
      duration = 2200 + Math.abs(target.x - home.x) * 16;
    }
    this.trip = {
      anchor: { x: home.x + layout.anchorX, y: home.y + layout.anchorY },
      target, area: { ...area }, range, duration, started: now, lastCheck: now,
    };
  }

  private checkDisplay(frame: Frame, trip: Excursion, now: number) {
    if (now - trip.lastCheck < 1000) return true;
    trip.lastCheck = now;
    const v = frame.layout.visible, screens = frame.displays();
    const home = this.savedPosition(frame.bounds, frame.layout);
    const display = nearest(painted(home, v), screens);
    if (!display) { this.reset(frame.layout, frame.move); return false; }
    const safe = fits(home, v, display.workArea), target = painted(trip.target, v);
    const blocked = screens.some(other => other !== display && overlaps(target, other.bounds));
    if (blocked || !sameArea(trip.area, display.workArea) ||
        Math.abs(safe.x - home.x) > 4 || Math.abs(safe.y - home.y) > 4) {
      this.stop();
      this.dock = undefined;
      frame.move(safe.x, safe.y);
      return false;
    }
    return true;
  }

  tick(frame: Frame) {
    const { bounds, layout, preferences, cursor, move } = frame;
    const range = clamp(preferences.idleWanderRange || 0, 0, 240);
    if (!preferences.edgePeek && this.dock) { this.reset(layout, move); return; }
    const trip = this.trip;
    if (preferences.reducedMotion || (!this.dock && (!range || (trip && trip.range !== range))) ||
        layout.overlay || !frame.idle) {
      this.restore(layout, move);
      return;
    }
    const now = this.now(), rect = painted(bounds, layout.visible);
    if (trip && !this.checkDisplay(frame, trip, now)) return;
    // Stop under the pointer, so the pet cannot evade a click or drag.
    if (frame.interactive || (cursor.x >= rect.x - 12 && cursor.x <= right(rect) + 12 &&
        cursor.y >= rect.y - 12 && cursor.y <= bottom(rect) + 12)) {
      this.nextAt = undefined;
      if (trip) trip.pausedAt ??= now;
      return;
    }
    if (!trip) {
      this.nextAt ??= now + (this.dock ? 1000 : 6500);
      if (now < this.nextAt) return;
      this.nextAt = undefined;
      this.begin(frame, now, range);
      return;
    }
    if (trip.pausedAt !== undefined) {
      trip.started += now - trip.pausedAt;
      trip.pausedAt = undefined;
    }
    const home = this.savedPosition(bounds, layout);
    const elapsed = now - trip.started;
    const remaining = trip.duration * 2 + 1500 - elapsed;
    if (!this.dock && remaining <= 0) {
      this.restore(layout, move);
      // Leave room for the nap, watering or guitar at the end of a 30s idle period.
      this.nextAt = trip.started + 30_000;
      return;
    }
    const t = clamp((this.dock ? elapsed : Math.min(elapsed, remaining)) / trip.duration, 0, 1);
    const eased = t * t * (3 - 2 * t);
    const x = Math.round(home.x + (trip.target.x - home.x) * eased);
    const y = Math.round(home.y + (trip.target.y - home.y) * eased);
    // Native DPI conversion may differ by one DIP. Avoid an endless move loop.
    if (Math.abs(x - bounds.x) > 1 || Math.abs(y - bounds.y) > 1) move(x, y);
  }
}
