import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { deleteApp, initializeApp } from "firebase/app";
import { collection, connectFirestoreEmulator, disableNetwork, doc, enableNetwork, getDocs, getFirestore, onSnapshot, or, query, where } from "firebase/firestore";

const project = "demo-rk-motors";
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(firestoreHost, "Only run this test against the emulator.");
const [firestoreName, firestorePort] = firestoreHost.split(":");
const authHost = "http://" + (process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "127.0.0.1:9099");
const endpoint = "http://" + (process.env.RK_TEST_FUNCTIONS_HOST ?? "127.0.0.1:5001") + "/" + project + "/asia-south1/workshopApi";
const source = "http://" + firestoreHost + "/v1/projects/" + project + "/databases/(default)/documents/";

async function auth(op, data) {
  const response = await fetch(authHost + "/identitytoolkit.googleapis.com/v1/accounts:" + op + "?key=demo", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result.error));
  return result;
}
async function phone(number) {
  const { sessionInfo } = await auth("sendVerificationCode", { phoneNumber: number });
  const response = await fetch(authHost + "/emulator/v1/projects/" + project + "/verificationCodes");
  const { verificationCodes } = await response.json();
  const code = verificationCodes.find((item) => item.sessionInfo === sessionInfo)?.code;
  assert.ok(code);
  const { idToken, localId } = await auth("signInWithPhoneNumber", { code, sessionInfo });
  return { idToken, uid: localId };
}
async function google(email) {
  const params = new URLSearchParams({ providerId: "google.com",
    id_token: JSON.stringify({ sub: email, email, email_verified: true, name: email.split("@")[0] }) });
  const { idToken, localId } = await auth("signInWithIdp", { postBody: params.toString(), requestUri: "http://localhost", returnSecureToken: true });
  return { idToken, uid: localId };
}
async function seedStaff(email, role) {
  const fields = { email: { stringValue: email }, name: { stringValue: role }, role: { stringValue: role }, enabled: { booleanValue: true } };
  const response = await fetch(source + "staffAccess/" + email, { method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" }, body: JSON.stringify({ fields }) });
  assert.equal(response.status, 200);
}
async function call(operation, user, body, query = {}) {
  const response = await fetch(endpoint + "?" + new URLSearchParams({ op: operation, ...query }), {
    method: body === undefined ? "GET" : "POST", headers: { ...(user ? { Authorization: "Bearer " + user.idToken } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}
async function view(visitId, account, user) {
  const response = await fetch(source + "customerAccounts/" + account + "/visits/" + visitId, { headers: { Authorization: "Bearer " + user.idToken } });
  const result = await response.json();
  return { status: response.status, stage: result.fields?.stage.stringValue, fields: result.fields };
}
function expect(result, code = 200) {
  assert.equal(result.status, code, JSON.stringify(result.body));
  return result.body;
}
function watchStage(ref, stage) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error("Customer view did not reach " + stage + " within five seconds.")), 5000);
    const unsubscribe = onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => {
      if (!snapshot.metadata.fromCache && snapshot.data()?.stage === stage) finish();
    }, finish);
    function finish(error) {
      clearTimeout(timeout);
      unsubscribe();
      if (error) reject(error);
      else resolve();
    }
  });
}

const ownerEmail = "rk-owner@example.test";
const techEmail = "rk-tech@example.test";
await seedStaff(ownerEmail, "owner");
await seedStaff(techEmail, "technician");
const customerApp = initializeApp({ projectId: project, apiKey: "demo" });
const [owner, alice, bob, carol] = await Promise.all([
  google(ownerEmail), phone("+919000000001"), phone("+919000000002"), phone("+919000000003"),
]);
const customerDb = getFirestore(customerApp);
connectFirestoreEmulator(customerDb, firestoreName, Number(firestorePort), { mockUserToken: alice.idToken });
expect(await call("staff-join", owner, {}));
const settings = expect(await call("staff-settings", owner));
settings.bookingOpen = true;
settings.days = [0, 1, 2, 3, 4, 5, 6];
const daysAhead = (days) => new Date(Date.now() + days * 86400000 + 330 * 60000).toISOString().slice(0, 10);
const date = daysAhead(2);
settings.closures = [daysAhead(3)];
expect(await call("staff-save-settings", owner, settings));

