// The camera glides from one view to the next. Readers who asked for less motion get the new view at once.
export function cameraStep(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0.16;
}
