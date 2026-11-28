// UI strings in plain words for shop staff.
// English is the source. Telugu, Tamil, Kannada and Hindi were drafted by Claude
// and MUST be reviewed by a native speaker before release (see README).
// Missing keys fall back to English automatically.

import { screensEn, screensTe, screensTa, screensKn, screensHi } from './screens';

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'ta', label: 'தமிழ்' },
  { code: 'kn', label: 'ಕನ್ನಡ' },
  { code: 'hi', label: 'हिन्दी' }
] as const;
export type Lang = typeof LANGUAGES[number]['code'];

const en = {
  // common
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  more: 'More options',
  less: 'Hide options',
  saving: 'Saving…',
  date: 'Date',
  amount: 'Amount',
  notes: 'Note',
  search: 'Search',
  required: 'Required',
  rupee: '₹',
  // bill kinds — what the shop did
  kind_SALE: 'Sale',
  kind_PURCHASE: 'Purchase',
  kind_JOB_WORK: 'Job work',
  kind_SALE_hint: 'Customer buys from you',
  kind_PURCHASE_hint: 'You buy from supplier',
  kind_JOB_WORK_hint: 'Weaver / artisan work',
  // bill form
  new_bill: 'New bill',
  party: 'Party',
  pick_party: 'Who is this bill for?',
  search_party: 'Type name or phone number',
  no_party_found: 'No party found',
  add_new_party: 'Add new party',
  bill_no: 'Invoice No',
  bill_no_used: 'This invoice number is already used',
  bill_no_free: 'Invoice number is free',
  use_next_no: 'Use next number',
  items: 'Items',
  item_name: 'Item',
  item_name_ph: 'e.g. Silk saree',
  qty: 'Qty',
  rate: 'Price ₹',
  line_total: 'Total',
  add_item: 'Add another item',
  remove_item: 'Remove item',
  items_total: 'Items total',
  gst: 'GST',
  gst_rate: 'GST %',
  same_state: 'Same state (CGST + SGST)',
  other_state: 'Other state (IGST)',
  tax_auto: 'Auto (from party GSTIN)',
  bill_total: 'Bill total',
  remind_on: 'Remind me to collect / pay on',
  remind_before: 'Remind',
  days_before: '{n} days before',
  on_the_day: 'On the day',
  one_day_before: '1 day before',
  save_bill: 'Save bill',
  bill_saved: 'Bill saved',
  share_whatsapp: 'Send on WhatsApp',
  done: 'Done',
  // payments
  got_money: 'Got money',
  gave_money: 'Paid money',
  balance_due: 'Still to come',
  balance_to_pay: 'Still to pay',
  how_paid: 'How was it paid?',
  mode_CASH: 'Cash',
  mode_CHEQUE: 'Cheque',
  mode_NEFT: 'Bank / NEFT',
  collected_by: 'Who took the cash?',
  paid_by: 'Who gave the cash?',
  cheque_no: 'Cheque number',
  cheque_date: 'Cheque date',
  deposit_date: 'Put in bank on',
  clearing_date: 'Cleared on',
  later_ok: 'Fill later',
  utr_no: 'UTR / reference number',
  txn_date: 'Transfer date',
  full_amount: 'Full amount',
  more_than_due: 'More than the amount due',
  save_payment: 'Save payment',
  // returns
  return_goods: 'Return goods',
  return_title: 'Goods returned',
  bought_qty: 'On bill',
  already_returned: 'Returned',
  return_now: 'Return now',
  can_return: 'Can return {n}',
  return_value: 'Bill goes down by',
  reason: 'Reason',
  reason_ph: 'e.g. Damaged, colour mismatch',
  save_return: 'Save return',
  nothing_selected: 'Enter how many pieces are coming back',
  // errors
  error_generic: 'Something went wrong. Please try again.',
  error_offline: 'No internet. Please connect and try again.'
};

export type StringKey = keyof typeof en | keyof typeof screensEn;
type Dict = Partial<Record<StringKey, string>>;

