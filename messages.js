// One sentence for the customer: what is wrong, and what to do about it.
const LEFT = '\u2066'
const RIGHT = '\u2069'

const TEXTS = {
  en: {
    empty: 'Type a domain name.',
    address: 'This is a server address. Type a domain name, such as shop.example.com.',
    one_label: 'The name has no ending. Type it in full, such as shop.example.com.',
    private: 'This name works only inside a private network.',
    invalid: 'This is not a domain name. Use letters, digits and hyphens, such as shop.example.com.',
    reserved: 'This name belongs to us. Type a domain of your own.',
    not_registered: '{name} is not registered, or its nameservers are not set yet.',
    no_record: '{name} has no record yet. Add the one below at your DNS provider.',
    other_server: '{name} leads to another server ({found}). Change its record to the one below.',
    old_address_left: '{name} leads to us and to another server at once ({found}). Delete the old record.',
    old_ipv6_left: '{name} still has an old AAAA record ({found}), so part of the visitors reach the old server. Delete it.',
    behind_cloudflare: '{name} answers from Cloudflare, which hides where it leads. If its record is yours, set it to "DNS only".',
    proof_missing: 'Add the TXT record below, to show that {name} is yours.',
    proof_differs: 'The TXT record of {name} holds another value. Copy the one below again.',
    certificate_blocked: 'The CAA records of {name} do not let us create its security certificate. Add the CAA record below.',
  },
  ar: {
    empty: 'اكتب اسم الدومين.',
    address: 'هذا عنوان سيرفر. اكتب اسم دومين مثل shop.example.com.',
    one_label: 'الاسم بلا امتداد. اكتبه كاملًا مثل shop.example.com.',
    private: 'هذا الاسم يعمل داخل الشبكات الخاصة فقط.',
    invalid: 'هذا ليس اسم دومين. استخدم حروفًا وأرقامًا وشرطات مثل shop.example.com.',
    reserved: 'هذا الاسم تابع لنا. اكتب دومينًا تملكه.',
    not_registered: 'الدومين {name} غير مسجل، أو لم تُضبط سيرفرات أسمائه بعد.',
    no_record: 'لا يوجد سجل للاسم {name} بعد. أضف السجل التالي عند مزود الـ DNS.',
    other_server: 'الاسم {name} يشير إلى سيرفر آخر ({found}). غيّر سجله إلى السجل التالي.',
    old_address_left: 'الاسم {name} يشير إلينا وإلى سيرفر آخر معًا ({found}). احذف السجل القديم.',
    old_ipv6_left: 'ما زال للاسم {name} سجل AAAA قديم ({found})، فيصل جزء من الزوار إلى السيرفر القديم. احذفه.',
    behind_cloudflare: 'الاسم {name} يرد من Cloudflare فلا تظهر وجهته. إن كان السجل لك فاجعله «DNS only».',
    proof_missing: 'أضف سجل TXT التالي لإثبات أن {name} ملكك.',
    proof_differs: 'سجل TXT الخاص بالاسم {name} فيه قيمة أخرى. انسخ القيمة التالية من جديد.',
    certificate_blocked: 'سجلات CAA الخاصة بالاسم {name} تمنعنا من إصدار شهادة الأمان. أضف سجل CAA التالي.',
  },
}

export function say(code, lang = 'en', { name = '', found = [] } = {}) {
  const texts = TEXTS[lang] ?? TEXTS.en
  // Latin names inside an Arabic sentence keep their own direction.
  const part = (text) => (lang === 'ar' ? LEFT + text + RIGHT : text)
  return (texts[code] ?? texts.invalid).replace('{name}', () => part(name)).replace('{found}', () => part(found.slice(0, 3).join(', ')))
}
