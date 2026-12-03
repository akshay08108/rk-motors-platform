import { onAuthStateChanged, signInWithPhoneNumber, signOut } from "@react-native-firebase/auth";
import { collection, doc, onSnapshot } from "@react-native-firebase/firestore";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator, Alert, AppState, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type TextInputProps,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { errorMessage, ApiError } from "../../../shared/client";
import { customerCanCancel, localDay, longDate, midnight, plusDays, shortTime, timeRange, visitWhen } from "../../../shared/calendar";
import { cancellationNotice, isClosed, latePickupPhone, rupees, stageLabel, type BookingSlot, type Service, type VisitView } from "../../../shared/domain";
import { api, firebase } from "./firebase";

type PublicService = Pick<Service, "id" | "name" | "durationMinutes">;
type Customer = NonNullable<Awaited<typeof firebase>["auth"]["currentUser"]>;
type PhoneConfirmation = Awaited<ReturnType<typeof signInWithPhoneNumber>>;
type Screen = "home" | "book" | "visits" | "visit" | "otp" | "claim" | "account" | "receipt";
type AuthTarget = "book" | "visits" | "claim" | "account" | "delete";
type Receipt = { id: string; reference: string; startAt: number };
type VehicleFields = { customerName: string; vehicle: string; registration: string };
function customerMessage(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code === "auth/invalid-verification-code") return "That SMS code is incorrect. Check it and try again.";
  if (code === "auth/session-expired" || code === "auth/code-expired") return "That code has expired. Request a new SMS code.";
  if (code === "auth/too-many-requests") return "Too many attempts. Wait a few minutes before trying again.";
  if (code === "auth/network-request-failed") return "Check your connection and try again.";
  return errorMessage(error);
}
const emptyVehicle = { customerName: "", vehicle: "", registration: "" };