const firstTime = expect(await call("slots", undefined, undefined, { service: "general", date })).slots[0].startAt;
const create = (who, payload = {}) => call("book", who, {
  requestId: randomUUID(), serviceId: "general", startAt: firstTime, customerName: "Test customer",
  vehicle: "Fixture hatchback", registration: "MH 00 XX 0100", ...payload,
});
const orders = [];
for (let i = 0; i < 4; i++) orders.push(expect(await create(alice), 201));
const contested = await Promise.all([create(bob), create(carol)]);
assert.deepEqual(contested.map((item) => item.status).sort(), [201, 409]);
assert.ok(!(expect(await call("slots", undefined, undefined, { service: "general", date })).slots.some(({ startAt }) => startAt === firstTime)));
const visitId = orders[0].id;
assert.equal((await view(visitId, alice.uid, bob)).status, 403);
assert.equal((await view(visitId, alice.uid, alice)).stage, "booked");
expect(await call("staff-reschedule", owner, { visitId, startAt: Date.parse(daysAhead(3) + "T09:00:00+05:30") }), 409);
assert.equal((await view(visitId, alice.uid, alice)).fields.startAt.integerValue, String(firstTime));
expect(await call("cancel", alice, { visitId: orders[1].id, confirmed: true }));
expect(await call("cancel", alice, { visitId: orders[1].id, confirmed: true }));
assert.ok(expect(await call("slots", undefined, undefined, { service: "general", date })).slots.some(({ startAt }) => startAt === firstTime));
expect(await call("staff-stage", owner, { visitId, stage: "checked-in" }));
expect(await call("staff-details", owner, { visitId, technicianEmail: techEmail }));
expect(await call("staff-details", owner, { visitId, note: "Private service note", pickupAt: firstTime + 5400000 }));
const tech = await google(techEmail);
expect(await call("staff-join", tech, {}));
const technicianApp = initializeApp({ projectId: project, apiKey: "demo" }, "technician");
const technicianDb = getFirestore(technicianApp);
connectFirestoreEmulator(technicianDb, firestoreName, Number(firestorePort), { mockUserToken: tech.idToken });
const assigned = await getDocs(query(collection(technicianDb, "visits"), or(
  where("technicianUid", "==", tech.uid), where("technicianEmail", "==", techEmail),
)));
assert.deepEqual(assigned.docs.map((row) => row.id), [visitId]);
assert.equal(assigned.docs[0].data().technicianUid, null);
assert.equal(assigned.docs[0].data().note, "Private service note");
expect(await call("staff-stage", tech, { visitId: orders[2].id, stage: "checked-in" }), 403);
expect(await call("staff-stage", tech, { visitId: orders[2].id, stage: "inspection" }), 404);
await deleteApp(technicianApp);
expect(await call("staff-stage", tech, { visitId, stage: "inspection" }));
const liveVisit = doc(customerDb, "customerAccounts", alice.uid, "visits", visitId);
await watchStage(liveVisit, "inspection");
await Promise.all([
  watchStage(liveVisit, "in-progress"),
  call("staff-stage", tech, { visitId, stage: "in-progress" }).then((result) => expect(result)),
]);
await disableNetwork(customerDb);
expect(await call("staff-stage", tech, { visitId, stage: "quality-check" }));
await enableNetwork(customerDb);
await watchStage(liveVisit, "quality-check");
assert.equal((await view(orders[2].id, alice.uid, alice)).stage, "booked");
assert.ok(!(await view(visitId, alice.uid, alice)).fields.note);

const walkIn = (bay) => call("staff-walk-in", owner, { emergencyBay: bay, serviceId: "general", customerName: "Walk-in", phone: "+919000000001",
  vehicle: "Test SUV", registration: "MH 00 XX 0200" });
const urgent = [];
for (const bay of ["E1", "E2", "E3"]) urgent.push(expect(await walkIn(bay), 201));
expect(await walkIn("E1"), 409);
expect(await call("staff-emergency", tech, { visitId: urgent[0].id, bay: null }), 403);
const claim = expect(await call("staff-claim-code", owner, { visitId: urgent[0].id }));
expect(await call("claim", bob, { code: claim.code }), 404);
expect(await call("claim", alice, { code: claim.code }));
expect(await call("claim", alice, { code: claim.code }), 404);
assert.equal((await view(urgent[0].id, alice.uid, alice)).stage, "checked-in");
expect(await call("staff-emergency", owner, { visitId: urgent[0].id, bay: null }));
expect(await walkIn("E1"), 201);
expect(await call("consent", alice, { optedIn: true }));
expect(await call("consent", alice, { optedIn: false }));
await deleteApp(customerApp);
console.log("Passed concurrency, OTP, assignment before first technician sign-in, staff and customer access, live updates and reconnect, reschedule rollback, cancellation, emergency capacity, and one-time claim.");
