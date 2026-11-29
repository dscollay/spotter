import type { Day, Exercise, Flag, SetLog, Unit } from './types';
import { FLAG_LABELS, PROFILE_NAMES } from './types';

export function profileName(id: string): string {
  if (id === 'dan' || id === 'bonnie' || id === 'audrey') return PROFILE_NAMES[id];
  return id;
}

export function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1000) / 1000);
}

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(date);
}

export function localDateISO(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function daysSince(iso: string | null, now = Date.now()): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  return (now - then) / (24 * 60 * 60 * 1000);
}

export function formatDuration(seconds: number | null): string {
  if (seconds == null) return 'In progress';
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} sec`;
  const minutes = Math.floor(whole / 60);
  const remain = whole % 60;
  if (minutes < 60) return remain ? `${minutes} min ${remain} sec` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const left = minutes % 60;
  return left ? `${hours} h ${left} min` : `${hours} h`;
}

export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const remain = whole % 60;
  return `${minutes}:${String(remain).padStart(2, '0')}`;
}

export function isBodyweightLoad(load: string | number | null | undefined): boolean {
  if (load == null || load === '') return false;
  if (typeof load === 'number') return load === 0;
  const text = String(load).trim();
  if (/^bodyweight$/i.test(text)) return true;
  return /^-?\d+(?:\.\d+)?$/.test(text) && Number(text) === 0;
}

export function formatLoad(amount: number | null | undefined, unit: Unit, bodyweight = false): string {
  if (bodyweight || amount === 0) {
    if (amount == null || amount === 0) return 'BW';
    return `BW + ${formatNumber(amount)} ${unit}`;
  }
  if (amount == null) return '';
  return `${formatNumber(amount)} ${unit}`;
}

export function isBodyweightExercise(day: Day, name: string): boolean {
  const key = name.trim().toLowerCase();
  for (const circuit of day.circuits) {
    for (const exercise of circuit.exercises) {
      if (exercise.name.trim().toLowerCase() === key) return isBodyweightLoad(exercise.load);
    }
  }
  return false;
}

function prescribedLoad(exercise: Exercise): string {
  if (isBodyweightLoad(exercise.load)) return 'BW';
  const load = exercise.load ?? '';
  if (!/^-?\d+(?:\.\d+)?$/.test(load)) return load;
  return formatLoad(Number(load), exerciseUnit(exercise));
}

export function exerciseTarget(exercise: Exercise): string {
  const bits: string[] = [];
  if (exercise.work_sec != null) bits.push(`${exercise.work_sec} sec`);
  else if (exercise.reps) bits.push(exercise.per_side ? `${exercise.reps} each side` : `${exercise.reps} reps`);
  if (exercise.load) bits.push(prescribedLoad(exercise));
  return bits.join(' · ');
}

export function prescriptionLine(exercise: Exercise): string {
  const bits = [`${exercise.sets} ${exercise.sets === 1 ? 'set' : 'sets'}`];
  const target = exerciseTarget(exercise);
  if (target) bits.push(target);
  if (exercise.rpe != null) bits.push(`RPE ${formatNumber(exercise.rpe)}`);
  if (exercise.tempo) bits.push(`tempo ${exercise.tempo}`);
  return bits.join(' · ');
}

export function exerciseUnit(exercise: Exercise): Unit {
  return exercise.unit ?? 'kg';
}

export function repTarget(reps: string): { label: string; count: number } | null {
  const nums = [...reps.matchAll(/\d+/g)].map((match) => Number(match[0]));
  if (nums.length === 0) return null;
  if (nums.length === 1) return { label: `${nums[0]} of ${nums[0]}`, count: nums[0] };
  return { label: reps, count: nums[nums.length - 1] };
}

/** True when the reps done meet the prescription. One number is the target. A range is met from its low end, so extra reps are not a miss. */
export function repsMeetTarget(done: number, prescribed: string | null): boolean {
  if (!prescribed) return true;
  const nums = [...prescribed.matchAll(/\d+/g)].map((match) => Number(match[0]));
  if (nums.length === 0) return true;
  return done >= Math.min(...nums);
}

export function formatSetSummary(set: SetLog, bodyweight = false): string {
  const weight = formatLoad(set.load, set.unit, bodyweight);
  let main = 'Logged';
  if (weight && set.reps != null) main = `${weight} × ${set.reps}`;
  else if (weight) main = weight;
  else if (set.reps != null) main = `${set.reps} reps`;
  if (set.workSec != null) main = main === 'Logged' ? `${set.workSec}s` : `${main} · ${set.workSec}s`;
  if (set.made === false) main = set.reps != null ? `${main} · missed` : main === 'Logged' ? 'Short' : `${main} · short`;
  return main;
}

export function formatFlag(flag: Flag | null): string {
  return flag ? FLAG_LABELS[flag] : '';
}

export function formatCheckIn(checkIn: { sleep: number; energy: number; soreness: number }): string {
  return `Sleep ${checkIn.sleep} · Energy ${checkIn.energy} · Soreness ${checkIn.soreness}`;
}

export function backupIsStale(iso: string | null, now = Date.now()): boolean {
  const age = daysSince(iso, now);
  return age == null || age > 7;
}
