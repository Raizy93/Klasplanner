import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createDemoPlan } from '../src/data/demo';
import { addStudent } from '../src/services/plan/planOps';
import { createEmptyPlan } from '../src/services/plan/planFactory';
import {
  buildImport,
  detectColumns,
  formLabels,
  parseTable,
  readFormFile,
  splitNames,
  suggestMatch,
  buildNameIndex,
} from '../src/services/sociogram/formImport';
import { sid } from './helpers';

const GOOGLE_CSV = [
  '"Tijdstempel","Wie ben jij?","Met wie werk je graag samen?","Met wie werk je liever niet samen?","Met wie speel je graag?","Met wie speel je liever niet?"',
  '"2026/12/17 9:01:12 a.m. CET","Emma","Lisa, Sophie, Lars","Jayden","Lisa, Eva",""',
  '"2026/12/17 9:02:40 a.m. CET","Noah","Levi, Lars","Finn, Daan","Levi","Finn"',
  '"2026/12/17 9:03:05 a.m. CET","Zoe","Nora, Saar","","Nora","Jaydn"',
  '"2026/12/17 9:04:00 a.m. CET","Emma","Lisa, Sophie","Jayden, Emma","Lisa","Lisa"',
  '"2026/12/17 9:05:00 a.m. CET","Pietje","Emma","","",""',
].join('\r\n');

describe('tabel lezen', () => {
  it('leest Google Forms-CSV met aanhalingstekens, komma\'s in cellen en BOM', () => {
    const t = parseTable('﻿' + GOOGLE_CSV);
    expect(t).toHaveLength(6);
    expect(t[0][1]).toBe('Wie ben jij?');
    expect(t[1][2]).toBe('Lisa, Sophie, Lars');
    expect(t[3][4]).toBe('Nora');
  });

  it('herkent tabs (plakken uit Google Spreadsheets) en puntkomma\'s (Excel)', () => {
    expect(parseTable('Wie ben jij?\tMet wie werk je graag samen?\nEmma\tLisa, Lars\n')).toEqual([
      ['Wie ben jij?', 'Met wie werk je graag samen?'],
      ['Emma', 'Lisa, Lars'],
    ]);
    expect(parseTable('a;b\n1;"x;y"')).toEqual([
      ['a', 'b'],
      ['1', 'x;y'],
    ]);
  });

  it('leest een cel met een regeleinde en dubbele aanhalingstekens', () => {
    expect(parseTable('a,b\n"regel 1\nregel 2","zei ""hoi"""')).toEqual([
      ['a', 'b'],
      ['regel 1\nregel 2', 'zei "hoi"'],
    ]);
  });

  it('pakt het zip-bestand uit dat Google Forms downloadt', async () => {
    const zip = zipSync({ 'Sociogram (antwoorden).csv': strToU8(GOOGLE_CSV) });
    const file = new File([zip], 'Sociogram.csv.zip', { type: 'application/zip' });
    expect(await readFormFile(file)).toBe(GOOGLE_CSV);
  });
});

describe('kolommen herkennen', () => {
  it('herkent de standaardvragen en negeert de tijdstempel', () => {
    expect(detectColumns(parseTable(GOOGLE_CSV)[0])).toEqual({ respondent: 1, workPos: 2, workNeg: 3, playPos: 4, playNeg: 5 });
  });

  it('herkent eigen formuleringen', () => {
    expect(
      detectColumns(['Timestamp', 'Jouw naam', 'Samenwerken: met wie liever niet?', 'Met wie wil je samenwerken?', 'Met wie speel je niet graag?', 'Met wie wil je spelen in de pauze?']),
    ).toEqual({ respondent: 1, workNeg: 2, workPos: 3, playNeg: 4, playPos: 5 });
  });
});

describe('namen koppelen', () => {
  it('geeft dubbele namen in het formulier een volgnummer', () => {
    const plan = createEmptyPlan('t');
    addStudent(plan, 'Sam');
    addStudent(plan, 'Anna');
    addStudent(plan, 'Sam');
    expect(formLabels(plan.students).map((l) => l.label)).toEqual(['Anna', 'Sam', 'Sam (2)']);
  });

  it('herkent hoofdletters, accenten en kleine spelfouten, maar gokt niet bij twijfel', () => {
    const plan = createDemoPlan(false);
    const index = buildNameIndex(plan.students);
    expect(index.exact.get('zoe')).toBe(sid(plan, 'Zoë'));
    expect(suggestMatch('Jaydn', index)).toBe(sid(plan, 'Jayden'));
    expect(suggestMatch('Liek', index)).toBe(sid(plan, 'Lieke'));
    expect(suggestMatch('Xyz', index)).toBeNull();
    // "Lis" past op Lisa én is dicht bij andere namen → geen eenduidige gok
    expect(suggestMatch('Le', index)).toBeNull();
  });

  it('splitst aangevinkte namen', () => {
    expect(splitNames('Lisa, Sophie,  Lars')).toEqual(['Lisa', 'Sophie', 'Lars']);
    expect(splitNames('')).toEqual([]);
  });
});

describe('antwoorden importeren', () => {
  it('zet de antwoorden om, met laatste inzending, zonder zelfkeuzes en tegenstrijdigheden', () => {
    const plan = createDemoPlan(false);
    const table = parseTable(GOOGLE_CSV);
    const r = buildImport(table, detectColumns(table[0]), plan.students);
    const id = (n: string) => sid(plan, n);
    expect(r.rows).toBe(5);
    expect(Object.keys(r.responses)).toHaveLength(3); // Emma, Noah, Zoë
    // Emma vulde twee keer in: de laatste telt; ze koos zichzelf (genegeerd) en Lisa zowel graag als liever niet (genegeerd).
    expect(r.duplicates).toEqual([id('Emma')]);
    expect(r.responses[id('Emma')]).toEqual({ workPos: [id('Lisa'), id('Sophie')], workNeg: [id('Jayden')], playPos: [], playNeg: [] });
    expect(r.selfChoices).toBe(1);
    expect(r.contradictions).toBe(1);
    expect(r.responses[id('Noah')].workNeg).toEqual([id('Finn'), id('Daan')]);
    // Onbekende namen worden gemeld, met een voorstel waar mogelijk.
    expect(r.unknown.map((u) => u.text).sort()).toEqual(['Jaydn', 'Pietje']);
    expect(r.unknown.find((u) => u.text === 'Jaydn')!.suggestion).toBe(id('Jayden'));
    expect(r.skippedRows).toBe(1); // Pietje is geen leerling
  });

  it('gebruikt handmatige koppelingen voor onbekende namen', () => {
    const plan = createDemoPlan(false);
    const table = parseTable(GOOGLE_CSV);
    const r = buildImport(table, detectColumns(table[0]), plan.students, { jaydn: sid(plan, 'Jayden'), pietje: 'ignore' });
    expect(r.unknown).toEqual([]);
    expect(r.responses[sid(plan, 'Zoë')].playNeg).toEqual([sid(plan, 'Jayden')]);
  });

  it('slaat rijen zonder invuller over', () => {
    const plan = createDemoPlan(false);
    const table = parseTable('Wie ben jij?,Met wie werk je graag samen?\n,Lisa\nEmma,Lisa');
    const r = buildImport(table, detectColumns(table[0]), plan.students);
    expect(r.skippedRows).toBe(1);
    expect(Object.keys(r.responses)).toEqual([sid(plan, 'Emma')]);
  });
});
