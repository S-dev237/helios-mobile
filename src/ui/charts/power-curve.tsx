import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { HOUR, dayStart, type DayKey } from '@/domain/shared/time';
import type { Frame } from '@/domain/tracking/tracker';
import { clock, watts } from '../format';
import { colors } from '../theme';
import { Legend, PLOT, Plot } from './plot';

/** Daylight in Yaoundé all year round, and a little margin. */
const FROM = 5;
const TO = 20;
const HEIGHT = 220;
/** Enough points for a phone's width, whatever the cycle. */
const MAX_POINTS = 200;

/** A day's power of both panels: the « courbes comparatives » of the cahier des charges. */
export function PowerCurve({ frames, day, utcOffsetMin, gapMs }: { frames: Frame[]; day: DayKey; utcOffsetMin: number; /** Past this between two frames, the line breaks. */ gapMs: number }) {
  const [picked, setPicked] = useState<number | null>(null);
  const start = dayStart(day, utcOffsetMin) + FROM * HOUR;
  const span = (TO - FROM) * HOUR;

  const points = useMemo(() => {
    const daylight = frames.filter((frame) => frame.at >= start && frame.at <= start + span);
    const every = Math.ceil(daylight.length / MAX_POINTS);
    return daylight.filter((_, index) => index % every === 0 || index === daylight.length - 1);
  }, [frames, start, span]);

  const max = Math.max(5, ...points.map(({ power }) => Math.max(power.mobile, power.fixed)));
  const peak = points.reduce<Frame | null>((best, frame) => (best && best.power.mobile >= frame.power.mobile ? best : frame), null);
  const target = picked === null ? null : start + picked * span;
  const shown = target === null ? peak : points.reduce<Frame | null>((best, frame) => (best && Math.abs(best.at - target) <= Math.abs(frame.at - target) ? best : frame), null);

  return (
    <View>
      <Legend
        title={shown ? `${picked === null ? 'Pic à ' : ''}${clock(shown.at, utcOffsetMin)}` : 'Aucune mesure de jour'}
        mobile={shown ? watts(shown.power.mobile) : '—'}
        fixed={shown ? watts(shown.power.fixed) : '—'}
      />
      <Plot
        height={HEIGHT}
        max={max}
        onPick={setPicked}
        summary={peak ? `Puissance des deux panneaux dans la journée, en watts. Pic du panneau mobile à ${clock(peak.at, utcOffsetMin)} : ${watts(peak.power.mobile)}.` : 'Puissance des deux panneaux : aucune mesure de jour.'}
      >
        {({ width, height, y, base }) => {
          const x = (at: number) => PLOT.left + ((at - start) / span) * (width - PLOT.left - PLOT.right);
          const line = (value: (frame: Frame) => number) =>
            points
              .map((frame, index) => {
                const broken = index === 0 || frame.at - points[index - 1].at > gapMs;
                return `${broken ? 'M' : 'L'}${x(frame.at).toFixed(1)} ${y(value(frame)).toFixed(1)}`;
              })
              .join('');
          return (
            <>
              {[6, 9, 12, 15, 18].map((hour) => (
                <SvgText key={hour} x={x(start + (hour - FROM) * HOUR)} y={height - 6} fill={colors.muted} fontSize={11} fontFamily="Geist_400Regular" textAnchor="middle">
                  {`${hour} h`}
                </SvgText>
              ))}
              {shown && picked !== null ? <Line x1={x(shown.at)} x2={x(shown.at)} y1={PLOT.top} y2={base} stroke={colors.muted} /> : null}
              <Path d={line((frame) => frame.power.fixed)} fill="none" stroke={colors.fixed} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              <Path d={line((frame) => frame.power.mobile)} fill="none" stroke={colors.mobile} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {shown ? (
                <>
                  <Circle cx={x(shown.at)} cy={y(shown.power.fixed)} r={5} fill={colors.fixed} stroke={colors.ground} strokeWidth={2} />
                  <Circle cx={x(shown.at)} cy={y(shown.power.mobile)} r={5} fill={colors.mobile} stroke={colors.ground} strokeWidth={2} />
                </>
              ) : null}
            </>
          );
        }}
      </Plot>
    </View>
  );
}
