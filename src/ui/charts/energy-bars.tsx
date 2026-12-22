import { View } from 'react-native';
import { G, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { DailyEnergy } from '@/domain/energy/energy';
import type { DayKey } from '@/domain/shared/time';
import { dayName, shortDay, wattHours } from '../format';
import { colors } from '../theme';
import { Legend, PLOT, Plot } from './plot';

const HEIGHT = 220;

/** Each day's energy of both panels, side by side. A tap picks a day. */
export function EnergyBars({ days, energies, today, picked, onPick }: { days: DayKey[]; energies: DailyEnergy[]; today: DayKey; picked: DayKey; onPick: (day: DayKey) => void }) {
  const byDay = new Map(energies.map((energy) => [energy.day, energy]));
  const max = Math.max(10, ...energies.map(({ mobile, fixed }) => Math.max(mobile, fixed)));
  const shown = byDay.get(picked);
  const labelled = days.length <= 7 ? 1 : 7;

  return (
    <View>
      <Legend title={dayName(picked, today)} mobile={shown ? wattHours(shown.mobile) : '—'} fixed={shown ? wattHours(shown.fixed) : '—'} />
      <Plot
        height={HEIGHT}
        max={max}
        onPick={(ratio) => onPick(days[Math.min(days.length - 1, Math.floor(ratio * days.length))])}
        summary={`Énergie des deux panneaux par jour, en wattheures, du ${shortDay(days[0])} au ${shortDay(days[days.length - 1])}.`}
      >
        {({ width, height, y, base }) => {
          const band = (width - PLOT.left - PLOT.right) / days.length;
          const gap = band > 14 ? 2 : 1;
          const bar = Math.min(16, Math.max(2, (band * 0.7 - gap) / 2));
          const round = Math.min(4, bar / 2);
          const column = (x: number, value: number) => {
            const top = Math.min(y(value), base - round);
            return `M${x} ${base}V${top + round}Q${x} ${top} ${x + round} ${top}H${x + bar - round}Q${x + bar} ${top} ${x + bar} ${top + round}V${base}Z`;
          };
          return days.map((day, index) => {
            const left = PLOT.left + index * band;
            const middle = left + band / 2;
            const energy = byDay.get(day);
            return (
              <G key={day}>
                {day === picked ? <Rect x={left} y={PLOT.top} width={band} height={base - PLOT.top} fill={colors.well} /> : null}
                {energy && energy.mobile > 0 ? <Path d={column(middle - gap / 2 - bar, energy.mobile)} fill={colors.mobile} /> : null}
                {energy && energy.fixed > 0 ? <Path d={column(middle + gap / 2, energy.fixed)} fill={colors.fixed} /> : null}
                {(days.length - 1 - index) % labelled === 0 ? (
                  <SvgText
                    // The last date would run past the edge if it were centred on its narrow band.
                    x={index === days.length - 1 && labelled > 1 ? width : middle}
                    y={height - 6}
                    fill={colors.muted}
                    fontSize={11}
                    fontFamily="Geist_400Regular"
                    textAnchor={index === days.length - 1 && labelled > 1 ? 'end' : 'middle'}
                  >
                    {labelled === 1 ? dayName(day).split(' ').slice(0, 2).join(' ') : shortDay(day)}
                  </SvgText>
                ) : null}
              </G>
            );
          });
        }}
      </Plot>
    </View>
  );
}
