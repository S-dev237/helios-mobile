import { StyleSheet, type TextStyle } from 'react-native';

/**
 * Orange and white. Orange is Helios: the bar, what can be touched, and what follows the Sun. The fixed panel is the
 * reference it is compared with, so it stays grey. Red is kept for what needs a person: when all is well the screen has
 * none. Near-black text on white, for a screen read outdoors in full Sun.
 */
export const colors = {
  ground: '#FFFFFF',
  well: '#F4F4F3',
  line: '#DFDEDC',
  lineSoft: '#ECEBEA',
  ink: '#1A1817',
  text: '#403D3B',
  muted: '#66625F',
  /** Under white text, or as text on white: 4.5 to 1 both ways. */
  accent: '#CC4D00',
  accentWash: '#FFF1E8',
  onAccent: '#FFFFFF',
  /** Brighter, for marks only: the panel that follows the Sun, and the Sun itself. */
  mobile: '#E8590C',
  fixed: '#6B7480',
  alarm: '#B00020',
  alarmWash: '#FCEBEE',
} as const;

const faces = { 400: 'Geist_400Regular', 500: 'Geist_500Medium', 600: 'Geist_600SemiBold' } as const;

const type = (weight: keyof typeof faces, fontSize: number, lineHeight: number, extra?: TextStyle): TextStyle => ({
  fontFamily: faces[weight],
  fontSize,
  lineHeight,
  color: colors.ink,
  ...extra,
});

/** Figures that change in place must not make the line dance. */
const tabular: TextStyle = { fontVariant: ['tabular-nums'] };

export const text = StyleSheet.create({
  title: type(600, 24, 30, { letterSpacing: -0.5 }),
  section: type(600, 17, 22, { letterSpacing: -0.2 }),
  body: type(400, 15, 22, { color: colors.text }),
  strong: type(500, 15, 22),
  label: type(400, 13, 18, { color: colors.muted }),
  value: type(500, 15, 22, tabular),
  figure: type(600, 22, 28, { ...tabular, letterSpacing: -0.4 }),
  button: type(500, 15, 20),
  tab: type(500, 11, 14),
});

export const space = { gutter: 20, section: 28 } as const;
export const radius = { control: 10, pill: 999 } as const;
/** The smallest thing a finger may be asked to hit. */
export const TOUCH = 48;
/** On a tablet the content stays one readable column. */
export const CONTENT_MAX = 640;
