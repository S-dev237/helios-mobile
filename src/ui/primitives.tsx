import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Severity } from '@/domain/monitoring/catalogue';
import { explain } from './format';
import { useHelios } from './helios';
import { BackIcon, CriticalIcon, InfoIcon, NextIcon, SettingsIcon, WarningIcon } from './icons';
import { CONTENT_MAX, TOUCH, colors, radius, space, text } from './theme';

/** The orange bar at the top of every screen. It stays while the content scrolls. */
function Bar({ title, subtitle, back, children }: { title: string; subtitle?: string; back?: boolean; children?: ReactNode }) {
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.bar}>
      <View style={[styles.header, back && styles.stackHeader]}>
        {back ? (
          <IconButton label="Retour" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
            <BackIcon color={colors.onAccent} />
          </IconButton>
        ) : null}
        <View style={styles.fill}>
          <Text style={[text.title, styles.onAccent]} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
            {title}
          </Text>
          {subtitle ? <Text style={[text.label, styles.onAccent]}>{subtitle}</Text> : null}
        </View>
        {children}
      </View>
    </SafeAreaView>
  );
}

/** A tab's screen: its title, the way to the settings, and a pull to refresh. */
export function Screen({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const client = useQueryClient();
  const { gateway, simulation } = useHelios();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await client.refetchQueries({ queryKey: [gateway.id], type: 'active' }).finally(() => setRefreshing(false));
  };
  return (
    <View style={styles.screen}>
      <Bar title={title} subtitle={subtitle}>
        {simulation ? (
          <Pressable onPress={() => router.push('/settings')} style={styles.tag} hitSlop={10} accessibilityRole="button" accessibilityLabel="Données simulées, ouvrir les réglages">
            <Text style={[text.label, styles.onAccent]}>Simulation</Text>
          </Pressable>
        ) : null}
        <IconButton label="Réglages" onPress={() => router.push('/settings')}>
          <SettingsIcon color={colors.onAccent} />
        </IconButton>
      </Bar>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** A screen opened over the tabs, with its way back. */
export function StackScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.screen}>
      <Bar title={title} back />
      <SafeAreaView edges={['bottom']} style={styles.fill}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

export function IconButton({ label, onPress, disabled, children }: { label: string; onPress: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed, disabled && styles.disabled]}
    >
      {children}
    </Pressable>
  );
}

