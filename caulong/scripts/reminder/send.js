// Sends the "who hasn't paid" notification to the admin's devices.
// Run by .github/workflows/payment-reminder.yml. Logs are visible to anyone who
// can see the repository: never print names, amounts or device addresses.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// The app's own files, so the amounts are always the same as in the app.
function loadApp() {
  const app = vm.createContext({ location: { hostname: "", protocol: "https:" } });
  [
    "constants/config.js",
    "utils/name.js",
    "utils/playTime.js",
    "utils/overdue.js",
    "views/Sessions/costCalc.js",
    "views/Vote/voter/paymentTab.js",
  ].forEach((f) =>
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../../src", f), "utf8"), app),
  );
  return (code) => vm.runInContext(code, app);
}
// Service account → short-lived access token for the database.
async function accessToken(account) {
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claim = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.client_email,
    scope:
      "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 600,
  })}`;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(claim), account.private_key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${claim}.${signature.toString("base64url")}`,
    }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
  return (await res.json()).access_token;
}
function needSecret(name) {
  const value = (process.env[name] || "").trim();
  if (!value) throw new Error(`The GitHub secret ${name} is missing`);
  return value;
}

// Hours in Vietnam when a scheduled run may send: [from, to).
const SLOTS = { morning: [8, 12], evening: [19, 22] };
function currentSlot(now) {
  const hour = new Date(now.getTime() + 7 * 3600000).getUTCHours();
  return Object.keys(SLOTS).find((k) => hour >= SLOTS[k][0] && hour < SLOTS[k][1]);
}

async function main(webpush) {
  // The "Run workflow" button always sends, and doesn't use up a slot.
  const scheduled = process.env.GITHUB_EVENT_NAME === "schedule";
  const slot = currentSlot(new Date());
  if (scheduled && !slot) return console.log("Skipped: not a sending hour");
  const app = loadApp();
  let account;
  try {
    account = JSON.parse(needSecret("FIREBASE_SERVICE_ACCOUNT"));
  } catch (e) {
    // JSON.parse quotes its input in the message: don't pass that on.
    throw e instanceof SyntaxError
      ? new Error("FIREBASE_SERVICE_ACCOUNT is not the whole JSON file")
      : e;
  }
  webpush.setVapidDetails(
    "https://hunglehien1012.github.io",
    app("VAPID_PUBLIC_KEY"),
    needSecret("VAPID_PRIVATE_KEY"),
  );
  const token = await accessToken(account);
  const db = async (node, method = "GET", value) => {
    const res = await fetch(`${app("FIREBASE_CONFIG").databaseURL}/${node}.json`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      body: value === undefined ? undefined : JSON.stringify(value),
    });
    if (!res.ok) throw new Error(`Database ${method} failed (${res.status})`);
    return res.json();
  };

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
  if (scheduled) {
    const turn = `${today} ${slot}`;
    if ((await db("reminderLastRun")) === turn)
      return console.log("Skipped: this morning's or evening's run is done");
    // Before sending: a failure must not repeat in every later run.
    await db("reminderLastRun", "PUT", turn);
  }
  const sessions = Object.values((await db("sessions")) || {}).map((s) => JSON.parse(s));
  const roster = Object.values((await db(app("MEMBERS_ROOT"))) || {});
  const late = app("overdueMembers")(sessions, today, roster);
  console.log(`${sessions.length} sessions, ${late.length} people late`);
  if (!late.length) return;

  const devices = Object.entries((await db("pushSubs")) || {});
  if (!devices.length) return console.log("No device has turned notifications on");
  const message = JSON.stringify(app("overdueSummary")(late));
  let sent = 0;
  for (const [id, device] of devices) {
    try {
      await webpush.sendNotification(JSON.parse(device.sub), message, {
        TTL: 12 * 3600,
        urgency: "high", // or a sleeping phone may show it hours later
      });
      sent++;
    } catch (e) {
      console.log(`One device failed (${e.statusCode || "network"})`);
      // The device turned notifications off or removed the app.
      if (e.statusCode === 404 || e.statusCode === 410)
        await db(`pushSubs/${encodeURIComponent(id)}`, "DELETE");
    }
  }
  console.log(`Sent to ${sent} of ${devices.length} devices`);
  if (!sent) throw new Error("No device could be reached");
}

module.exports = { main };
if (require.main === module)
  main(require("web-push")).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
