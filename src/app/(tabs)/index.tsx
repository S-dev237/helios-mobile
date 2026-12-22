import { StyleSheet, Text, View } from 'react-native';
import { netGain } from '@/domain/energy/energy';
import { byUrgency, needsAttention } from '@/domain/monitoring/alerts';
import { dayKey } from '@/domain/shared/time';
import { sunPosition, sunTimes } from '@/domain/tracking/sun';
import { POINTING_TOLERANCE, pointingError } from '@/domain/tracking/tracker';
import { AlertRow } from '@/ui/alert-row';
import { SkyChart } from '@/ui/charts/sky-chart';
import { CORRECTION, STATE, ago, celsius, clock, dayName, degrees, gain, moment, number, seconds, wattHours, watts } from '@/ui/format';
import { useSystem, type SystemView } from '@/ui/helios';
import { OfflineIcon } from '@/ui/icons';
import { Failure, Notice, Placeholder, Reading, Screen, Section } from '@/ui/primitives';
import { colors, text } from '@/ui/theme';

export default function SystemScreen() {
  const { view, now, error, refetch } = useSystem();
  return (
    <Screen title={view?.tracker.name ?? 'Helios'} subtitle={view?.tracker.site.name}>
      {view ? <System view={view} now={now} /> : error ? <Failure error={error} onRetry={refetch} /> : <Loading />}
    </Screen>
  );
}

function System({ view, now }: { view: SystemView; now: number }) {
  const { tracker, frame, contact, offset, today, weather } = view;
  const { site } = tracker;
  const urgent = view.alerts.filter((alert) => needsAttention(alert) && alert.rule !== 'silent').sort(byUrgency);
  const stale = contact.kind !== 'live' || view.offline;

  const sun = sunPosition(now, site);
  const times = sunTimes(today, site);
  const error = frame && !stale ? pointingError(frame, site) : null;
  const sunText = sun.elevation > 0 ? `${degrees(sun.azimuth, 0)} · haut. ${degrees(sun.elevation, 0)}` : 'Sous l’horizon';
  const energyDay = frame ? dayKey(frame.at, offset) : today;

  return (
    <>
      <Status view={view} now={now} />
      {urgent.length ? (
        <View style={styles.alerts}>
          {urgent.map((alert, index) => (
            <AlertRow key={alert.id} alert={alert} now={now} utcOffsetMin={offset} last={index === urgent.length - 1} />
          ))}
        </View>
      ) : null}

      <View style={styles.sky}>
        <SkyChart
          site={site}
          day={today}
          now={now}
          panel={frame?.panel ?? null}
          stale={stale}
          summary={`Carte du ciel. Soleil : ${sunText}. ${frame ? `Panneau orienté à ${degrees(frame.panel.azimuth, 0)}, incliné de ${degrees(frame.panel.tilt, 0)}.` : ''}`}
        />
      </View>
      <Reading label="Soleil" value={sunText} note={times ? `Lever ${clock(times.sunrise, offset)}, coucher ${clock(times.sunset, offset)}` : undefined} />
      {frame ? (
        <>
          <Reading label="Panneau" value={`${degrees(frame.panel.azimuth, 0)} · incl. ${degrees(frame.panel.tilt, 0)}`} last={error === null} />
          {error !== null ? <Reading label="Écart de pointage" note={`Tolérance ${POINTING_TOLERANCE}°`} value={degrees(error)} last /> : null}

          <Section title="Puissance" aside={moment(frame.at, now, offset)}>
            <PowerBars mobile={frame.power.mobile} fixed={frame.power.fixed} />
          </Section>

          <Section title="Énergie" aside={dayName(energyDay, today)}>
            <Reading label="Panneau mobile" mark={colors.mobile} value={wattHours(frame.energy.mobile)} />
            <Reading label="Panneau fixe" mark={colors.fixed} value={wattHours(frame.energy.fixed)} />
            <Reading label="Consommation du suiveur" value={wattHours(frame.energy.tracker)} />
            <Reading label="Gain net" note={energyDay === today ? 'Provisoire, la journée n’est pas finie' : undefined} value={gain(netGain(frame.energy))} last />
          </Section>

          <Section title="Conditions">
            <Reading label="Batterie mobile" value={`${number(frame.batteryVolts, 2)} V`} />
            <Reading label="Température du panneau mobile" value={celsius(frame.temperature.mobile)} />
            <Reading label="Température du panneau fixe" value={celsius(frame.temperature.fixed)} />
            <Reading label="Air ambiant" value={`${celsius(frame.temperature.ambient)} · ${frame.humidity} %`} last={!weather} />
            {weather ? <Reading label="Ciel" note={`Source : ${weather.source}`} value={`${number(weather.cloudCover)} % de nuages · ${number(weather.irradiance)} W/m²`} last /> : null}
          </Section>

          <Section title="Réglages du suivi">
            <Reading label="Temps de cycle" value={seconds(tracker.cyclePeriodS)} />
            <Reading
              label="Mode de correction"
              value={CORRECTION[frame.correctionMode].title}
              last={frame.state !== 'tracking'}
            />
            {frame.state === 'tracking' ? <Reading label="Correction appliquée" note="Azimut · inclinaison, bornée à ±5°" value={`${degrees(frame.correction.azimuth)} · ${degrees(frame.correction.tilt)}`} last /> : null}
          </Section>
        </>
      ) : null}
    </>
  );
}

