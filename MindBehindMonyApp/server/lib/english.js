// Form answers are stored in MongoDB in English, whichever language the visitor used on the website.
//
// The website's answer choices always have the same Hindi value (that is what the Google Sheet receives); this maps
// each one to the English text the website shows for it (free-consult/src/translations.js → ENGLISH). test/english.test.js
// checks that this list matches the website's options and translations, so the two cannot drift apart.
// Text the visitor typed themselves (name, city, goal, "Other: …", social handle …) is stored exactly as typed.

export const OPTION_ENGLISH = Object.freeze({
  // What they need help with (several can be chosen)
  "नया बिज़नेस शुरू करना": "Starting a new business",
  "मौजूदा बिज़नेस में सपोर्ट": "Support for an existing business",
  "बिज़नेस वीडियो या रील्स": "Business videos or reels",
  "वन टू वन कंसल्टेंसी": "One-to-one consultancy",
  // Business type
  "स्टार्टअप": "Startup",
  "एंटरप्राइज़": "Enterprise",
  "शॉप": "Shop",
  "ब्रांड": "Brand",
  // Industry
  "रियल एस्टेट": "Real Estate",
  "रेस्टोरेंट और फ़ूड": "Restaurant & Food",
  "फ़ैशन और कपड़े": "Fashion & Clothing",
  "ब्यूटी और सैलून": "Beauty & Salon",
  "हेल्थ और फ़िटनेस": "Health & Fitness",
  "एजुकेशन और कोचिंग": "Education & Coaching",
  "ई-कॉमर्स": "E-commerce",
  "IT और सॉफ़्टवेयर": "IT & Software",
  "मैन्युफ़ैक्चरिंग": "Manufacturing",
  "फ़ाइनेंस और इंश्योरेंस": "Finance & Insurance",
  "ट्रैवल": "Travel",
  "ऑटोमोबाइल": "Automobile",
  // Business age
  "अभी सिर्फ़ आइडिया है": "Just an idea for now",
  "1 साल से कम": "Less than 1 year",
  "1 से 3 साल": "1 to 3 years",
  "3 साल से ज़्यादा": "More than 3 years",
  // Social media
  "हाँ है": "Yes",
  "नहीं है": "No",
  // Monthly revenue
  "₹1 लाख से कम": "Under ₹1 lakh",
  "₹1 से 5 लाख": "₹1 to 5 lakh",
  "₹5 से 20 लाख": "₹5 to 20 lakh",
  "₹20 लाख से ज़्यादा": "Over ₹20 lakh",
  // Marketing spend now
  "कुछ नहीं": "Nothing",
  "₹20 हज़ार": "₹20K",
  "₹50 हज़ार": "₹50K",
  "₹1 लाख": "₹1 lakh",
  // Marketing budget
  "₹20 से 30 हज़ार": "₹20K to 30K",
  "₹30 से 50 हज़ार": "₹30K to 50K",
  "₹50 हज़ार से 1 लाख": "₹50K to 1 lakh",
  "₹1 लाख से ज़्यादा": "Over ₹1 lakh",
  // Biggest problem
  "लीड नहीं आ रही": "Not getting leads",
  "सेल्स कम है": "Low sales",
  "ब्रांडिंग कमज़ोर है": "Weak branding",
  "कंटेंट नहीं बन पा रहा": "Can't create content",
  // When to start
  "तुरंत": "Right away",
  "1 महीने में": "Within 1 month",
  "बस जानकारी ले रहे हैं": "Just exploring",
  // Heard about us from
  "किसी दोस्त से": "From a friend",
  // Best time to call (also the old booking time slots)
  "सुबह": "Morning",
  "दोपहर": "Afternoon",
  "शाम": "Evening",
  // Business name checkbox
  "अभी नाम नहीं है": "No name yet",
});

const MAP = new Map(Object.entries(OPTION_ENGLISH).map(([hi, en]) => [hi.normalize("NFC"), en]));

/** Form fields whose value comes from the website's answer choices (everything else is typed by the visitor). */
export const OPTION_FIELDS = [
  "help", "businessName", "businessType", "industry", "businessAge", "social", "revenue", "marketingSpend",
  "marketingBudget", "problem", "startWhen", "heardFrom", "callTime",
];

/** One answer → English. Unknown text (typed by the visitor, or already English) is returned unchanged. */
export function optionToEnglish(value) {
  const v = String(value ?? "").normalize("NFC").trim();
  return MAP.get(v) ?? String(value ?? "");
}

/** "help" holds several choices joined with ", ". */
const multiToEnglish = (value) => String(value ?? "").split(/\s*,\s*/).filter(Boolean).map(optionToEnglish).join(", ");

/** Returns a copy of the form fields with every answer choice in English. */
export function formToEnglish(fields) {
  const out = { ...fields };
  for (const key of OPTION_FIELDS) {
    if (typeof out[key] !== "string" || !out[key]) continue;
    out[key] = key === "help" ? multiToEnglish(out[key]) : optionToEnglish(out[key]);
  }
  return out;
}

/** true when an answer-choice field still holds a Hindi choice (used to convert forms saved before this change). */
export const hasHindiChoice = (doc) => OPTION_FIELDS.some((k) => typeof doc[k] === "string" && formToEnglish({ [k]: doc[k] })[k] !== doc[k]);
