import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { alertsQuery } from '@/application/queries';
import { byUrgency, isOpen } from '@/domain/monitoring/alerts';
import { AlertRow } from '@/ui/alert-row';
import { useHelios, useSystem } from '@/ui/helios';
import { CheckIcon } from '@/ui/icons';
import { Failure, Notice, Placeholder, Screen, Section } from '@/ui/primitives';

export default function AlertsScreen() {
  const { gateway } = useHelios();
  const { view, now, error, refetch } = useSystem();
  const journal = useQuery(alertsQuery(gateway));
  const past = journal.data?.filter((alert) => !isOpen(alert)).sort((a, b) => b.raisedAt - a.raisedAt);

  if (!view) return <Screen title="Alertes">{error ? <Failure error={error} onRetry={refetch} /> : <Placeholder height={60} />}</Screen>;
  const open = [...view.alerts].sort(byUrgency);

  return (
    <Screen title="Alertes">
      <Section title="En cours">
        {open.length ? (
          open.map((alert, index) => <AlertRow key={alert.id} alert={alert} now={now} utcOffsetMin={view.offset} last={index === open.length - 1} />)
        ) : (
          <Notice icon={<CheckIcon />}>Aucune anomalie en cours.</Notice>
        )}
      </Section>
      {past?.length ? (
        <Section title="Terminées">
          {past.map((alert, index) => (
            <AlertRow key={alert.id} alert={alert} now={now} utcOffsetMin={view.offset} last={index === past.length - 1} />
          ))}
        </Section>
      ) : null}
      {journal.isPending ? <View style={{ marginTop: 28 }}><Placeholder height={180} /></View> : null}
      {journal.isError && !past ? <Failure error={journal.error} onRetry={journal.refetch} /> : null}
    </Screen>
  );
}
