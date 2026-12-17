import { Archive, CalendarPlus, Eye, FileUp, Info, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Plan, SociogramRound } from '../../models/types';
import { currentRoundName, deleteRound, startNewRound } from '../../services/sociogram/sociogramOps';
import { useAppStore } from '../../store/appStore';
import { Button, IconButton } from '../ui/Button';
import { ConfirmDialog, Dialog } from '../ui/Dialog';
import { Card, Checkbox, Field, TextInput } from '../ui/primitives';
import { HideButton } from './shared';
import { FormImportDialog } from './FormImportDialog';

const today = () => new Date().toISOString().slice(0, 10);
const formatDate = (d?: string) =>
  d ? new Date(d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }) : 'geen datum';

function NewRoundDialog({ plan, open, onClose }: { plan: Plan; open: boolean; onClose: () => void }) {
  const update = useAppStore((s) => s.update);
  const setSocio = useAppStore((s) => s.setSocio);
  const toast = useAppStore((s) => s.toast);
  const s = plan.sociogram;
  const filled = Object.keys(s.responses).length;
  const ruleCount = plan.rules.filter((r) => r.source === 'sociogram').length;
  const nextNumber = s.archive.length + (filled > 0 ? 2 : 1);
  const [name, setName] = useState(`Afname ${nextNumber}`);
  const [date, setDate] = useState(today());
  const [removeRules, setRemoveRules] = useState(true);

  const start = () => {
    let removed = 0;
    update((d) => {
      removed = startNewRound(d as Plan, { name, date, removeSociogramRules: removeRules && ruleCount > 0 });
    });
    setSocio({ socioRoundId: null, socioStudentId: null });
    toast(
      'success',
      `Nieuwe afname "${name.trim() || `Afname ${nextNumber}`}" gestart.${filled > 0 ? ` "${currentRoundName(s)}" staat bij Eerdere afnames.` : ''}${
        removed > 0 ? ` ${removed} sociogramregel${removed === 1 ? '' : 's'} verwijderd.` : ''
      }`,
    );
    onClose();
  };

  return (
    <Dialog
      open={open}
      title="Nieuwe afname starten"
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Annuleren</Button>
          <Button variant="primary" onClick={start}>
            Nieuwe afname starten
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-slate-700">
        <p>
          Je begint met lege formulieren voor alle leerlingen.{' '}
          {filled > 0 ? (
            <>
              De huidige afname (<strong>{currentRoundName(s)}</strong>, {filled} ingevuld) blijft bewaard bij <strong>Eerdere afnames</strong>, zodat je
              hem later nog kunt terugkijken.
            </>
          ) : (
            <>De huidige afname is nog leeg en wordt niet bewaard.</>
          )}{' '}
          Leerlingen, plattegrond en de gekozen doelen blijven staan.
        </p>
        <Field label="Naam van de nieuwe afname" htmlFor="round-name">
          <TextInput id="round-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Bijv. Periode 2" data-autofocus />
        </Field>
        <Field label="Afnamedatum" htmlFor="round-date">
          <TextInput id="round-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {ruleCount > 0 && (
          <div className="space-y-1">
            <Checkbox
              checked={removeRules}
              onChange={setRemoveRules}
              label={`Regels uit het vorige sociogram verwijderen (${ruleCount})`}
            />
            <p className="pl-6 text-xs text-slate-500">
              Aanbevolen: die regels zijn gebaseerd op de oude antwoorden. Handmatig gemaakte regels blijven altijd staan.
            </p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function ArchiveList({ plan }: { plan: Plan }) {
  const update = useAppStore((s) => s.update);
  const setSocio = useAppStore((s) => s.setSocio);
  const viewing = useAppStore((s) => s.socioRoundId);
  const [toDelete, setToDelete] = useState<SociogramRound | null>(null);
  const rounds = plan.sociogram.archive;
  if (rounds.length === 0) return null;
  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <h4 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <Archive size={15} /> Eerdere afnames ({rounds.length})
      </h4>
      <ul className="space-y-1">
        {rounds.map((r) => {
          const n = plan.students.filter((s) => r.responses[s.id]).length;
          const active = viewing === r.id;
          return (
            <li key={r.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${active ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-slate-800">{r.name}</div>
                <div className="text-xs text-slate-500">
                  {formatDate(r.date)} · {n} ingevuld
                </div>
              </div>
              <Button
                size="sm"
                variant={active ? 'subtle' : 'secondary'}
                icon={<Eye size={14} />}
                onClick={() => setSocio({ socioRoundId: active ? null : r.id, socioView: 'overview' })}
              >
                {active ? 'Sluiten' : 'Bekijken'}
              </Button>
              <IconButton size="sm" label={`${r.name} verwijderen`} onClick={() => setToDelete(r)}>
                <Trash2 size={14} className="text-red-600" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={!!toDelete}
        title="Eerdere afname verwijderen"
        message={
          <>
            Weet je zeker dat je <strong>{toDelete?.name}</strong> wilt verwijderen? De antwoorden van deze afname gaan verloren. Ongedaan maken kan met
            Ctrl+Z.
          </>
        }
        confirmLabel="Verwijderen"
        danger
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) {
            update((d) => deleteRound(d as Plan, toDelete.id));
            if (viewing === toDelete.id) setSocio({ socioRoundId: null });
          }
          setToDelete(null);
        }}
      />
    </div>
  );
}

/** Kaart met de huidige afname (naam, datum, voortgang), "Nieuwe afname starten" en het archief. */
export function RoundsCard({ plan }: { plan: Plan }) {
  const update = useAppStore((s) => s.update);
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const s = plan.sociogram;
  const filled = plan.students.filter((st) => s.responses[st.id]).length;

  return (
    <Card title="Afname" actions={<HideButton />}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Naam" htmlFor="socio-name">
              <TextInput
                id="socio-name"
                value={s.name ?? ''}
                placeholder={currentRoundName(s)}
                maxLength={60}
                onChange={(e) => update((d) => void (d.sociogram.name = e.target.value || undefined), { coalesceKey: 'socio-name' })}
              />
            </Field>
          </div>
          <div className="w-40">
            <Field label="Afnamedatum" htmlFor="socio-date">
              <TextInput
                id="socio-date"
                type="date"
                value={s.date ?? ''}
                onChange={(e) => update((d) => void (d.sociogram.date = e.target.value || undefined))}
              />
            </Field>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-slate-700">
            <strong>{filled}</strong> van {plan.students.length} ingevuld
          </span>
          <Button size="sm" icon={<CalendarPlus size={15} />} onClick={() => setNewOpen(true)}>
            Nieuwe afname starten
          </Button>
        </div>
        <Button variant="primary" block icon={<FileUp size={16} />} onClick={() => setImportOpen(true)}>
          Antwoorden importeren uit Google Forms
        </Button>
        <p className="flex gap-1.5 text-xs text-slate-500">
          <Info size={14} className="mt-px shrink-0" />
          Het overzicht en de snelle matrixinvoer staan rechts. De gegevens komen nooit in de PNG- of PDF-export van de plattegrond.
        </p>
      </div>
      <ArchiveList plan={plan} />
      {newOpen && <NewRoundDialog plan={plan} open onClose={() => setNewOpen(false)} />}
      {importOpen && <FormImportDialog open onClose={() => setImportOpen(false)} />}
    </Card>
  );
}
