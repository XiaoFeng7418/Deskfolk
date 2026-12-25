import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IdlePlacement } from './idle-placement.ts';

function fixture() {
  let now = 0, queries = 0;
  const placement = new IdlePlacement(() => now);
  const screens = [{
    bounds: { x: 0, y: 0, width: 1200, height: 900 },
    workArea: { x: 0, y: 0, width: 1200, height: 860 },
  }];
  // The transparent top/side margins must be allowed off screen.
  const bounds = { x: 380, y: 270, width: 400, height: 460 };
  const frame = {
    bounds, cursor: { x: 20, y: 50 }, idle: true, interactive: false,
    layout: { width: 400, height: 460, anchorX: 200.25, anchorY: 440.5,
      visible: { x: 110, y: 240, width: 180, height: 200 }, overlay: false },
    preferences: { idleWanderRange: 160, edgePeek: true, reducedMotion: false },
    displays: () => { queries++; return screens; },
    move: (x: number, y: number) => {
      assert.ok(Number.isInteger(x) && Number.isInteger(y));
      Object.assign(bounds, { x, y });
    },
  };
  const tick = (...times: number[]) => {
    for (const time of times) { now = time; placement.tick(frame); }
  };
  const drag = (x: number, y: number) => {
    placement.drag({ x, y }, frame.layout, frame.preferences.edgePeek, frame.displays);
    frame.move(x, y);
  };
  return { placement, tick, drag, frame, bounds, screens, queries: () => queries };
}

test('placement is inert by default, in reduced motion and outside pure idle', () => {
  const { frame, bounds, tick, queries } = fixture();
  frame.preferences.idleWanderRange = 0;
  tick(0, 7000, 12000);
  frame.preferences.idleWanderRange = 240;
  frame.preferences.reducedMotion = true;
  tick(14000, 21000, 26000);
  frame.preferences.reducedMotion = false;
  frame.idle = false;
  tick(28000, 35000, 40000);
  assert.equal(bounds.x, 380);
  assert.equal(queries(), 0);
});

test('bounded excursions return home, preserve the foot anchor and never accumulate drift', () => {
  const { placement, frame, bounds, tick } = fixture();
  tick(0, 6499);
  assert.equal(placement.transient, false);
  tick(6500, 12000);
  assert.equal(bounds.x, 220);
  assert.deepEqual(placement.savedPosition(bounds, frame.layout), { x: 380, y: 270 });
  tick(18000);
  assert.equal(bounds.x, 380);
  assert.equal(placement.transient, false);
  // A nap or other activity starts a fresh idle interval.
  frame.idle = false;
  tick(18500);
  frame.idle = true;
  tick(19000, 25500, 31000);
  assert.equal(bounds.x, 540);
  frame.idle = false;
  tick(31001);
  assert.equal(bounds.x, 380);
  assert.equal(placement.transient, false);
});

test('the pointer can catch a moving window and drag it to a new durable position', () => {
  const { placement, frame, bounds, tick, drag } = fixture();
  tick(0, 6500, 9000);
  const current = bounds.x;
  assert.ok(current < 380 && current > 220);
  frame.cursor = { x: current + 200, y: bounds.y + 300 };
  tick(9100, 16000);
  assert.equal(bounds.x, current);
  frame.interactive = true;
  drag(500, 300);
  tick(17000);
  assert.equal(placement.transient, false);
  assert.deepEqual(placement.savedPosition(bounds, frame.layout), { x: 500, y: 300 });
});

test('only a manual dock peeks, and opening an overlay reveals the full window before fitting', () => {
  const { placement, frame, bounds, tick, drag } = fixture();
  frame.preferences.idleWanderRange = 0;
  bounds.y = 420;
  tick(0, 1000, 1500);
  assert.equal(bounds.y, 420);
  drag(380, 420);
  tick(2000, 3000, 3500);
  assert.equal(bounds.y, 492);
  assert.deepEqual(placement.savedPosition(bounds, frame.layout), { x: 380, y: 420 });
  placement.restoreIfNeeded(frame.layout, { ...frame.layout, overlay: true }, frame.move);
  assert.equal(bounds.y, 420);
  assert.equal(placement.transient, false);
  tick(4000, 5000, 5500);
  assert.equal(bounds.y, 492);
  drag(380, 300);
  tick(6000, 7000, 7500);
  assert.equal(bounds.y, 300);
});

