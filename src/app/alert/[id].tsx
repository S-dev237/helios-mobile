import { useMutation, useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { acknowledgeAlert } from '@/application/commands';
import { alertsQuery } from '@/application/queries';
import { isOpen, needsAttention, severityOf } from '@/domain/monitoring/alerts';
import { ruleOf } from '@/domain/monitoring/catalogue';
import { alertTiming } from '@/ui/alert-row';
import { explain, moment } from '@/ui/format';
import { useHelios, useSystem } from '@/ui/helios';
import { WarningIcon } from '@/ui/icons';
import { Button, Notice, Placeholder, SeverityIcon, StackScreen } from '@/ui/primitives';
import { colors, space, text } from '@/ui/theme';

const SEVERITY = { critical: 'Critique', warning: 'À surveiller', info: 'Information' } as const;

export default function AlertScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { gateway, bus, canControl } = useHelios();
  const { view, now } = useSystem();
  const journal = useQuery(alertsQuery(gateway));
  const acknowledge = useMutation({ mutationFn: () => acknowledgeAlert({ gateway, bus }, id) });

  const alert = view?.alerts.find((candidate) => candidate.id === id) ?? journal.data?.find((candidate) => candidate.id === id);
  if (!alert || !view) {
    const waiting = !view || journal.isPending;
    return <StackScreen title="Alerte">{waiting ? <Placeholder height={200} /> : <Notice>Cette alerte n’est plus au journal : l’anomalie a pris fin.</Notice>}</StackScreen>;
  }

  const rule = ruleOf(alert.rule);
  const severity = severityOf(alert);
  return (
    <StackScreen title={rule.title}>
      <View style={styles.state}>
        <SeverityIcon severity={severity} quiet={!isOpen(alert)} />
        <Text style={text.strong}>{isOpen(alert) ? SEVERITY[severity] : 'Terminée'}</Text>
        <Text style={text.label}>{alertTiming(alert, now, view.offset)}</Text>
      </View>
      <Part title="Ce qui est observé">{rule.condition}</Part>
      <Part title="Ce que fait le suiveur">{rule.reaction}</Part>
      <Part title="Ce que vous pouvez faire">{rule.advice}</Part>

      <View style={styles.actions}>
        {acknowledge.isError ? (
          <Notice tone="alarm" icon={<WarningIcon color={colors.alarm} />}>
            {explain(acknowledge.error)}
          </Notice>
        ) : null}
        {alert.acknowledgedAt ? <Text style={text.label}>Prise en compte {moment(alert.acknowledgedAt, now, view.offset)}.</Text> : null}
        {/* The silence is the app's own finding: the server has nothing to acknowledge. */}
        {needsAttention(alert) && alert.rule !== 'silent' && canControl ? <Button label="Prendre en compte" busy={acknowledge.isPending} onPress={() => acknowledge.mutate()} /> : null}
      </View>
    </StackScreen>
  );
}

function Part({ title, children }: { title: string; children: string }) {
  return (
    <View style={styles.part}>
      <Text style={text.section} accessibilityRole="header">
        {title}
      </Text>
      <Text style={text.body}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  state: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  part: { gap: 4, marginTop: space.section },
  actions: { gap: 12, marginTop: 36 },
});