export function App() {
  return <SafeAreaProvider><StatusBar style="dark" /><Portal /></SafeAreaProvider>;
}
function Portal() {
  const [screen, setScreen] = useState<Screen>("home");
  const [user, setUser] = useState<Customer | null>();
  const [visits, setVisits] = useState<VisitView[]>([]);
  const [reading, setReading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [subscription, setSubscription] = useState(0);
  const [message, setMessage] = useState("");
  const [startup, setStartup] = useState("");
  const [busy, setBusy] = useState(false);
  const [authTarget, setAuthTarget] = useState<AuthTarget>("visits");
  const deleteUid = useRef<string | undefined>(undefined);
  const [verifiedPhone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [confirmation, setConfirmation] = useState<PhoneConfirmation>();
  const [resendAt, setResendAt] = useState(0);
  const [catalog, setCatalog] = useState<{ open: boolean; services: PublicService[] }>();
  const [serviceId, setService] = useState("");
  const [date, setDate] = useState(localDay(Date.now()));
  const [week, setWeek] = useState(0);
  const [slots, setSlots] = useState<BookingSlot[]>();
  const [slot, setSlot] = useState<BookingSlot>();
  const [vehicle, setVehicle] = useState<VehicleFields>(emptyVehicle);
  const [receipt, setReceipt] = useState<(Receipt & { vehicle: string })>();
  const [visitId, setVisitId] = useState("");
  const [optedIn, setOptedIn] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const bookingAttempt = useRef<{ fingerprint: string; id: string } | undefined>(undefined);
  const userId = user?.uid;

  useEffect(() => {
    let active = true, stop: (() => void) | undefined;
    void firebase.then(({ auth }) => {
      if (active) stop = onAuthStateChanged(auth, (next) => {
        setUser(next); setVisits([]); setOffline(false); setReading(Boolean(next)); setOptedIn(false);
      });
    }).catch((error) => { if (active) setStartup(errorMessage(error)); });
    const listener = AppState.addEventListener("change", (state) => { if (state === "active") setSubscription((value) => value + 1); });
    return () => { active = false; stop?.(); listener.remove(); };
  }, []);
  useEffect(() => {
    if (!userId) return;
    let active = true, stop: (() => void) | undefined, stopProfile: (() => void) | undefined;
    void firebase.then(({ db }) => {
      if (!active) return;
      stop = onSnapshot(collection(db, "customerAccounts", userId, "visits"), { includeMetadataChanges: true }, (snapshot) => {
        setVisits(snapshot.docs.map((item) => item.data() as VisitView).sort((a, b) => b.updatedAt - a.updatedAt));
        setOffline(snapshot.metadata.fromCache); setReading(false);
      }, () => { setOffline(true); setReading(false); });
      stopProfile = onSnapshot(doc(db, "customerAccounts", userId), (profile) => setOptedIn(profile.get("optedIn") === true), () => {});
    }).catch(() => { if (active) { setOffline(true); setReading(false); } });
    return () => { active = false; stop?.(); stopProfile?.(); };
  }, [userId, subscription]);
  useEffect(() => {
    if (screen !== "book") return;
    let active = true;
    void api<{ open: boolean; services: PublicService[] }>("catalog").then((data) => {
      if (!active) return;
      setCatalog(data);
      setService((current) => data.services.some(({ id }) => id === current) ? current : data.services[0]?.id ?? "");
    }, (err) => { if (active) setMessage(errorMessage(err)); });
    return () => { active = false; };
  }, [screen, refresh]);
  useEffect(() => {
    if (screen !== "book" || !serviceId) return;
    let active = true;
    setSlots(undefined);
    void api<{ slots: BookingSlot[]; open: boolean }>("slots", undefined, { service: serviceId, date }).then((data) => {
      if (active) setSlots(data.slots);
    }, (err) => { if (active) setMessage(errorMessage(err)); });
    return () => { active = false; };
  }, [screen, serviceId, date, refresh]);

  const go = (next: Screen) => { setMessage(""); setScreen(next); };
  function requestOtp(target: AuthTarget) {
    setAuthTarget(target); setConfirmation(undefined); setPhone(target === "delete" ? user?.phoneNumber ?? "" : "");
    setCode(""); setResendAt(0); go("otp");
  }
  function open(next: "visits" | "claim" | "account") {
    if (user) go(next); else requestOtp(next);
  }
  function showVisit(id: string) { setVisitId(id); go("visit"); }
  async function perform<T>(work: () => Promise<T>) {
    if (busy) return;
    setBusy(true); setMessage("");
    try { return await work(); }
    catch (error) { setMessage(customerMessage(error)); }
    finally { setBusy(false); }
  }
  async function sendCode() {
    await perform(async () => {
      const clean = verifiedPhone.trim().replace(/[ ()-]/g, "");
      const phone = /^[6-9]\d{9}$/.test(clean) ? "+91" + clean : clean;
      if (!/^\+91[6-9]\d{9}$/.test(phone)) throw new Error("Enter your 10-digit Indian mobile number.");
      const { auth } = await firebase;
      const reply = await signInWithPhoneNumber(auth, phone);
      setConfirmation(reply); setResendAt(Date.now() + 60_000); setCode("");
    });
  }
  async function verify() {
    if (!confirmation || !/^\d{6}$/.test(code)) return setMessage("Enter the six-digit code from the SMS.");
    await perform(async () => {
      const result = await confirmation.confirm(code);
      if (!result?.user) throw new Error("Couldn’t verify this code. Try again.");
      setUser(result.user);
      if (authTarget === "delete") {
        if (result.user.uid !== deleteUid.current) throw new Error("Verify the number originally used for this account.");
        await api("delete-account", { confirmed: true }, undefined, true);
        await signOut((await firebase).auth).catch(() => {});
        setUser(null); go("home"); setMessage("Your customer account was deleted.");
      } else go(authTarget);
    });
  }
  async function confirmBooking() {
    if (!slot) return;
    if (!vehicle.customerName.trim() || !vehicle.vehicle.trim() || vehicle.registration.trim().length < 2) return setMessage("Enter your name, vehicle model and registration.");
    if (!user) return requestOtp("book");
    await perform(async () => {
      const details = { ...vehicle, serviceId, startAt: slot.startAt };
      const fingerprint = JSON.stringify(details);
      if (bookingAttempt.current?.fingerprint !== fingerprint) {
        const id = doc(collection((await firebase).db, "bookingCommands")).id;
        bookingAttempt.current = { fingerprint, id };
      }
      try {
        const result = await api<Receipt>("book", { ...details, requestId: bookingAttempt.current.id }, undefined, true);
        setReceipt({ ...result, vehicle: vehicle.vehicle }); setSlot(undefined); setVehicle(emptyVehicle); bookingAttempt.current = undefined; go("receipt");
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) { setSlot(undefined); setRefresh((n) => n + 1); }
        throw error;
      }
    });
  }
  function cancel(visit: VisitView) {
    Alert.alert("Cancel appointment?", cancellationNotice, [
      { text: "Keep appointment", style: "cancel" },
      { text: "Cancel appointment", style: "destructive", onPress: () => void perform(async () => {
        await api("cancel", { confirmed: true, visitId: visit.id }, undefined, true);
        setMessage("Your appointment was cancelled.");
      }) },
    ]);
  }
  const active = visits.filter((visit) => !isClosed(visit.stage));
  const featured = active.find(({ stage }) => stage !== "booked") ?? [...active].sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity))[0];
  const visit = visits.find(({ id }) => id === visitId);
  const selectedService = catalog?.services.find(({ id }) => id === serviceId);
  const today = localDay(Date.now());
  const availableDays = Array.from({ length: 7 }, (_, i) => week + i).filter((value) => value < 30).map((value) => plusDays(today, value));
  const showConnection = (screen === "visits" || screen === "visit" || (screen === "home" && featured)) && offline;
  const back = screen === "visit" ? "visits" : screen === "otp" && authTarget === "book" ? "book" : "home";

  return <SafeAreaView style={s.screen}>
    <View style={s.header}>
      <View style={s.brandMark}><Text style={s.brandMarkText}>RK</Text></View><View style={s.brand}><Text style={s.brandTitle}>RK Motors</Text><Text style={s.small}>Service</Text></View>
      {screen !== "home" && <Button label="Back" small onPress={() => go(back)} />}
      {screen === "home" && <Button label={user ? "Account" : "Sign in / Sign up"} small onPress={() => open("account")} />}
    </View>
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      {(message || startup) && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.notice}>{message || startup}</Text>}
      {showConnection && <Text accessibilityLiveRegion="polite" style={s.notice}>Connection unavailable. Showing the last known information.</Text>}
      {screen === "home" && <>
        <View style={s.hero}><Text accessibilityRole="header" style={s.heroTitle}>Car care made simple</Text><Text style={s.heroBody}>Find a service time and follow your car through pickup.</Text>
          <Button label="Book a service" primary onPress={() => go("book")} /></View>
        <View style={s.card}><Text accessibilityRole="header" style={s.heading}>My Visits</Text><Text style={s.copy}>Check your appointments and repair updates.</Text>
          {featured && <VisitCard item={featured} onPress={() => showVisit(featured.id)} />}
          <Button label="Open My Visits" onPress={() => open("visits")} /></View>
        <Button label="Add a walk-in visit" onPress={() => open("claim")} />
      </>}
      {screen === "book" && <>
        <Title title="Book a service" text="Choose a service and a time that works for you." />
        {!catalog && !message && <ActivityIndicator color={color.green} accessibilityLabel="Loading services" />}
        {!catalog && message && <Button label="Retry" onPress={() => { setMessage(""); setRefresh((n) => n + 1); }} />}
        {catalog && !catalog.open && <Text style={s.notice}>Online booking is currently closed. Contact reception for an appointment.</Text>}
        {catalog?.open && <>
          <View style={s.card}><Text accessibilityRole="header" style={s.heading}>Choose a service</Text>
            {catalog.services.map((service) => <Button key={service.id} label={service.name + " · " + service.durationMinutes + " min"} selected={serviceId === service.id} onPress={() => { setService(service.id); setSlot(undefined); }} />)}
            {catalog.services.length === 0 && <Text style={s.copy}>No services are open for online booking.</Text>}
          </View>
          {!!serviceId && <View style={s.card}><Text accessibilityRole="header" style={s.heading}>Date and time</Text><Text style={s.copy}>Times are shown in India Standard Time.</Text>
            <View style={s.row}><Button label="Previous week" small disabled={week === 0} onPress={() => { setWeek(week - 7); setDate(plusDays(today, week - 7)); setSlot(undefined); }} />
              <Button label="Next week" small disabled={week + 7 >= 30} onPress={() => { setWeek(week + 7); setDate(plusDays(today, week + 7)); setSlot(undefined); }} /></View>
            <View style={s.wrap}>{availableDays.map((day) => <Button key={day} label={longDate(midnight(day))} small selected={day === date} onPress={() => { setDate(day); setSlot(undefined); }} />)}</View>
            {!slots && !message && <ActivityIndicator color={color.green} accessibilityLabel="Checking available times" />}
            {slots?.length === 0 && <Text style={s.copy}>No times are available on this date. Try another day.</Text>}
            {!slots && message && <Button label="Refresh times" onPress={() => { setMessage(""); setRefresh((n) => n + 1); }} />}
            {!!slots?.length && <View style={s.wrap}>{slots.map((time) => <Button key={time.startAt} label={shortTime(time.startAt)} selected={slot?.startAt === time.startAt} small onPress={() => setSlot(time)} />)}</View>}
          </View>}
          {slot && <View style={s.card}><Text accessibilityRole="header" style={s.heading}>Your details</Text>
            <View style={s.bookingSummary}><Text style={s.fieldLabel}>{selectedService?.name}</Text><Text style={s.copy}>{longDate(slot.startAt)} · {timeRange(slot.startAt, slot.endAt)} IST</Text></View>
            <Field label="Your name" value={vehicle.customerName} maxLength={100} onChangeText={(customerName) => setVehicle({ ...vehicle, customerName })} />
            <Field label="Vehicle model" value={vehicle.vehicle} maxLength={80} onChangeText={(model) => setVehicle({ ...vehicle, vehicle: model })} />
            <Field label="Registration number" value={vehicle.registration} maxLength={20} autoCapitalize="characters" onChangeText={(registration) => setVehicle({ ...vehicle, registration })} />
            <Button label={busy ? "Confirming…" : user ? "Confirm appointment" : "Verify phone to continue"} primary disabled={busy || !slots?.some((time) => time.startAt === slot.startAt)} onPress={() => void confirmBooking()} />
          </View>}
        </>}
      </>}
      {screen === "otp" && <View style={s.card}><Title title={authTarget === "delete" ? "Verify your account" : authTarget === "account" ? "Sign in or sign up" : "Verify your mobile number"} text={confirmation ? "Enter the six-digit code from your SMS." : authTarget === "account" ? "We’ll text you a code to sign in or create your account." : "We’ll text you a code to verify your number."} />
        {confirmation ? <>
          <Field label="SMS verification code" value={code} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} onChangeText={setCode} />
          <Button label="Verify code" primary disabled={busy} onPress={() => void verify()} />
          <Resend availableAt={resendAt} busy={busy} resend={() => void sendCode()} />
          {authTarget !== "delete" && <Button label="Change number" onPress={() => { setConfirmation(undefined); setCode(""); setMessage(""); }} />}
        </> : <><Field label="Indian mobile number" value={verifiedPhone} keyboardType="phone-pad" autoComplete="tel" editable={authTarget !== "delete"} maxLength={18} onChangeText={setPhone} />
          <Button label={busy ? "Sending…" : "Send SMS code"} primary disabled={busy} onPress={() => void sendCode()} /></>}
      </View>}
      {screen === "receipt" && receipt && <View style={s.card}><Title title="Appointment confirmed" text={visitWhen(receipt.startAt)} />
        <Text style={s.heading}>{receipt.vehicle} · {receipt.reference}</Text><Button label="View appointment" primary onPress={() => showVisit(receipt.id)} />
        <Button label="Back to Home" onPress={() => go("home")} /></View>}
      {screen === "visits" && <><Title title="My Visits" text="Find your appointments and current repair updates." />
        {reading ? <ActivityIndicator accessibilityLabel="Loading visits" color={color.green} />
          : visits.length ? visits.map((item) => <VisitCard key={item.id} item={item} onPress={() => showVisit(item.id)} />)
          : <Text style={s.copy}>You don’t have any visits yet.</Text>}
        <Button label="Add a walk-in visit" onPress={() => open("claim")} />
        <Button label="Refresh visits" onPress={() => setSubscription((n) => n + 1)} />
      </>}
      {screen === "visit" && (visit ? <>
        <View style={s.card}><Title title={visit.vehicle} text={visit.registration + " · " + visit.reference} />
          <Text style={s.stage} accessibilityLiveRegion="polite">{stageLabel[visit.stage]}</Text>
          {visit.stage !== "booked" && !isClosed(visit.stage) && <Text style={s.copy}>{visit.pickupAt ? "Estimated pickup " + visitWhen(visit.pickupAt) : "Pickup estimate pending"}</Text>}
          {visit.startAt && <Text style={s.copy}>Appointment {visitWhen(visit.startAt)}</Text>}
          <Text style={s.small}>Last updated {visitWhen(visit.updatedAt)}</Text>
        </View>
        {visit.stage === "ready" && <View style={s.card}><Text style={s.copy}>Running late for pickup?</Text>
          <Button label={"Call mechanic · " + latePickupPhone.label} onPress={() => void perform(() => Linking.openURL(latePickupPhone.uri))} />
        </View>}
        {visit.quote && <FinalQuote key={visit.quote.id} visit={visit} offline={offline} />}
        <View style={s.card}><Text accessibilityRole="header" style={s.heading}>Visit timeline</Text>
          {[...visit.timeline].reverse().map(({ stage, at }, index) => <View key={at + "-" + index} style={s.timeline}><Text style={s.bodyText}>{stageLabel[stage]}</Text><Text style={s.small}>{visitWhen(at)}</Text></View>)}
        </View>
        {customerCanCancel(visit) && <Button label="Cancel appointment" disabled={busy} onPress={() => cancel(visit)} />}
        {visit.stage === "booked" && <ReceptionLink />}
      </> : <View style={s.card}>
        {reading ? <ActivityIndicator accessibilityLabel="Opening visit" color={color.green} /> : <>
          <Text style={s.copy}>{offline ? "This visit isn’t available offline yet." : "This visit isn’t available yet. You can look for it in My Visits."}</Text>
          <Button label="Open My Visits" onPress={() => open("visits")} />
        </>}
      </View>)}
      {screen === "claim" && <ClaimForm busy={busy} onSubmit={(claimCode) => void perform(async () => {
        const result = await api<{ id: string }>("claim", { code: claimCode }, undefined, true); showVisit(result.id);
      })} />}
      {screen === "account" && <><View style={s.card}><Title title="Your account" text={user?.phoneNumber ?? undefined} />
        <View style={s.row}><Text style={[s.bodyText, s.flex]}>WhatsApp booking and pickup alerts</Text><Switch accessibilityLabel="WhatsApp booking and pickup alerts" value={optedIn} disabled={busy} onValueChange={(value) => void perform(async () => {
          await api("consent", { optedIn: value }, undefined, true); setOptedIn(value);
        })} /></View><ReceptionLink />
      </View><Button label="Sign out" onPress={() => void perform(async () => {
        await signOut((await firebase).auth); setUser(null); go("home");
      })} /><Button label="Delete account" onPress={() => Alert.alert("Delete your account?", "This removes your app access and stops WhatsApp updates. Verify your mobile number to continue.", [
        { text: "Keep account", style: "cancel" }, { text: "Continue", style: "destructive", onPress: () => {
          deleteUid.current = user?.uid; requestOtp("delete");
        } },
      ])} /></>}
    </ScrollView>
    <View style={s.navigation}><Button label="Home" selected={screen === "home"} onPress={() => go("home")} />
      <Button label="My Visits" selected={screen === "visits" || screen === "visit"} onPress={() => open("visits")} /></View>
  </SafeAreaView>;
}