export function Section({ title, aside, children }: { title?: string; aside?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? (
        <View style={styles.sectionHead}>
          <Text style={text.section} accessibilityRole="header">
            {title}
          </Text>
          {aside ? <Text style={text.label}>{aside}</Text> : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

/** A name and its value, one line of a reading sheet. `mark` is the colour of the panel it belongs to. */
export function Reading({ label, value, note, mark, last }: { label: string; value: string; note?: string; mark?: string; last?: boolean }) {
  return (
    <View style={[styles.reading, last && styles.lastRow]} accessible accessibilityLabel={`${label} : ${value}${note ? `, ${note}` : ''}`}>
      {mark ? <View style={[styles.mark, { backgroundColor: mark }]} /> : null}
      <View style={styles.fill}>
        <Text style={text.body}>{label}</Text>
        {note ? <Text style={text.label}>{note}</Text> : null}
      </View>
      <Text style={text.value}>{value}</Text>
    </View>
  );
}

/** A line that opens something. */
export function LinkRow({ title, detail, leading, onPress, last }: { title: string; detail?: string; leading?: ReactNode; onPress: () => void; last?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.linkRow, last && styles.lastRow, pressed && styles.pressed]}>
      {leading}
      <View style={styles.fill}>
        <Text style={text.strong}>{title}</Text>
        {detail ? <Text style={text.label}>{detail}</Text> : null}
      </View>
      <NextIcon size={18} color={colors.muted} />
    </Pressable>
  );
}

/** Only what needs a person is red; an icon and a shape say it too. */
export function SeverityIcon({ severity, quiet }: { severity: Severity; quiet?: boolean }) {
  if (severity === 'info') return <InfoIcon color={colors.muted} />;
  const Icon = severity === 'critical' ? CriticalIcon : WarningIcon;
  return <Icon color={quiet ? colors.muted : colors.alarm} />;
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  busy = false,
  disabled = false,
  icon,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary';
  busy?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  const primary = kind === 'primary';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={({ pressed }) => [styles.button, primary ? styles.primary : styles.secondary, pressed && styles.pressed, disabled && styles.disabled]}
    >
      {busy ? <ActivityIndicator color={primary ? colors.onAccent : colors.accent} /> : icon}
      <Text style={[text.button, { color: primary ? colors.onAccent : colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

export interface Option<T> {
  value: T;
  label: string;
}

/** One choice among a few, all in sight. */
export function Segmented<T extends string>({ options, value, onChange }: { options: Option<T>[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.segmented} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[text.button, { color: selected ? colors.accent : colors.muted }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One choice among values that wrap over several lines. */
export function Chips<T extends string | number | null>({ options, value, onChange }: { options: Option<T>[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}
          >
            <Text style={[text.button, selected && { color: colors.accent }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One choice among a few that need a word of explanation. */
export function Radios<T extends string>({ options, value, onChange }: { options: (Option<T> & { detail: string })[]; value: T | null; onChange: (value: T) => void }) {
  return (
    <View accessibilityRole="radiogroup">
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            style={({ pressed }) => [styles.linkRow, index === options.length - 1 && styles.lastRow, pressed && styles.pressed]}
          >
            <View style={[styles.radio, selected && styles.radioSelected]} />
            <View style={styles.fill}>
              <Text style={text.strong}>{option.label}</Text>
              <Text style={text.label}>{option.detail}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Notice({ children, tone = 'quiet', icon }: { children: ReactNode; tone?: 'quiet' | 'alarm'; icon?: ReactNode }) {
  return (
    <View style={[styles.notice, tone === 'alarm' && { backgroundColor: colors.alarmWash }]} accessibilityRole={tone === 'alarm' ? 'alert' : undefined}>
      {icon}
      <Text style={[text.body, styles.fill, { color: colors.ink }]}>{children}</Text>
    </View>
  );
}

export function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <View style={styles.failure}>
      <Notice tone="alarm" icon={<WarningIcon color={colors.alarm} />}>
        {explain(error)}
      </Notice>
      <Button kind="secondary" label="Réessayer" onPress={onRetry} />
    </View>
  );
}

/** The place of what is on its way, at its size: nothing jumps when it arrives. */
export function Placeholder({ height, style }: { height: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.placeholder, { height }, style]} accessibilityLabel="Chargement" />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.ground },
  onAccent: { color: colors.onAccent },
  bar: { backgroundColor: colors.accent },
  content: { paddingHorizontal: space.gutter, paddingTop: 8, paddingBottom: 40, width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 64, paddingVertical: 6, paddingHorizontal: space.gutter, width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center' },
  stackHeader: { paddingLeft: space.gutter - 13 },
  tag: { borderWidth: 1, borderColor: colors.onAccent, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  iconButton: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: -13 },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.35 },
  section: { marginTop: space.section },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  lastRow: { borderBottomWidth: 0 },
  mark: { width: 10, height: 10, borderRadius: 3 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  button: { flexDirection: 'row', gap: 8, minHeight: TOUCH, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  primary: { backgroundColor: colors.accent },
  secondary: { borderWidth: 1, borderColor: colors.line },
  segmented: { flexDirection: 'row', backgroundColor: colors.well, borderRadius: radius.control, padding: 3 },
  segment: { flex: 1, minHeight: 42, borderRadius: radius.control - 2, alignItems: 'center', justifyContent: 'center' },
  segmentSelected: { backgroundColor: colors.ground },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, minWidth: 64, paddingHorizontal: 14, borderRadius: radius.control, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  chipSelected: { backgroundColor: colors.accentWash, borderColor: colors.accent },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.muted },
  radioSelected: { borderWidth: 6, borderColor: colors.accent },
  notice: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: colors.well, borderRadius: radius.control, paddingHorizontal: 14, paddingVertical: 12 },
  failure: { gap: 12, marginTop: space.section },
  placeholder: { backgroundColor: colors.well, borderRadius: radius.control },
});
