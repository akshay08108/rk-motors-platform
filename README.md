# RK Motors Platform

RK Motors Service is the Android and iPhone customer app. The React site is the staff dashboard and public landing, privacy, and account deletion pages. The mobile and staff apps share Firebase Authentication, the workshop API, and Firestore.

## Local development

Use Node.js 22, npm, Java 21, and current Firebase CLI tooling.

```sh
npm ci
npm run typecheck
npm run build
npm test
firebase emulators:exec --only auth,firestore,functions --project demo-rk-motors 'node test/workshop-emulator.mjs'
```

Run the same Firebase emulators with `emulators:start` for manual testing. Set `VITE_USE_EMULATORS=1` and run `npm run dev:staff`. Seed the demo staff invite as described below. For native development, put the downloaded Firebase SDK configuration files under `apps/mobile`, set `EXPO_PUBLIC_USE_EMULATORS=1`, then build and install a development client with Expo. Set `EXPO_PUBLIC_EMULATOR_HOST` to the computer’s LAN address when using a physical test device.

## Workshop provisioning

1. Use Firebase project `rk-motors-platform-08108`. Enable Google sign-in for staff and phone sign-in for customers. Production SMS and Cloud Functions need Blaze. Restrict SMS to India for the first release, configure Android app signing SHA fingerprints and iOS APNs, and authorize the web deletion domain in Firebase Authentication.
2. In Firestore, create `staffAccess/akshaysinghkam@gmail.com` with `email` set to that address, `name` set to the owner’s display name, `role` set to `owner`, and `enabled` set to true. The first authorized Google sign-in binds the UID. Create the corresponding document in the emulator for local testing.
3. Deploy the rules and core API with `firebase deploy --only firestore:rules,functions:workshopApi`. Set the API URL in the staff and native environment files. Keep booking disabled until the owner confirms working days, hours, the five regular bays, three emergency bays, and service durations.
4. Set the mobile and staff configuration values from the respective `.env.example`. Provide actual workshop contact details and store URLs. For EAS, supply `GOOGLE_SERVICES_JSON` and `GOOGLE_SERVICE_INFO_PLIST` as file environment variables. Test Android Play signing, iOS phone verification, and account deletion before submitting through the stores.

## WhatsApp setup

Set `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_GRAPH_VERSION` in the Firebase Functions environment. Add `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, and `WHATSAPP_VERIFY_TOKEN` with Firebase Functions secrets. Enable and verify the signed webhook at the deployed `whatsappWebhook` URL. Deploy the worker, reconciliation, and webhook functions after the business number and templates are approved.

The English utility templates are `rk_booking_confirmation`, `rk_booking_rescheduled`, `rk_booking_cancelled`, and `rk_pickup_ready`. The first three take the booking reference and appointment time. The pickup template takes just the booking reference. Alerts check current opt-in before sending. The staff dashboard can retry a confirmed failure. Ambiguous provider timeouts stay visible as **unknown** to avoid duplicate customer messages.

## Design diagrams

The editable PlantUML files in [docs/uml](docs/uml) cover customer and staff use cases, the class model, booking and live tracking, and the visit state machine.