function FinalQuote({ visit, offline }: { visit: VisitView; offline: boolean }) {
  const quote = visit.quote!;
  const [available, setAvailable] = useState<boolean>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const checkoutOpened = useRef(false);
  useEffect(() => {
    if (offline || quote.paidAt) return;
    let current = true;
    void api<{ enabled: boolean }>("payment-config").then(
      (result) => { if (current) setAvailable(result.enabled); },
      () => { if (current) setAvailable(false); },
    );
    return () => { current = false; };
  }, [offline, quote.paidAt]);
  useEffect(() => {
    if (offline || !available || quote.paidAt) return;
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active" || !checkoutOpened.current) return;
      void api("quote-payment-status", { visitId: visit.id, quoteId: quote.id }, undefined, true).catch(() => {});
    });
    return () => listener.remove();
  }, [offline, available, quote.paidAt, quote.id, visit.id]);

  async function checkout(create: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const result = await api<{ paid: boolean; url?: string }>(create ? "quote-checkout" : "quote-payment-status", {
        visitId: visit.id, quoteId: quote.id,
      }, undefined, true);
      if (result.url) {
        checkoutOpened.current = true;
        await Linking.openURL(result.url);
      } else setMessage(result.paid ? "Payment confirmed." : "Payment is still pending.");
    } catch (error) {
      setMessage(customerMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.heading}>Final quote</Text>
    {quote.items.map((line, index) => <View key={index} style={[s.row, s.timeline]}>
      <Text style={[s.bodyText, s.flex]}>{line.description} × {line.quantity}</Text>
      <Text style={s.bodyText}>{rupees(line.unitPaise * line.quantity)}</Text>
    </View>)}
    <Text style={s.fieldLabel}>Total {rupees(quote.totalPaise)}</Text>
    <Text accessibilityLiveRegion="polite" style={s.stage}>{quote.paidAt ? "Paid" : "Awaiting payment"}</Text>
    {!quote.paidAt && (offline ? <Text style={s.copy}>Reconnect to pay online.</Text> : available === false
      ? <Text style={s.copy}>Online payment is unavailable. Contact reception to pay.</Text>
      : available && <>
        <Button label="Pay by UPI" primary disabled={busy} onPress={() => void checkout(true)} />
        <Button label="Check payment status" disabled={busy} onPress={() => void checkout(false)} />
      </>)}
    {!quote.paidAt && !!message && <Text accessibilityLiveRegion="polite" style={s.copy}>{message}</Text>}
  </View>;
}

