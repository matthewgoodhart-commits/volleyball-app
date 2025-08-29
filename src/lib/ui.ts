// src/lib/ui.ts
import type { EdgeInsets } from 'react-native-safe-area-context';
import { useSafeAreaInsets as useSAI } from 'react-native-safe-area-context';

/**
 * A safe wrapper that returns zero insets if the provider isn't mounted yet,
 * instead of throwing ("No safe area value available").
 */
export function useSafeAreaInsets(): EdgeInsets {
  try {
    return useSAI();
  } catch {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
}
