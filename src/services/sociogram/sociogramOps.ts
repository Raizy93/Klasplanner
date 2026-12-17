import type { ID, Plan, SocioDimension, SocioResponse, Sociogram, SociogramRound } from '../../models/types';
import { createId } from '../../utils/id';

/**
 * Bewerkingen op het sociogram. Muteren het meegegeven plan (voor gebruik binnen een immer-producer).
 */

export function emptySociogram(): Sociogram {
  return { responses: {}, goals: { work: 'none', play: 'none' }, archive: [] };
}

export function emptyResponse(): SocioResponse {
  return { workPos: [], workNeg: [], playPos: [], playNeg: [] };
}

export type ChoiceState = 'none' | 'pos' | 'neg';

const keys = (dim: SocioDimension) =>
  dim === 'work' ? (['workPos', 'workNeg'] as const) : (['playPos', 'playNeg'] as const);

export function choiceOf(resp: SocioResponse | undefined, dim: SocioDimension, target: ID): ChoiceState {
  if (!resp) return 'none';
  const [p, n] = keys(dim);
  if (resp[p].includes(target)) return 'pos';
  if (resp[n].includes(target)) return 'neg';
  return 'none';
}

/** Zet de keuze van `from` over `to` binnen één vraag (positief en negatief sluiten elkaar uit). */
export function setChoice(plan: Plan, from: ID, to: ID, dim: SocioDimension, state: ChoiceState): void {
  if (from === to) return;
  const resp = (plan.sociogram.responses[from] ??= emptyResponse());
  const [p, n] = keys(dim);
  resp[p] = resp[p].filter((x) => x !== to);
  resp[n] = resp[n].filter((x) => x !== to);
  if (state === 'pos') resp[p].push(to);
  if (state === 'neg') resp[n].push(to);
}

/** Volgende stand bij klikken: leeg → graag → liever niet → leeg. */
export function nextChoice(state: ChoiceState): ChoiceState {
  return state === 'none' ? 'pos' : state === 'pos' ? 'neg' : 'none';
}

/** Markeert het formulier als ingevuld (ook zonder keuzes) of verwijdert de antwoorden. */
export function setFilledIn(plan: Plan, student: ID, filled: boolean): void {
  if (filled) plan.sociogram.responses[student] ??= emptyResponse();
  else delete plan.sociogram.responses[student];
}

export function choiceCount(resp: SocioResponse | undefined): number {
  if (!resp) return 0;
  return resp.workPos.length + resp.workNeg.length + resp.playPos.length + resp.playNeg.length;
}

function removeStudentFromResponses(responses: Record<ID, SocioResponse>, student: ID): void {
  delete responses[student];
  for (const resp of Object.values(responses)) {
    resp.workPos = resp.workPos.filter((x) => x !== student);
    resp.workNeg = resp.workNeg.filter((x) => x !== student);
    resp.playPos = resp.playPos.filter((x) => x !== student);
    resp.playNeg = resp.playNeg.filter((x) => x !== student);
  }
}

/** Verwijdert een leerling uit alle sociogramantwoorden, ook uit eerdere afnames. */
export function removeStudentFromSociogram(sociogram: Sociogram, student: ID): void {
  removeStudentFromResponses(sociogram.responses, student);
  for (const round of sociogram.archive) removeStudentFromResponses(round.responses, student);
}

function sanitizeResponses(input: Record<ID, SocioResponse>, studentIds: Set<ID>): Record<ID, SocioResponse> {
  const responses: Record<ID, SocioResponse> = {};
  const clean = (list: ID[], self: ID, exclude: ID[] = []) =>
    [...new Set(list)].filter((x) => x !== self && studentIds.has(x) && !exclude.includes(x));
  for (const [id, r] of Object.entries(input)) {
    if (!studentIds.has(id)) continue;
    const workPos = clean(r.workPos, id);
    const playPos = clean(r.playPos, id);
    responses[id] = {
      workPos,
      workNeg: clean(r.workNeg, id, workPos),
      playPos,
      playNeg: clean(r.playNeg, id, playPos),
    };
  }
  return responses;
}

/** Ruimt verwijzingen naar niet-bestaande leerlingen, zelfkeuzes, dubbelingen en tegenstrijdigheden op. */
export function sanitizeSociogram(sociogram: Sociogram, studentIds: Set<ID>): Sociogram {
  return {
    ...sociogram,
    responses: sanitizeResponses(sociogram.responses, studentIds),
    archive: sociogram.archive.map((r) => ({ ...r, responses: sanitizeResponses(r.responses, studentIds) })),
  };
}

// ---------- Afnames ----------

/** Standaardnaam voor een afname, bijv. "Afname 3". */
export function defaultRoundName(sociogram: Sociogram): string {
  return `Afname ${sociogram.archive.length + 1}`;
}

/** Naam van de huidige afname (ook als die nog niet expliciet is ingesteld). */
export function currentRoundName(sociogram: Sociogram): string {
  return sociogram.name?.trim() || defaultRoundName(sociogram);
}

export interface NewRoundOptions {
  name: string;
  date?: string;
  /** Verwijder de regels die vanuit het sociogram zijn gemaakt (die horen bij de vorige afname). */
  removeSociogramRules: boolean;
}

/**
 * Start een nieuwe afname. De huidige afname gaat naar het archief (als er iets is ingevoerd)
 * en het formulier begint leeg. De gekozen doelen per vraag blijven staan.
 * Retourneert het aantal verwijderde sociogramregels.
 */
export function startNewRound(plan: Plan, opts: NewRoundOptions): number {
  const s = plan.sociogram;
  if (Object.keys(s.responses).length > 0) {
    const round: SociogramRound = {
      id: createId('round'),
      name: currentRoundName(s),
      ...(s.date ? { date: s.date } : {}),
      responses: s.responses,
      archivedAt: Date.now(),
    };
    s.archive.unshift(round);
  }
  s.responses = {};
  s.name = opts.name.trim().slice(0, 60) || defaultRoundName(s);
  if (opts.date) s.date = opts.date;
  else delete s.date;
  if (!opts.removeSociogramRules) return 0;
  const before = plan.rules.length;
  plan.rules = plan.rules.filter((r) => r.source !== 'sociogram');
  return before - plan.rules.length;
}

export function deleteRound(plan: Plan, roundId: ID): void {
  plan.sociogram.archive = plan.sociogram.archive.filter((r) => r.id !== roundId);
}

/**
 * Een plan-weergave waarin de gekozen eerdere afname de "huidige" antwoorden levert,
 * zodat de analyse ongewijzigd op een eerdere afname kan worden toegepast.
 */
export function roundView(plan: Pick<Plan, 'students' | 'sociogram'>, roundId: ID | null): Pick<Plan, 'students' | 'sociogram'> {
  const round = roundId ? plan.sociogram.archive.find((r) => r.id === roundId) : undefined;
  if (!round) return plan;
  return { students: plan.students, sociogram: { ...plan.sociogram, responses: round.responses, name: round.name, date: round.date } };
}

export const DIMENSION_LABELS: Record<SocioDimension, string> = { work: 'Samenwerken', play: 'Samen spelen' };
