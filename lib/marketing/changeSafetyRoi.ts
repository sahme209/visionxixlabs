/**
 * Change-safety ROI estimate (pure) for the public /change-safety page.
 *
 * A pre-sale estimate from the buyer's own figures, before any V19 data exists. Inside a workspace,
 * the measured figure comes from lib/insights/downtimeAvoided.ts instead. Two parts, both shown with
 * their arithmetic so the buyer can check them:
 *
 * - Contained outages: change-caused outages a year × hours each × cost per hour gives today's loss.
 *   A staged rollout limits a bad change to its first stage, but only when a health check catches it
 *   there, so the saving is loss × share caught × (1 − first-stage share).
 * - Review time: hours the change board spends a year × loaded hourly cost × share of changes that
 *   qualify for automatic approval (low risk, full evidence).
 *
 * Inputs are clamped to sane ranges so a typo can't produce a headline number.
 */

export interface RoiInputs {
  /** Cost of one hour of downtime, USD. */
  costPerHour: number;
  /** Customer-facing outages a year caused by a change. */
  changeOutagesPerYear: number;
  /** Average hours each of those outages lasts. */
  hoursPerOutage: number;
  /** Share of bad changes a health check would catch at the first stage, 0..1. */
  caughtAtFirstStage: number;
  /** Share of the fleet the first stage reaches, 0..1. */
  firstStageShare: number;
  /** People in the change board meeting. */
  boardMembers: number;
  /** Hours the board meets each week. */
  boardHoursPerWeek: number;
  /** Loaded cost of one person-hour, USD. */
  loadedHourlyCost: number;
  /** Share of changes that would qualify for automatic approval, 0..1. */
  autoApprovableShare: number;
}

export interface RoiEstimate {
  lossToday: number;
  containedSaving: number;
  reviewHoursPerYear: number;
  reviewSaving: number;
  total: number;
  formulas: { contained: string; review: string };
}

/** Defaults: a mid-size regulated firm at the bottom of ITIC's 2024 range, chosen to be modest. */
export const ROI_DEFAULTS: RoiInputs = {
  costPerHour: 300_000,
  changeOutagesPerYear: 4,
  hoursPerOutage: 3,
  caughtAtFirstStage: 0.5,
  firstStageShare: 0.1,
  boardMembers: 8,
  boardHoursPerWeek: 1.5,
  loadedHourlyCost: 120,
  autoApprovableShare: 0.6,
};

const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min);

export function clampInputs(i: RoiInputs): RoiInputs {
  return {
    costPerHour: clamp(i.costPerHour, 0, 50_000_000),
    changeOutagesPerYear: clamp(i.changeOutagesPerYear, 0, 365),
    hoursPerOutage: clamp(i.hoursPerOutage, 0, 168),
    caughtAtFirstStage: clamp(i.caughtAtFirstStage, 0, 1),
    firstStageShare: clamp(i.firstStageShare, 0.01, 1),
    boardMembers: clamp(i.boardMembers, 0, 100),
    boardHoursPerWeek: clamp(i.boardHoursPerWeek, 0, 40),
    loadedHourlyCost: clamp(i.loadedHourlyCost, 0, 2_000),
    autoApprovableShare: clamp(i.autoApprovableShare, 0, 1),
  };
}

export const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function estimateRoi(raw: RoiInputs): RoiEstimate {
  const i = clampInputs(raw);
  const lossToday = i.changeOutagesPerYear * i.hoursPerOutage * i.costPerHour;
  const containedSaving = lossToday * i.caughtAtFirstStage * (1 - i.firstStageShare);
  const reviewHoursPerYear = i.boardMembers * i.boardHoursPerWeek * 52;
  const reviewSaving = reviewHoursPerYear * i.loadedHourlyCost * i.autoApprovableShare;
  return {
    lossToday,
    containedSaving,
    reviewHoursPerYear,
    reviewSaving,
    total: containedSaving + reviewSaving,
    formulas: {
      contained: `${i.changeOutagesPerYear} outages × ${i.hoursPerOutage} h × ${usd(i.costPerHour)}/h × ${pct(i.caughtAtFirstStage)} caught × ${pct(1 - i.firstStageShare)} of the fleet spared`,
      review: `${i.boardMembers} people × ${i.boardHoursPerWeek} h × 52 weeks × ${usd(i.loadedHourlyCost)}/h × ${pct(i.autoApprovableShare)} approved automatically`,
    },
  };
}
