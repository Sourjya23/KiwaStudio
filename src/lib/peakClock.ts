/**
 * Peak Asia & India Scheduling Clock
 * Computes upcoming peak Gen-Z & creator scroll windows in IST (India),
 * BST (Bangladesh), and SGT/MYT (Singapore / Malaysia).
 */

export type PeakRegionId = 'ist' | 'bst' | 'sgt';

export interface PeakRegionConfig {
  id: PeakRegionId;
  label: string;
  shortLabel: string;
  tzLabel: string;
  offsetMinutes: number; // UTC offset in minutes
}

export interface PeakWindowSlot {
  id: string;
  label: string;
  badge: string;
  hour24: number;
  minute: number;
  scheduledIsoLocal: string; // YYYY-MM-DDTHH:mm in target region wall clock
  displayTime: string;
  countdownText: string;
  regionLabel: string;
}

export const PEAK_REGIONS: PeakRegionConfig[] = [
  { id: 'ist', label: 'India (IST)', shortLabel: 'India · IST', tzLabel: 'IST', offsetMinutes: 330 },
  { id: 'bst', label: 'Bangladesh (BST)', shortLabel: 'BD · BST', tzLabel: 'BST', offsetMinutes: 360 },
  { id: 'sgt', label: 'Singapore / MY (SGT)', shortLabel: 'SG/MY · SGT', tzLabel: 'SGT', offsetMinutes: 480 },
];

const PEAK_WINDOWS = [
  { id: 'lunch', label: 'Lunch Scroll', badge: '1:00 PM Peak', hour24: 13, minute: 0 },
  { id: 'evening', label: 'Prime Evening', badge: '6:30 PM Prime', hour24: 18, minute: 30 },
  { id: 'night', label: 'Late-Night Share', badge: '10:00 PM Rush', hour24: 22, minute: 0 },
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function format12Hour(h24: number, min: number): string {
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${pad2(min)} ${ampm}`;
}

export function getUpcomingPeakSlots(regionId: PeakRegionId = 'ist', nowMs = Date.now()): PeakWindowSlot[] {
  const region = PEAK_REGIONS.find((r) => r.id === regionId) || PEAK_REGIONS[0];
  const offsetMs = region.offsetMinutes * 60_000;
  const shiftedNow = new Date(nowMs + offsetMs);

  const curYear = shiftedNow.getUTCFullYear();
  const curMonth = shiftedNow.getUTCMonth();
  const curDate = shiftedNow.getUTCDate();
  const curMinsOfDay = shiftedNow.getUTCHours() * 60 + shiftedNow.getUTCMinutes();

  const slots: PeakWindowSlot[] = PEAK_WINDOWS.map((win) => {
    const winMins = win.hour24 * 60 + win.minute;
    const isTomorrow = winMins <= curMinsOfDay + 5;
    const targetShifted = new Date(
      Date.UTC(curYear, curMonth, curDate + (isTomorrow ? 1 : 0), win.hour24, win.minute, 0)
    );
    const deltaMins = Math.max(1, Math.round((targetShifted.getTime() - shiftedNow.getTime()) / 60_000));
    const hrs = Math.floor(deltaMins / 60);
    const remMins = deltaMins % 60;
    const countdownText = hrs > 0 ? `in ${hrs}h ${remMins}m` : `in ${remMins}m`;

    const yyyy = targetShifted.getUTCFullYear();
    const mm = pad2(targetShifted.getUTCMonth() + 1);
    const dd = pad2(targetShifted.getUTCDate());
    const hh = pad2(targetShifted.getUTCHours());
    const mi = pad2(targetShifted.getUTCMinutes());

    return {
      id: win.id,
      label: `${win.label} ${isTomorrow ? '(Tomorrow)' : '(Today)'}`,
      badge: win.badge,
      hour24: win.hour24,
      minute: win.minute,
      scheduledIsoLocal: `${yyyy}-${mm}-${dd}T${hh}:${mi}`,
      displayTime: `${format12Hour(win.hour24, win.minute)} ${region.tzLabel}`,
      countdownText,
      regionLabel: region.tzLabel,
    };
  });

  return slots.sort((a, b) => a.scheduledIsoLocal.localeCompare(b.scheduledIsoLocal));
}
