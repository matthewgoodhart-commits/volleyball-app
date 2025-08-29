// app/_layout.tsx
import { Slot } from 'expo-router';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { registerAndSavePushToken } from '../src/lib/notifications';

export default function RootLayout() {
  useEffect(() => {
    (async () => {
      try { await registerAndSavePushToken(); } catch {}
    })();
  }, []);

 return (
    <SafeAreaProvider>
      <Slot />
    </SafeAreaProvider>
  );
}
