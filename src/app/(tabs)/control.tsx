import { useMutation, useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { sendCommand } from '@/application/commands';
import { commandsQuery } from '@/application/queries';
import { CYCLE_TARGET, pendingCommand, refusalOf, type Command, type CommandLog, type CommandRequest } from '@/domain/control/commands';
import type { CorrectionMode } from '@/domain/tracking/tracker';
import { COMMAND_STATUS, CORRECTION, STATE, clock, commandName, explain, moment, seconds } from '@/ui/format';
import { useHelios, useSystem, type SystemView } from '@/ui/helios';
import { CheckIcon, WarningIcon } from '@/ui/icons';
import { Button, Chips, Failure, Notice, Placeholder, Radios, Screen, Section } from '@/ui/primitives';
import { colors, text } from '@/ui/theme';

export default function ControlScreen() {
  const { gateway } = useHelios();
  const { view, now, error, refetch } = useSystem();
  const log = useQuery(commandsQuery(gateway));
  const failed = view ? log.error : error;
  return (
    <Screen title="Commandes">
      {view && log.data ? (
        <Control view={view} log={log.data} now={now} />
      ) : failed ? (
        <Failure error={failed} onRetry={view ? log.refetch : refetch} />
      ) : (
        <Placeholder height={320} />
      )}
    </Screen>
  );
}

const CYCLES = [60, 120, 300, 600, 900, 1800, 3600].map((value) => ({ value, label: seconds(value) }));
const REST = [
  { value: null, label: 'Jusqu’à la reprise' },
  { value: 60, label: '1 h' },
  { value: 180, label: '3 h' },
  { value: 720, label: '12 h' },
];
const MODES = (['panel', 'astronomical', 'ldr'] as const).map((value) => ({ value, label: CORRECTION[value].title, detail: CORRECTION[value].detail }));

function Control({ view, log, now }: { view: SystemView; log: CommandLog; now: number }) {
  const { canControl } = useHelios();
  const { tracker, frame, contact, offset } = view;
  const [cycle, setCycle] = useState(tracker.cyclePeriodS);
  const [mode, setMode] = useState<CorrectionMode | null>(frame?.correctionMode ?? null);
  const [rest, setRest] = useState<number | null>(null);
  const hibernating = frame?.state === 'hibernation';

  if (!canControl) {
    return (
      <View style={styles.locked}>
        <Notice>Seul un opérateur peut commander le suiveur. Saisissez sa clé dans les réglages pour continuer.</Notice>
        <Button label="Saisir la clé opérateur" onPress={() => router.push('/settings')} />
        <Journal log={log} now={now} utcOffsetMin={offset} />
      </View>
    );
  }

  const sender = { view, log };
  return (
    <>
      <Text style={text.body}>
        {contact.kind === 'live'
          ? `Le suiveur n’écoute qu’après avoir émis : une commande prend effet à la prochaine trame, vers ${clock(Math.max(contact.nextAt, now), offset)}.`
          : 'Le suiveur est muet : une commande attendra son prochain contact, et échouera s’il ne revient pas.'}
        {log.quota ? ` ${log.quota.used} envoi${log.quota.used > 1 ? 's' : ''} sur ${log.quota.limit} aujourd’hui.` : ''}
      </Text>

      <Section title="Suivi" aside={frame ? STATE[frame.state].title : undefined}>
        {hibernating ? (
          <Send {...sender} request={{ type: 'hibernation', active: false, minutes: null }} label="Reprendre le suivi" />
        ) : (
          <View style={styles.setting}>
            <Text style={text.body}>L’hibernation met le panneau au repos, par mauvais temps ou pour une intervention.</Text>
            <Chips options={REST} value={rest} onChange={setRest} />
            <Send {...sender} request={{ type: 'hibernation', active: true, minutes: rest }} label="Mettre en hibernation" kind="secondary" confirm="Le panneau cessera de suivre le Soleil, et produira moins." />
          </View>
        )}
      </Section>

      <Section title="Temps de cycle" aside={`Actuel : ${seconds(tracker.cyclePeriodS)}`}>
        <View style={styles.setting}>
          <Chips options={CYCLES} value={cycle} onChange={setCycle} />
          {cycle > CYCLE_TARGET ? <Text style={text.label}>Au-delà de {seconds(CYCLE_TARGET)}, l’exigence de réactivité du cahier des charges n’est plus tenue.</Text> : null}
          {cycle < CYCLE_TARGET ? <Text style={text.label}>Un cycle court consomme plus et peut dépasser le temps d’antenne d’un réseau public.</Text> : null}
          <Send {...sender} request={{ type: 'cycle', seconds: cycle }} label={`Passer à ${seconds(cycle)}`} hideUnchanged />
        </View>
      </Section>

      <Section title="Mode de correction" aside={frame ? `Actuel : ${CORRECTION[frame.correctionMode].title}` : undefined}>
        <Radios options={MODES} value={mode} onChange={setMode} />
        {mode ? <Send {...sender} request={{ type: 'correction', mode }} label={`Passer en mode ${CORRECTION[mode].title}`} hideUnchanged /> : null}
      </Section>

      <Section title="Horloge">
        <View style={styles.setting}>
          <Text style={text.body}>Remet l’horloge du suiveur à l’heure du serveur, en cas d’alerte « Horloge non fiable ».</Text>
          <Send {...sender} request={{ type: 'clock' }} label="Remettre à l’heure" kind="secondary" />
        </View>
      </Section>

      <Journal log={log} now={now} utcOffsetMin={offset} />
    </>
  );
}

/** A command's button, with everything that may stop it, said before it is pressed. */
function Send({
  view,
  log,
  request,
  label,
  kind,
  confirm,
  hideUnchanged,
}: {
  view: SystemView;
  log: CommandLog;
  request: CommandRequest;
  label: string;
  kind?: 'primary' | 'secondary';
  /** What pressing costs, asked again before it leaves. */
  confirm?: string;
  hideUnchanged?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const { gateway, bus } = useHelios();
  const context = { tracker: view.tracker, frame: view.frame, log };
  const send = useMutation({
    mutationFn: () => sendCommand({ gateway, bus }, request, context),
    onSuccess: () => {
      setAsking(false);
      if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });
  const pending = pendingCommand(log, request.type);
  const refusal = refusalOf(request, context);
  if (pending) return <Notice>{`${commandName(pending.request)} : en attente du suiveur.`}</Notice>;
  if (refusal === 'unchanged' && hideUnchanged) return null;
  return (
    <View style={styles.send}>
      {asking ? (
        <>
          <Notice>{confirm}</Notice>
          <View style={styles.pair}>
            <View style={styles.fill}>
              <Button kind="secondary" label="Annuler" onPress={() => setAsking(false)} />
            </View>
            <View style={styles.fill}>
              <Button label="Confirmer" busy={send.isPending} onPress={() => send.mutate()} />
            </View>
          </View>
        </>
      ) : (
        <Button kind={kind} label={label} busy={send.isPending} disabled={refusal !== null} onPress={() => (confirm ? setAsking(true) : send.mutate())} />
      )}
      {refusal === 'quota' ? <Text style={text.label}>Quota du réseau atteint : les envois reprennent demain.</Text> : null}
      {send.isError ? (
        <Notice tone="alarm" icon={<WarningIcon color={colors.alarm} />}>
          {explain(send.error)}
        </Notice>
      ) : null}
    </View>
  );
}

const STATUS_ICON: Record<Command['status'], ReactNode> = {
  sent: null,
  acknowledged: <CheckIcon size={18} color={colors.muted} />,
  failed: <WarningIcon size={18} color={colors.alarm} />,
};

function Journal({ log, now, utcOffsetMin }: { log: CommandLog; now: number; utcOffsetMin: number }) {
  if (!log.items.length) return null;
  return (
    <Section title="Journal">
      {log.items.map((command, index) => (
        <View key={command.id} style={[styles.entry, index === log.items.length - 1 && styles.last]} accessible>
          <View style={styles.fill}>
            <Text style={text.strong}>{commandName(command.request)}</Text>
            <Text style={text.label}>Demandée {moment(command.requestedAt, now, utcOffsetMin)}</Text>
          </View>
          {STATUS_ICON[command.status]}
          <Text style={[text.label, { color: command.status === 'failed' ? colors.alarm : colors.ink }]}>{COMMAND_STATUS[command.status]}</Text>
        </View>
      ))}
    </Section>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  locked: { gap: 16, marginTop: 8 },
  setting: { gap: 12 },
  send: { gap: 8, marginTop: 4 },
  pair: { flexDirection: 'row', gap: 8 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 60, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  last: { borderBottomWidth: 0 },
});
