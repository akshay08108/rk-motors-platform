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

Set `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_GRAPH_VERSION` in the Firebase Functions environment. Store `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, and `WHATSAPP_VERIFY_TOKEN` in Firebase Functions secrets.

Deploy the `whatsappWebhook` function first. In Meta, verify its HTTPS callback with `WHATSAPP_VERIFY_TOKEN` and subscribe the app and WhatsApp Business account to `messages`. Use the sender's Meta Phone Number ID in the environment. Keep the sender paused until the business number and templates are ready.

Set `WHATSAPP_SEND_FROM` to the rollout start as an ISO UTC date-time. Earlier queued events are skipped. Set `WHATSAPP_TEST_RECIPIENT` to a single consenting test customer’s number in international format and deploy `sendWhatsApp` and `reconcileWhatsApp`. After confirming delivery and opt-out, set a new cutoff at the customer launch time, clear `WHATSAPP_TEST_RECIPIENT`, and redeploy both sender functions.

The English utility templates are `rk_booking_confirmation`, `rk_booking_rescheduled`, `rk_booking_cancelled`, and `rk_pickup_ready`. The first three take the booking reference and appointment time. The pickup template takes just the booking reference. Alerts check current opt-in before sending. The staff dashboard can retry a confirmed failure. Ambiguous provider timeouts stay visible as **unknown** to avoid duplicate customer messages.

### Interakt for RK Motors

Connect the existing WhatsApp Business app number through Interakt Coexistence. Create English Utility templates with code names `rk_booking_confirmation` and `rk_pickup_ready`. Use the booking reference and appointment time in the first template and the booking reference in the second.

Put the Developer Settings API key in the Firebase Functions secret `INTERAKT_API_KEY`. In Interakt Developer Settings, register the deployed `interaktWebhook` HTTPS endpoint and use the value of `INTERAKT_WEBHOOK_SECRET` as the webhook signing secret. Enable API delivery updates and incoming messages so the workshop can record delivery and honor STOP replies. Keep the booking and pickup templates approved and the test customer opted in.

Use `WHATSAPP_PROVIDER=interakt` and deploy `sendInteraktWhatsApp` and `reconcileInteraktWhatsApp` with the rollout and test-recipient settings above. This provider sends the two templates for Indian customer mobile numbers.

## Design diagrams

The editable PlantUML files in [docs/uml](docs/uml) cover customer and staff use cases, the class model, booking and live tracking, and the visit state machine.

## Online payments

The assigned technician, owner or reception can send one final quote per visit during Quality check or Ready for pickup. Customers see it in My Visits. Customers whose visit was created at reception can add the visit to their account with a claim code.

To enable live UPI checkout, create the `RK_RAZORPAY` secret in Google Cloud Secret Manager in the Firebase project. Set its value to JSON with the string properties `keyId`, `keySecret`, and `webhookSecret`. Use a live Razorpay API key with UPI enabled on the merchant account. Grant Secret Manager Secret Accessor on this secret to the deployed `workshopApi` runtime service account. Never put these values in Vercel client variables, Expo variables, or the repository.

In Razorpay, register the live `payment_link.paid` webhook at `https://asia-south1-rk-motors-platform-08108.cloudfunctions.net/workshopApi?op=razorpay-webhook` with the same webhook secret. RK Motors uses a Standard Payment Link so customers can select UPI in Razorpay checkout. The workshop verifies the paid amount and quote reference with Razorpay before marking the quote paid. Customers can still see their quote when payments are unavailable.