const te: Dict = {
  save: 'సేవ్', cancel: 'రద్దు', close: 'మూసివేయి', more: 'మరిన్ని', less: 'దాచు', saving: 'సేవ్ అవుతోంది…',
  date: 'తేదీ', amount: 'మొత్తం', notes: 'గమనిక', search: 'వెతకండి',
  kind_SALE: 'అమ్మకం', kind_PURCHASE: 'కొనుగోలు', kind_JOB_WORK: 'నేత పని',
  kind_SALE_hint: 'కస్టమర్ మీ దగ్గర కొన్నారు', kind_PURCHASE_hint: 'మీరు సప్లయర్ దగ్గర కొన్నారు', kind_JOB_WORK_hint: 'నేతగాడు / కళాకారుడి పని',
  new_bill: 'కొత్త బిల్లు', party: 'పార్టీ', pick_party: 'ఈ బిల్లు ఎవరిది?', search_party: 'పేరు లేదా ఫోన్ నంబర్ టైప్ చేయండి',
  no_party_found: 'పార్టీ దొరకలేదు', add_new_party: 'కొత్త పార్టీ చేర్చండి',
  bill_no: 'ఇన్వాయిస్ నంబర్', bill_no_used: 'ఈ ఇన్వాయిస్ నంబర్ ఇప్పటికే వాడారు', bill_no_free: 'ఇన్వాయిస్ నంబర్ ఖాళీగా ఉంది', use_next_no: 'తర్వాతి నంబర్',
  items: 'సరుకులు', item_name: 'సరుకు', item_name_ph: 'ఉదా. పట్టు చీర', qty: 'సంఖ్య', rate: 'ధర ₹', line_total: 'మొత్తం',
  add_item: 'ఇంకో సరుకు చేర్చండి', remove_item: 'తీసివేయి', items_total: 'సరుకుల మొత్తం', gst: 'జీఎస్టీ', gst_rate: 'జీఎస్టీ %',
  same_state: 'అదే రాష్ట్రం (CGST + SGST)', other_state: 'వేరే రాష్ట్రం (IGST)', tax_auto: 'ఆటో (పార్టీ GSTIN నుండి)',
  bill_total: 'బిల్లు మొత్తం', remind_on: 'డబ్బు వసూలు / చెల్లింపు గుర్తు చేయాల్సిన తేదీ', remind_before: 'గుర్తు చేయి',
  days_before: '{n} రోజుల ముందు', on_the_day: 'అదే రోజు', one_day_before: '1 రోజు ముందు',
  save_bill: 'బిల్లు సేవ్ చేయండి', bill_saved: 'బిల్లు సేవ్ అయింది', share_whatsapp: 'వాట్సాప్‌లో పంపండి', done: 'అయిపోయింది',
  got_money: 'డబ్బు వచ్చింది', gave_money: 'డబ్బు ఇచ్చాను', balance_due: 'ఇంకా రావాల్సింది', balance_to_pay: 'ఇంకా ఇవ్వాల్సింది',
  how_paid: 'ఎలా చెల్లించారు?', mode_CASH: 'నగదు', mode_CHEQUE: 'చెక్కు', mode_NEFT: 'బ్యాంక్ / NEFT',
  collected_by: 'నగదు ఎవరు తీసుకున్నారు?', paid_by: 'నగదు ఎవరు ఇచ్చారు?', cheque_no: 'చెక్కు నంబర్', cheque_date: 'చెక్కు తేదీ',
  deposit_date: 'బ్యాంకులో వేసిన తేదీ', clearing_date: 'క్లియర్ అయిన తేదీ', later_ok: 'తర్వాత నింపండి',
  utr_no: 'UTR / రిఫరెన్స్ నంబర్', txn_date: 'బదిలీ తేదీ', full_amount: 'పూర్తి మొత్తం', more_than_due: 'రావాల్సిన దానికంటే ఎక్కువ',
  save_payment: 'చెల్లింపు సేవ్ చేయండి',
  return_goods: 'సరుకు వాపసు', return_title: 'వాపసు వచ్చిన సరుకు', bought_qty: 'బిల్లులో', already_returned: 'వాపసు అయినవి',
  return_now: 'ఇప్పుడు వాపసు', can_return: '{n} వరకు వాపసు చేయవచ్చు', return_value: 'బిల్లు తగ్గేది', reason: 'కారణం',
  reason_ph: 'ఉదా. పాడైంది, రంగు సరిపోలేదు', save_return: 'వాపసు సేవ్ చేయండి', nothing_selected: 'ఎన్ని ముక్కలు వాపసు వస్తున్నాయో రాయండి',
  error_generic: 'ఏదో తప్పు జరిగింది. మళ్ళీ ప్రయత్నించండి.', error_offline: 'ఇంటర్నెట్ లేదు. కనెక్ట్ చేసి మళ్ళీ ప్రయత్నించండి.'
};

