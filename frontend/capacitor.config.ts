import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.kanilaakarsha.mywallet',
  appName: 'MyWallet',
  webDir: 'dist',
  server: {
    url: 'https://my-wallet-three-mauve.vercel.app',
    cleartext: false,
  },
};

export default config;
