import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { energyQuery, framesQuery } from '@/application/queries';
import { TARGETS, grossGain, netGain, summarize, trackerShare, type DailyEnergy } from '@/domain/energy/energy';
import { SECOND, addDays, daysBetween, type DayKey } from '@/domain/shared/time';
import { SILENCE_PERIODS } from '@/domain/tracking/contact';
import { EnergyBars } from '@/ui/charts/energy-bars';
import { PowerCurve } from '@/ui/charts/power-curve';
import { energyCsv, framesCsv, shareCsv } from '@/ui/export';
import { dayName, gain, number, percent, shortDay, wattHours } from '@/ui/format';
import { useHelios, useSystem, type SystemView } from '@/ui/helios';
import { BackIcon, NextIcon, ShareIcon } from '@/ui/icons';
import { Button, Failure, IconButton, Notice, Placeholder, Reading, Screen, Section, Segmented } from '@/ui/primitives';
import { colors, text } from '@/ui/theme';

type Period = 'day' | 'week' | 'month';
const LENGTH: Record<Period, number> = { day: 1, week: 7, month: 30 };

export default function ProductionScreen() {
  const { view, error, refetch } = useSystem();
  return (
    <Screen title="Production">
      {view ? <Production view={view} /> : error ? <Failure error={error} onRetry={refetch} /> : <Placeholder height={320} />}
    </Screen>
  );
}

function Production({ view }: { view: SystemView }) {
  const { today } = view;
  const [period, setPeriod] = useState<Period>('day');
  /** The last day shown; null follows today past midnight. */
  const [anchor, setAnchor] = useState<DayKey | null>(null);
  const last = anchor ?? today;
  const first = addDays(last, 1 - LENGTH[period]);

  const move = (direction: 1 | -1) => {
    const next = addDays(last, direction * LENGTH[period]);
    setAnchor(next >= today ? null : next);
  };

  return (
    <>
      <Segmented
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'day', label: 'Jour' },
          { value: 'week', label: '7 jours' },
          { value: 'month', label: '30 jours' },
        ]}
      />
      <View style={styles.navigator}>
        <IconButton label="Période précédente" onPress={() => move(-1)}>
          <BackIcon size={20} />
        </IconButton>
        <Text style={[text.strong, styles.period]}>{period === 'day' ? dayName(last, today) : `${shortDay(first)} – ${shortDay(last)}`}</Text>
        <IconButton label="Période suivante" onPress={() => move(1)} disabled={last === today}>
          <NextIcon size={20} />
        </IconButton>
      </View>
      {period === 'day' ? (
        <Day view={view} day={last} />
      ) : (
        <Days
          key={`${first}${last}`}
          first={first}
          last={last}
          today={today}
          onOpen={(day) => {
            setAnchor(day === today ? null : day);
            setPeriod('day');
          }}
        />
      )}
    </>
  );
}

function Day({ view, day }: { view: SystemView; day: DayKey }) {
  const { gateway } = useHelios();
  const { today, offset, tracker } = view;
  const frames = useQuery(framesQuery(gateway, day));
  const energies = useQuery(energyQuery(gateway, day, day));
  const energy = energies.data?.[0];

  if (frames.isPending || energies.isPending) return <Placeholder height={250} />;
  return (
    <>
      {frames.data ? (
        <PowerCurve
          key={day}
          frames={frames.data}
          day={day}
          utcOffsetMin={offset}
          // The cycle of that day is unknown here: never break a line for less than half an hour.
          gapMs={Math.max(SILENCE_PERIODS * tracker.uplinkPeriodS * SECOND, 30 * 60 * SECOND)}
        />
      ) : (
        <Failure error={frames.error} onRetry={frames.refetch} />
      )}
      {energy ? (
        <>
          <Balance energy={energy} partial={day === today} />
          {energy.regulated ? <Regulated>Une batterie est passée en régulation : la comparaison de ce jour est faussée, il ne compte pas dans les moyennes.</Regulated> : null}
          {frames.data?.length ? <Export name={`helios-${day}.csv`} csv={() => framesCsv(frames.data)} /> : null}
        </>
      ) : energies.isError ? (
        <Failure error={energies.error} onRetry={energies.refetch} />
      ) : (
        <Section>
          <Notice>Aucune mesure reçue pour ce jour.</Notice>
        </Section>
      )}
    </>
  );
}

