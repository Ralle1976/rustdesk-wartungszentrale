// Where the panel floats in front of the person: five steps of distance, five of size, five of curvature. The
// numbers are plain and the geometry is plain, so the whole placement can be checked without a canvas and without
// a headset.

// The steps of the desk, counted from one as a person counts them.
export const FIRST_STEP = 1;
export const LAST_STEP = 5;
export const MIDDLE_STEP = 3;

export const DISTANCE_STEPS = 5;
export const SIZE_STEPS = 5;
export const CURVATURE_STEPS = 5;

// The distance in metres: near enough to touch, far enough to see the whole panel.
const DISTANCES = [0.35, 0.45, 0.55, 0.7, 0.9];
// The width of the panel in metres, at the middle step.
const SIZES = [0.45, 0.6, 0.75, 0.9, 1.1];
// The bend of the panel in degrees: flat at the first step, a wide arc at the last.
const CURVATURES = [0, 20, 40, 60, 80];

// The picture of the desk has the shape of a screen, so the panel keeps it.
const ASPECT = 640 / 1024;

// The place of the panel, in the numbers the scene needs.
export type DeskTransform = {
  distance: number;
  width: number;
  height: number;
  arc: number;
  radius: number;
  scale: number;
};

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

// A step of the desk is a whole number between one and five.
export const clampStep = (value: number, steps: number): number =>
  clamp(Math.round(value), FIRST_STEP, steps);

// The place of the panel for the three steps. A flat panel has no radius: the bend of zero degrees is a straight line.
export function transformFor(distance: number, size: number, curvature: number): DeskTransform {
  const d = DISTANCES[clampStep(distance, DISTANCE_STEPS) - FIRST_STEP] ?? 0.75;
  const width = SIZES[clampStep(size, SIZE_STEPS) - FIRST_STEP] ?? 0.75;
  const degrees = CURVATURES[clampStep(curvature, CURVATURE_STEPS) - FIRST_STEP] ?? 0;
  const arc = (degrees * Math.PI) / 180;
  return {
    distance: d,
    width,
    height: width * ASPECT,
    arc,
    radius: arc > 0 ? width / arc : Number.POSITIVE_INFINITY,
    scale: width / (SIZES[MIDDLE_STEP - FIRST_STEP] ?? 0.75),
  };
}

// The bend of the panel: the points of a circle of the given radius, spread evenly over the width of the panel.
// The middle stays where it is, the ends come closer to the person — the panel wraps around the viewer.
export function bendPoint(x: number, transform: DeskTransform): { x: number; z: number } {
  if (transform.arc <= 0) return { x, z: 0 };
  const { radius, arc } = transform;
  const angle = (x / transform.width) * arc;
  return {
    x: radius * Math.sin(angle),
    z: radius * (1 - Math.cos(angle)),
  };
}