const ta: Dict = {
  save: 'சேமி', cancel: 'ரத்து', close: 'மூடு', more: 'மேலும்', less: 'மறை', saving: 'சேமிக்கிறது…',
  date: 'தேதி', amount: 'தொகை', notes: 'குறிப்பு', search: 'தேடு',
  kind_SALE: 'விற்பனை', kind_PURCHASE: 'கொள்முதல்', kind_JOB_WORK: 'நெசவு வேலை',
  kind_SALE_hint: 'வாடிக்கையாளர் உங்களிடம் வாங்கினார்', kind_PURCHASE_hint: 'நீங்கள் சப்ளையரிடம் வாங்கினீர்கள்', kind_JOB_WORK_hint: 'நெசவாளர் / கைவினைஞர் வேலை',
  new_bill: 'புதிய பில்', party: 'நபர்', pick_party: 'இந்த பில் யாருக்கு?', search_party: 'பெயர் அல்லது தொலைபேசி எண்',
  no_party_found: 'நபர் கிடைக்கவில்லை', add_new_party: 'புதிய நபரைச் சேர்',
  bill_no: 'இன்வாய்ஸ் எண்', bill_no_used: 'இந்த இன்வாய்ஸ் எண் ஏற்கனவே பயன்படுத்தப்பட்டது', bill_no_free: 'இன்வாய்ஸ் எண் காலியாக உள்ளது', use_next_no: 'அடுத்த எண்',
  items: 'பொருட்கள்', item_name: 'பொருள்', item_name_ph: 'எ.கா. பட்டுப் புடவை', qty: 'எண்ணிக்கை', rate: 'விலை ₹', line_total: 'மொத்தம்',
  add_item: 'இன்னொரு பொருள் சேர்', remove_item: 'நீக்கு', items_total: 'பொருட்களின் மொத்தம்', gst: 'ஜிஎஸ்டி', gst_rate: 'ஜிஎஸ்டி %',
  same_state: 'அதே மாநிலம் (CGST + SGST)', other_state: 'வேறு மாநிலம் (IGST)', tax_auto: 'தானியங்கி (GSTIN மூலம்)',
  bill_total: 'பில் மொத்தம்', remind_on: 'பணம் வசூல் / செலுத்த நினைவூட்ட வேண்டிய தேதி', remind_before: 'நினைவூட்டு',
  days_before: '{n} நாள் முன்', on_the_day: 'அதே நாள்', one_day_before: '1 நாள் முன்',
  save_bill: 'பில் சேமி', bill_saved: 'பில் சேமிக்கப்பட்டது', share_whatsapp: 'வாட்ஸ்அப்பில் அனுப்பு', done: 'முடிந்தது',
  got_money: 'பணம் வந்தது', gave_money: 'பணம் கொடுத்தேன்', balance_due: 'இன்னும் வர வேண்டியது', balance_to_pay: 'இன்னும் கொடுக்க வேண்டியது',
  how_paid: 'எப்படி செலுத்தப்பட்டது?', mode_CASH: 'ரொக்கம்', mode_CHEQUE: 'காசோலை', mode_NEFT: 'வங்கி / NEFT',
  collected_by: 'ரொக்கத்தை யார் வாங்கினார்?', paid_by: 'ரொக்கத்தை யார் கொடுத்தார்?', cheque_no: 'காசோலை எண்', cheque_date: 'காசோலை தேதி',
  deposit_date: 'வங்கியில் போட்ட தேதி', clearing_date: 'கிளியர் ஆன தேதி', later_ok: 'பிறகு நிரப்பு',
  utr_no: 'UTR / குறிப்பு எண்', txn_date: 'பரிமாற்ற தேதி', full_amount: 'முழு தொகை', more_than_due: 'வர வேண்டியதை விட அதிகம்',
  save_payment: 'பணத்தைச் சேமி',
  return_goods: 'பொருள் திருப்பம்', return_title: 'திரும்ப வந்த பொருட்கள்', bought_qty: 'பில்லில்', already_returned: 'திரும்பியவை',
  return_now: 'இப்போது திருப்பம்', can_return: '{n} வரை திருப்பலாம்', return_value: 'பில் குறையும் தொகை', reason: 'காரணம்',
  reason_ph: 'எ.கா. சேதம், நிறம் பொருந்தவில்லை', save_return: 'திருப்பத்தைச் சேமி', nothing_selected: 'எத்தனை துண்டுகள் திரும்புகின்றன என்று எழுதுங்கள்',
  error_generic: 'ஏதோ தவறு நடந்தது. மீண்டும் முயற்சிக்கவும்.', error_offline: 'இணையம் இல்லை. இணைத்து மீண்டும் முயற்சிக்கவும்.'
};