function ReceptionLink() {
  const phone = process.env.EXPO_PUBLIC_WORKSHOP_PHONE;
  return phone ? <Button label="Call reception" onPress={() => void Linking.openURL("tel:" + phone)} /> : <Text style={s.small}>Contact reception for changes before arrival.</Text>;
}
function ClaimForm({ busy, onSubmit }: { busy: boolean; onSubmit: (code: string) => void }) {
  const [code, setCode] = useState("");
  return <View style={s.card}><Title title="Add a walk-in visit" text="Enter the one-time code reception gave you." />
    <Field label="Eight-digit code" value={code} keyboardType="number-pad" maxLength={8} onChangeText={setCode} />
    <Button label="Add to My Visits" primary disabled={busy || !/^\d{8}$/.test(code)} onPress={() => onSubmit(code)} /></View>;
}
function Resend({ availableAt, busy, resend }: { availableAt: number; busy: boolean; resend: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, []);
  const seconds = Math.max(0, Math.ceil((availableAt - now) / 1000));
  return <Button label={seconds ? "Resend in " + seconds + "s" : "Resend SMS code"} disabled={busy || seconds > 0} onPress={resend} />;
}
function Title({ title, text }: { title: string; text?: string }) {
  return <View style={s.title}><Text accessibilityRole="header" style={s.titleText}>{title}</Text>{text && <Text style={s.copy}>{text}</Text>}</View>;
}
function VisitCard({ item, onPress }: { item: VisitView; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={s.visitCard}>
    <Text style={s.heading}>{item.vehicle}</Text><Text style={s.stage}>{stageLabel[item.stage]}</Text>
    {item.stage === "booked" && item.startAt && <Text style={s.copy}>Appointment {visitWhen(item.startAt)}</Text>}
    {item.stage !== "booked" && !isClosed(item.stage) && <Text style={s.copy}>{item.pickupAt ? "Estimated pickup " + visitWhen(item.pickupAt) : "Pickup estimate pending"}</Text>}
    <Text style={s.small}>{item.reference}</Text>
  </Pressable>;
}
function Field({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={s.field}><Text style={s.fieldLabel}>{label}</Text><TextInput {...props} accessibilityLabel={label} placeholderTextColor={color.muted} style={s.input} /></View>;
}
function Button({ label, onPress, selected, primary, small, disabled }: {
  label: string; onPress: () => void; selected?: boolean; primary?: boolean; small?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, ...(selected !== undefined ? { selected } : {}) }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, primary && s.primary, selected && s.selected, small && s.buttonSmall, disabled && s.disabled, pressed && s.pressed]}>
    <Text style={[s.buttonText, primary && s.primaryText]}>{label}</Text>
  </Pressable>;
}

