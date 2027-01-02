import { around, between, BONE, type BoneName, lay, type Place, plus, type Pose, type Skeleton, smooth } from "./rig";
import type { Act } from "./views";

/** How high Ku sits: on the rock, at the piano and on the throne. */
export const SEATS = { rock: 0.62, bench: 0.6, throne: 0.51 };

const wave = (seconds: number, every: number, from = 0): number => Math.sin((seconds / every + from) * 2 * Math.PI);
/** A wave with a longer one over it, so it never quite repeats. */
const drift = (seconds: number, every: number): number =>
  0.65 * wave(seconds, every) + 0.35 * wave(seconds, every * 2.7, 0.3);
/** how close the glass is to its lips: one slow sip in each round */
function sip(seconds: number): number {
  const at = (seconds / 9) % 1;
  return smooth(Math.min(Math.max((0.16 - Math.abs(at - 0.62)) / 0.09, 0), 1));
}

type Directions = Partial<Record<BoneName, Place>>;

/** Sets bones over a moment of it standing and breathing. Each points along a line: x to its left, y up, z ahead. */
function set(skeleton: Skeleton, seconds: number, hips: Place, directions: Directions): Pose {
  const pose = skeleton.sample("Idle", seconds * 0.55);
  const breath = pose.hips[1] - 1.139;
  pose.hips = [hips[0], hips[1] + breath * 0.3, hips[2]];
  skeleton.point(pose, directions);
  return pose;
}

/** Leaning back on one hand with the other arm lying across its knee, and the other leg swinging over the edge. */
function lounge(skeleton: Skeleton, seconds: number): Pose {
  const sway = drift(seconds, 7);
  const swing = wave(seconds, 2.6) * (0.6 + 0.4 * wave(seconds, 19));
  const pose = set(skeleton, seconds, [0.015 * sway, SEATS.rock + 0.17, 0.02], {
    Hips: [0.02, 0.95, -0.3],
    Spine: [0.05 + 0.02 * sway, 0.93, -0.34],
    Chest: [0.05 + 0.03 * sway, 0.96, -0.24],
    Ribs: [0.02, 0.99, -0.1],
    Neck: [-0.04, 0.97, 0.16],
    Head: [-0.07 - 0.03 * sway, 1, 0.06],
    LeftArm: [0.42, -0.78, -0.48],
    LeftForeArm: [0.16, -0.95, -0.2],
    RightUpLeg: [-0.17, 0.72, 0.68],
    // no further back than this, or the calf comes through the shorts
    RightLeg: [-0.04, -0.98, 0.16],
    RightFoot: [-0.2, -0.5, 0.85],
    RightArm: [-0.6, -0.62, 0.48],
    RightForeArm: [0.76, -0.14, 0.62],
    RightHand: [0.55, -0.72 + 0.04 * sway, 0.42],
    LeftUpLeg: [0.2, 0.06, 0.97],
    LeftLeg: [0.06 + 0.02 * swing, -0.97, 0.14 + 0.16 * swing],
    LeftFoot: [0.12, -0.42 + 0.1 * swing, 0.9],
  });
  skeleton.hold(pose, "Left", "Arm", [0.41, 0.6, -0.41], [0.5, 0.2, -0.6], 1, lay([0.55, -0.1, -0.8], [0, -1, 0]));
  return pose;
}

/** Sat as it lounges, but leaning in with both arms around the knee that is up, and its head to one side. */
function read(skeleton: Skeleton, seconds: number): Pose {
  const sway = drift(seconds, 9);
  const swing = wave(seconds, 3.4) * (0.5 + 0.5 * wave(seconds, 23));
  const pose = set(skeleton, seconds, [0, SEATS.rock + 0.17, 0.02], {
    Hips: [-0.03, 0.99, 0.02],
    Spine: [-0.06 + 0.01 * sway, 0.95, 0.26],
    Chest: [-0.08 + 0.015 * sway, 0.93, 0.34],
    Ribs: [-0.07 + 0.015 * sway, 0.95, 0.3],
    Neck: [-0.05, 0.96, 0.26],
    Head: [-0.15 - 0.02 * sway, 0.98, 0.08],
    RightUpLeg: [-0.17, 0.72, 0.68],
    RightLeg: [-0.04, -0.98, 0.16],
    RightFoot: [-0.2, -0.5, 0.85],
    LeftUpLeg: [0.2, 0.06, 0.97],
    LeftLeg: [0.06, -0.97, 0.16 + 0.1 * swing],
    LeftFoot: [0.12, -0.42 + 0.06 * swing, 0.9],
  });
  const { places } = skeleton.stand(pose);
  const shin = between(places[BONE.RightLeg], places[BONE.RightFoot], 0.3);
  skeleton.hold(
    pose,
    "Right",
    "Arm",
    plus(shin, [-0.1, 0, 0.13]),
    [-0.8, -1, 0.1],
    1,
    lay([0.95, -0.25, 0.1], [-0.1, -0.2, -1]),
  );
  skeleton.hold(
    pose,
    "Left",
    "Arm",
    plus(shin, [0.1, 0.03, 0.17]),
    [1, -0.4, 0.2],
    1,
    lay([-0.95, -0.2, 0.15], [-0.1, -0.2, -1]),
  );
  return pose;
}

