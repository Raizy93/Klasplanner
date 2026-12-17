import type { ID, SocioResponse, Student } from '../../models/types';
import { emptyResponse } from './sociogramOps';

/**
 * Importeren van sociogramantwoorden uit Google Forms (of een ander formulier dat een tabel oplevert).
 *
 * Verwachte opzet: één rij per ingevuld formulier, met een kolom "Wie ben jij?" en vier vragen met
 * selectievakjes. Google Forms zet meerdere aangevinkte namen in één cel, gescheiden door ", ".
 */

// ---------- Formulier voorbereiden ----------

export type FormField = 'respondent' | 'workPos' | 'workNeg' | 'playPos' | 'playNeg';

export const FORM_FIELDS: { field: FormField; question: string; type: string }[] = [
  { field: 'respondent', question: 'Wie ben jij?', type: 'Vervolgkeuzelijst' },
  { field: 'workPos', question: 'Met wie werk je graag samen?', type: 'Selectievakjes' },
  { field: 'workNeg', question: 'Met wie werk je liever niet samen?', type: 'Selectievakjes' },
  { field: 'playPos', question: 'Met wie speel je graag?', type: 'Selectievakjes' },
  { field: 'playNeg', question: 'Met wie speel je liever niet?', type: 'Selectievakjes' },
];

export const FIELD_LABELS: Record<FormField, string> = {
  respondent: 'Wie heeft ingevuld',
  workPos: 'Graag samenwerken',
  workNeg: 'Liever niet samenwerken',
  playPos: 'Graag spelen',
  playNeg: 'Liever niet spelen',
};

/**
 * Unieke namen voor in het formulier (alfabetisch). Bij dubbele namen krijgt de tweede "(2)" enz.,
 * zodat iedere leerling een eigen, herkenbare keuzemogelijkheid heeft.
 */
export function formLabels(students: Student[]): { id: ID; label: string }[] {
  const sorted = [...students].sort((a, b) => a.name.localeCompare(b.name, 'nl') || a.createdAt - b.createdAt);
  const seen = new Map<string, number>();
  return sorted.map((s) => {
    const key = normalizeName(s.name);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { id: s.id, label: n === 1 ? s.name : `${s.name} (${n})` };
  });
}

// ---------- Tabel lezen ----------

/** Leest CSV/TSV (ook met aanhalingstekens, regeleinden in cellen en BOM). Het scheidingsteken wordt herkend. */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch: string) => {
    let n = 0;
    let quoted = false;
    for (const c of firstLine) {
      if (c === '"') quoted = !quoted;
      else if (!quoted && c === ch) n++;
    }
    return n;
  };
  const delim = ['\t', ';', ','].reduce((best, d) => (count(d) > count(best) ? d : best), ',');

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// ---------- Kolommen herkennen ----------

export type ColumnMapping = Record<FormField, number | null>;

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export function detectColumns(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = { respondent: null, workPos: null, workNeg: null, playPos: null, playNeg: null };
  headers.forEach((h, i) => {
    const t = plain(h);
    if (/tijdstempel|timestamp|e-?mail/.test(t)) return;
    const neg = /\bniet\b/.test(t);
    const work = /werk/.test(t);
    const play = /speel|spelen|spel\b/.test(t);
    let field: FormField | null = null;
    if (/wie ben (jij|je)|jouw naam|je naam|naam leerling|^naam\b|^naam$/.test(t)) field = 'respondent';
    else if (work && !play) field = neg ? 'workNeg' : 'workPos';
    else if (play && !work) field = neg ? 'playNeg' : 'playPos';
    if (field && mapping[field] === null) mapping[field] = i;
  });
  return mapping;
}

// ---------- Namen koppelen ----------

