import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.eb',
  appName: 'Easiest Budget',
  webDir: 'dist',
  plugins: {
    FirebaseAuthentication: {
      // TODO: change to false, when the Android Client is verified
      // https://console.cloud.google.com/auth/clients/000000000000-your-oauth-client-id.apps.googleusercontent.com?inv=1&invt=Ab1mug&project=your-firebase-app
      skipNativeAuth: false,
      providers: ['google.com'],
      serverClientId:
        '000000000000-your-oauth-client-id.apps.googleusercontent.com',
      forceCodeForRefreshToken: true,
    },
  },
};

export default config;