const color = { dark: "#143629", muted: "#4C6A59", green: "#0E6448", soft: "#DFEEE2", border: "#CDDFD2", canvas: "#F4F8F4", white: "#FFFFFF" };
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.canvas }, flex: { flex: 1 }, header: { display: "flex", flexDirection: "row", alignItems: "center", gap: 10, padding: 15, backgroundColor: color.white, borderBottomColor: color.border, borderBottomWidth: 1 },
  brandMark: { width: 42, height: 42, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: color.green }, brandMarkText: { color: color.white, fontSize: 14, fontWeight: "800" }, brand: { flex: 1 }, brandTitle: { fontWeight: "800", fontSize: 21, color: color.dark },
  body: { gap: 14, padding: 16, paddingBottom: 34, width: "100%", maxWidth: 650, alignSelf: "center" }, hero: { gap: 14, borderRadius: 22, backgroundColor: "#183F2C", padding: 20 }, heroTitle: { color: color.white, fontWeight: "800", fontSize: 38, letterSpacing: -1.4 }, heroBody: { color: "#D7EBDA", fontSize: 16 },
  card: { padding: 15, borderRadius: 16, backgroundColor: color.white, borderColor: color.border, borderWidth: 1, gap: 10 }, title: { gap: 5 }, titleText: { fontWeight: "800", fontSize: 29, color: color.dark, letterSpacing: -1 }, heading: { fontSize: 20, fontWeight: "800", color: color.dark }, copy: { fontSize: 16, color: color.muted }, small: { fontSize: 13, color: color.muted }, bodyText: { fontSize: 16, color: color.dark }, stage: { fontSize: 17, fontWeight: "700", color: color.green },
  field: { gap: 4 }, fieldLabel: { fontSize: 15, fontWeight: "700", color: color.dark }, input: { backgroundColor: color.white, borderWidth: 1, borderColor: "#9CB8A3", borderRadius: 9, minHeight: 50, paddingVertical: 10, paddingHorizontal: 10, color: color.dark, fontSize: 17 },
  bookingSummary: { backgroundColor: color.soft, padding: 12, borderRadius: 9, gap: 3 },
  button: { minHeight: 48, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: color.border, backgroundColor: color.white }, buttonSmall: { minHeight: 46, paddingHorizontal: 9 }, buttonText: { color: color.dark, fontWeight: "700", fontSize: 15, textAlign: "center" }, primary: { backgroundColor: color.green, borderColor: color.green }, primaryText: { color: color.white }, selected: { backgroundColor: color.soft, borderColor: color.green }, disabled: { opacity: .48 }, pressed: { opacity: .72 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }, wrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 }, navigation: { flexDirection: "row", justifyContent: "center", padding: 9, gap: 10, borderTopColor: color.border, borderTopWidth: 1, backgroundColor: color.white },
  visitCard: { padding: 13, gap: 4, borderColor: color.border, borderWidth: 1, backgroundColor: color.white, borderRadius: 12 }, timeline: { gap: 3, paddingBottom: 6, borderBottomWidth: 1, borderColor: color.border }, notice: { backgroundColor: "#FFF1D9", color: "#6A4218", padding: 10, borderRadius: 9, fontSize: 15 },
});
