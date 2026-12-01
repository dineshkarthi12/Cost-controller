/** Tamil and Hindi landing pages. Construction words people use every day (BOQ, PO, RA bill, site) stay in English. */
import { PLANS, TRIAL_DAYS } from '@toprock/shared';
import { card, faq, faqLd, softwareLd, type Lang, type Page } from './layout';

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const ALTS = [{ lang: 'en' as const, path: '/' }, { lang: 'ta' as const, path: '/ta' }, { lang: 'hi' as const, path: '/hi' }];
const shot = (name: string, alt: string, w: number, h: number, eager = false) =>
  `<img class="shot" src="/site/img/${name}.webp" alt="${alt}" width="${w}" height="${h}"${eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}>`;

interface Copy {
  title: string;
  description: string;
  eyebrow: string;
  h1: string;
  lead: string;
  trial: string;
  how: string;
  note: string;
  shotAlt: string;
  phoneAlt: string;
  whyH: string;
  whyP: string;
  why: Array<[string, string, string]>;
  stepsH: string;
  steps: Array<[string, string]>;
  siteH: string;
  site: string[];
  featuresH: string;
  features: Array<[string, string, string]>;
  priceH: string;
  priceP: string;
  month: string;
  year: string;
  users: string;
  projects: string;
  all: string;
  talk: string;
  contact: string;
  start: string;
  faqH: string;
  faq: Array<[string, string]>;
  bandH: string;
  bandP: string;
  english: string;
}