test('docking never reveals painted content on a neighbouring display', () => {
  const { bounds, screens, tick, drag, frame, placement } = fixture();
  const left = { x: -1200, y: 0, width: 1200, height: 900 };
  screens.push({ bounds: left, workArea: left });
  drag(-110, 270);
  tick(0, 1000, 1500);
  assert.equal(bounds.x, -110);
  assert.equal(placement.transient, false);
  drag(-1310, 270);
  tick(2000, 3000, 3500);
  assert.ok(bounds.x < -1310);
  frame.preferences.edgePeek = false;
  tick(3510);
  assert.equal(bounds.x, -1310);
});

test('sizing changes and range edits cancel ongoing motion immediately', () => {
  const { placement, frame, bounds, tick } = fixture();
  tick(0, 6500, 9000);
  frame.preferences.idleWanderRange = 80;
  tick(9010);
  assert.equal(bounds.x, 380);
  tick(10000, 16500, 20500);
  assert.equal(Math.abs(bounds.x - 380), 80);
  placement.restoreIfNeeded(frame.layout, { ...frame.layout, anchorX: 250 }, frame.move);
  assert.equal(bounds.x, 380);
});

test('manual placement wins after a display disconnect, with painted bounds clamped to work area', () => {
  const { placement, bounds, screens, tick } = fixture();
  tick(0, 6500, 9000);
  const left = { x: -1200, y: 0, width: 1200, height: 900 };
  screens[0] = { bounds: left, workArea: left };
  tick(10100);
  assert.equal(placement.transient, false);
  assert.equal(bounds.x, -290);
});

test('a bottom peek is clipped at the taskbar and is fully undone on a work event', () => {
  const { placement, frame, bounds, tick, drag } = fixture();
  drag(380, 420);
  tick(0, 1000, 1400);
  assert.equal(placement.clip(bounds), 'inset(0px 0px 92px 0px)');
  frame.interactive = true;
  frame.idle = false;
  tick(1410);
  assert.equal(bounds.y, 420);
  assert.equal(placement.clip(bounds), '');
  assert.equal(placement.transient, false);
});

test('side docking clips only the taskbar side, even with negative display coordinates', () => {
  const { placement, frame, bounds, screens, tick, drag } = fixture();
  screens[0] = {
    bounds: { x: -1200, y: -40, width: 1200, height: 900 },
    workArea: { x: -1160, y: -40, width: 1160, height: 900 },
  };
  drag(-1270, 270);
  tick(0, 1000, 1400);
  assert.equal(placement.clip(bounds), 'inset(0px 0px 0px 175px)');
  assert.deepEqual(placement.savedPosition(bounds, frame.layout), { x: -1270, y: 270 });
  drag(-290, 270);
  tick(2000, 3000, 3400);
  assert.equal(placement.clip(bounds), 'inset(0px 175px 0px 0px)');
  placement.reset(frame.layout, frame.move);
  assert.equal(placement.clip(bounds), '');
  assert.equal(bounds.x, -290);
});

test('a new monitor boundary cancels a pending dock before the first frame', () => {
  const { placement, bounds, screens, tick, drag } = fixture();
  drag(380, 420);
  screens[0].workArea.height += 40;
  tick(0, 1000, 1400);
  assert.equal(placement.transient, false);
  assert.equal(bounds.y, 420);
});

test('screen changes cancel an excursion even if the pointer is holding it in place', () => {
  const { placement, frame, bounds, screens, tick } = fixture();
  tick(0, 6500, 12000);
  assert.equal(bounds.x, 220);
  frame.interactive = true;
  screens[0].workArea = { x: 410, y: 0, width: 790, height: 860 };
  tick(13000);
  assert.equal(placement.transient, false);
  assert.equal(bounds.x, 380);
});

test('small animated changes in painted bounds do not shift the saved position', () => {
  const { placement, frame, bounds, tick } = fixture();
  bounds.x = -110;
  frame.layout.visible.x = 109.25;
  tick(0, 6500, 12000);
  assert.equal(placement.clip(bounds), '');
  assert.deepEqual(placement.savedPosition(bounds, frame.layout), { x: -110, y: 270 });
  tick(18000);
  assert.equal(bounds.x, -110);
});

test('each range finishes before the next idle pastime, without starting another trip midway', () => {
  for (const range of [80, 160, 240]) {
    const { placement, frame, bounds, tick } = fixture();
    frame.preferences.idleWanderRange = range;
    tick(0, 6500, 6500 + 2200 + range * 16);
    assert.equal(bounds.x, 380 - range);
    tick(20200, 20300, 28000, 29999);
    assert.equal(placement.transient, false);
    assert.equal(bounds.x, 380);
  }
});
