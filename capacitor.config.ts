import type { CapacitorConfig } from '@capacitor/cli';

// The Android app: the same React build, served inside the app from https://localhost.
// It talks to the live site for sign-in, the change feed and admin work (see src/client/native.ts).
const config: CapacitorConfig = {
  appId: 'com.examghor.app',
  appName: 'Exam Ghor',
  webDir: 'dist/client',
};

export default config;
