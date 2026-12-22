import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { HOUR, dayStart, type DayKey } from '@/domain/shared/time';
import { panelDirection, sunPath, sunPosition, type PanelAngles, type Site, type SkyDirection } from '@/domain/tracking/sun';
import { POINTING_TOLERANCE } from '@/domain/tracking/tracker';
import { colors } from '../theme';

const MAX_SIZE = 330;
const MARGIN = 20;
const HOURS = [9, 12, 15];

/**
 * The sky seen from above the site: the zenith in the middle, the horizon on the edge, north up. The Sun's path of the
 * day crosses it, and the ring is where the panel faces, as wide as the 5° it may be off: a Sun inside the ring is a
 * panel on target. It reads at a glance, and stays true when the Sun passes overhead or to the north.
 */
export function SkyChart({ site, day, now, panel, stale, summary }: { site: Site; day: DayKey; now: number; panel: PanelAngles | null; stale: boolean; summary: string }) {
  const [width, setWidth] = useState(0);
  const size = Math.min(width, MAX_SIZE);
  const centre = size / 2;
  const horizon = centre - MARGIN;
  const path = useMemo(() => sunPath(day, site), [day, site]);

  const project = ({ azimuth, elevation }: SkyDirection) => {
    const distance = (horizon * (90 - elevation)) / 90;
    const angle = (azimuth * Math.PI) / 180;
    return { x: centre + distance * Math.sin(angle), y: centre - distance * Math.cos(angle) };
  };
  const trace = (points: SkyDirection[]) =>
    points
      .map(project)
      .map(({ x, y }, index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`)
      .join('');

  const sun = sunPosition(now, site);
  const up = sun.elevation > 0;
  const travelled = up ? [...path.filter((point) => point.at < now), sun] : [];
  const midnight = dayStart(day, site.utcOffsetMin);
  const marks = [...(up ? [sun] : []), ...(panel ? [panelDirection(panel)] : [])].map(project);

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.frame, { height: size || MAX_SIZE }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={summary}
    >
      {size > 0 ? (
        <Svg width={size} height={size}>
          {[30, 60].map((elevation) => (
            <Circle key={elevation} cx={centre} cy={centre} r={(horizon * (90 - elevation)) / 90} fill="none" stroke={colors.lineSoft} />
          ))}
          <Line x1={centre} y1={MARGIN} x2={centre} y2={size - MARGIN} stroke={colors.lineSoft} />
          <Line x1={MARGIN} y1={centre} x2={size - MARGIN} y2={centre} stroke={colors.lineSoft} />
          <Circle cx={centre} cy={centre} r={horizon} fill="none" stroke={colors.line} strokeWidth={1.5} />
          {(
            [
              ['N', centre, 13],
              ['S', centre, size - 5],
              ['E', size - 8, centre + 4],
              ['O', 8, centre + 4],
            ] as const
          ).map(([label, x, y]) => (
            <SvgText key={label} x={x} y={y} fill={colors.muted} fontSize={12} fontFamily="Geist_500Medium" textAnchor="middle">
              {label}
            </SvgText>
          ))}

          <Path d={trace(path)} fill="none" stroke={colors.mobile} strokeOpacity={0.35} strokeWidth={2} strokeLinecap="round" />
          {travelled.length > 1 ? <Path d={trace(travelled)} fill="none" stroke={colors.mobile} strokeWidth={2} strokeLinecap="round" /> : null}
          {HOURS.map((hour) => {
            const position = sunPosition(midnight + hour * HOUR, site);
            if (position.elevation <= 0) return null;
            const { x, y } = project(position);
            // Below a path that runs south, above one that runs north: always on its outer side.
            const outside = y >= centre ? 17 : -9;
            return [
              <Circle key={hour} cx={x} cy={y} r={2.5} fill={colors.ground} stroke={colors.mobile} strokeWidth={1.5} />,
              // A label gives way to the panel and to the Sun.
              marks.some((mark) => Math.hypot(mark.x - x, mark.y - y) < 26) ? null : <SvgText key={`${hour}h`} x={x} y={y + outside} fill={colors.muted} fontSize={11} fontFamily="Geist_400Regular" textAnchor="middle">
                {`${hour} h`}
              </SvgText>,
            ];
          })}

          {up ? <Circle cx={project(sun).x} cy={project(sun).y} r={5.5} fill={colors.mobile} stroke={colors.ground} strokeWidth={2} /> : null}
          {panel ? (
            <Circle
              cx={project(panelDirection(panel)).x}
              cy={project(panelDirection(panel)).y}
              r={(horizon * POINTING_TOLERANCE) / 90 + 2}
              fill="none"
              stroke={stale ? colors.muted : colors.ink}
              strokeWidth={2}
              strokeDasharray={stale ? '3 3' : undefined}
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ frame: { width: '100%', alignItems: 'center', justifyContent: 'center' } });