const TA: Copy = {
  title: 'கட்டுமான செலவுக் கட்டுப்பாட்டு மென்பொருள் | Cost Control',
  description: `BOQ, budget, purchase, site report, RA bill எல்லாம் ஒரே app-ல். Phone-லயும் வேலை செய்யும், தமிழிலும் பயன்படுத்தலாம். ${TRIAL_DAYS} நாள் இலவச trial.`,
  eyebrow: 'கட்டுமான செலவுக் கட்டுப்பாடு',
  h1: 'ஒவ்வொரு project-ன் ஒவ்வொரு ரூபாயும் திட்டமிட்டு, அனுமதி பெற்று, கண்காணிக்க ஒரே app',
  lead: 'Enquiry முதல் project முடியும் வரை: BOQ, estimate, budget, purchase, site report, subcontractor bill, client bill. Site, office, management மூவரும் ஒரே கணக்கை உடனுக்குடன் பார்க்கலாம்.',
  trial: `${TRIAL_DAYS} நாள் இலவசமாகத் தொடங்கு`,
  how: 'எப்படி வேலை செய்கிறது',
  note: 'Card தேவையில்லை · தமிழ், English, हिंदी · Phone-லயும் வேலை செய்யும்',
  shotAlt: 'Project dashboard: budget, இறுதிச் செலவு கணிப்பு, முன்னேற்றம், நிலுவையிலுள்ள அனுமதிகள்',
  phoneAlt: 'Phone-ல் இன்றைய வேலைகள் பக்கம்',
  whyH: 'செலவு மீறல் ஏன் தாமதமாகத் தெரிகிறது?',
  whyP: 'Budget ஒரு Excel-ல், PO இன்னொன்றில், site report WhatsApp-ல், bill accounts-ல். எல்லாவற்றையும் கூட்டிப் பார்க்கும்போது பணம் ஏற்கனவே செலவாகியிருக்கும்.',
  why: [
    ['chart', 'ஒரே செலவுப் பதிவு', 'அனுமதிக்கப்பட்ட PO, GRN, invoice, certify ஆன bill, செலவு எல்லாம் ஒரே ledger-ல் cost code வாரியாகப் பதிவாகும். Budget, commit ஆனது, செலவானது, இறுதிக் கணிப்பு எப்போதும் சரியாக இருக்கும்.'],
    ['check', 'அனுமதியின்றி எதுவும் நகராது', 'PO, bill, invoice, budget மாற்றம் எல்லாம் நீங்கள் வைத்த approver-கள், தொகை வரம்புகள் வழியாகச் செல்லும். தன் request-ஐ தானே approve செய்ய முடியாது.'],
    ['phone', 'Site-க்கும் office-க்கும்', 'Site staff phone-லிருந்து photo-வுடன் report அனுப்புவார்கள். Office desktop-ல் வேலை செய்யும். Management-க்கு dashboard, மாலையில் WhatsApp-ல் அன்றைய சுருக்கம்.'],
  ],
  stepsH: 'முழு project, பத்து படிகளில்',
  steps: [['Enquiry', 'Tender பதிவு, தேதிகள், ஆவணங்கள்'], ['Estimate', 'BOQ, rate, BOM, markup, அனுமதி'], ['Won', 'Estimate-லிருந்து project, budget'], ['Plan & team', 'Schedule, பொறுப்புகள், வரம்புகள்'], ['Site work', 'Site diary, labour, photo'], ['Material', 'MR → PR → RFQ → PO → GRN → invoice'], ['Subcontractor', 'அளவீடு, RA bill, retention'], ['Client bill', 'Client bill, variation, வரவு'], ['Control', 'Dashboard, report, மாத இறுதி'], ['Closeout', 'இறுதிச் செலவு, retention, பாடங்கள்']],
  siteH: 'Site-லிருந்து phone-ல் தினசரி report, photo ஆதாரத்துடன்',
  site: ['இன்று பக்கம்: ஒவ்வொருவரும் இன்று செய்ய வேண்டியவை, காத்திருக்கும் அனுமதிகள் முதலில்', 'Site diary (DPR): "நேற்றைய மாதிரி" ஒரே தட்டில், வானிலை, தடைகள், நாளைய திட்டம்', 'Daily labour report: காலை ஒதுக்கீடு, மாலை வெளியீடு, norm-ஐ விட லாபமா நஷ்டமா', 'Contractor bill-க்கான அளவீடு, இன்னொருவர் சரிபார்த்த பிறகே bill', 'Report விடுபட்டால் மாலையில் நினைவூட்டல்'],
  featuresH: 'Project team-க்குத் தேவையான எல்லாம்',
  features: [
    ['calc', 'Tender & estimate', 'Tender பதிவு, BOQ, take-off, rate analysis, BOM, version, அனுமதி.'],
    ['chart', 'Budget & forecast', 'Baseline budget, மாற்றங்கள், இறுதிச் செலவு கணிப்பு, cash flow.'],
    ['cart', 'Purchase', 'MR, PR, RFQ, PO, GRN, stock, issue, reconciliation.'],
    ['bill', 'Billing', 'Retention, TDS-உடன் subcontractor RA bill; client bill, வரவு.'],
    ['ruler', 'அளவீடு', 'Measurement book, JMR, சரிபார்ப்பு, certification.'],
    ['users', 'ஆட்கள்', 'Daily labour report, வருகை, manpower report.'],
    ['shield', 'Quality & safety', 'Checklist-உடன் inspection, NCR, விபத்து, toolbox talk.'],
    ['send', 'Report & Daily Send', '50-க்கும் மேற்பட்ட report, அன்றைய pack WhatsApp-ல்.'],
  ],
  priceH: 'ரூபாயில் எளிய விலை',
  priceP: `${TRIAL_DAYS} நாள் இலவசமாகத் தொடங்குங்கள். பிறகு உங்கள் ஆட்கள், project எண்ணிக்கைக்கு ஏற்ற plan.`,
  month: '/ மாதம்',
  year: 'ஆண்டுக்கு',
  users: 'பயனர்கள்',
  projects: 'நடப்பு project-கள்',
  all: 'எல்லா module-களும் மொழிகளும்',
  talk: 'பேசலாம்',
  contact: 'தொடர்பு கொள்ளுங்கள்',
  start: 'இலவசமாகத் தொடங்கு',
  faqH: 'கேள்விகள்',
  faq: [
    ['Cost Control என்றால் என்ன?', 'கட்டுமான அல்லது interior நிறுவனம் தன் ஒவ்வொரு project-ன் பணத்தையும் திட்டமிட, அனுமதிக்க, கண்காணிக்க உதவும் web app. BOQ, estimate, budget, purchase, site report, subcontractor bill, client bill, மாத இறுதி எல்லாம் ஒரே இடத்தில்.'],
    ['Site-ல் phone-ல் பயன்படுத்தலாமா?', 'ஆம். Site engineer-கள் site diary, labour report, material request, அளவீடு, photo எல்லாம் phone-லிருந்தே செய்யலாம். Signal குறைவாக இருந்தால் photo பிறகு upload ஆகும்.'],
    ['தமிழில் பயன்படுத்தலாமா?', 'ஆம். ஒவ்வொருவரும் தமிழ், English, हिंदी அல்லது العربية-ஐத் தேர்ந்தெடுக்கலாம். ஆவணங்களும் கணக்குகளும் எல்லோருக்கும் ஒன்றே.'],
    ['எங்கள் பழைய BOQ, Excel-ஐக் கொண்டு வரலாமா?', 'ஆம். BOQ, BOM, cost code, material, supplier, opening stock எல்லாம் Excel-லிருந்து import செய்யலாம்; save செய்வதற்கு முன் preview பார்க்கலாம்.'],
    ['விலை எவ்வளவு?', `Starter மாதம் ${inr(2999)}, Growth மாதம் ${inr(7999)}; GST தனி. ஆண்டுக்குக் கட்டினால் பத்து மாத விலை. ${TRIAL_DAYS} நாள் இலவச trial.`],
    ['எங்கள் data பாதுகாப்பானதா?', 'ஒவ்வொரு நிறுவனத்துக்கும் தனி workspace. ஒவ்வொருவரும் தங்கள் project-களையும் தங்கள் role அனுமதிக்கும் பக்கங்களையும் மட்டுமே பார்க்கலாம். எல்லா மாற்றமும் திருத்த முடியாத audit trail-ல் பதிவாகும்.'],
  ],
  bandH: 'உங்கள் ஒரு project-ல் முயற்சி செய்து பாருங்கள்',
  bandP: `${TRIAL_DAYS} நாள் எல்லா வசதிகளுடனும் இலவசம். Card தேவையில்லை.`,
  english: 'முழு விவரம் English-ல்',
};