const kn: Dict = {
  save: 'ಉಳಿಸಿ', cancel: 'ರದ್ದು', close: 'ಮುಚ್ಚಿ', more: 'ಇನ್ನಷ್ಟು', less: 'ಮರೆಮಾಡಿ', saving: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…',
  date: 'ದಿನಾಂಕ', amount: 'ಮೊತ್ತ', notes: 'ಟಿಪ್ಪಣಿ', search: 'ಹುಡುಕಿ',
  kind_SALE: 'ಮಾರಾಟ', kind_PURCHASE: 'ಖರೀದಿ', kind_JOB_WORK: 'ನೇಯ್ಗೆ ಕೆಲಸ',
  kind_SALE_hint: 'ಗ್ರಾಹಕರು ನಿಮ್ಮಿಂದ ಖರೀದಿಸಿದರು', kind_PURCHASE_hint: 'ನೀವು ಸರಬರಾಜುದಾರರಿಂದ ಖರೀದಿಸಿದಿರಿ', kind_JOB_WORK_hint: 'ನೇಕಾರ / ಕುಶಲಕರ್ಮಿ ಕೆಲಸ',
  new_bill: 'ಹೊಸ ಬಿಲ್', party: 'ಪಾರ್ಟಿ', pick_party: 'ಈ ಬಿಲ್ ಯಾರಿಗೆ?', search_party: 'ಹೆಸರು ಅಥವಾ ಫೋನ್ ಸಂಖ್ಯೆ ಟೈಪ್ ಮಾಡಿ',
  no_party_found: 'ಪಾರ್ಟಿ ಸಿಗಲಿಲ್ಲ', add_new_party: 'ಹೊಸ ಪಾರ್ಟಿ ಸೇರಿಸಿ',
  bill_no: 'ಇನ್‌ವಾಯ್ಸ್ ಸಂಖ್ಯೆ', bill_no_used: 'ಈ ಇನ್‌ವಾಯ್ಸ್ ಸಂಖ್ಯೆ ಈಗಾಗಲೇ ಬಳಸಲಾಗಿದೆ', bill_no_free: 'ಇನ್‌ವಾಯ್ಸ್ ಸಂಖ್ಯೆ ಲಭ್ಯವಿದೆ', use_next_no: 'ಮುಂದಿನ ಸಂಖ್ಯೆ',
  items: 'ವಸ್ತುಗಳು', item_name: 'ವಸ್ತು', item_name_ph: 'ಉದಾ. ರೇಷ್ಮೆ ಸೀರೆ', qty: 'ಸಂಖ್ಯೆ', rate: 'ಬೆಲೆ ₹', line_total: 'ಒಟ್ಟು',
  add_item: 'ಇನ್ನೊಂದು ವಸ್ತು ಸೇರಿಸಿ', remove_item: 'ತೆಗೆದುಹಾಕಿ', items_total: 'ವಸ್ತುಗಳ ಒಟ್ಟು', gst: 'ಜಿಎಸ್‌ಟಿ', gst_rate: 'ಜಿಎಸ್‌ಟಿ %',
  same_state: 'ಅದೇ ರಾಜ್ಯ (CGST + SGST)', other_state: 'ಬೇರೆ ರಾಜ್ಯ (IGST)', tax_auto: 'ಸ್ವಯಂ (GSTIN ಮೂಲಕ)',
  bill_total: 'ಬಿಲ್ ಒಟ್ಟು', remind_on: 'ಹಣ ವಸೂಲಿ / ಪಾವತಿ ನೆನಪಿಸುವ ದಿನಾಂಕ', remind_before: 'ನೆನಪಿಸಿ',
  days_before: '{n} ದಿನ ಮುಂಚೆ', on_the_day: 'ಅದೇ ದಿನ', one_day_before: '1 ದಿನ ಮುಂಚೆ',
  save_bill: 'ಬಿಲ್ ಉಳಿಸಿ', bill_saved: 'ಬಿಲ್ ಉಳಿಸಲಾಗಿದೆ', share_whatsapp: 'ವಾಟ್ಸಾಪ್‌ನಲ್ಲಿ ಕಳುಹಿಸಿ', done: 'ಮುಗಿಯಿತು',
  got_money: 'ಹಣ ಬಂತು', gave_money: 'ಹಣ ಕೊಟ್ಟೆ', balance_due: 'ಇನ್ನೂ ಬರಬೇಕಾದದ್ದು', balance_to_pay: 'ಇನ್ನೂ ಕೊಡಬೇಕಾದದ್ದು',
  how_paid: 'ಹೇಗೆ ಪಾವತಿಸಲಾಯಿತು?', mode_CASH: 'ನಗದು', mode_CHEQUE: 'ಚೆಕ್', mode_NEFT: 'ಬ್ಯಾಂಕ್ / NEFT',
  collected_by: 'ನಗದು ಯಾರು ಪಡೆದರು?', paid_by: 'ನಗದು ಯಾರು ಕೊಟ್ಟರು?', cheque_no: 'ಚೆಕ್ ಸಂಖ್ಯೆ', cheque_date: 'ಚೆಕ್ ದಿನಾಂಕ',
  deposit_date: 'ಬ್ಯಾಂಕಿಗೆ ಹಾಕಿದ ದಿನ', clearing_date: 'ಕ್ಲಿಯರ್ ಆದ ದಿನ', later_ok: 'ನಂತರ ತುಂಬಿ',
  utr_no: 'UTR / ಉಲ್ಲೇಖ ಸಂಖ್ಯೆ', txn_date: 'ವರ್ಗಾವಣೆ ದಿನಾಂಕ', full_amount: 'ಪೂರ್ತಿ ಮೊತ್ತ', more_than_due: 'ಬರಬೇಕಾದದ್ದಕ್ಕಿಂತ ಹೆಚ್ಚು',
  save_payment: 'ಪಾವತಿ ಉಳಿಸಿ',
  return_goods: 'ವಸ್ತು ವಾಪಸ್', return_title: 'ವಾಪಸ್ ಬಂದ ವಸ್ತುಗಳು', bought_qty: 'ಬಿಲ್‌ನಲ್ಲಿ', already_returned: 'ವಾಪಸ್ ಆದವು',
  return_now: 'ಈಗ ವಾಪಸ್', can_return: '{n} ವರೆಗೆ ವಾಪಸ್ ಮಾಡಬಹುದು', return_value: 'ಬಿಲ್ ಕಡಿಮೆಯಾಗುವುದು', reason: 'ಕಾರಣ',
  reason_ph: 'ಉದಾ. ಹಾಳಾಗಿದೆ, ಬಣ್ಣ ಹೊಂದಿಲ್ಲ', save_return: 'ವಾಪಸ್ ಉಳಿಸಿ', nothing_selected: 'ಎಷ್ಟು ತುಂಡುಗಳು ವಾಪಸ್ ಬರುತ್ತಿವೆ ಎಂದು ಬರೆಯಿರಿ',
  error_generic: 'ಏನೋ ತಪ್ಪಾಗಿದೆ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', error_offline: 'ಇಂಟರ್ನೆಟ್ ಇಲ್ಲ. ಸಂಪರ್ಕಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'
};

