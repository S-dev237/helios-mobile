import type { ReactNode } from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from './theme';

export interface IconProps {
  size?: number;
  color?: string;
}

const icon = (paths: ReactNode) =>
  function Icon({ size = 22, color = colors.ink }: IconProps) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        {paths}
      </Svg>
    );
  };

/** The Sun over a tilted panel. */
export const TrackerIcon = icon(
  <>
    <Circle cx={17} cy={6.5} r={2.8} />
    <Path d="M3.5 13.5l10-4.5 3 6.5-10 4.5zM8.5 11.3l3 6.4M5 16.7l10-4.4" />
  </>,
);
export const ProductionIcon = icon(<Path d="M4 4v16h16M8 16v-4M12.5 16V8M17 16v-6" />);
export const BellIcon = icon(<Path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7zM10 20.2a2.2 2.2 0 0 0 4 0" />);
export const ControlIcon = icon(
  <>
    <Path d="M4 8h8M18 8h2M4 16h2M12 16h8" />
    <Circle cx={15} cy={8} r={2.6} />
    <Circle cx={9} cy={16} r={2.6} />
  </>,
);
export const SettingsIcon = icon(
  <>
    <Circle cx={12} cy={12} r={3} />
    {/* Lucide's « settings » (ISC licence): a gear, where rays would read as one more Sun. */}
    <Path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
  </>,
);
export const BackIcon = icon(<Path d="M15 5l-7 7 7 7" />);
export const NextIcon = icon(<Path d="M9 5l7 7-7 7" />);
export const CriticalIcon = icon(<Path d="M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3zM12 7.5v5.5M12 16.4v.1" />);
export const WarningIcon = icon(<Path d="M12 4l9 16H3zM12 10v4.5M12 17.2v.1" />);
export const InfoIcon = icon(
  <>
    <Circle cx={12} cy={12} r={9} />
    <Path d="M12 11v5.5M12 7.6v.1" />
  </>,
);
export const CheckIcon = icon(<Path d="M5 12.5l4.5 4.5L19 7.5" />);
export const ShareIcon = icon(<Path d="M12 15V4M8 7.5L12 3.5l4 4M5 13v6h14v-6" />);
export const OfflineIcon = icon(<Path d="M4 4l16 16M8.5 15.5a5 5 0 0 1 7 0M5.3 12a9.6 9.6 0 0 1 4-2.4M14.5 9.6a9.6 9.6 0 0 1 4.2 2.4M12 19v.1" />);
