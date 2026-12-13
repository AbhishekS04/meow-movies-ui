import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.meowstream.app",
  appName: "MeowMovies",
  webDir: "dist-mobile",
  backgroundColor: "#000000",
  android: {
    backgroundColor: "#000000",
  },
  plugins: {
    CapacitorUpdater: {
      autoUpdate: false,
      resetWhenUpdate: true,
    },
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#000000",
      overlaysWebView: true,
    },
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
