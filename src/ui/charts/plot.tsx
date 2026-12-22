import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Line, Text as SvgText } from 'react-native-svg';
import { number } from '../format';
import { colors, text } from '../theme';
import { ticks } from './scale';

export const PLOT = { left: 34, right: 8, top: 10, bottom: 24 } as const;

export interface Area {
  width: number;
  height: number;
  /** The y of a value. */
  y: (value: number) => number;
  /** The bottom of the plot. */
  base: number;
}

/**
 * The ground both production charts share: the scale, the grid, and a finger that slides along it to read a point.
 * Vertical moves stay with the page's scroll.
 */
export function Plot({
  height,
  max,
  summary,
  onPick,
  children,
}: {
  height: number;
  max: number;
  summary: string;
  /** The finger's place along the plot, 0 to 1. */
  onPick: (ratio: number) => void;
  children: (area: Area) => ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const start = useRef({ x: 0, y: 0 });
  const steps = ticks(max);
  const top = steps[steps.length - 1];
  const base = height - PLOT.bottom;
  const y = (value: number) => base - (value / top) * (base - PLOT.top);

  const pick = (event: GestureResponderEvent) => {
    const inner = width - PLOT.left - PLOT.right;
    if (inner > 0) onPick(Math.min(1, Math.max(0, (event.nativeEvent.locationX - PLOT.left) / inner)));
  };

  return (
    <View
      style={{ height }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={summary}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={({ nativeEvent }) => Math.abs(nativeEvent.pageX - start.current.x) > Math.abs(nativeEvent.pageY - start.current.y)}
      onResponderGrant={(event) => {
        start.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
        pick(event);
      }}
      onResponderMove={pick}
    >
      {width > 0 ? (
        // The marks must not become touch targets, or a finger's place would be counted from them.
        <Svg width={width} height={height} pointerEvents="none">
          {steps.map((step) => (
            <Line key={step} x1={PLOT.left} x2={width - PLOT.right} y1={y(step)} y2={y(step)} stroke={step === 0 ? colors.line : colors.lineSoft} />
          ))}
          {steps.map((step) => (
            <SvgText key={`t${step}`} x={PLOT.left - 8} y={y(step) + 4} fill={colors.muted} fontSize={11} fontFamily="Geist_400Regular" textAnchor="end">
              {number(step, Number.isInteger(step) ? 0 : 1)}
            </SvgText>
          ))}
          {children({ width, height, y, base })}
        </Svg>
      ) : null}
    </View>
  );
}

/** What the finger is on, and which colour is which: always there, so the chart never jumps. */
export function Legend({ title, mobile, fixed }: { title: string; mobile: string; fixed: string }) {
  return (
    <View style={styles.legend} accessibilityLiveRegion="polite">
      <Text style={[text.strong, styles.title]}>{title}</Text>
      <View style={styles.entries}>
        <Entry color={colors.mobile} label="Mobile" value={mobile} />
        <Entry color={colors.fixed} label="Fixe" value={fixed} />
      </View>
    </View>
  );
}

function Entry({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <View style={styles.entry}>
      <View style={[styles.mark, { backgroundColor: color }]} />
      <Text style={text.label}>{label}</Text>
      <Text style={[text.label, styles.value]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, marginBottom: 8, minHeight: 24 },
  title: { flexGrow: 1 },
  entries: { flexDirection: 'row', columnGap: 14 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  mark: { width: 10, height: 10, borderRadius: 3 },
  value: { color: colors.ink, fontFamily: 'Geist_500Medium', fontVariant: ['tabular-nums'] },
});
