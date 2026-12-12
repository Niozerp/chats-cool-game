// Pure Orbit Eats Shift Receipt formatter for the Run Over screen (ticket #131).
// Keeps buildRunSummary()'s 7 legacy items intact while projecting the full
// itemized thermal Shift Receipt (status stamp, Hot Streak, Bosses, Overtime,
// Cash, Stars, and Milestone callouts).
import {
  formatDistance,
  formatMilestoneCallout,
  formatRunDuration,
} from '../game/metaProgression.js';

/**
 * Project a Run summary into an Orbit Eats Shift Receipt view model.
 * @param {ReturnType<import('../game/metaProgression.js').buildRunSummary> | null | undefined} summary
 */
export function formatShiftReceipt(summary) {
  if (!summary) {
    return {
      title: 'Run Over',
      stamp: 'RUN ENDED',
      statusVariant: 'ended',
      rows: [],
      milestones: [],
      milestoneTitle: '',
    };
  }

  const overtimeTime = Math.max(0, Number(summary.overtimeTime) || 0);
  const victory = Boolean(summary.victory);
  const shiftCompleted = Boolean(summary.shiftCompleted || victory);
  const deliveriesCompleted = Math.max(0, Math.floor(Number(summary.deliveriesCompleted) || 0));
  const bestHotStreak = Math.max(0, Math.floor(Number(summary.bestHotStreak) || 0));
  const distanceDriven = Math.max(0, Number(summary.distanceDriven) || 0);
  const zombiesDestroyed = Math.max(0, Math.floor(Number(summary.zombiesDestroyed) || 0));
  const bossesDefeated = Math.max(0, Math.floor(Number(summary.bossesDefeated) || 0));
  const cashEarned = Math.max(0, Math.round(Number(summary.cashEarned) || 0));
  const driverLevel = Math.max(1, Math.floor(Number(summary.driverLevel) || 1));
  const starsEarned = Math.max(0, Math.floor(Number(summary.starsEarned) || 0));
  const causeOfDeath = summary.causeOfDeath || 'Overrun by Zombies';

  let statusVariant = 'ended';
  let stamp = 'RUN ENDED';
  if (overtimeTime > 0) {
    statusVariant = 'overtime';
    stamp = `OVERTIME +${formatRunDuration(overtimeTime)}`;
  } else if (victory || shiftCompleted) {
    statusVariant = 'victory';
    stamp = 'SHIFT COMPLETE';
  }

  const title = victory ? 'Shift Complete!' : 'Run Over';

  const rows = [
    { key: 'deliveriesCompleted', label: 'Deliveries', value: String(deliveriesCompleted) },
    { key: 'bestHotStreak', label: 'Best Hot Streak', value: `${bestHotStreak}x` },
    { key: 'distanceDriven', label: 'Distance Driven', value: formatDistance(distanceDriven) },
    { key: 'zombiesDestroyed', label: 'Zombies Destroyed', value: String(zombiesDestroyed) },
    { key: 'bossesDefeated', label: 'Bosses Defeated', value: String(bossesDefeated) },
  ];
  if (overtimeTime > 0) {
    rows.push({ key: 'overtimeTime', label: 'Overtime', value: formatRunDuration(overtimeTime) });
  }
  rows.push(
    { key: 'driverLevel', label: 'Driver Level', value: `LVL ${driverLevel}` },
    { key: 'cashEarned', label: 'Cash Earned', value: `$${cashEarned}`, emphasis: 'mint' },
    { key: 'starsEarned', label: 'Stars Earned', value: `★ ${starsEarned}`, emphasis: 'amber' },
    { key: 'causeOfDeath', label: victory ? 'Shift Status' : 'Cause of Death', value: causeOfDeath },
  );

  const unlocked = Array.isArray(summary.newlyUnlockedMilestones)
    ? summary.newlyUnlockedMilestones
    : [];
  const milestones = unlocked.map((m) => ({
    id: m.id ?? '',
    text: m.callout || formatMilestoneCallout(m),
  }));
  const milestoneTitle =
    milestones.length === 1
      ? 'Milestone Unlocked'
      : milestones.length > 1
        ? `${milestones.length} Milestones Unlocked`
        : '';

  return {
    title,
    stamp,
    statusVariant,
    rows,
    milestones,
    milestoneTitle,
  };
}
