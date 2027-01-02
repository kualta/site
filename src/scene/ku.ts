import { KEYBOARD, PEDAL, type Score, type Touch } from "./piano";
import { POSES, SEATS } from "./poses";
import {
  around,
  back,
  BONE,
  type Body,
  dot,
  lay,
  mix,
  part,
  type Place,
  plus,
  type Pose,
  reach,
  rotate,
  type Side,
  Skeleton,
  spin,
  Spring,
  type Stance,
  times,
  type Turn,
  turnTo,
} from "./rig";
import { type Act, knoll, type View } from "./views";

/** What Ku can hear of the record that is on. */
export interface Hearing {
  score: Score;
  seconds: number;
  isPlaying: boolean;
}

export interface Moment {
  view: View;
  elapsed: number;
  /** where the pointer is, from -1 to 1 each way: right and down are more */
  gaze: { x: number; y: number };
  isStill: boolean;
  hearing?: Hearing;
  /** whether the camera sees a place at all */
  isSeen: (place: Place) => boolean;
}

const SIDES: readonly Side[] = ["Left", "Right"];
/** How high Ku floats over the rock. */
const ALOFT = 5.3;
/** How much later than the first each part of Ku sets off for a new pose, in seconds. */
interface Order {
  body: number;
  head: number;
  /** the upper arm, the forearm and the hand of each side */
  arms: Record<Side, readonly [number, number, number]>;
  legs: number;
  /** the way its left arm lifts as it goes, or it would pass through the leg that hangs */
  over: Place;
}
/** It looks where it is going, leans after that, and its left hand comes round last. */
const ONWARD: Order = {
  head: 0,
  body: 0.05,
  legs: 0.08,
  arms: { Left: [0, 0.3, 0.16], Right: [0.3, 0, 0.16] },
  over: [-1, 1, 0],
};
/** To lean back its left hand finds the rock first. */
const LEAN_BACK: Order = {
  arms: { Left: [0.3, 0, 0.16], Right: [0, 0.3, 0.16] },
  head: 0.1,
  body: 0.13,
  legs: 0.13,
  over: [-1, 0, 1],
};
/** and how much later each joint is than the one it hangs from */
const DRAG = 0.055;
/** How long a part takes to let go of the pose before, and how long until all of them have come to rest. */
const LET_GO = 0.5;
const CHANGE = 2.6;
/** How far that arm lifts, and for how long. */
const OVER = { angle: 0.9, until: 0.45 };
/** Its right forearm lifts too, over the knee it lies across. */
const OVER_KNEE = { angle: 0.5, line: [-1, 0, 1] as Place };
function delayOf(bone: number, order: Order): number {
  if (bone < BONE.Neck) return order.body + (bone - BONE.Hips) * DRAG * 0.6;
  if (bone < BONE.LeftShoulder) return order.head + (bone - BONE.Neck) * DRAG;
  const limb = (bone - BONE.LeftShoulder) % 8;
  const side = bone < BONE.RightShoulder ? "Left" : "Right";
  return limb < 4 ? order.arms[side][Math.max(limb - 1, 0)] : order.legs + (limb - 4) * DRAG;
}
/** Hands at rest on its knees at the piano, mirrored for the other side. */
const LAP: Place = [0.15, 0.86, 0.27];

const clamp = (value: number, most: number) => Math.min(Math.max(value, -most), most);
const sided = (side: Side, [x, y, z]: Place): Place => [side === "Left" ? x : -x, y, z];

