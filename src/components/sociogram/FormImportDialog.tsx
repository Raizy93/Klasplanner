import { Check, ClipboardCopy, FileUp, TriangleAlert } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ID, Plan } from '../../models/types';
import {
  buildImport,
  detectColumns,
  FIELD_LABELS,
  FORM_FIELDS,
  formLabels,
  parseTable,
  readFormFile,
  type ColumnMapping,
  type FormField,
  type NameOverrides,
} from '../../services/sociogram/formImport';
import { currentRoundName, startNewRound } from '../../services/sociogram/sociogramOps';
import { activePlan, useAppStore } from '../../store/appStore';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Notice, TextInput } from '../ui/primitives';

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      icon={done ? <Check size={14} className="text-green-600" /> : <ClipboardCopy size={14} />}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {
          window.prompt('Kopieer deze tekst (Ctrl+C):', text);
        }
      }}
    >
      {done ? 'Gekopieerd' : label}
    </Button>
  );
}

function PrepareStep({ plan }: { plan: Plan }) {
  const names = formLabels(plan.students).map((l) => l.label).join('\n');
  return (
    <div className="space-y-4 text-sm text-slate-700">
      <p>
        Maak eenmalig een Google Formulier met de vijf vragen hieronder. Daarna kun je het iedere periode opnieuw gebruiken. De kinderen vullen het
        tegelijk in op hun Chromebook; jij importeert daarna de antwoorden in stap 2.
      </p>
      <ol className="list-decimal space-y-3 pl-5">
        <li>
          Ga naar <strong>forms.google.com</strong> en maak een leeg formulier, bijvoorbeeld <em>Sociogram {plan.name}</em>.
        </li>
        <li>
          Voeg deze vragen toe, in deze volgorde. Zet bij iedere vraag het juiste <strong>type</strong>. Maak "Wie ben jij?" <strong>verplicht</strong>.
          <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="px-2 py-1.5 text-left font-medium">Vraag</th>
                  <th className="px-2 py-1.5 text-left font-medium">Type</th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {FORM_FIELDS.map((f) => (
                  <tr key={f.field} className="border-t border-slate-100">
                    <td className="px-2 py-1.5 font-medium text-slate-900">{f.question}</td>
                    <td className="px-2 py-1.5 text-slate-600">{f.type}</td>
                    <td className="px-2 py-1 text-right">
                      <CopyButton text={f.question} label="Kopieer vraag" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </li>
        <li>
          Geef iedere vraag de namen van de klas als antwoordopties. Kopieer de namenlijst en <strong>plak hem in het eerste antwoordveld</strong>: Google
          Forms maakt er automatisch één optie per naam van.
          <div className="mt-2 flex items-center gap-2">
            <CopyButton text={names} label={`Kopieer namenlijst (${plan.students.length} namen)`} />
            <span className="text-xs text-slate-500">Na de eerste vraag kun je de vraag ook dupliceren en alleen de vraagtekst aanpassen.</span>
          </div>
        </li>
        <li>
          Open <strong>Instellingen → Antwoorden</strong> en zet aan: <em>Beperken tot gebruikers in je school</em>. Zo kunnen alleen leerlingen van school
          het formulier openen.
        </li>
        <li>Deel de link met de kinderen, bijvoorbeeld via Google Classroom.</li>
      </ol>
      <Notice tone="blue">
        Nieuwe periode? Verwijder na het importeren in Google Forms de oude antwoorden (<em>Antwoorden → ⋮ → Alle antwoorden verwijderen</em>) en
        gebruik hetzelfde formulier opnieuw. Nieuwe leerlingen in de klas? Kopieer dan de namenlijst opnieuw.
      </Notice>
    </div>
  );
}

type Mode = 'merge' | 'newRound';

function ImportStep({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  const update = useAppStore((s) => s.update);
  const setSocio = useAppStore((s) => s.setSocio);
  const toast = useAppStore((s) => s.toast);
  const fileRef = useRef<HTMLInputElement>(null);
  const [table, setTable] = useState<string[][] | null>(null);
  const [source, setSource] = useState('');
  const [paste, setPaste] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [overrides, setOverrides] = useState<NameOverrides>({});
  const currentCount = Object.keys(plan.sociogram.responses).length;
  const [mode, setMode] = useState<Mode>('merge');
  const [roundName, setRoundName] = useState(`Afname ${plan.sociogram.archive.length + 2}`);

  const load = (text: string, from: string) => {
    const t = parseTable(text);
    if (t.length < 2) {
      setError('Er staan geen antwoorden in. Controleer of je het goede bestand hebt gekozen (met een kopregel en minstens één antwoord).');
      return;
    }
    setError(null);
    setTable(t);
    setSource(from);
    setMapping(detectColumns(t[0]));
    setOverrides({});
  };

  const onFile = async (file: File) => {
    try {
      load(await readFormFile(file), file.name);
    } catch (e) {
      setError(`Het bestand kon niet worden gelezen: ${(e as Error).message}`);
    }
  };

  // Eerst alle onbekende namen ontdekken (zonder koppelingen), dan importeren met de keuzes van de
  // leerkracht; waar die niets koos, geldt het voorstel, en zonder voorstel wordt de naam genegeerd.
  const discovered = useMemo(
    () => (table && mapping && mapping.respondent !== null ? buildImport(table, mapping, plan.students).unknown : []),
    [table, mapping, plan.students],
  );
  const choiceFor = (key: string, suggestion: ID | null): ID | 'ignore' => overrides[key] ?? suggestion ?? 'ignore';
  const result = useMemo(() => {
    if (!table || !mapping || mapping.respondent === null) return null;
    const effective: NameOverrides = Object.fromEntries(discovered.map((u) => [u.key, choiceFor(u.key, u.suggestion)]));
    return buildImport(table, mapping, plan.students, effective);
  }, [table, mapping, plan.students, overrides, discovered]);
  const name = (id: ID) => plan.students.find((s) => s.id === id)?.name ?? '?';
  const students = useMemo(() => [...plan.students].sort((a, b) => a.name.localeCompare(b.name, 'nl')), [plan.students]);
  const imported = result ? Object.keys(result.responses) : [];
  const overwritten = mode === 'merge' ? imported.filter((id) => plan.sociogram.responses[id]).length : 0;
  const stillMissing = result
    ? plan.students.filter((s) => !result.responses[s.id] && (mode === 'newRound' || !plan.sociogram.responses[s.id])).map((s) => s.name)
    : [];
  const ignored = discovered.filter((u) => choiceFor(u.key, u.suggestion) === 'ignore');

  const doImport = () => {
    if (!result) return;
    update((d) => {
      if (mode === 'newRound') startNewRound(d as Plan, { name: roundName, date: new Date().toISOString().slice(0, 10), removeSociogramRules: false });
      for (const [id, resp] of Object.entries(result.responses)) {
        const existing = d.sociogram.responses[id];
        // Vragen die niet in het bestand staan, laten bestaande antwoorden ongemoeid.
        const merged = { ...resp };
        if (existing) {
          for (const f of ['workPos', 'workNeg', 'playPos', 'playNeg'] as const) {
            if (mapping![f] === null) merged[f] = [...existing[f]];
          }
        }
        d.sociogram.responses[id] = merged;
      }
    });
    setSocio({ socioRoundId: null });
    toast('success', `Antwoorden van ${imported.length} leerling${imported.length === 1 ? '' : 'en'} geïmporteerd.`);
    onDone();
  };

  if (!table) {
    return (
      <div className="space-y-4 text-sm text-slate-700">
        <p>
          Download in Google Forms de antwoorden: tabblad <strong>Antwoorden → ⋮ (drie puntjes) → Antwoorden downloaden (.csv)</strong>. Je krijgt een
          zip-bestand; kies dat hieronder (uitpakken is niet nodig).
        </p>
        <Button variant="primary" icon={<FileUp size={16} />} onClick={() => fileRef.current?.click()}>
          Antwoordbestand kiezen
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,.zip,text/csv,application/zip"
          className="hidden"
          aria-label="Antwoordbestand kiezen"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
            e.target.value = '';
          }}
        />
        <div className="space-y-1.5">
          <label htmlFor="paste-answers" className="block text-[13px] font-medium text-slate-700">
            Of plak de antwoorden uit Google Spreadsheets (alles selecteren met Ctrl+A, kopiëren met Ctrl+C):
          </label>
          <textarea
            id="paste-answers"
            rows={4}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <Button size="sm" disabled={!paste.trim()} onClick={() => load(paste, 'geplakte tekst')}>
            Geplakte antwoorden lezen
          </Button>
        </div>
        {error && (
          <Notice tone="red" icon={<TriangleAlert size={15} />}>
            {error}
          </Notice>
        )}
        <p className="text-xs text-slate-500">Het bestand wordt alleen in deze browser gelezen en nergens naartoe gestuurd.</p>
      </div>
    );
  }

  const headers = table[0];
  return (
    <div className="space-y-4 text-sm text-slate-700">
      <div className="flex items-center justify-between gap-2">
        <p>
          <strong>{table.length - 1}</strong> ingevulde formulieren gevonden in <em>{source}</em>.
        </p>
        <Button size="sm" onClick={() => setTable(null)}>
          Ander bestand
        </Button>
      </div>

      <fieldset className="rounded-lg border border-slate-200 p-3">
        <legend className="px-1 text-[13px] font-semibold text-slate-800">Welke vraag is welke kolom?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(FIELD_LABELS) as FormField[]).map((f) => (
            <label key={f} className="flex items-center justify-between gap-2 text-[13px]">
              <span>{FIELD_LABELS[f]}</span>
              <select
                value={mapping![f] ?? ''}
                onChange={(e) => setMapping({ ...mapping!, [f]: e.target.value === '' ? null : Number(e.target.value) })}
                className={`w-48 rounded border px-1.5 py-1 text-xs ${mapping![f] === null ? 'border-amber-400 bg-amber-50' : 'border-slate-300'}`}
              >
                <option value="">— niet gebruiken —</option>
                {headers.map((h, i) => (
                  <option key={i} value={i}>
                    {h || `Kolom ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {mapping!.respondent === null && <p className="mt-2 text-xs font-medium text-red-700">Kies de kolom waarin staat wie het formulier invulde.</p>}
      </fieldset>

      {result && discovered.length > 0 && (
        <fieldset className="rounded-lg border border-amber-300 bg-amber-50/50 p-3">
          <legend className="px-1 text-[13px] font-semibold text-amber-900">Niet herkende namen ({discovered.length})</legend>
          <p className="mb-2 text-xs text-slate-600">Controleer welke leerling bedoeld wordt. Lijkt een naam sterk op een leerling, dan is die al gekozen ("voorstel"). Anders wordt de naam genegeerd, tenzij je zelf een leerling kiest.</p>
          <ul className="space-y-1.5">
            {discovered.map((u) => (
              <li key={u.key} className="flex items-center justify-between gap-2 text-[13px]">
                <span>
                  "<strong>{u.text}</strong>" <span className="text-xs text-slate-500">({u.count}×)</span>
                  {!overrides[u.key] && u.suggestion && <span className="ml-1.5 rounded bg-amber-100 px-1 text-[11px] font-semibold text-amber-900">voorstel</span>}
                </span>
                <select
                  value={choiceFor(u.key, u.suggestion)}
                  onChange={(e) => setOverrides({ ...overrides, [u.key]: e.target.value as ID | 'ignore' })}
                  className="w-48 rounded border border-slate-300 px-1.5 py-1 text-xs"
                >
                  <option value="ignore">— negeren —</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {result && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[13px]">
          <ul className="space-y-0.5">
            <li>
              ✓ Antwoorden van <strong>{imported.length}</strong> leerling{imported.length === 1 ? '' : 'en'} klaar om te importeren.
            </li>
            {result.duplicates.length > 0 && (
              <li>• Meer dan één keer ingevuld (laatste antwoord gebruikt): {result.duplicates.map(name).join(', ')}.</li>
            )}
            {result.selfChoices > 0 && <li>• {result.selfChoices}× koos een kind zichzelf; dat is genegeerd.</li>}
            {result.contradictions > 0 && <li>• {result.contradictions}× stond een naam bij "graag" én "liever niet" van dezelfde vraag; genegeerd.</li>}
            {result.skippedRows > 0 && <li>• {result.skippedRows} formulier{result.skippedRows === 1 ? '' : 'en'} zonder herkende invuller overgeslagen.</li>}
            {ignored.length > 0 && <li className="text-amber-800">• Genegeerd omdat ze niet te koppelen zijn: {ignored.map((u) => `"${u.text}"`).join(', ')}.</li>}
            {stillMissing.length > 0 && (
              <li className="text-slate-600">
                • Nog geen antwoorden van: {stillMissing.join(', ')}.
              </li>
            )}
          </ul>
        </div>
      )}

      {currentCount > 0 && (
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium text-slate-700">Waar moeten de antwoorden heen?</legend>
          <div className="space-y-1.5">
            <label className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${mode === 'merge' ? 'border-blue-400 bg-blue-50' : 'border-slate-200'}`}>
              <input type="radio" name="mode" className="mt-1 accent-blue-600" checked={mode === 'merge'} onChange={() => setMode('merge')} />
              <span>
                <span className="font-medium">Aanvullen in de huidige afname ({currentRoundName(plan.sociogram)})</span>
                <span className="block text-xs text-slate-500">
                  {overwritten > 0 ? `De bestaande antwoorden van ${overwritten} leerling${overwritten === 1 ? '' : 'en'} worden vervangen.` : 'Bestaande antwoorden van andere leerlingen blijven staan.'}
                </span>
              </span>
            </label>
            <label className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${mode === 'newRound' ? 'border-blue-400 bg-blue-50' : 'border-slate-200'}`}>
              <input type="radio" name="mode" className="mt-1 accent-blue-600" checked={mode === 'newRound'} onChange={() => setMode('newRound')} />
              <span className="flex-1">
                <span className="font-medium">Als nieuwe afname</span>
                <span className="block text-xs text-slate-500">De huidige afname gaat naar Eerdere afnames.</span>
                {mode === 'newRound' && (
                  <span className="mt-1.5 block">
                    <Field label="Naam van de nieuwe afname" htmlFor="import-round-name">
                      <TextInput id="import-round-name" value={roundName} onChange={(e) => setRoundName(e.target.value)} maxLength={60} className="py-1" />
                    </Field>
                  </span>
                )}
              </span>
            </label>
          </div>
        </fieldset>
      )}

      <div className="flex justify-end">
        <Button variant="primary" disabled={!result || imported.length === 0} onClick={doImport}>
          {result && imported.length > 0 ? `Importeren (${imported.length} leerling${imported.length === 1 ? '' : 'en'})` : 'Niets om te importeren'}
        </Button>
      </div>
    </div>
  );
}

/** Venster om het sociogram via Google Forms af te nemen en de antwoorden te importeren. */
export function FormImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const plan = useAppStore((s) => activePlan(s));
  const [step, setStep] = useState<'prepare' | 'import'>('import');
  return (
    <Dialog open={open} title="Sociogram via Google Forms" onClose={onClose} width="max-w-3xl">
      <div role="tablist" aria-label="Stappen" className="mb-4 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
        {(
          [
            ['prepare', '1. Formulier maken'],
            ['import', '2. Antwoorden importeren'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={step === id}
            onClick={() => setStep(id)}
            className={`rounded-md px-3 py-1 text-sm font-medium ${step === id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {step === 'prepare' ? <PrepareStep plan={plan} /> : <ImportStep plan={plan} onDone={onClose} />}
    </Dialog>
  );
}