const hi: Dict = {
  save: 'सेव करें', cancel: 'रद्द करें', close: 'बंद करें', more: 'और विकल्प', less: 'छिपाएँ', saving: 'सेव हो रहा है…',
  date: 'तारीख', amount: 'रकम', notes: 'नोट', search: 'खोजें',
  kind_SALE: 'बिक्री', kind_PURCHASE: 'खरीद', kind_JOB_WORK: 'बुनाई काम',
  kind_SALE_hint: 'ग्राहक ने आपसे खरीदा', kind_PURCHASE_hint: 'आपने सप्लायर से खरीदा', kind_JOB_WORK_hint: 'बुनकर / कारीगर का काम',
  new_bill: 'नया बिल', party: 'पार्टी', pick_party: 'यह बिल किसका है?', search_party: 'नाम या फ़ोन नंबर लिखें',
  no_party_found: 'पार्टी नहीं मिली', add_new_party: 'नई पार्टी जोड़ें',
  bill_no: 'इनवॉइस नंबर', bill_no_used: 'यह इनवॉइस नंबर पहले से इस्तेमाल हो चुका है', bill_no_free: 'इनवॉइस नंबर खाली है', use_next_no: 'अगला नंबर',
  items: 'सामान', item_name: 'सामान', item_name_ph: 'जैसे रेशमी साड़ी', qty: 'संख्या', rate: 'दाम ₹', line_total: 'कुल',
  add_item: 'एक और सामान जोड़ें', remove_item: 'हटाएँ', items_total: 'सामान का कुल', gst: 'जीएसटी', gst_rate: 'जीएसटी %',
  same_state: 'वही राज्य (CGST + SGST)', other_state: 'दूसरा राज्य (IGST)', tax_auto: 'अपने आप (GSTIN से)',
  bill_total: 'बिल कुल', remind_on: 'पैसा लेने / देने की याद दिलाने की तारीख', remind_before: 'याद दिलाएँ',
  days_before: '{n} दिन पहले', on_the_day: 'उसी दिन', one_day_before: '1 दिन पहले',
  save_bill: 'बिल सेव करें', bill_saved: 'बिल सेव हो गया', share_whatsapp: 'व्हाट्सऐप पर भेजें', done: 'हो गया',
  got_money: 'पैसा मिला', gave_money: 'पैसा दिया', balance_due: 'अभी आना बाकी', balance_to_pay: 'अभी देना बाकी',
  how_paid: 'कैसे दिया गया?', mode_CASH: 'नकद', mode_CHEQUE: 'चेक', mode_NEFT: 'बैंक / NEFT',
  collected_by: 'नकद किसने लिया?', paid_by: 'नकद किसने दिया?', cheque_no: 'चेक नंबर', cheque_date: 'चेक की तारीख',
  deposit_date: 'बैंक में जमा किया', clearing_date: 'क्लियर हुआ', later_ok: 'बाद में भरें',
  utr_no: 'UTR / रेफ़रेंस नंबर', txn_date: 'ट्रांसफ़र की तारीख', full_amount: 'पूरी रकम', more_than_due: 'बाकी रकम से ज़्यादा',
  save_payment: 'भुगतान सेव करें',
  return_goods: 'माल वापसी', return_title: 'वापस आया माल', bought_qty: 'बिल में', already_returned: 'वापस हुआ',
  return_now: 'अभी वापस', can_return: '{n} तक वापस कर सकते हैं', return_value: 'बिल इतना कम होगा', reason: 'कारण',
  reason_ph: 'जैसे खराब, रंग अलग', save_return: 'वापसी सेव करें', nothing_selected: 'कितने पीस वापस आ रहे हैं, लिखें',
  error_generic: 'कुछ गलत हो गया। फिर से कोशिश करें।', error_offline: 'इंटरनेट नहीं है। जोड़कर फिर कोशिश करें।'
};

export const DICTS: Record<Lang, Dict> = {
  en: { ...en, ...screensEn },
  te: { ...te, ...screensTe },
  ta: { ...ta, ...screensTa },
  kn: { ...kn, ...screensKn },
  hi: { ...hi, ...screensHi }
};
export const EN: Record<StringKey, string> = { ...en, ...screensEn };