function float(skeleton: Skeleton, seconds: number): Pose {
  const pose = skeleton.sample("MeditationSittingLoop", seconds);
  skeleton.lean(pose, { Hips: around([0, 0, 1], 0.05 * drift(seconds, 6)) });
  return pose;
}

/** At the keys. Its hands come after, wherever the music wants them. */
function piano(skeleton: Skeleton, seconds: number): Pose {
  const sway = drift(seconds, 8);
  return set(skeleton, seconds, [0, SEATS.bench + 0.17, 0], {
    Hips: [0, 0.99, 0.08],
    Spine: [0.01 * sway, 0.98, 0.14],
    Chest: [0.02 * sway, 0.98, 0.12],
    Ribs: [0.02 * sway, 0.98, 0.14],
    Neck: [0, 0.94, 0.28],
    Head: [0, 0.99, 0.12],
    LeftArm: [0.3, -0.9, 0.2],
    LeftForeArm: [-0.15, -0.1, 0.98],
    LeftHand: [0, -0.2, 0.98],
    RightArm: [-0.3, -0.9, 0.2],
    RightForeArm: [0.15, -0.1, 0.98],
    RightHand: [0, -0.2, 0.98],
    LeftUpLeg: [0.18, -0.24, 0.95],
    LeftLeg: [0.02, -0.98, -0.16],
    LeftFoot: [0.1, -0.42, 0.9],
    RightUpLeg: [-0.1, -0.24, 0.97],
    RightLeg: [0, -0.98, 0.16],
    RightFoot: [-0.04, -0.3, 0.95],
  });
}

/** A parcel under one arm, and the other held up with a letter that Ku waves a little now and then. */
function courier(skeleton: Skeleton, seconds: number): Pose {
  const hello = wave(seconds, 1.1) * Math.max(0, wave(seconds, 7.3)) ** 2;
  const sway = drift(seconds, 6);
  return set(skeleton, seconds, [0.02 * sway, 1.135, -0.02], {
    Spine: [0.03 * sway, 1, 0.02],
    RightArm: [-0.86, 0.02, 0.28],
    RightForeArm: [-0.16 + 0.26 * hello, 0.97, 0.16],
    RightHand: [-0.05 + 0.34 * hello, 0.97, 0.1],
    LeftArm: [0.62, -0.7, 0.2],
    LeftForeArm: [-0.3, 0.05, 0.95],
    LeftHand: [-0.75, 0.05, 0.6],
    Neck: [0.05, 0.99, 0.05],
  });
}

/** Its legs over each other on the throne, and a glass that now and then finds its way up. */
function throne(skeleton: Skeleton, seconds: number): Pose {
  const near = sip(seconds);
  const foot = wave(seconds, 2.4);
  return set(skeleton, seconds, [0, SEATS.throne + 0.18, -0.1], {
    Spine: [0.03, 0.96, -0.24],
    Neck: [-0.03, 0.99, 0.02 - 0.12 * near],
    Head: [-0.06, 0.99, 0.04 - 0.16 * near],
    LeftUpLeg: [0.2, -0.05, 0.97],
    LeftLeg: [0.05, -0.99, 0.1],
    LeftFoot: [0.1, -0.35, 0.9],
    RightUpLeg: [0.3, 0.16, 0.94],
    RightLeg: [0.52, -0.72 - 0.05 * foot, 0.42 + 0.04 * foot],
    RightFoot: [0.35, -0.45 + 0.08 * foot, 0.85],
    LeftArm: [0.5, -0.78, 0.28],
    LeftForeArm: [0.1, -0.1, 0.98],
    LeftHand: [0, -0.25, 0.96],
    RightArm: between([-0.62, -0.68, 0.36], [-0.52, -0.66, 0.56], near),
    RightForeArm: between([-0.2, 0.72, 0.66], [0.5, 0.8, 0.3], near),
    RightHand: between([-0.05, 0.75, 0.62], [0.7, 0.66, 0.02], near),
  });
}

export const POSES: Record<Act, (skeleton: Skeleton, seconds: number) => Pose> = {
  lounge,
  read,
  float,
  piano,
  courier,
  throne,
};