/** Brings Ku to life: how it sits where a view finds it, what it looks at, what it plays, and how a poke lands. */
export function animateKu(body: Body, first: View) {
  const skeleton = new Skeleton(body);
  const rows = new Float32Array(body.bones.length * 12);
  let { act, spot } = first;
  let clock = 0;
  /** since its pose last changed, and how far each bone was from the new one when it did */
  let changed = CHANGE;
  let away: Turn[] = [];
  let awayHips: Place = [0, 0, 0];
  /** how much of that is left, which has weight and settles */
  const left = body.bones.map(() => new Spring(0, 7.5, 0.78));
  let order = ONWARD;
  const over = new Spring(0, 6, 1);
  let isHop = false;
  let pose: Pose = POSES[act](skeleton, 0);
  /** the pose without where Ku looks or what it does on top of it, now and a frame ago */
  let bare: Pose = pose;
  let before: Pose = pose;
  let since = 1 / 60;
  let stance: Stance = skeleton.stand(pose);
  let root: Place = [0, 0, 0];
  let heading = spot.face;

  const lift = new Spring(act === "float" ? ALOFT : 0, 3.5, 0.92);
  const lookX = new Spring(0, 5.5);
  const lookY = new Spring(0, 5.5);
  const leanX = new Spring(0, 3);
  const leanZ = new Spring(0, 3);
  /** the knock of a poke: sideways and forwards, and how far its head is pushed down */
  const knockX = new Spring(0, 14, 0.2);
  const knockY = new Spring(0, 14, 0.24);
  const dent = new Spring(0, 20, 0.35);
  const rub = new Spring(0, 7);
  const hands: Record<Side, { palm: Spring; high: Spring; rest: Spring }> = {
    Left: { palm: new Spring(0.25, 26), high: new Spring(0, 48, 0.8), rest: new Spring(1, 12) },
    Right: { palm: new Spring(-0.25, 26), high: new Spring(0, 48, 0.8), rest: new Spring(1, 12) },
  };

  const feet = { sustain: new Spring(0, 42), soft: new Spring(0, 9), tap: new Spring(0, 40) };

  let pokes: number[] = [];
  let pointer = { x: 0, y: 0 };
  let pointedAt = -9;
  let wander = { x: 0.1, y: 0.05, until: 2 };

  const isOnRock = (which: Act) => which === "lounge" || which === "read" || which === "float";

  function change(to: Act): void {
    order = to === "lounge" && act !== "float" ? LEAN_BACK : ONWARD;
    // Ku pushes up off the rock to cross its legs or let them go
    isHop = to === "lounge" || to === "read" ? act === "float" : false;
    act = to;
    const next = POSES[act](skeleton, clock);
    away = next.turns.map((turn, b) => times(bare.turns[b], back(turn)));
    awayHips = plus(bare.hips, next.hips, -1);
    for (const [b, turn] of away.entries()) {
      // a change in the middle of another goes on at the speed that one had
      const line = spin(turn);
      const speed = spin(times(bare.turns[b], back(before.turns[b])));
      left[b].set(1);
      left[b].speed = clamp(dot(speed, line) / since / Math.max(dot(line, line), 1e-3), 25);
    }
    over.set(0);
    changed = 0;
  }

  /** The way Ku looks, as turns to its left and up, when nothing else has its attention. */
  function wanderAt(): { x: number; y: number } {
    if (clock > wander.until) {
      const isFar = Math.random() < 0.35;
      wander = {
        x: (Math.random() - 0.5) * (isFar ? 1.7 : 0.9),
        y: isFar ? 0.1 + Math.random() * 0.25 : Math.random() * 0.22 - 0.06,
        until: clock + 2.4 + Math.random() * 4.5,
      };
    }
    return wander;
  }

  function look({ elapsed, gaze, isStill, hearing }: Moment, touches?: Record<Side, Touch>): void {
    if (Math.hypot(gaze.x - pointer.x, gaze.y - pointer.y) > 0.012) pointedAt = clock;
    pointer = { ...gaze };
    const isCalled = clock - pointedAt < 2.6 || clock - (pokes.at(-1) ?? -9) < 1.8;
    // screen to body: what is to the camera's right is to its left when Ku faces it
    const aside = turnTo(heading, 0);
    let goal = { x: aside + gaze.x * 0.95, y: -gaze.y * 0.42 };
    if (!isCalled || isStill) {
      const { x, y } = isStill ? { x: 0, y: 0 } : wanderAt();
      goal = { x: aside * 0.55 + x, y };
    }
    if (act === "read") goal = { x: clamp(goal.x, 0.42), y: clamp(goal.y, 0.2) };
    if (touches && hearing?.isPlaying && !isCalled) {
      // mostly at its hands, and now and then up and away from them
      const isUp = (clock % 13) / 13 > 0.76;
      const middle = (touches.Left.palm + touches.Right.palm) / 2;
      goal = isUp ? { x: -0.35, y: 0.16 } : { x: middle * 1.1, y: -0.34 };
    }
    const x = clamp(goal.x, 1.15);
    const y = clamp(goal.y, 0.5);
    if (isStill) {
      lookX.set(x);
      lookY.set(y);
    } else {
      lookX.follow(x, elapsed);
      lookY.follow(y, elapsed);
    }
  }

  /** What the music does to the rest of it: Ku leans to where its hands are, and nods where it is loud. */
  function feel(elapsed: number, hearing: Hearing | undefined, touches?: Record<Side, Touch>): void {
    const isOn = touches && hearing?.isPlaying;
    const middle = isOn
      ? (touches.Left.palm * (1 - touches.Left.rest) + touches.Right.palm * (1 - touches.Right.rest)) / 2
      : 0;
    const bar = isOn ? (hearing.seconds / (hearing.score.beat * 8)) * 2 * Math.PI : 0;
    leanX.follow(isOn ? middle * 0.42 + 0.045 * Math.sin(bar) : 0, elapsed);
    leanZ.follow(
      isOn ? 0.05 + 0.03 * Math.sin(bar * 2 + 0.6) + hearing.score.accent(hearing.seconds) * 0.06 : 0,
      elapsed,
    );
  }

  function playAlong(moment: Moment, touches?: Record<Side, Touch>): void {
    const { elapsed, hearing, isStill } = moment;
    const isPlaying = touches !== undefined && hearing !== undefined && hearing.isPlaying;
    for (const side of SIDES) {
      const { palm, high, rest } = hands[side];
      const touch = touches?.[side];
      const goal = isPlaying && touch ? touch : { palm: palm.at, aim: palm.at, high: 0.03, rest: 1 };
      palm.follow(goal.palm, elapsed);
      high.follow(goal.high, elapsed);
      rest.follow(goal.rest, elapsed);
      if (isStill) rest.set(1);
      if (act !== "piano") continue;
      const off = clamp(rest.at, 1.05);
      const raised = Math.sin(Math.min(Math.max(off, 0), 1) * Math.PI) * 0.1;
      const over: Place = [palm.at, KEYBOARD.high + 0.075 + high.at, KEYBOARD.ahead - 0.19];
      const wrist = plus([0, raised, 0], [0, 1, 2].map((k) => mix(over[k], sided(side, LAP)[k], off)) as Place);
      // the hand tips into the keys it strikes, and turns to the ones at the end of its reach
      const tip = -0.16 - high.at * 2.2;
      const fingers: Place = [clamp((goal.aim - palm.at) * 3.5, 0.45) * (1 - off), mix(tip, -0.35, off), 1];
      skeleton.hold(pose, side, "Arm", wrist, sided(side, [0.75, -0.55, -0.35]), 1, lay(fingers, [0, -1, -0.1]));
    }
  }

  /** Puts a heel on the ground at `heel`, and the sole up from there by `pitch`. */
  function plant(side: Side, heel: Place, pitch: number, out: number): void {
    const [c, s] = [Math.cos(pitch), Math.sin(pitch)];
    /** from the heel: `high` off the sole and `far` along it */
    const from = (high: number, far: number): Place =>
      rotate(around([0, 1, 0], side === "Left" ? out : -out), [0, high * c + far * s, far * c - high * s]);
    skeleton.hold(
      pose,
      side,
      "Leg",
      plus(heel, from(0.19, 0.12)),
      [0, 1, 0.4],
      1,
      lay(from(-0.178, 0.217), from(1, 0)),
    );
    skeleton.point(pose, { [`${side}Toes`]: from(0, 1) });
  }

  /** The right foot works the sustain pedal. The left one has the soft pedal, or the floor to beat time on. */
  function step({ elapsed, hearing, isStill }: Moment): void {
    const steps = hearing?.isPlaying && !isStill ? hearing.score.steps(hearing.seconds) : undefined;
    for (const name of ["sustain", "soft", "tap"] as const) feet[name].follow(steps?.[name] ?? 0, elapsed);
    if (act !== "piano") return;
    plant("Right", [-PEDAL.aside - 0.02, 0, 0.43], mix(0.4, 0.2, feet.sustain.at), 0.02);
    const on = feet.soft.at;
    const swept = Math.sin(Math.min(Math.max(on, 0), 1) * Math.PI) * 0.05;
    plant(
      "Left",
      [mix(0.2, PEDAL.aside + 0.03, on), swept, mix(0.06, 0.43, on)],
      mix(0.42 * feet.tap.at, 0.2, on),
      mix(0.16, 0.02, on),
    );
  }

  /** After a few knocks in a row Ku puts a hand where it hurts. */
  function soothe(elapsed: number): void {
    const isSore = pokes.length >= 3 && clock - (pokes.at(-1) as number) < 1.9 && isOnRock(act);
    rub.follow(isSore ? 1 : 0, elapsed);
    if (rub.at < 0.01) return;
    const { places, turns } = skeleton.stand(pose);
    const circle = clock * 11;
    const at = rotate(turns[BONE.Head], [
      // beside its hair and in front of its ear, so the arm passes neither
      -0.48 + 0.015 * Math.cos(circle),
      0.27 + 0.035 * Math.cos(circle),
      0.19 + 0.03 * Math.sin(circle),
    ]);
    const weight = reach(rub.at);
    skeleton.hold(
      pose,
      "Right",
      "Arm",
      plus(places[BONE.Head], at),
      [-1, -0.35, 0.5],
      weight,
      lay(rotate(turns[BONE.Head], [0.5, 0.84, -0.2]), rotate(turns[BONE.Head], [0.84, -0.5, -0.2])),
    );
  }

  function shake(elapsed: number): void {
    knockX.follow(0, elapsed);
    knockY.follow(0, elapsed);
    dent.follow(0, elapsed);
  }

  /** Lets go of the pose before this one, each part in its own time and with its own weight. */
  function blend(elapsed: number): void {
    changed = Math.min(changed + elapsed, CHANGE);
    if (changed < CHANGE) {
      for (const [b, turn] of away.entries()) {
        const share = left[b].follow(1 - reach((changed - delayOf(b, order)) / LET_GO), elapsed);
        pose.turns[b] = times(part(turn, share), pose.turns[b]);
      }
      pose.hips = plus(pose.hips, awayHips, left[BONE.Hips].at);
      if (isHop && changed < 0.95) pose.hips[1] += 0.07 * Math.sin((Math.PI * changed) / 0.95) ** 2;
    }
    over.follow(changed < OVER.until && isOnRock(act) && !isHop ? 1 : 0, elapsed);
    skeleton.lean(pose, {
      LeftArm: around(order.over, OVER.angle * over.at),
      RightForeArm: around(OVER_KNEE.line, OVER_KNEE.angle * over.at),
    });
    before = bare;
    bare = { turns: [...pose.turns], hips: pose.hips };
    since = Math.max(elapsed, 1e-3);
  }

  return {
    rows,
    act: () => act,
    spot: () => spot,
    lift: () => lift.at,
    /** the ground Ku is over, and where that leaves it */
    root: () => root,
    heading: () => heading,
    /** how far down the pedals are, the soft one and the sustain */
    pedals: () => [feet.soft.at, feet.sustain.at] as const,
    /** where each of its bones is */
    places: () => stance.places,
    /** a point along a bone, for what Ku holds in that hand */
    along: (bone: number, far: number): Place => plus(stance.places[bone], rotate(stance.turns[bone], [0, far, 0])),

    /** A knock on the head, from the left of the screen at -1 to the right at 1. */
    poke(from: number): void {
      const way = Math.abs(from) < 0.12 ? (pokes.length % 2 ? 0.6 : -0.6) : clamp(from * -1.6, 1);
      knockX.speed += way * 8.5;
      knockY.speed += 3.8;
      dent.speed += 2.6;
      if (act === "float") lift.speed -= 0.9;
      pokes = [...pokes.filter((at) => clock - at < 2.4), clock];
    },

    update(moment: Moment): void {
      const { view, elapsed, isStill, hearing, isSeen } = moment;
      clock += elapsed;
      if (view.spot !== spot) {
        const [now, next] = [spot, view.spot].map(({ at: [x, z] }): Place => [x, knoll(x, z) + 1.1, z]);
        const isGone = !isSeen(plus(now, [0, lift.at, 0]));
        if (isStill || isGone || isSeen(next)) {
          spot = view.spot;
          act = view.act;
          changed = CHANGE;
          lift.set(act === "float" ? ALOFT : 0);
          for (const side of SIDES) hands[side].rest.set(hearing?.isPlaying ? 0 : 1);
          lookX.set(0);
          lookY.set(0);
        }
      } else if (view.act !== act) {
        change(view.act);
        if (isStill) changed = CHANGE;
      }
      heading = spot.face;

      // its legs are under it before Ku leaves the rock, and it waits to be back on it before it lets them go
      const isRising = act === "float" && changed > 0.25;
      if (isStill) lift.set(act === "float" ? ALOFT : 0);
      else lift.follow(isRising ? ALOFT + 0.09 * Math.sin(clock * 1.25) : 0, elapsed);
      if (lift.at < 0 && act !== "float") lift.set(0);

      const touches =
        hearing && act === "piano"
          ? { Left: hearing.score.touch("Left", hearing.seconds), Right: hearing.score.touch("Right", hearing.seconds) }
          : undefined;

      pose = POSES[act](skeleton, isStill ? 0 : clock);
      blend(elapsed);
      look(moment, touches);
      feel(elapsed, hearing, touches);
      shake(elapsed);
      const turnBy = (share: number): Turn =>
        times(around([0, 1, 0], lookX.at * share), around([1, 0, 0], -lookY.at * share));
      const knockBy = (share: number): Turn => {
        // across the screen whichever way Ku faces
        const side: Place = [Math.sin(heading), 0, Math.cos(heading)];
        return times(around(side, -knockX.at * share), around([1, 0, 0], knockY.at * share));
      };
      const sway = times(around([0, 0, 1], -leanX.at * 0.5), around([1, 0, 0], leanZ.at * 0.5));
      skeleton.lean(pose, {
        Spine: sway,
        Chest: times(sway, knockBy(0.06)),
        Ribs: times(turnBy(0.14), knockBy(0.1)),
        Neck: times(turnBy(0.3), knockBy(0.3)),
        Head: times(turnBy(0.56), knockBy(0.62)),
      });
      playAlong(moment, touches);
      step(moment);
      soothe(elapsed);

      // from its own space to the valley's
      const facing = around([0, 1, 0], heading);
      const own = skeleton.stand(pose);
      own.places[BONE.Head] = plus(own.places[BONE.Head], [0, -dent.at, 0]);
      const [x, z] = spot.at;
      root = [x, knoll(x, z), z];
      stance = {
        turns: own.turns.map((turn) => times(facing, turn)),
        places: own.places.map((place) => {
          const [a, b, c] = rotate(facing, place);
          return [root[0] + a, root[1] + b + lift.at, root[2] + c];
        }),
      };
      skeleton.write(rows, stance);
    },
  };
}
export type Ku = ReturnType<typeof animateKu>;