export function normalizeName(s: string): string {
  return plain(s)
    .replace(/[.!?'"`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export interface NameIndex {
  exact: Map<string, ID>;
  labels: { id: ID; key: string }[];
}

export function buildNameIndex(students: Student[]): NameIndex {
  const exact = new Map<string, ID>();
  const labels = formLabels(students).map((l) => ({ id: l.id, key: normalizeName(l.label) }));
  labels.forEach((l) => exact.set(l.key, l.id));
  // Gewone voornaam als die uniek is (dus "Sam" alleen als er één Sam is).
  const byName = new Map<string, ID[]>();
  students.forEach((s) => byName.set(normalizeName(s.name), [...(byName.get(normalizeName(s.name)) ?? []), s.id]));
  byName.forEach((ids, key) => ids.length === 1 && !exact.has(key) && exact.set(key, ids[0]));
  return { exact, labels };
}

/** Beste gok voor een onbekende naam (kleine spelfout of afkorting), of null als het niet eenduidig is. */
export function suggestMatch(token: string, index: NameIndex): ID | null {
  const key = normalizeName(token);
  if (!key) return null;
  const scored = index.labels
    .map((l) => {
      const d = levenshtein(key, l.key);
      const prefix = key.length >= 3 && (l.key.startsWith(key) || key.startsWith(l.key));
      return { id: l.id, score: prefix ? Math.min(d, 1) : d };
    })
    .sort((a, b) => a.score - b.score);
  const best = scored[0];
  if (!best) return null;
  const limit = key.length <= 4 ? 1 : 2;
  if (best.score > limit) return null;
  if (scored[1] && scored[1].score === best.score) return null; // niet eenduidig
  return best.id;
}

/** Splitst een cel met aangevinkte namen (Google Forms gebruikt ", "). */
export function splitNames(cell: string): string[] {
  return cell
    .split(/\s*[,;\n]\s*/)
    .map((t) => t.trim())
    .filter(Boolean);
}

// ---------- Importeren ----------

/** Handmatige koppeling voor onbekende namen: genormaliseerde naam → leerling-ID of 'ignore'. */
export type NameOverrides = Record<string, ID | 'ignore'>;

export interface UnknownName {
  key: string;
  text: string;
  count: number;
  suggestion: ID | null;
}

export interface ImportResult {
  responses: Record<ID, SocioResponse>;
  rows: number;
  /** Rijen zonder herkenbare invuller. */
  skippedRows: number;
  /** Leerlingen die meer dan één keer invulden (laatste antwoord gebruikt). */
  duplicates: ID[];
  unknown: UnknownName[];
  selfChoices: number;
  /** Namen die bij dezelfde vraag zowel graag als liever niet stonden (genegeerd). */
  contradictions: number;
}

const DIMS: [FormField, FormField, keyof SocioResponse, keyof SocioResponse][] = [
  ['workPos', 'workNeg', 'workPos', 'workNeg'],
  ['playPos', 'playNeg', 'playPos', 'playNeg'],
];

export function buildImport(table: string[][], mapping: ColumnMapping, students: Student[], overrides: NameOverrides = {}): ImportResult {
  const index = buildNameIndex(students);
  const unknown = new Map<string, UnknownName>();
  const resolve = (text: string): ID | null => {
    const key = normalizeName(text);
    if (!key) return null;
    const o = overrides[key];
    if (o === 'ignore') return null;
    if (o) return o;
    const id = index.exact.get(key);
    if (id) return id;
    const u = unknown.get(key) ?? { key, text, count: 0, suggestion: suggestMatch(text, index) };
    u.count++;
    unknown.set(key, u);
    return null;
  };

  const responses: Record<ID, SocioResponse> = {};
  const seen = new Set<ID>();
  const duplicates = new Set<ID>();
  let skippedRows = 0;
  let selfChoices = 0;
  let contradictions = 0;
  const body = table.slice(1);
  const cellOf = (row: string[], f: FormField) => (mapping[f] === null ? '' : (row[mapping[f]!] ?? ''));

  for (const row of body) {
    const who = cellOf(row, 'respondent').trim();
    const id = who ? resolve(who) : null;
    // Ook de namen in de overige kolommen verzamelen, zodat onbekende namen altijd zichtbaar worden.
    const picks = Object.fromEntries(
      (['workPos', 'workNeg', 'playPos', 'playNeg'] as FormField[]).map((f) => [f, splitNames(cellOf(row, f)).map(resolve)]),
    ) as Record<FormField, (ID | null)[]>;
    if (!id) {
      skippedRows++;
      continue;
    }
    if (seen.has(id)) duplicates.add(id); // latere rij (nieuwer antwoord) overschrijft de vorige
    seen.add(id);
    const resp = emptyResponse();
    for (const [pf, nf, pk, nk] of DIMS) {
      const pos = new Set(picks[pf].filter((x): x is ID => !!x));
      const neg = new Set(picks[nf].filter((x): x is ID => !!x));
      for (const s of [pos, neg]) {
        if (s.delete(id)) selfChoices++;
      }
      for (const x of [...pos]) {
        if (neg.has(x)) {
          pos.delete(x);
          neg.delete(x);
          contradictions++;
        }
      }
      resp[pk] = [...pos];
      resp[nk] = [...neg];
    }
    responses[id] = resp;
  }

  return {
    responses,
    rows: body.length,
    skippedRows,
    duplicates: [...duplicates],
    unknown: [...unknown.values()].sort((a, b) => b.count - a.count),
    selfChoices,
    contradictions,
  };
}

/** Leest een geüpload bestand: .csv/.tsv/.txt direct, .zip (Google Forms-download) uitgepakt. */
export async function readFormFile(file: File): Promise<string> {
  const isZip = /\.zip$/i.test(file.name) || file.type.includes('zip');
  if (!isZip) return file.text();
  const { unzipSync, strFromU8 } = await import('fflate');
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const csv = Object.keys(entries).find((n) => /\.(csv|tsv|txt)$/i.test(n));
  if (!csv) throw new Error('In dit zip-bestand staat geen CSV-bestand.');
  return strFromU8(entries[csv]);
}