function Balance({ energy, partial }: { energy: DailyEnergy; partial: boolean }) {
  const net = netGain(energy);
  return (
    <Section title="Bilan du jour" aside={partial ? 'Provisoire' : undefined}>
      <Reading label="Panneau mobile" mark={colors.mobile} value={wattHours(energy.mobile)} />
      <Reading label="Panneau fixe" mark={colors.fixed} value={wattHours(energy.fixed)} />
      <Reading label="Consommation du suiveur" note={shareNote(trackerShare(energy))} value={wattHours(energy.tracker)} />
      <Reading label="Gain brut" value={gain(grossGain(energy))} />
      <Reading label="Gain net" note={partial ? 'Suiveur déduit' : `Suiveur déduit. ${targetNote(net)}`} value={gain(net)} last />
    </Section>
  );
}

function Days({ first, last, today, onOpen }: { first: DayKey; last: DayKey; today: DayKey; onOpen: (day: DayKey) => void }) {
  const { gateway } = useHelios();
  const [picked, setPicked] = useState(last);
  const { data, error, isPending, refetch } = useQuery(energyQuery(gateway, first, last));

  if (isPending) return <Placeholder height={250} />;
  if (!data) return <Failure error={error} onRetry={refetch} />;
  const { total, meanNetGain, meanGrossGain, countedDays, regulatedDays } = summarize(data, today);
  const enough = countedDays >= TARGETS.campaignDays;
  const pickedEnergy = data.find((energy) => energy.day === picked);

  return (
    <>
      <EnergyBars days={daysBetween(first, last)} energies={data} today={today} picked={picked} onPick={setPicked} />
      <View style={styles.open}>
        <Button
          kind="secondary"
          label={`Voir ${picked === today ? 'aujourd’hui' : `le ${shortDay(picked)}`}${pickedEnergy ? ` (${gain(netGain(pickedEnergy))} net)` : ''}`}
          onPress={() => onOpen(picked)}
          disabled={!pickedEnergy}
        />
      </View>
      {data.length ? (
        <>
          <Section title="Bilan de la période">
            <Reading label="Panneau mobile" mark={colors.mobile} value={wattHours(total.mobile)} />
            <Reading label="Panneau fixe" mark={colors.fixed} value={wattHours(total.fixed)} />
            <Reading label="Consommation du suiveur" note={shareNote(trackerShare(total))} value={wattHours(total.tracker)} />
            <Reading label="Gain brut moyen" value={gain(meanGrossGain)} />
            <Reading label="Gain net moyen" note={enough ? `Sur ${countedDays} jours complets. ${targetNote(meanNetGain)}` : `${TARGETS.campaignDays} jours complets nécessaires, ${number(countedDays)} disponible${countedDays > 1 ? 's' : ''}`} value={gain(meanNetGain)} last />
          </Section>
          {regulatedDays ? (
            <Regulated>
              {regulatedDays === 1 ? 'Un jour régulé est exclu' : `${regulatedDays} jours régulés sont exclus`} des gains moyens : une batterie pleine y limitait la production.
            </Regulated>
          ) : null}
          <Export name={`helios-${first}-${last}.csv`} csv={() => energyCsv(data)} />
        </>
      ) : (
        <Section>
          <Notice>Aucune mesure reçue sur cette période.</Notice>
        </Section>
      )}
    </>
  );
}

const targetNote = (net: number | null) => (net === null ? '' : `Objectif ${percent(TARGETS.netGain, 0)} ${net >= TARGETS.netGain ? 'atteint' : 'non atteint'}`);
const shareNote = (share: number | null) => (share === null ? undefined : `${percent(share)} de l’énergie mobile, objectif sous ${percent(TARGETS.trackerShare, 0)}`);

function Regulated({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.note}>
      <Notice>{children}</Notice>
    </View>
  );
}

function Export({ name, csv }: { name: string; csv: () => string }) {
  const share = useMutation({ mutationFn: () => shareCsv(name, csv()) });
  return (
    <View style={styles.export}>
      <Button kind="secondary" label="Exporter en CSV" icon={<ShareIcon size={20} color={colors.accent} />} busy={share.isPending} onPress={() => share.mutate()} />
      {share.isError ? <Text style={text.label}>Le fichier n’a pas pu être partagé. Réessayez.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  navigator: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginLeft: -13, marginVertical: 8 },
  period: { flex: 1, textAlign: 'center' },
  open: { marginTop: 12 },
  note: { marginTop: 12 },
  export: { marginTop: 24, gap: 8 },
});
