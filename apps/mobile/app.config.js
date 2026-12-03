const fs = require("node:fs");
const path = require("node:path");
const configPath = (variable, file) => process.env[variable] || (fs.existsSync(path.join(__dirname, file)) ? "./" + file : undefined);

module.exports = {
  expo: {
    name: "RK Motors Service",
    platforms: ["ios", "android"],
    slug: "rk-motors-service",
    owner: "yuvoy-tech",
    version: "1.0.0",
    scheme: "rkmotorsservice",
    userInterfaceStyle: "light",
    extra: { eas: { projectId: "015adfc3-1c71-4b22-bf26-9511aac62166" } },
    ios: {
      bundleIdentifier: "com.rkmotors.service",
      googleServicesFile: configPath("GOOGLE_SERVICE_INFO_PLIST", "GoogleService-Info.plist"),
      supportsTablet: true,
      infoPlist: { UIBackgroundModes: ["remote-notification"], ITSAppUsesNonExemptEncryption: false },
    },
    android: { package: "com.rkmotors.service", googleServicesFile: configPath("GOOGLE_SERVICES_JSON", "google-services.json") },
    plugins: ["@react-native-firebase/app", "@react-native-firebase/auth", ["expo-build-properties", {
      ios: { useFrameworks: "static" },
      android: {
        // Firebase Auth 25 uses Kotlin 2.4 metadata.
        kotlinVersion: "2.4.0",
        usesCleartextTraffic: process.env.EXPO_PUBLIC_USE_EMULATORS === "1",
      },
    }]],
  },
};
