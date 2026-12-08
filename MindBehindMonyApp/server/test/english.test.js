// Form answers are stored in MongoDB in English, whatever language the visitor chose on the website.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { formToEnglish, OPTION_ENGLISH, optionToEnglish } from "../lib/english.js";
import { makeSubmissionService } from "../lib/submissions.js";
import { fakeBookings, quietLog } from "./fakes.js";

const client = new URL("../../free-consult/src/", import.meta.url);
const hasClient = fs.existsSync(new URL("translations.js", client));

test("every answer choice on the website has the same English text here as on the website", { skip: !hasClient && "free-consult/ not present" }, async () => {
  const { TRANSLATIONS, nfc } = await import(new URL("translations.js", client).href);
  const src = fs.readFileSync(new URL("App.jsx", client), "utf8") + fs.readFileSync(new URL("shared.jsx", client), "utf8");
  const choices = [...new Set([...src.matchAll(/value: "([^"]+)"/g)].map((m) => m[1]))];
  assert.ok(src.includes('"अभी नाम नहीं है"'), "the 'no business name yet' text is still used by the form");
  choices.push("अभी नाम नहीं है");
  for (const hi of choices) {
    if (/^[\x20-\x7E]+$/.test(hi)) { assert.equal(optionToEnglish(hi), hi, hi); continue; } // already English (Other, Instagram…)
    const website = TRANSLATIONS.en[nfc(hi)];
    assert.ok(website, `website has no English text for "${hi}"`);
    assert.equal(optionToEnglish(hi), website, `"${hi}": server says "${optionToEnglish(hi)}", website shows "${website}"`);
  }
  for (const hi of Object.keys(OPTION_ENGLISH)) assert.ok(choices.includes(hi), `"${hi}" is no longer a choice on the website`);
});

const HINDI_FORM = {
  name: "रोहन शर्मा", mobile: "+91 9876543210", email: "rohan@example.com", city: "दिल्ली",
  help: "नया बिज़नेस शुरू करना, वन टू वन कंसल्टेंसी", businessName: "अभी नाम नहीं है", businessType: "शॉप",
  industry: "रेस्टोरेंट और फ़ूड", businessAge: "1 से 3 साल", social: "@brewhouse", website: "", revenue: "₹1 से 5 लाख",
  marketingSpend: "कुछ नहीं", marketingBudget: "₹30 से 50 हज़ार", problem: "Other: ग्राहक वापस नहीं आते",
  goal: "मार्जिन बढ़ाना", startWhen: "तुरंत", heardFrom: "किसी दोस्त से", callTime: "शाम", source: "direct", userAgent: "x",
};

test("formToEnglish: answer choices → English; anything the visitor typed stays exactly as typed", () => {
  assert.deepEqual(formToEnglish(HINDI_FORM), {
    ...HINDI_FORM,
    help: "Starting a new business, One-to-one consultancy",
    businessName: "No name yet",
    businessType: "Shop",
    industry: "Restaurant & Food",
    businessAge: "1 to 3 years",
    revenue: "₹1 to 5 lakh",
    marketingSpend: "Nothing",
    marketingBudget: "₹30K to 50K",
    startWhen: "Right away",
    heardFrom: "From a friend",
    callTime: "Evening",
    // typed by the visitor → unchanged: name, city, goal, "Other: …", social handle
  });
  assert.equal(formToEnglish({ social: "हाँ है" }).social, "Yes");
  assert.equal(formToEnglish({ businessName: "Brew House" }).businessName, "Brew House");
  assert.equal(optionToEnglish("शाम".normalize("NFD")), "Evening", "different Unicode normalisation still matches");
});

test("website form in Hindi, Hinglish or English → the same English answers in MongoDB, plus the language used", async () => {
  const col = fakeBookings();
  const service = makeSubmissionService({ getSubmissions: async () => col, log: quietLog() });
  for (const language of ["hi", "hinglish", "en"]) {
    const r = await service.submit({ ...HINDI_FORM, language }); // the website always sends the same choice values
    assert.equal(r.status, 200);
  }
  const answers = col.docs.map(({ _id, createdAt, language, ...rest }) => rest);
  assert.deepEqual(answers[0], answers[1]);
  assert.deepEqual(answers[1], answers[2]);
  assert.equal(col.docs[0].industry, "Restaurant & Food");
  assert.deepEqual(col.docs.map((d) => d.language), ["hi", "hinglish", "en"]);
  await service.submit({ ...HINDI_FORM, language: "fr" });
  assert.equal(col.docs.at(-1).language, "", "unknown language not stored");
});

test("old forms imported from the Google Sheet are stored in English too", async () => {
  const col = fakeBookings();
  const sheet = { async list() { return { rows: [{ ...HINDI_FORM, timestamp: "2026-10-01T10:00:00.000Z" }] }; } };
  const service = makeSubmissionService({ getSubmissions: async () => col, sheet, log: quietLog() });
  await service.importFromSheet();
  assert.equal(col.docs[0].industry, "Restaurant & Food");
  assert.equal(col.docs[0].help, "Starting a new business, One-to-one consultancy");
});

test("forms already saved in Hindi are converted to English once; typed text and English forms are left alone", async () => {
  const col = fakeBookings();
  col.docs.push(
    { _id: "SUB-OLD-1", createdAt: new Date("2026-11-30T10:00:00Z"), origin: "website", ...HINDI_FORM },
    { _id: "SUB-NEW-1", createdAt: new Date("2026-11-30T11:00:00Z"), origin: "website", ...formToEnglish(HINDI_FORM), language: "en" },
  );
  const log = quietLog();
  const service = makeSubmissionService({ getSubmissions: async () => col, log });
  const r = await service.list();
  const old = r.json.rows.find((x) => x.id === "SUB-OLD-1");
  assert.equal(old.industry, "Restaurant & Food");
  assert.equal(old.callTime, "Evening");
  assert.equal(old.city, "दिल्ली", "typed text unchanged");
  assert.equal(old.goal, "मार्जिन बढ़ाना");
  assert.match(log.errors.join(), /converted 1 older form/);

  const before = JSON.stringify(col.docs);
  await service.list();
  assert.equal(JSON.stringify(col.docs), before, "runs once; nothing changes the second time");
});
