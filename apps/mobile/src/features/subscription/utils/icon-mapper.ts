/**
 * Maps icon names from the shared package to actual ionicon imports
 */

import {
  barChartOutline,
  timeOutline,
  camera,
  wallet,
  download,
  pricetag,
} from 'ionicons/icons';

export function getIonicon(iconName: string): string {
  const iconMap: Record<string, string> = {
    'bar-chart-outline': barChartOutline,
    'time-outline': timeOutline,
    'camera': camera,
    'wallet': wallet,
    'download': download,
    'pricetag': pricetag,
  };

  // Return the mapped icon or the original string if not found
  // This allows custom icons like 'bot' to pass through
  return iconMap[iconName] || iconName;
}