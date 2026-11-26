export const PRESET_CITIES = {
  Chikhli: { name: 'Chikhli', region: 'Maharashtra', lat: 20.3489, lon: 76.2564 },
  Akola: { name: 'Akola', region: 'Maharashtra', lat: 20.7002, lon: 77.0082 },
  Pune: { name: 'Pune', region: 'Maharashtra', lat: 18.5204, lon: 73.8567 },
  Delhi: { name: 'Delhi', region: 'NCT Delhi', lat: 28.6139, lon: 77.2090 },
  Mumbai: { name: 'Mumbai', region: 'Maharashtra', lat: 19.0760, lon: 72.8777 },
};

export const FASTAPI_BASE_URL =
  typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')
    ? window.location.origin
    : 'http://127.0.0.1:8000';

export const EMISSION_FACTORS_G_PER_KM = {
  car: 170,
  two_wheeler: 45,
  metro_bus: 22,
  carpool: 57,
  green_walk_cycle: 0,
  arterial_walk_cycle: 0,
};

export const FUEL_COST_INR_PER_KM = {
  car: 8.5,
  two_wheeler: 2.8,
  metro_bus: 2.2,
  carpool: 2.9,
  green_walk_cycle: 0,
  arterial_walk_cycle: 0,
};

export const I18N = {
  en: {
    langLabel: 'EN (Switch: मराठी)',
    subtitle: 'Hyper-Local Clean Air & Smog Co-Pilot',
    gps: 'Use My GPS',
    tabAir: "1. Today's Air & Safe Windows",
    tabIaq: '2. My Home & IAQ Coach',
    tabTools: '3. CADR Sizer & Impact Ledger',
    tabMap: '4. Neighborhood Map & Hub',
    voiceBtn: "Listen to Today's Plan",
    voiceStop: 'Stop Reading',
    waBtn: 'Share on WhatsApp',
    checklistTitle: "Today's Clean Air Habit Checklist",
    checklistSub: 'Tap each habit as your family completes it today.',
    chkWindow: "Checked today's safe window before opening doors",
    chkMop: 'Used wet mop instead of dry broom indoors',
    chkExhaust: 'Used kitchen exhaust / covered pots while cooking',
    chkComplete: "Your home's indoor dust load is ~50% lower today!",
    speechLang: 'en-IN',
  },
  mr: {
    langLabel: 'मराठी (Switch: हिंदी)',
    subtitle: 'तुमच्या कुटुंबासाठी स्वच्छ हवा आणि धुरके मार्गदर्शक',
    gps: 'माझे GPS लोकेशन',
    tabAir: '१. आजची हवा व सुरक्षित वेळ',
    tabIaq: '२. माझे घर व उपाय',
    tabTools: '३. फिल्टर माप व बचत',
    tabMap: '४. परिसर नकाशा व मदत',
    voiceBtn: 'आजचा सल्ला ऐका',
    voiceStop: 'वाचन थांबवा',
    waBtn: 'WhatsApp वर पाठवा',
    checklistTitle: 'आजच्या स्वच्छ हवेच्या ३ सवयी',
    checklistSub: 'घरात प्रत्येक उपाय केल्यावर टिक करा.',
    chkWindow: 'दारं-खिडक्या उघडण्यापूर्वी आजची सुरक्षित वेळ पाहिली',
    chkMop: 'कोरड्या झाडूऐवजी ओला फडका वापरला',
    chkExhaust: 'स्वयंपाक करताना एक्झॉस्ट फॅन / झाकण वापरले',
    chkComplete: 'आज तुमच्या घरातील धुळीचे प्रमाण ~५०% कमी झाले आहे!',
    speechLang: 'mr-IN',
  },
  hi: {
    langLabel: 'हिंदी (Switch: EN)',
    subtitle: 'आपके परिवार के लिए स्वच्छ हवा और स्मॉग गाइड',
    gps: 'मेरा GPS लोकेशन',
    tabAir: '१. आज की हवा व सुरक्षित समय',
    tabIaq: '२. मेरा घर व उपाय',
    tabTools: '३. फ़िल्टर माप व बचत',
    tabMap: '४. मोहल्ला मैप व मदद',
    voiceBtn: 'आज की सलाह सुनें',
    voiceStop: 'पढ़ना रोकें',
    waBtn: 'WhatsApp पर भेजें',
    checklistTitle: 'आज की स्वच्छ हवा की ३ आदतें',
    checklistSub: 'घर में हर उपाय पूरा करने पर टिक करें।',
    chkWindow: 'खिड़की खोलने से पहले आज का सुरक्षित समय देखा',
    chkMop: 'सूखे झाड़ू की जगह गीला पोछा लगाया',
    chkExhaust: 'खाना बनाते समय एग्ज़ॉस्ट / ढक्कन का उपयोग किया',
    chkComplete: 'आज आपके घर के अंदर की धूल ~५०% कम है!',
    speechLang: 'hi-IN',
  },
};