/** The one question the screen answers first: does it work, and since when do we know. */
function Status({ view: { frame, contact, tracker, offline, knownAt, offset }, now }: { view: SystemView; now: number }) {
  if (contact.kind === 'never' || !frame) {
    return <Notice>Aucune trame reçue pour l’instant. La première arrive dans les {seconds(tracker.uplinkPeriodS)} qui suivent la mise en service.</Notice>;
  }
  if (contact.kind === 'silent') {
    return (
      <View style={[styles.status, styles.silent]} accessibilityRole="alert">
        <Text style={[text.figure, { color: colors.alarm }]}>Système muet</Text>
        <Text style={[text.body, { color: colors.ink }]}>
          Dernier contact {moment(contact.lastAt, now, offset)}, {ago(now - contact.lastAt)}. Les valeurs ci-dessous datent de ce moment.
        </Text>
      </View>
    );
  }
  const { title, detail } = STATE[frame.state];
  return (
    <View style={styles.status}>
      {offline ? (
        <Notice icon={<OfflineIcon />}>Serveur injoignable. Dernières données {moment(knownAt, now, offset)}.</Notice>
      ) : null}
      <Text style={[text.figure, frame.state === 'safety' && { color: colors.alarm }]}>{title}</Text>
      <Text style={text.body}>{detail}</Text>
      <Text style={text.label}>
        Trame reçue {ago(now - contact.lastAt)}
        {contact.nextAt > now ? `, prochaine vers ${clock(contact.nextAt, offset)}` : ', la suivante est attendue'}
      </Text>
    </View>
  );
}

function PowerBars({ mobile, fixed }: { mobile: number; fixed: number }) {
  const max = Math.max(mobile, fixed, 0.1);
  return (
    <View style={styles.bars}>
      {(
        [
          ['Mobile', mobile, colors.mobile],
          ['Fixe', fixed, colors.fixed],
        ] as const
      ).map(([label, value, color]) => (
        <View key={label} style={styles.bar} accessible accessibilityLabel={`Panneau ${label.toLowerCase()} : ${watts(value)}`}>
          <Text style={[text.body, styles.barLabel]}>{label}</Text>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${(value / max) * 100}%`, backgroundColor: color }]} />
          </View>
          <Text style={[text.value, styles.barValue]}>{watts(value)}</Text>
        </View>
      ))}
    </View>
  );
}

function Loading() {
  return (
    <View style={styles.loading}>
      <Placeholder height={82} />
      <Placeholder height={320} />
      <Placeholder height={120} />
    </View>
  );
}

const styles = StyleSheet.create({
  status: { gap: 2, marginTop: 8 },
  silent: { backgroundColor: colors.alarmWash, borderRadius: 10, padding: 14 },
  alerts: { marginTop: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  sky: { marginTop: 20, marginBottom: 8 },
  bars: { gap: 6, marginTop: 4 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
  barLabel: { width: 64 },
  track: { flex: 1, height: 14 },
  fill: { height: 14, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  barValue: { width: 76, textAlign: 'right' },
  loading: { gap: 20, marginTop: 8 },
});
