import { useMutation } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';
import { normalizeServerUrl, type Settings } from '@/application/settings';
import { allowNotifications, canNotify } from '@/infrastructure/device/notifications';
import { HttpGateway } from '@/infrastructure/http/http-gateway';
import type { Incident, SimulationGateway } from '@/infrastructure/simulation/simulation-gateway';
import { explain } from '@/ui/format';
import { useHelios } from '@/ui/helios';
import { CheckIcon, WarningIcon } from '@/ui/icons';
import { Button, Chips, Notice, Radios, Section, Segmented, StackScreen } from '@/ui/primitives';
import { TOUCH, colors, radius, text } from '@/ui/theme';

export default function SettingsScreen() {
  const { settings, operatorKey, configure, simulation } = useHelios();
  const [source, setSource] = useState<Settings['source']>(settings.source);

  const choose = (next: Settings['source']) => {
    setSource(next);
    // The server only takes over once it has answered.
    if (next === 'simulation' && settings.source !== 'simulation') void configure({ ...settings, source: 'simulation' }, operatorKey);
  };

  return (
    <StackScreen title="Réglages">
      <Section title="Source des données">
        <Segmented
          value={source}
          onChange={choose}
          options={[
            { value: 'simulation', label: 'Simulation' },
            { value: 'server', label: 'Serveur Helios' },
          ]}
        />
      </Section>
      {source === 'server' ? <ServerForm /> : simulation ? <SimulationControls simulation={simulation} /> : null}
      <Notifications />
      <Section title="À propos">
        <Text style={text.body}>Helios {Constants.expoConfig?.version}, supervision du suiveur solaire à deux axes. ENSPY, Électronique et Interfaçage, 2026/2027.</Text>
      </Section>
    </StackScreen>
  );
}

function ServerForm() {
  const { settings, operatorKey, configure } = useHelios();
  const [url, setUrl] = useState(settings.serverUrl);
  const [key, setKey] = useState(operatorKey ?? '');
  const connect = useMutation({
    mutationFn: async () => {
      const serverUrl = normalizeServerUrl(url);
      if (!serverUrl) return 'address' as const;
      const secret = key.trim() || null;
      await new HttpGateway(serverUrl, secret).overview();
      await configure({ ...settings, source: 'server', serverUrl }, secret);
      setUrl(serverUrl);
      return 'connected' as const;
    },
  });
  return (
    <View style={styles.form}>
      <Field label="Adresse du serveur" value={url} onChangeText={setUrl} placeholder="helios.exemple.cm" keyboardType="url" autoComplete="off" />
      <Field label="Clé opérateur" note="Nécessaire pour envoyer des commandes. Gardée dans le coffre du téléphone." value={key} onChangeText={setKey} secureTextEntry autoComplete="off" />
      <Button label="Se connecter" busy={connect.isPending} disabled={!url.trim()} onPress={() => connect.mutate()} />
      {connect.isError ? (
        <Notice tone="alarm" icon={<WarningIcon color={colors.alarm} />}>
          {explain(connect.error)}
        </Notice>
      ) : null}
      {connect.data === 'address' ? (
        <Notice tone="alarm" icon={<WarningIcon color={colors.alarm} />}>
          Cette adresse n’est pas utilisable. Hors du réseau local, elle doit être en https.
        </Notice>
      ) : null}
      {connect.data === 'connected' ? <Notice icon={<CheckIcon />}>Connecté. L’application affiche maintenant les données du serveur.</Notice> : null}
    </View>
  );
}

function Field({ label, note, ...input }: { label: string; note?: string } & TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={text.strong}>{label}</Text>
      <TextInput
        {...input}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        style={[text.body, styles.input, focused && styles.inputFocused]}
      />
      {note ? <Text style={text.label}>{note}</Text> : null}
    </View>
  );
}

const HOURS = [
  { value: null, label: 'Heure réelle' },
  { value: 8, label: '8 h' },
  { value: 12.5, label: '12 h 30' },
  { value: 16, label: '16 h' },
  { value: 21, label: '21 h' },
];
const INCIDENTS: { value: Incident | 'none'; label: string; detail: string }[] = [
  { value: 'none', label: 'Aucun', detail: 'Le suiveur fonctionne normalement.' },
  { value: 'link_cut', label: 'Liaison coupée', detail: 'Plus aucune trame : le système devient muet.' },
  { value: 'battery_low', label: 'Batterie faible', detail: 'Mise en position de sécurité.' },
  { value: 'servo_overcurrent', label: 'Moteur bloqué', detail: 'Surintensité du servomoteur, arrêt.' },
  { value: 'peripheral_missing', label: 'Capteur débranché', detail: 'Un périphérique I2C ne répond plus.' },
  { value: 'shade', label: 'Panneau mobile à l’ombre', detail: 'Production très inférieure au panneau fixe, de jour.' },
];

function SimulationControls({ simulation }: { simulation: SimulationGateway }) {
  const { forget } = useHelios();
  const [scenario, setScenario] = useState(simulation.scenario);
  const change = async (applied: Promise<void>) => {
    await applied;
    setScenario(simulation.scenario);
    forget();
  };
  return (
    <>
      <Section title="Heure simulée">
        <View style={styles.form}>
          <Text style={text.body}>Un suiveur virtuel sur le toit de l’ENSPY, avec le vrai Soleil de Yaoundé. Changer d’heure efface ses commandes.</Text>
          <Chips options={HOURS} value={scenario.hour} onChange={(hour) => change(simulation.setHour(hour))} />
        </View>
      </Section>
      <Section title="Provoquer un défaut">
        <Radios options={INCIDENTS} value={scenario.incident ?? 'none'} onChange={(incident) => change(simulation.provoke(incident === 'none' ? null : incident))} />
      </Section>
    </>
  );
}

function Notifications() {
  const { settings, operatorKey, pushed, configure } = useHelios();
  const [refused, setRefused] = useState(false);
  if (!canNotify) return null;
  const toggle = async (enabled: boolean) => {
    const allowed = !enabled || (await allowNotifications());
    setRefused(!allowed);
    if (allowed) await configure({ ...settings, notifications: enabled }, operatorKey);
  };
  return (
    <Section title="Notifications">
      <Pressable
        onPress={() => toggle(!settings.notifications)}
        accessibilityRole="switch"
        accessibilityState={{ checked: settings.notifications }}
        accessibilityLabel="Me prévenir des anomalies"
        style={styles.toggle}
      >
        <View style={styles.fill}>
          <Text style={text.strong}>Me prévenir des anomalies</Text>
          <Text style={text.label}>
            {pushed
              ? 'Le serveur prévient ce téléphone dès qu’une anomalie apparaît, même application fermée.'
              : 'Ce téléphone vérifie lui-même, aussi en arrière-plan : environ toutes les 15 minutes, quand il le permet.'}
          </Text>
        </View>
        <Switch
          // The whole row is the switch: this one only shows its state.
          value={settings.notifications}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          trackColor={{ false: colors.line, true: colors.accent }}
          thumbColor={colors.ground}
          ios_backgroundColor={colors.line}
        />
      </Pressable>
      {refused ? <Notice>Les notifications sont bloquées. Autorisez-les pour Helios dans les réglages du téléphone.</Notice> : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  form: { gap: 14, marginTop: 6 },
  field: { gap: 6 },
  input: { minHeight: TOUCH, borderWidth: 1, borderColor: colors.line, borderRadius: radius.control, paddingHorizontal: 14, color: colors.ink },
  inputFocused: { borderColor: colors.accent },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 60 },
});
