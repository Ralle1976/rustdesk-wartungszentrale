import { describe, expect, it } from 'vitest';
import { MIDDLE_STEP, bendPoint, clampStep, transformFor } from './xrPlacement';

describe('xrPlacement', () => {
  it('aStep_isAWholeNumberBetweenOneAndFive', () => {
    expect(clampStep(0, 5)).toBe(1);
    expect(clampStep(9, 5)).toBe(5);
    expect(clampStep(2.4, 5)).toBe(2);
    expect(clampStep(3, 5)).toBe(3);
  });

  it('theDistance_growsWithTheStep', () => {
    const near = transformFor(1, MIDDLE_STEP, MIDDLE_STEP);
    const far = transformFor(5, MIDDLE_STEP, MIDDLE_STEP);
    expect(far.distance).toBeGreaterThan(near.distance);
    expect(near.distance).toBeGreaterThan(0);
  });

  it('theSize_growsWithTheStep', () => {
    const small = transformFor(MIDDLE_STEP, 1, MIDDLE_STEP);
    const large = transformFor(MIDDLE_STEP, 5, MIDDLE_STEP);
    expect(large.width).toBeGreaterThan(small.width);
    expect(large.height).toBeGreaterThan(small.height);
  });

  it('thePanel_keepsTheShapeOfThePicture', () => {
    const transform = transformFor(MIDDLE_STEP, MIDDLE_STEP, MIDDLE_STEP);
    // The picture is 1024 by 640, so the panel is wider than it is high by the same factor.
    expect(transform.width / transform.height).toBeCloseTo(1024 / 640, 5);
  });

  it('theCurvature_growsWithTheStep', () => {
    const flat = transformFor(MIDDLE_STEP, MIDDLE_STEP, 1);
    const bent = transformFor(MIDDLE_STEP, MIDDLE_STEP, 5);
    expect(flat.arc).toBe(0);
    expect(bent.arc).toBeGreaterThan(flat.arc);
    expect(bent.arc).toBeLessThan(Math.PI);
  });

  it('aFlatPanel_hasNoRadius', () => {
    expect(transformFor(MIDDLE_STEP, MIDDLE_STEP, 1).radius).toBe(Number.POSITIVE_INFINITY);
  });

  it('aBentPanel_hasARadiusThatFitsTheWidth', () => {
    const transform = transformFor(MIDDLE_STEP, MIDDLE_STEP, 4);
    // The bend takes the whole width of the panel: the radius times the angle is the width.
    expect(transform.radius * transform.arc).toBeCloseTo(transform.width, 6);
  });

  it('theMiddleOfThePanel_staysWhereItIs', () => {
    const transform = transformFor(MIDDLE_STEP, MIDDLE_STEP, 5);
    const middle = bendPoint(0, transform);
    expect(middle.x).toBeCloseTo(0, 6);
    expect(middle.z).toBeCloseTo(0, 6);
  });

  it('theEndsOfThePanel_comeCloserToThePerson', () => {
    const transform = transformFor(MIDDLE_STEP, MIDDLE_STEP, 5);
    const end = bendPoint(transform.width / 2, transform);
    // The panel wraps around the viewer: its ends bend toward the eyes.
    expect(end.z).toBeGreaterThan(0);
    expect(end.x).toBeGreaterThan(0);
  });

  it('theEndsAreSymmetric', () => {
    const transform = transformFor(MIDDLE_STEP, MIDDLE_STEP, 4);
    const left = bendPoint(-transform.width / 2, transform);
    const right = bendPoint(transform.width / 2, transform);
    expect(left.x).toBeCloseTo(-right.x, 6);
    expect(left.z).toBeCloseTo(right.z, 6);
  });

  it('aFlatPanel_staysStraight', () => {
    const transform = transformFor(MIDDLE_STEP, MIDDLE_STEP, 1);
    expect(bendPoint(transform.width / 2, transform)).toEqual({ x: transform.width / 2, z: 0 });
  });

  it('thePlacement_stepsBeyondTheRow_areHeldAtTheEnd', () => {
    expect(transformFor(9, 9, 9)).toEqual(transformFor(5, 5, 5));
    expect(transformFor(0, 0, 0)).toEqual(transformFor(1, 1, 1));
  });
});