const HI: Copy = {
  title: 'कंस्ट्रक्शन कॉस्ट कंट्रोल सॉफ़्टवेयर | Cost Control',
  description: `BOQ, बजट, खरीद, साइट रिपोर्ट और RA बिल एक ही ऐप में। फ़ोन पर चलता है, हिंदी में भी। ${TRIAL_DAYS} दिन का मुफ़्त ट्रायल।`,
  eyebrow: 'कंस्ट्रक्शन कॉस्ट कंट्रोल',
  h1: 'हर प्रोजेक्ट का हर रुपया: योजना, मंज़ूरी और हिसाब, एक ही ऐप में',
  lead: 'पहली enquiry से प्रोजेक्ट पूरा होने तक: BOQ, estimate, बजट, खरीद, साइट रिपोर्ट, सबकॉन्ट्रैक्टर और क्लाइंट बिल। साइट, ऑफ़िस और मैनेजमेंट सब एक जैसे आँकड़े तुरंत देखते हैं।',
  trial: `${TRIAL_DAYS} दिन मुफ़्त शुरू करें`,
  how: 'कैसे काम करता है',
  note: 'कार्ड की ज़रूरत नहीं · हिंदी, English, தமிழ் · फ़ोन पर चलता है',
  shotAlt: 'प्रोजेक्ट डैशबोर्ड: बजट, अनुमानित अंतिम लागत, प्रगति और बाकी मंज़ूरियाँ',
  phoneAlt: 'फ़ोन पर आज के काम का पेज',
  whyH: 'लागत बढ़ने का पता देर से क्यों चलता है?',
  whyP: 'बजट एक Excel में, PO दूसरी में, साइट रिपोर्ट WhatsApp पर और बिल अकाउंट्स के पास। जब तक कोई सब जोड़ता है, पैसा खर्च हो चुका होता है।',
  why: [
    ['chart', 'लागत का एक ही रिकॉर्ड', 'मंज़ूर PO, GRN, इनवॉइस, सर्टिफ़ाइड बिल और खर्च, सब एक ही लेजर में cost code के हिसाब से दर्ज होते हैं। बजट, कमिटेड, खर्च और अंतिम अनुमान हमेशा ताज़ा रहते हैं।'],
    ['check', 'बिना मंज़ूरी कुछ नहीं', 'PO, बिल, इनवॉइस और बजट बदलाव आपके तय किए approvers और रकम की सीमाओं से होकर जाते हैं। कोई अपना ही request मंज़ूर नहीं कर सकता।'],
    ['phone', 'साइट और ऑफ़िस दोनों के लिए', 'साइट स्टाफ़ फ़ोन से फ़ोटो के साथ रिपोर्ट भेजता है। ऑफ़िस डेस्कटॉप पर काम करता है। मैनेजमेंट को डैशबोर्ड और शाम को WhatsApp पर दिन का सार।'],
  ],
  stepsH: 'पूरा प्रोजेक्ट, दस कदमों में',
  steps: [['Enquiry', 'टेंडर रजिस्टर, तारीखें, दस्तावेज़'], ['Estimate', 'BOQ, रेट, BOM, मार्कअप, मंज़ूरी'], ['Won', 'Estimate से प्रोजेक्ट और बजट'], ['प्लान और टीम', 'शेड्यूल, ज़िम्मेदारियाँ, सीमाएँ'], ['साइट का काम', 'साइट डायरी, लेबर, फ़ोटो'], ['मटीरियल', 'MR → PR → RFQ → PO → GRN → इनवॉइस'], ['सबकॉन्ट्रैक्टर', 'माप, RA बिल, रिटेंशन'], ['क्लाइंट बिल', 'क्लाइंट बिल, वेरिएशन, भुगतान'], ['कंट्रोल', 'डैशबोर्ड, रिपोर्ट, महीने का क्लोज़'], ['क्लोज़आउट', 'अंतिम लागत, रिटेंशन, सीख']],
  siteH: 'साइट से फ़ोन पर रोज़ की रिपोर्ट, फ़ोटो के सबूत के साथ',
  site: ['आज का पेज: हर व्यक्ति को आज क्या करना है, बाकी मंज़ूरियाँ सबसे ऊपर', 'साइट डायरी (DPR): "कल जैसा" एक टैप में, मौसम, रुकावटें, अगले दिन की योजना', 'डेली लेबर रिपोर्ट: सुबह का बँटवारा, शाम का आउटपुट, norm से फ़ायदा या नुकसान', 'ठेकेदार बिल के लिए माप, किसी दूसरे के जाँचने के बाद ही बिल', 'रिपोर्ट छूटने पर शाम को याद दिलाना'],
  featuresH: 'प्रोजेक्ट टीम की हर ज़रूरत',
  features: [
    ['calc', 'टेंडर और estimate', 'टेंडर रजिस्टर, BOQ, take-off, rate analysis, BOM, वर्ज़न, मंज़ूरी।'],
    ['chart', 'बजट और अनुमान', 'बेसलाइन बजट, बदलाव, अंतिम लागत का अनुमान, कैश फ़्लो।'],
    ['cart', 'खरीद', 'MR, PR, RFQ, PO, GRN, स्टॉक, इश्यू, मिलान।'],
    ['bill', 'बिलिंग', 'रिटेंशन और TDS के साथ सबकॉन्ट्रैक्टर RA बिल; क्लाइंट बिल, भुगतान।'],
    ['ruler', 'माप', 'मेज़रमेंट बुक, JMR, जाँच और सर्टिफ़िकेशन।'],
    ['users', 'लेबर', 'डेली लेबर रिपोर्ट, हाज़िरी, मैनपावर रिपोर्ट।'],
    ['shield', 'क्वालिटी और सेफ़्टी', 'चेकलिस्ट के साथ इंस्पेक्शन, NCR, हादसे, टूलबॉक्स टॉक।'],
    ['send', 'रिपोर्ट और Daily Send', '50 से ज़्यादा रिपोर्ट, दिन का पैक WhatsApp पर।'],
  ],
  priceH: 'रुपये में आसान कीमत',
  priceP: `${TRIAL_DAYS} दिन मुफ़्त शुरू करें। फिर अपने लोगों और प्रोजेक्ट की संख्या के हिसाब से प्लान चुनें।`,
  month: '/ महीना',
  year: 'सालाना',
  users: 'यूज़र',
  projects: 'चालू प्रोजेक्ट',
  all: 'सभी मॉड्यूल और भाषाएँ',
  talk: 'बात करें',
  contact: 'संपर्क करें',
  start: 'मुफ़्त ट्रायल शुरू करें',
  faqH: 'सवाल',
  faq: [
    ['Cost Control क्या है?', 'एक वेब ऐप जिसमें कंस्ट्रक्शन या इंटीरियर कंपनी हर प्रोजेक्ट के पैसे की योजना, मंज़ूरी और हिसाब रखती है: BOQ, estimate, बजट, खरीद, साइट रिपोर्ट, सबकॉन्ट्रैक्टर बिल, क्लाइंट बिल और महीने का क्लोज़।'],
    ['क्या साइट पर फ़ोन से चलेगा?', 'हाँ। साइट इंजीनियर साइट डायरी, लेबर रिपोर्ट, मटीरियल रिक्वेस्ट, माप और फ़ोटो फ़ोन से ही कर सकते हैं। सिग्नल कमज़ोर हो तो फ़ोटो बाद में अपलोड होती हैं।'],
    ['क्या हिंदी में इस्तेमाल कर सकते हैं?', 'हाँ। हर व्यक्ति हिंदी, English, தமிழ் या العربية चुन सकता है। दस्तावेज़ और आँकड़े सबके लिए एक जैसे रहते हैं।'],
    ['क्या हमारा पुराना BOQ और Excel ला सकते हैं?', 'हाँ। BOQ, BOM, cost code, मटीरियल, सप्लायर और ओपनिंग स्टॉक Excel से इम्पोर्ट होते हैं; सेव करने से पहले प्रीव्यू दिखता है।'],
    ['कीमत क्या है?', `Starter ${inr(2999)} और Growth ${inr(7999)} प्रति महीना, GST अलग। सालाना भुगतान पर दस महीने की कीमत। ${TRIAL_DAYS} दिन का मुफ़्त ट्रायल।`],
    ['क्या हमारा डेटा सुरक्षित है?', 'हर कंपनी का अलग वर्कस्पेस है। हर व्यक्ति सिर्फ़ अपने प्रोजेक्ट और अपनी भूमिका के पेज देखता है। हर बदलाव ऐसे ऑडिट ट्रेल में दर्ज होता है जिसे बदला नहीं जा सकता।'],
  ],
  bandH: 'अपने एक प्रोजेक्ट पर आज़माकर देखें',
  bandP: `${TRIAL_DAYS} दिन सभी सुविधाओं के साथ मुफ़्त। कार्ड की ज़रूरत नहीं।`,
  english: 'पूरी जानकारी English में',
};

