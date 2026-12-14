import { useState, type FormEvent } from 'react';
import {
  Button,
  Description,
  FieldError,
  Input,
  Label,
  Radio,
  RadioGroup,
  Separator,
  TextField,
} from '@heroui/react';
import { ArrowRightIcon } from '@phosphor-icons/react';
import { PrimaryStatSchema } from '@lineage/game-data';
import { Crest } from './Crest';
import { getPlayableRaces, getStarterJobsForRace } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { slotNumber } from '../storage/slot-library';
import { gameStoreActions, useGameStore } from '../store/game-store';
export function CharacterCreation() {
  const { t } = useGameLocale();
  const slotId = useGameStore(s => s.slotId);
  const races = getPlayableRaces();
  const [raceId, setRaceId] = useState(() => races[0]?.id ?? '');
  const starterJobs = getStarterJobsForRace(raceId);
  const [selectedJobId, setSelectedJobId] = useState('');
  const activeJob = starterJobs.find((item) => item.id === selectedJobId) ?? starterJobs[0];
  const [name, setName] = useState(() => t('defaultName'));
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 24) {
      setInvalid(true);
      return;
    }
    if (!activeJob || pending) return;
    setPending(true);
    try {
      await gameRuntime.createCharacter({
        characterName: trimmed,
        raceId,
        starterJobId: activeJob.id,
      });
    } catch (err) {
      if (gameStoreActions.read().phase !== 'character_creation') return;
      gameStoreActions.patch({
        loadError: err instanceof Error ? err.message : t('creationFailed'),
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="px-5 py-10 sm:px-8 sm:py-14">
      <form noValidate onSubmit={handleSubmit} className="mx-auto max-w-2xl space-y-8">
        <header className="flex flex-col items-center gap-4 text-center">
          <div className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent">
            <Crest />
          </div>
          <p className="text-sm text-muted">{t('slotLabel', { number: slotNumber(slotId) })}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{t('creation')}</h1>
        </header>
        <Separator />
        <TextField
          value={name}
          onChange={(value) => {
            setName(value);
            setInvalid(false);
          }}
          isInvalid={invalid}
          isRequired
          maxLength={24}
        >
          <Label>{t('name')}</Label>
          <Input autoComplete="off" spellCheck={false} />
          <Description>{t('nameHint')}</Description>
          <FieldError>{t('invalidName')}</FieldError>
        </TextField>
        <Separator />
        <RadioGroup value={raceId} onChange={setRaceId}>
          <Label>{t('chooseRace')}</Label>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {races.map((race) => (
              <CreationOption key={race.id} id={race.id} />
            ))}
          </div>
        </RadioGroup>
        <Separator />
        <div className="space-y-4">
          <RadioGroup value={activeJob?.id ?? ''} onChange={setSelectedJobId}>
            <Label>{t('chooseJob')}</Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {starterJobs.map((job) => (
                <CreationOption key={job.id} id={job.id} />
              ))}
            </div>
          </RadioGroup>
          <dl aria-label={t('primary')} className="grid grid-cols-3 gap-4 pt-2 sm:grid-cols-6">
            {PrimaryStatSchema.options.map((stat) => (
              <div key={stat}>
                <dt className="text-xs text-muted">{t(stat)}</dt>
                <dd className="text-lg font-semibold">{activeJob?.basePrimaryStats?.[stat] ?? '—'}</dd>
              </div>
            ))}
          </dl>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-separator pt-4">
          <Button type="button" variant="secondary" isDisabled={pending} onPress={() => void gameRuntime.returnToSlots()}>
            {t('slotBack')}
          </Button>
          <Button type="submit" isDisabled={!activeJob || pending}>
            {t(pending ? 'registering' : 'begin')} <ArrowRightIcon aria-hidden />
          </Button>
        </footer>
      </form>
    </main>
  );
}

function CreationOption({ id }: { id: string }) {
  const { entityName, entityDesc } = useGameLocale();
  return (
    <Radio value={id}>
      <Radio.Content className="w-full justify-between rounded-xl px-3.5 py-3 data-[selected=true]:bg-accent-soft">
        <span>
          <span className="block text-sm font-medium">{entityName(id)}</span>
          <span className="block text-xs text-muted">{entityDesc(id)}</span>
        </span>
        <Radio.Control>
          <Radio.Indicator />
        </Radio.Control>
      </Radio.Content>
    </Radio>
  );
}