function localHome(lang: Exclude<Lang, 'en'>, c: Copy, site: string): Page {
  return {
    path: `/${lang}`,
    file: `${lang}.html`,
    lang,
    title: c.title,
    description: c.description,
    alternates: ALTS,
    priority: 0.9,
    jsonld: [{ ...softwareLd(site), inLanguage: `${lang}-IN`, url: `${site}/${lang}` }, faqLd(c.faq)],
    body: `
<section class="hero"><div class="wrap">
  <div>
    <span class="eyebrow">${c.eyebrow}</span>
    <h1>${c.h1}</h1>
    <p class="lead">${c.lead}</p>
    <div class="cta"><a class="btn btn-primary" href="/signup">${c.trial}</a><a class="btn btn-ghost" href="#steps">${c.how}</a></div>
    <p class="note">${c.note}</p>
  </div>
  <div>${shot('dashboard', c.shotAlt, 1280, 800, true)}</div>
</div></section>
<section><div class="wrap">
  <h2 class="center">${c.whyH}</h2>
  <p class="sub center">${c.whyP}</p>
  <div class="grid g3">${c.why.map(([i, h, p]) => card(i, h, p)).join('')}</div>
</div></section>
<section class="alt" id="steps"><div class="wrap">
  <h2 class="center">${c.stepsH}</h2>
  <div class="steps" style="margin-top:24px">${c.steps.map(([b, s]) => `<div class="step"><b>${b}</b><span>${s}</span></div>`).join('')}</div>
</div></section>
<section><div class="wrap split">
  <div><h2>${c.siteH}</h2><ul class="ticks">${c.site.map((x) => `<li>${x}</li>`).join('')}</ul></div>
  <div style="max-width:360px;margin:0 auto">${shot('phone', c.phoneAlt, 420, 855)}</div>
</div></section>
<section class="alt"><div class="wrap">
  <h2 class="center">${c.featuresH}</h2>
  <div class="grid g4" style="margin-top:24px">${c.features.map(([i, h, p]) => card(i, h, p)).join('')}</div>
  <p class="center" style="margin-top:24px"><a class="btn btn-ghost" href="/features" hreflang="en">${c.english}</a></p>
</div></section>
<section><div class="wrap">
  <h2 class="center">${c.priceH}</h2>
  <p class="sub center">${c.priceP}</p>
  <div class="plans">
    ${PLANS.map((p) => `<div class="plan${p.code === 'GROWTH' ? ' best' : ''}"><h3>${p.name}</h3><p class="price">${p.monthly ? `${inr(p.monthly)}<small> ${c.month}</small>` : c.talk}</p><p class="yr">${p.yearly ? `${c.year} ${inr(p.yearly)} · GST` : '&nbsp;'}</p><ul class="ticks"><li>${p.maxUsers ?? '∞'} ${c.users}</li><li>${p.maxProjects ?? '∞'} ${c.projects}</li><li>${c.all}</li></ul><a class="btn ${p.code === 'GROWTH' ? 'btn-primary' : 'btn-ghost'}" href="${p.selfServe ? '/signup' : '/pricing#enterprise'}">${p.selfServe ? c.start : c.contact}</a></div>`).join('')}
  </div>
</div></section>
<section class="alt"><div class="wrap article" style="margin:0 auto"><h2 class="center">${c.faqH}</h2>${faq(c.faq)}</div></section>
<section class="band"><div class="wrap center"><h2>${c.bandH}</h2><p>${c.bandP}</p><div class="cta" style="justify-content:center"><a class="btn btn-ghost" href="/signup">${c.start}</a></div></div></section>`,
  };
}

export const localPages = (site: string): Page[] => [localHome('ta', TA, site), localHome('hi', HI, site)];
