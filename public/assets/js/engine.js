/* NEXUS engine: the domain logic shared by the browser and the server (UMD).
   Pure functions only: no DOM, no storage, no network. Every function takes the data it needs, so the server
   and the page always give the same answer for the same records (NFR4). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { var NX = (root.NX = root.NX || {}); NX.engine = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var E = {};
  E.TYPES = {
    person:   { label: 'You',      color: '#0e1b30', shape: 'circle',  icon: 'user' },
    document: { label: 'Document', color: '#14b8b0', shape: 'square',  icon: 'file' },
    asset:    { label: 'Asset',    color: '#7c6cf6', shape: 'diamond', icon: 'box' },
    account:  { label: 'Account',  color: '#3b82f6', shape: 'circle',  icon: 'wallet' },
    contact:  { label: 'Contact',  color: '#f0a43a', shape: 'hexagon', icon: 'users' },
    deadline: { label: 'Deadline', color: '#f0573f', shape: 'triangle', icon: 'calendar' },
    event:    { label: 'Event',    color: '#2fb67c', shape: 'ring',    icon: 'flag' }
  };
  E.CATS = {
    identity:  { label: 'Identity',  icon: 'id' },
    financial: { label: 'Financial', icon: 'bank' },
    medical:   { label: 'Medical',   icon: 'stethoscope' },
    legal:     { label: 'Legal',     icon: 'scale' },
    insurance: { label: 'Insurance', icon: 'shield' },
    purchases: { label: 'Purchases & warranties', icon: 'receipt' },
    travel:    { label: 'Travel',    icon: 'plane' },
    other:     { label: 'Other',     icon: 'file' }
  };
  var N = [
    ['me', 'person', 'Ananya Rao', 'Owner'],
    // documents
    ['d_passport', 'document', 'Passport', 'Identity'],
    ['d_aadhaar', 'document', 'National ID', 'Identity'],
    ['d_pan', 'document', 'PAN card', 'Identity'],
    ['d_dl', 'document', 'Driving licence', 'Identity'],
    ['d_bank_stmt', 'document', 'Bank statement (Oct)', 'Financial'],
    ['d_itr', 'document', 'Income tax return', 'Financial'],
    ['d_health', 'document', 'Health insurance policy', 'Insurance'],
    ['d_car_ins', 'document', 'Motor insurance policy', 'Insurance'],
    ['d_travel_ins', 'document', 'Travel insurance', 'Insurance'],
    ['d_vacc', 'document', 'Vaccination certificate', 'Medical'],
    ['d_lab', 'document', 'Lab report', 'Medical'],
    ['d_rent', 'document', 'Rental agreement', 'Legal'],
    ['d_car_rc', 'document', 'Vehicle registration', 'Legal'],
    ['d_lap_inv', 'document', 'Laptop invoice', 'Purchases'],
    ['d_lap_war', 'document', 'Laptop warranty', 'Purchases'],
    ['d_phone_inv', 'document', 'Phone invoice', 'Purchases'],
    ['d_phone_war', 'document', 'Phone warranty', 'Purchases'],
    ['d_ticket', 'document', 'Flight itinerary', 'Travel'],
    // the rest of the vault: the main records of each kind. The demo owner has 26 documents in all, enough to show every category without crowding the Vault
    ['d_fd', 'document', 'Fixed deposit receipt', 'Financial'], ['d_epf', 'document', 'EPF passbook', 'Financial'],
    ['d_rx', 'document', 'Prescription', 'Medical'],
    ['d_term', 'document', 'Term life policy', 'Insurance'], ['d_home_ins', 'document', 'Home insurance', 'Insurance'],
    ['d_will', 'document', 'Will', 'Legal'], ['d_deed', 'document', 'Property deed', 'Legal'],
    ['d_visa', 'document', 'Singapore visa', 'Travel'],
    // assets
    ['a_laptop', 'asset', 'Laptop', 'ThinkPad X1'],
    ['a_phone', 'asset', 'Smartphone', 'Android, 128 GB'],
    ['a_car', 'asset', 'Car', 'Hatchback'],
    ['a_flat', 'asset', 'Rented apartment', 'Madhapur, Hyderabad'],
    // accounts
    ['ac_bank', 'account', 'Savings account', 'Primary bank'],
    ['ac_card', 'account', 'Credit card', 'Rewards card'],
    ['ac_email', 'account', 'Email account', 'Recovery address'],
    ['ac_cloud', 'account', 'Cloud backup', 'Photos and files'],
    ['ac_upi', 'account', 'UPI payments', 'Pay by phone'],
    ['ac_epf', 'account', 'Provident fund (EPF)', 'Employer retirement fund'],
    // contacts
    ['c_meera', 'contact', 'Meera Rao', 'Mother'],
    ['c_karthik', 'contact', 'Karthik Rao', 'Brother'],
    ['c_doc', 'contact', 'Dr. Sunita Iyer', 'Family doctor'],
    ['c_lawyer', 'contact', 'Adv. Ramesh Nair', 'Lawyer'],
    ['c_priya', 'contact', 'Priya S.', 'Close friend'],
    ['c_techmart', 'contact', 'TechMart', 'Electronics store'],
    ['c_securelife', 'contact', 'SecureLife Insurance', 'Insurer helpline'],
    ['c_bank', 'contact', 'Bank helpline', '24x7 card and account support'],
    ['c_telco', 'contact', 'Mobile carrier', 'SIM and number support'],
    // deadlines
    ['dl_passport', 'deadline', 'Passport expires', 'Renew 3 months ahead'],
    ['dl_health', 'deadline', 'Health insurance renewal', 'Annual premium'],
    ['dl_car', 'deadline', 'Car insurance renewal', 'Annual premium'],
    ['dl_rent', 'deadline', 'Lease renewal', '11-month agreement'],
    ['dl_lapwar', 'deadline', 'Laptop warranty ends', '2-year cover'],
    ['dl_phonewar', 'deadline', 'Phone warranty ends', '2-year cover'],
    ['dl_dl', 'deadline', 'Licence renewal', '20-year licence'],
    // events
    ['e_lap_buy', 'event', 'Laptop purchased', 'TechMart'],
    ['e_phone_buy', 'event', 'Phone purchased', 'TechMart'],
    ['e_trip', 'event', 'Singapore trip', '6 days'],
    ['e_claim', 'event', 'Travel claim filed', 'Baggage delay'],
    ['e_rent_sign', 'event', 'Lease signed', 'Madhapur flat']
  ];
  var DATES = { // days from today
    dl_passport: 41, dl_health: 33, dl_car: 58, dl_rent: 96, dl_lapwar: 178, dl_phonewar: 254, dl_dl: 620,
    e_lap_buy: -552, e_phone_buy: -476, e_trip: -190, e_claim: -170, e_rent_sign: -269
  };
  /* docId: category, issued, expires, number (masked), pages, KB, source, classification confidence */
  var DM = {
    d_passport:  ['identity', -3609, 41, 'P••••••38', 2, 842, 'Camera scan', 98],
    d_aadhaar:   ['identity', -2900, null, '•••• •••• 4821', 1, 312, 'Uploaded PDF', 99],
    d_pan:       ['identity', -2400, null, 'ABC••••1F', 1, 188, 'Camera scan', 97],
    d_dl:        ['identity', -1500, 620, 'KA01 •••••0412', 2, 520, 'Camera scan', 96],
    d_bank_stmt: ['financial', -24, null, 'A/C ••••7710', 6, 640, 'Email import', 99],
    d_itr:       ['financial', -130, null, 'AY 2026-27', 4, 910, 'Uploaded PDF', 98],
    d_health:    ['insurance', -332, 33, 'SL-HLT-••••2291', 18, 2100, 'Email import', 99],
    d_car_ins:   ['insurance', -307, 58, 'CI-••••6015', 8, 1100, 'Email import', 99],
    d_travel_ins:['insurance', -196, null, 'TI-••••3302', 5, 760, 'Email import', 97],
    d_vacc:      ['medical', -420, null, 'Cert ••••5530', 1, 260, 'Uploaded PDF', 97],
    d_lab:       ['medical', '2026-11-09', null, 'Ref LB-••88', 3, 480, 'Email import', 96],
    d_rent:      ['legal', -269, 96, 'Ref RA-••-17', 11, 1850, 'Camera scan', 94],
    d_car_rc:    ['legal', -1200, null, 'KA•••••8821', 2, 430, 'Camera scan', 95],
    d_lap_inv:   ['purchases', -552, null, 'INV-TM-••4471', 1, 220, 'Email import', 99],
    d_lap_war:   ['purchases', -552, 178, 'WR-••9903', 2, 340, 'Email import', 97],
    d_phone_inv: ['purchases', -476, null, 'INV-TM-••3092', 1, 205, 'Email import', 99],
    d_phone_war: ['purchases', -476, 254, 'WR-••7713', 2, 310, 'Email import', 96],
    d_ticket:    ['travel', -196, null, 'PNR ••K9Q2', 3, 380, 'Email import', 98],
    d_fd:        ['financial', -200, 300, 'FD ••••3921', 1, 260, 'Uploaded PDF', 97],
    d_epf:       ['financial', -30, null, 'UAN ••••8842', 3, 510, 'Uploaded PDF', 96],
    d_rx:        ['medical', '2026-10-12', null, 'Rx ••••2210', 1, 190, 'Camera scan', 94],
    d_term:      ['insurance', -250, 108, 'TL-••••5517', 5, 1800, 'Email import', 98],
    d_home_ins:  ['insurance', -114, 251, 'HM-••••7720', 4, 1400, 'Email import', 98],
    d_will:      ['legal', '2025-03-02', null, 'Ref WL-••-25', 4, 700, 'Camera scan', 94],
    d_deed:      ['legal', -2100, null, 'Deed ••••3342', 6, 1900, 'Camera scan', 93],
    d_visa:      ['travel', -210, null, 'Visa ••••4471', 1, 280, 'Camera scan', 96],
  };
  /* what a sample record fills on the score, and the supporting insurance papers that are not policies (so they never ask for a nominee) */
  var FILLS = { d_rx: 'm_rx', d_will: 'l_will' };
  var NO_NOMINEE = { d_home_ins: 1 };
  /* a, b, relation */
  var EDG = [
    ['me', 'd_passport', 'holds'], ['me', 'd_aadhaar', 'holds'], ['me', 'd_pan', 'holds'], ['me', 'd_dl', 'holds'],
    ['me', 'd_vacc', 'holds'],
    ['me', 'a_laptop', 'owns'], ['me', 'a_phone', 'owns'], ['me', 'a_car', 'owns'], ['me', 'a_flat', 'rents'],
    ['me', 'ac_bank', 'holds'], ['me', 'ac_card', 'holds'], ['me', 'ac_email', 'holds'], ['me', 'ac_cloud', 'holds'], ['me', 'ac_upi', 'holds'],
    ['me', 'c_meera', 'emergency contact'], ['me', 'c_karthik', 'emergency contact'], ['me', 'c_doc', 'treated by'],
    ['me', 'c_lawyer', 'represented by'], ['me', 'c_priya', 'friend'],
    // laptop chain
    ['d_lap_war', 'a_laptop', 'covers'], ['d_lap_inv', 'a_laptop', 'proves purchase of'], ['d_lap_war', 'd_lap_inv', 'issued with'],
    ['a_laptop', 'c_techmart', 'bought from'], ['d_lap_war', 'dl_lapwar', 'ends on'], ['e_lap_buy', 'a_laptop', 'purchase of'], ['e_lap_buy', 'd_lap_inv', 'billed on'],
    // phone chain
    ['d_phone_war', 'a_phone', 'covers'], ['d_phone_inv', 'a_phone', 'proves purchase of'], ['d_phone_war', 'd_phone_inv', 'issued with'],
    ['a_phone', 'c_techmart', 'bought from'], ['d_phone_war', 'dl_phonewar', 'ends on'], ['e_phone_buy', 'a_phone', 'purchase of'],
    ['a_phone', 'c_telco', 'SIM from'], ['ac_email', 'a_phone', 'signed in on'], ['ac_upi', 'a_phone', 'signed in on'],
    ['ac_cloud', 'a_phone', 'backs up'], ['ac_bank', 'a_phone', 'sends OTP to'], ['ac_card', 'a_phone', 'sends OTP to'],
    ['ac_email', 'a_laptop', 'signed in on'], ['ac_cloud', 'a_laptop', 'syncs with'],
    // passport & travel
    ['d_passport', 'dl_passport', 'expires'], ['d_travel_ins', 'd_passport', 'issued against'], ['d_ticket', 'd_passport', 'booked with'],
    ['e_trip', 'd_passport', 'used'], ['d_travel_ins', 'e_trip', 'covers'], ['d_ticket', 'e_trip', 'ticket for'],
    ['e_claim', 'd_travel_ins', 'claim under'], ['e_claim', 'e_trip', 'arose from'], ['d_travel_ins', 'c_securelife', 'issued by'], ['c_priya', 'e_trip', 'travelled with'],
    // health
    ['d_health', 'me', 'insures'], ['d_health', 'dl_health', 'renews on'], ['d_health', 'c_securelife', 'issued by'], ['d_health', 'c_meera', 'nominee'],
    ['d_lab', 'c_doc', 'ordered by'], ['d_lab', 'me', 'report of'], ['d_vacc', 'd_travel_ins', 'supports'],
    // car
    ['d_car_ins', 'a_car', 'covers'], ['d_car_rc', 'a_car', 'registers'], ['d_car_ins', 'dl_car', 'renews on'], ['d_car_ins', 'c_securelife', 'issued by'],
    ['d_dl', 'a_car', 'needed to drive'], ['d_dl', 'dl_dl', 'renews on'],
    // flat
    ['d_rent', 'a_flat', 'governs'], ['d_rent', 'dl_rent', 'renews on'], ['e_rent_sign', 'd_rent', 'signed'], ['c_lawyer', 'd_rent', 'drafted'], ['ac_bank', 'a_flat', 'pays rent for'],
    // finance
    ['d_bank_stmt', 'ac_bank', 'statement of'], ['d_itr', 'd_pan', 'filed with'], ['d_itr', 'ac_bank', 'refund to'], ['ac_card', 'ac_bank', 'paid from'],
    ['d_pan', 'ac_bank', 'KYC for'], ['d_aadhaar', 'ac_bank', 'KYC for'], ['ac_upi', 'ac_bank', 'linked to'],
    // support & recovery
    ['c_bank', 'ac_bank', 'helpline for'], ['c_bank', 'ac_card', 'helpline for'], ['ac_email', 'ac_cloud', 'recovers'], ['ac_email', 'ac_bank', 'recovers'],
    ['c_karthik', 'ac_cloud', 'backup holder'],
    // the rest of the vault
    ['d_fd', 'ac_bank', 'deposit with'], ['me', 'ac_epf', 'holds'], ['d_epf', 'ac_epf', 'passbook of'],
    ['d_rx', 'c_doc', 'prescribed by'],
    ['d_term', 'c_securelife', 'issued by'], ['d_term', 'c_karthik', 'nominee'], ['d_home_ins', 'a_flat', 'covers'], ['d_home_ins', 'c_securelife', 'issued by'], ['d_travel_ins', 'c_karthik', 'nominee'],
    ['ac_bank', 'c_meera', 'nominee'],
    ['d_will', 'c_lawyer', 'drafted by'], ['d_will', 'c_karthik', 'executor'], ['d_deed', 'c_lawyer', 'held by'],
    ['d_visa', 'd_passport', 'stamped in'], ['d_visa', 'e_trip', 'needed for']
  ];

  /* ================= helpers ================= */
  var DAY = 86400000, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function T(x) { return x == null || x === '' ? null : (x instanceof Date ? x.getTime() : typeof x === 'number' ? x : Date.parse(x)); }
  function sod(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function iso(now, days) { var d = new Date(now); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + days, 12)).toISOString(); } // noon UTC keeps the calendar day stable in every time zone
  E.T = T;
  function sinceAbs(ymd, now) { var p = ymd.split('-'), d = new Date(now); return Math.round((Date.UTC(+p[0], +p[1] - 1, +p[2]) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / DAY); }
  E.daysUntil = function (x, now) { return Math.round((sod(T(x)) - sod(now || Date.now())) / DAY); };
  E.fmtDate = function (x) { var d = new Date(T(x)); return d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear(); };
  E.catLabel = function (c) { return (E.CATS[c] || E.CATS.other).label; };

  /* ================= sample workspace (the demo account and the "add sample records" option) ================= */
  var PEOPLE = { c_meera: 1, c_karthik: 1, c_doc: 1, c_lawyer: 1, c_priya: 1 };
  E.SAMPLE_CONTACTS = [
    { id: 'c_karthik', name: 'Karthik Rao', relation: 'Family', role: 'family', status: 'active', email: 'karthik@nexus.demo', phone: '+91 98•• ••4210' },
    { id: 'c_meera', name: 'Meera Rao', relation: 'Family', role: 'family', status: 'active', email: 'meera@nexus.demo', phone: '+91 99•• ••1187' },
    { id: 'c_doc', name: 'Dr. Sunita Iyer', relation: 'Doctor', role: 'doctor', status: 'active', email: 'dr.iyer@nexus.demo', phone: '+91 90•• ••7782' },
    { id: 'c_lawyer', name: 'Adv. Ramesh Nair', relation: 'Lawyer', role: 'representative', status: 'invited', email: 'r.nair@example.com', phone: '+91 97•• ••5503' },
    { id: 'c_priya', name: 'Priya', relation: 'Friend', role: 'emergency', status: 'active', email: 'priya@example.com', phone: '+91 88•• ••3069' }
  ];
  E.sample = function (name, now) {
    now = now || Date.now();
    var nodes = [], di = 0;
    N.forEach(function (n) {
      if (PEOPLE[n[0]]) return;
      var o = { id: n[0], type: n[1], label: n[2], sub: n[3] };
      if (n[0] === 'me') { o.label = name || n[2]; o.sub = 'Owner'; }
      else o.sample = true;
      if (n[1] === 'document') {
        var m = DM[n[0]];
        var io = typeof m[1] === 'string' ? sinceAbs(m[1], now) : m[1]; /* a date written out (2026-11-09) stays that date; a number counts days from today */
        o.cat = m[0]; o.issued = iso(now, io); o.expires = m[2] == null ? null : iso(now, m[2]);
        o.number = m[3]; o.pages = m[4]; o.kb = m[5]; o.source = m[6];
        o.added = iso(now, Math.max(io, -640 + (di++ % 9) * 11));
        if (FILLS[n[0]]) o.fills = FILLS[n[0]];
        if (NO_NOMINEE[n[0]]) o.nomineeOk = false;
      }
      if (DATES[n[0]] != null) o.date = iso(now, DATES[n[0]]);
      nodes.push(o);
    });
    return { nodes: nodes, edges: EDG.map(function (e) { return { a: e[0], b: e[1], rel: e[2] }; }), have: [] };
  };
  /* A record the person adds by hand ("HDFC Savings") may be the very thing a document already implied (a derived "Savings account"). Then the implied record is
     taken over (named by the person, no longer "derived") instead of a second one being made, so the documents already linked to it stay linked. Returns that node or null. */
  E.adoptDerived = function (ws, type, label, sub) {
    if (type !== 'account' && type !== 'asset') return null;
    var hit = null, keys = Object.keys(CONCEPT).filter(function (k) { return CONCEPT[k].test(label + ' ' + (sub || '')); });
    ws.nodes.some(function (n) { if (n.derived && n.type === type && keys.indexOf(n.id) > -1) { hit = n; return true; } return false; });
    if (!hit) return null;
    hit.label = label; if (sub) hit.sub = sub; delete hit.derived; hit.manual = true;
    return hit;
  };
  E.emptyWorkspace = function (name) { return { nodes: [{ id: 'me', type: 'person', label: name, sub: 'Owner' }], edges: [], have: [] }; };

  /* graph = stored workspace + trusted contacts as nodes. Edges that point at missing nodes are dropped. */
  var RELS = { family: 'emergency contact', doctor: 'treated by', representative: 'represented by', emergency: 'friend' };
  E.contactNodeId = function (c) { return c.node_id || (PEOPLE[c.id] ? c.id : 'c_' + c.id); };
  E.graph = function (ws, contacts) {
    var nodes = ws.nodes.slice(), ids = {}, seen = {}, edges = [];
    nodes.forEach(function (n) { ids[n.id] = 1; });
    function add(e) { var k = e.a + '|' + e.b + '|' + e.rel; if (!seen[k] && ids[e.a] && ids[e.b]) { seen[k] = 1; edges.push(e); } }
    (contacts || []).forEach(function (c) {
      if (c.status === 'revoked') return;
      var id = E.contactNodeId(c);
      if (!ids[id]) { nodes.push({ id: id, type: 'contact', label: c.name, sub: c.relation, person: true }); ids[id] = 1; }
    });
    (contacts || []).forEach(function (c) { if (c.status !== 'revoked' && c.status !== 'expired') add({ a: 'me', b: E.contactNodeId(c), rel: RELS[c.role] || 'contact' }); });
    (ws.edges || []).forEach(add);
    return { nodes: nodes, edges: edges };
  };
  E.index = function (g) {
    var by = {}, adj = {};
    g.nodes.forEach(function (n) { by[n.id] = n; adj[n.id] = []; });
    g.edges.forEach(function (e) { if (adj[e.a]) adj[e.a].push({ id: e.b, rel: e.rel, dir: 'out' }); if (adj[e.b]) adj[e.b].push({ id: e.a, rel: e.rel, dir: 'in' }); });
    return { by: by, adj: adj, has: function (id) { return !!by[id]; } };
  };

  /* ================= classification (rules; an LLM can refine the result but never invents slot ids) ================= */
  /* [name pattern, text pattern, category, kind, slot, fills] — order matters, first match wins */
  var RULES = [
    [/laptop.*(warrant|guarantee)|warrant.*laptop/i, null, 'purchases', 'Laptop warranty', 'd_lap_war'],
    [/laptop.*(invoice|bill|receipt)|(invoice|bill|receipt).*laptop/i, null, 'purchases', 'Laptop invoice', 'd_lap_inv'],
    [/(phone|mobile).*(warrant|guarantee)|warrant.*(phone|mobile)/i, null, 'purchases', 'Phone warranty', 'd_phone_war'],
    [/(phone|mobile).*(invoice|bill|receipt)|(invoice|bill|receipt).*(phone|mobile)/i, null, 'purchases', 'Phone invoice', 'd_phone_inv'],
    [/allerg|blood/i, /allerg|blood group/i, 'medical', 'Allergy and blood group card', null, 'm_allergy'],
    [/prescri|(?:^|[^a-z])rx(?:[^a-z]|$)|medicine/i, /prescription|\brx\b|dosage|tablet/i, 'medical', 'Prescription', null, 'm_rx'],
    [/vaccin|immuni[sz]/i, /vaccin|immuni[sz]ation/i, 'medical', 'Vaccination certificate', 'd_vacc'],
    [/(?:^|[^a-z])lab(?:[^a-z]|$)|lab.?report|pathology|blood.?test/i, /pathology|laboratory|haemoglobin|hemoglobin/i, 'medical', 'Lab report', 'd_lab'],
    [/medical|health.?rec|discharge|x-?ray|mri|ultrasound|ct.?scan/i, /discharge summary|diagnosis|patient name/i, 'medical', 'Medical record', null],
    [/travel.*insur/i, /travel insurance/i, 'insurance', 'Travel insurance', 'd_travel_ins'],
    [/(car|motor|vehicle).*insur|insur.*(car|motor|vehicle)/i, /motor insurance|vehicle insurance/i, 'insurance', 'Car insurance policy', 'd_car_ins'],
    [/health.*(insur|policy)|mediclaim|insur.*health/i, /health insurance|mediclaim|cashless/i, 'insurance', 'Health insurance policy', 'd_health'],
    [/insur|policy|premium/i, /insurance|policy number|premium/i, 'insurance', 'Insurance policy', null],
    [/passport/i, /passport|republic of india.*passport/i, 'identity', 'Passport', 'd_passport'],
    [/aadhaar|aadhar|national.?id|(?:^|[^a-z])nid(?:[^a-z]|$)/i, /aadhaar|unique identification|national id/i, 'identity', 'National ID', 'd_aadhaar'],
    [/(?:^|[^a-z])pan(?:[^a-z]|$)/i, /permanent account number|income tax department/i, 'identity', 'PAN card', 'd_pan'],
    [/licen[cs]e|(?:^|[^a-z])dl(?:[^a-z]|$)/i, /driving licen[cs]e|transport department/i, 'identity', 'Driving licence', 'd_dl'],
    [/degree|marksheet|transcript|certificate/i, /degree|university|marksheet/i, 'identity', 'Certificate', 'd_degree'],
    [/credit.?card|card.?statement/i, /credit card statement|card number/i, 'financial', 'Credit card statement', 'd_card_stmt'],
    [/bank|statement|salary|passbook/i, /account statement|ifsc|account number|opening balance/i, 'financial', 'Bank statement', 'd_bank_stmt'],
    [/(?:^|[^a-z])tax(?:[^a-z]|$)|itr|form.?16/i, /income tax return|assessment year|itr/i, 'financial', 'Tax record', 'd_itr'],
    [/nominee|(?:^|[^a-z])will(?:[^a-z]|$)|testament/i, /nominee|last will|testament/i, 'legal', 'Nominee details', null, 'l_will'],
    [/attorney|(?:^|[^a-z])poa(?:[^a-z]|$)/i, /power of attorney/i, 'legal', 'Power of attorney', null, 'l_poa'],
    [/registration|(?:^|[^a-z])rc(?:[^a-z]|$)/i, /registration certificate|chassis/i, 'legal', 'Vehicle registration', 'd_car_rc'],
    [/rent|lease|landlord/i, /rental agreement|lessee|landlord|tenant/i, 'legal', 'Rental agreement', 'd_rent'],
    [/agreement|deed|contract|legal/i, /agreement|hereinafter|witnesseth/i, 'legal', 'Legal agreement', null],
    [/ticket|boarding|itinerary|flight|visa|hotel|trip/i, /boarding pass|pnr|itinerary|e-?ticket/i, 'travel', 'Flight itinerary', 'd_ticket'],
    [/invoice|receipt|bill|warranty|purchase|order/i, /invoice|tax invoice|warranty|receipt/i, 'purchases', 'Purchase record', null]
  ];
  E.KINDS_FOR_AI = RULES.map(function (r) { return r[3]; }).concat(['Unsorted document']);
  E.ruleForKind = function (kind) {
    for (var i = 0; i < RULES.length; i++) if (RULES[i][3] === kind) return rule(RULES[i]);
    return null;
  };
  function rule(r) { return { cat: r[2], kind: r[3], slot: r[4] || null, fills: r[5] || null }; }
  E.classify = function (name, text) {
    var base = String(name || '').replace(/\.[a-z0-9]+$/i, ''), hit = null, via = 'name', i;
    for (i = 0; i < RULES.length && !hit; i++) if (RULES[i][0].test(base)) hit = RULES[i];
    if (!hit && text) { via = 'text'; var head = String(text).slice(0, 4000); for (i = 0; i < RULES.length && !hit; i++) if (RULES[i][1] && RULES[i][1].test(head)) hit = RULES[i]; }
    var r = hit ? rule(hit) : { cat: 'other', kind: 'Unsorted document', slot: null, fills: null };
    r.via = hit ? via : 'none'; /* what the built-in rules matched on: the file name, the text inside, or nothing. There is no percentage: it would be invented. */
    r.how = r.via;
    r.label = base.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim(); r.label = r.label ? r.label.charAt(0).toUpperCase() + r.label.slice(1) : 'Untitled';
    return r;
  };
  /* how a document came to be filed where it is, in words (there is no percentage: a score made from a file name would be invented) */
  E.howText = function (n) {
    if (!n) return '';
    if (n.sample) return 'Sample';
    var h = n.via === 'you' ? 'you' : n.how || (n.via === 'AI' ? 'ai' : 'rules');
    return { you: 'Filed by you', ai: 'AI suggestion', 'ai-agrees': 'AI suggestion, matches the rules', 'ai-differs': 'AI suggestion, differs from the rules', name: 'Matched by file name', text: 'Matched from document text', none: 'Not recognised', rules: 'Matched by built-in rules' }[h] || 'Filed';
  };
  E.mask = function (s) {
    s = String(s || '').replace(/\s+/g, ''); if (s.length < 5) return '';
    return s.slice(0, s.length > 8 ? 3 : 1) + '••••' + s.slice(-2);
  };
  /* raw = true returns the number as printed on the page (the server uses it only to find where it sits; what is stored is always masked) */
  E.extractNumber = function (text, slot, raw) {
    if (!text) return '';
    var m, mk = raw ? function (v) { return v; } : E.mask;
    if (slot === 'd_pan' && (m = text.match(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/))) return mk(m[0]);
    if (slot === 'd_passport' && (m = text.match(/\b[A-Z][0-9]{7}\b/))) return mk(m[0]);
    if (slot === 'd_aadhaar' && (m = text.match(/\b\d{4}\s?\d{4}\s?\d{4}\b/))) return raw ? m[0] : '•••• •••• ' + m[0].replace(/\s/g, '').slice(-4);
    if ((m = text.match(/(?:policy|licen[cs]e|account|a\/c|reference|ref|invoice|certificate|card|pnr)\s*(?:no\.?|number|#|:)?\s*[:#-]?\s*((?=[A-Z0-9\/-]*\d)[A-Z0-9][A-Z0-9\/-]{5,})/i))) return mk(m[1]);
    return '';
  };
  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  function parseDate(s, now, pastYears) {
    var m, y, mo, d;
    if ((m = s.match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) { y = +m[1]; mo = +m[2] - 1; d = +m[3]; }
    else if ((m = s.match(/(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/))) { d = +m[1]; mo = +m[2] - 1; y = +m[3]; }
    else if ((m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/))) { d = +m[1]; mo = MONTHS[m[2].slice(0, 3).toLowerCase()]; y = +m[3]; }
    else if ((m = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) { mo = MONTHS[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = +m[3]; }
    else return null;
    if (mo == null || mo < 0 || mo > 11 || d < 1 || d > 31) return null;
    var t = Date.UTC(y, mo, d, 12), n = now || Date.now();
    if (new Date(t).getUTCDate() !== d) return null; /* 31/02 is not a date: it would otherwise roll over into March */
    return t > n - (pastYears == null ? 3 : pastYears) * 365 * DAY && t < n + 40 * 365 * DAY ? new Date(t).toISOString() : null;
  }
  /* finds the most likely expiry date in free text */
  E.extractExpiry = function (text, now) {
    if (!text) return null;
    var re = /(?:expir(?:y|es|ation)|valid\s*(?:until|upto|up to|till|thru|through)|date of expiry|renewal date|due date|warranty\s*(?:until|ends?|valid till)|end date|valid to|(?:period|term|cover(?:age)?)\s+ends?(?:\s+on)?)[^0-9A-Za-z]{0,6}([^\n]{0,28})/gi, m, best = null;
    while ((m = re.exec(text))) { var d = parseDate(m[1], now); if (d && (!best || d > best)) best = d; }
    return best;
  };
  /* every date written on the page, in the order it appears, each with the words as printed ("12 Jan 2027"), so a person can be asked which one is the expiry */
  E.findDates = function (text, now) {
    if (!text) return [];
    var res = [/\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}/g, /\b\d{1,2}[-\/.]\d{1,2}[-\/.]\d{4}\b/g, /\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?,?\s+\d{4}\b/g, /\b[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/g], hits = [];
    res.forEach(function (re) { var m; while ((m = re.exec(text)) && hits.length < 60) { var iso = parseDate(m[0], now, 30); if (iso) hits.push({ at: m.index, iso: iso, raw: m[0].replace(/\s+/g, ' ').trim() }); } });
    hits.sort(function (a, b) { return a.at - b.at; });
    var seen = {}, out = [];
    hits.forEach(function (h) { var k = h.iso.slice(0, 10); if (!seen[k]) { seen[k] = 1; out.push({ iso: h.iso, raw: h.raw }); } });
    return out.slice(0, 8);
  };
  E.extractIssued = function (text, now) {
    if (!text) return null;
    var m = /(?:date of issue|issued on|issue date|invoice date|purchase date|date)[^0-9A-Za-z]{0,6}([^\n]{0,28})/i.exec(text);
    var d = m ? parseDate(m[1], now, 60) : null;
    return d && new Date(d).getTime() < (now || Date.now()) + 30 * DAY ? d : null; // an issue date is never far in the future
  };

  /* what a classified upload implies about the rest of the graph */
  var DLMAP = {
    d_passport: ['dl_passport', 'Passport expires', 'Renew 3 months ahead'], d_health: ['dl_health', 'Health insurance renewal', 'Annual premium'],
    d_car_ins: ['dl_car', 'Car insurance renewal', 'Annual premium'], d_rent: ['dl_rent', 'Lease renewal', '11-month agreement'],
    d_lap_war: ['dl_lapwar', 'Laptop warranty ends', '2-year cover'], d_phone_war: ['dl_phonewar', 'Phone warranty ends', '2-year cover'], d_dl: ['dl_dl', 'Licence renewal', '20-year licence']
  };
  var IMPLIES = {
    d_bank_stmt: [['ac_bank', 'account', 'Savings account', 'Primary bank']], d_card_stmt: [['ac_card', 'account', 'Credit card', 'Rewards card']],
    d_lap_inv: [['a_laptop', 'asset', 'Laptop', 'Purchased laptop']], d_lap_war: [['a_laptop', 'asset', 'Laptop', 'Purchased laptop']],
    d_phone_inv: [['a_phone', 'asset', 'Smartphone', 'Purchased phone']], d_phone_war: [['a_phone', 'asset', 'Smartphone', 'Purchased phone']],
    d_car_ins: [['a_car', 'asset', 'Car', 'Insured vehicle']], d_car_rc: [['a_car', 'asset', 'Car', 'Registered vehicle']], d_rent: [['a_flat', 'asset', 'Rented home', 'Under a rental agreement']]
  };
  var LINKS = { identity: ['me'], financial: ['ac_bank'], insurance: [], medical: ['me'], legal: ['me'], purchases: [], travel: [], other: ['me'] };
  function addEdge(ws, a, b, rel) {
    for (var i = 0; i < ws.edges.length; i++) { var e = ws.edges[i]; if (e.a === a && e.b === b && e.rel === rel) return false; }
    ws.edges.push({ a: a, b: b, rel: rel }); return true;
  }
  E.linkTemplate = function (ws, id) {
    var n = 0; EDG.forEach(function (e) { if ((e[0] === id || e[1] === id) && addEdge(ws, e[0], e[1], e[2])) n++; }); return n;
  };
  /* ================= whose document it is, what it would duplicate, and where it links =================
     Everything here is plain rules run on this computer: the name is read from the document's own text and never sent to the AI. A guess is only a
     suggestion; the person picks who it belongs to. Ownership says nothing about who may open a document (that stays with the access settings). */
  /* one current document per person for these kinds; statements, invoices and the rest can repeat */
  var ONE_PER_PERSON = { d_pan: 1, d_aadhaar: 1, d_passport: 1, d_dl: 1 };
  E.isSingle = function (slot) { return !!ONE_PER_PERSON[slot]; };
  var SLOT_IDS = {};
  RULES.forEach(function (r) { if (r[4]) SLOT_IDS[r[4]] = 1; });
  N.forEach(function (n) { if (n[1] === 'document') SLOT_IDS[n[0]] = 1; });
  /* what kind of record a document is (d_pan, d_bank_stmt ...), whatever its own id is: a second PAN is d_pan_2 but still a PAN */
  E.slotOf = function (n) {
    if (!n || n.type !== 'document') return null;
    if (n.kind) { var r = E.ruleForKind(n.kind); if (r && r.slot) return r.slot; }
    var id = String(n.id).replace(/_\d+$/, '');
    return SLOT_IDS[id] ? id : null;
  };
  var CONF = { 0: 'o', 1: 'l' };
  function nameTokens(s) {
    return String(s || '').toLowerCase().replace(/[01]/g, function (c) { return CONF[c]; }).replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(function (t) { return t.length > 1; });
  }
  function lev(a, b) {
    var prev = [], i, j; for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) { var cur = [i]; for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)); prev = cur; }
    return prev[b.length];
  }
  function tokMatch(a, b) { return a === b || (a.length >= 4 && b.length >= 4 && lev(a, b) <= 1); } /* one wrong letter from the scan still counts */
  E.nameMatch = function (a, b) {
    var ta = nameTokens(a), tb = nameTokens(b), n = 0, used = {};
    ta.forEach(function (x) { for (var i = 0; i < tb.length; i++) if (!used[i] && tokMatch(x, tb[i])) { used[i] = 1; n++; return; } });
    return n;
  };
  function sameName(a, b) { var ta = nameTokens(a).length, tb = nameTokens(b).length; return !!(ta && tb) && E.nameMatch(a, b) >= Math.min(2, ta, tb); }
  E.sameName = sameName;
  function titleCase(s) { return String(s || '').toLowerCase().replace(/(^|[\s.'’-])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); }); }
  E.titleCase = titleCase;
  /* who a document belongs to: me (nothing stored), one of the trusted contacts (their node id), or a named person who is not in My Circle ("x:" + name) */
  E.holderKey = function (h) {
    if (!h || !h.type || h.type === 'me') return 'me';
    if (h.type === 'contact') return String(h.id);
    return 'x:' + nameTokens(h.name).sort().join('-');
  };
  E.holderOf = function (n) { return n && n.holder ? String(n.holder) : 'me'; };
  E.holderObj = function (n) {
    if (!n || !n.holder) return null;
    return /^x:/.test(n.holder) ? { type: 'other', name: n.holderName || '' } : { type: 'contact', id: n.holder, name: n.holderName || '' };
  };
  var LABEL_WORD = /^(?:father|mother|husband|wife|spouse|guardian|date|birth|dob|signature|sign|address|account|number|permanent|income|tax|govt|government|india|indian|republic|department|card|unique|identification|authority|aadhaar|aadhar|uidai|male|female|gender|sex|issue|issued|valid|validity|licen[cs]e|passport|nationality|place|holder|surname|given|name|names|type|code|of|the|transport|driving|vehicle|class|blood|group|resident|enrolment|enrollment|year|photo|and|for|no)$/i;
  function cleanName(s) {
    s = String(s || '').replace(/[|_~=<>*#^]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[:\-–—.,\s]+|[:\-–—.,\s]+$/g, '');
    if (s.length < 3 || s.length > 60 || !/^[A-Za-z][A-Za-z.'’ -]*$/.test(s)) return ''; /* a digit or odd mark in the line means the scan is not clean: no guess */
    var words = s.split(' ').filter(Boolean); if (words.length > 5) return '';
    if (!words.some(function (w) { return w.replace(/[^A-Za-z]/g, '').length >= 2; })) return '';
    if (words.some(function (w) { return LABEL_WORD.test(w.replace(/[^A-Za-z]/g, '')); })) return '';
    return s;
  }
  /* the name printed on an identity document, or '' when the text does not show one clearly */
  E.extractHolder = function (text, slot) {
    if (!text || !ONE_PER_PERSON[slot]) return '';
    var lines = String(text).split(/\r?\n|\f/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 120), i, v;
    function next(at, n) { for (var k = at + 1; k <= at + n && k < lines.length; k++) { var c = cleanName(lines[k]); if (c) return c; } return ''; }
    if (slot === 'd_passport') {
      var sur = '', giv = '';
      for (i = 0; i < lines.length; i++) {
        if (!sur && /^surname\b/i.test(lines[i])) sur = cleanName(lines[i].replace(/^surname\b[^A-Za-z]*/i, '')) || next(i, 2);
        if (!giv && /^given\s*names?\b/i.test(lines[i])) giv = cleanName(lines[i].replace(/^given\s*names?\s*(?:\(s\))?[^A-Za-z]*/i, '')) || next(i, 2);
      }
      if (sur && giv) return giv + ' ' + sur;
      if (sur || giv) return sur || giv; /* only one half of the name could be read: a partial name, which the review shows as "not a full match" */
    }
    var re = /^(?:[^A-Za-z]*)(?:full\s+)?name(?:\s+of\s+(?:the\s+)?(?:holder|cardholder|person))?\s*[:\-–]?\s*(.*)$/i;
    var labelled = false;
    for (i = 0; i < lines.length; i++) {
      var m = re.exec(lines[i]); if (!m) continue;
      labelled = true; v = cleanName(m[1]) || (m[1].trim() === '' ? next(i, 2) : '');
      if (v) return v;
    }
    if (labelled || slot === 'd_pan') return ''; /* a "Name" label was there but unreadable: no guess (the line above the birth date on a PAN is the father's name) */
    for (i = 1; i < lines.length; i++) { /* National IDs print the name just above the date of birth */
      if (!/(?:\bdob\b|date\s*of\s*birth|year\s*of\s*birth)/i.test(lines[i])) continue;
      for (var k = i - 1; k >= Math.max(0, i - 3); k--) { v = cleanName(lines[k]); if (v && v.split(' ').length >= 2) return v; }
      break;
    }
    return '';
  };
  /* Every person's name that a document's own text shows next to a label ("Name", "Father's Name", "Husband's Name", "S/O", "Account holder", "Nominee",
     "Dear Mr. ..."). Read locally, by rules, so the privacy filter can hide a name NEXUS has never been told about before any text goes to a cloud AI.
     Returns [{ name, role }], role: holder | father | mother | spouse | guardian | other. A best-effort reading: a name in free sentences with no label can be missed. */
  var PEOPLE_LABEL = /^[^A-Za-z]*(?:surname|given\s*names?(?:\s*\(s\))?|(?:name\s+of\s+(?:the\s+)?)?(?:card\s*holder|account\s*holder|policy\s*holder|insured(?:\s+person)?|applicant|patient|student|employee|customer|member|nominee|beneficiary|holder|proposer|assured|candidate|passenger|traveller)(?:\s+name)?|(?:name\s+of\s+)?f[a-z]ther(?:['’]?s)?(?:\s*\/\s*(?:legal\s+)?guardian)?(?:\s+name)?|(?:name\s+of\s+)?m[a-z]ther(?:['’]?s)?(?:\s+name)?|(?:name\s+of\s+)?(?:husband|wife|spouse)(?:['’]?s)?(?:\s+name)?|guardian(?:['’]?s)?(?:\s+name)?|s\s*\/\s*o|d\s*\/\s*o|w\s*\/\s*o|c\s*\/\s*o|h\s*\/\s*o|son\s+of|daughter\s+of|wife\s+of|husband\s+of|care\s+of|(?:full\s+)?name(?:\s+of\s+(?:the\s+)?(?:holder|cardholder|person|applicant|insured|patient))?)(?![A-Za-z])\s*[:\-–.]?\s*(.*)$/i;
  function peopleRole(label) {
    if (/f[a-z]ther/i.test(label)) return 'father';
    if (/m[a-z]ther/i.test(label)) return 'mother';
    if (/husband|wife|spouse|^[^a-z]*[hw]\s*\/\s*o|wife of|husband of/i.test(label)) return 'spouse';
    if (/guardian|^[^a-z]*c\s*\/\s*o|care of|^[^a-z]*[sd]\s*\/\s*o|son of|daughter of/i.test(label)) return 'guardian';
    if (/nominee|beneficiary/i.test(label)) return 'other';
    return 'holder';
  }
  E.peopleIn = function (text) {
    var out = [], seen = {};
    if (!text) return out;
    var lines = String(text).split(/\r?\n|\f/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 400), i;
    function add(name, role) { name = name.replace(/^(?:mr|mrs|ms|miss|smt|shri|sri|dr|prof|kumari)\.?\s+/i, ''); var k = name.toLowerCase().replace(/[^a-z]/g, ''); if (!k || seen[k]) return; seen[k] = 1; out.push({ name: name, role: role }); }
    function next(at, n) { for (var k = at + 1; k <= at + n && k < lines.length; k++) { var c = cleanName(lines[k]); if (c) return c; if (PEOPLE_LABEL.test(lines[k])) return ''; } return ''; }
    for (i = 0; i < lines.length; i++) {
      var m = PEOPLE_LABEL.exec(lines[i]); if (!m) continue;
      var label = lines[i].slice(0, lines[i].length - m[1].length), v = cleanName(m[1]);
      if (!v && m[1].trim() === '') v = next(i, 2);
      if (v) add(v, peopleRole(label));
    }
    /* "Dear Mr. Arun Bargesh," and "Mrs. Meera Rao": a title, then a name */
    var tre = /\b(?:Mr|Mrs|Ms|Miss|Smt|Shri|Sri|Dr|Prof|Kumari)\.?\s+([A-Za-z][A-Za-z.'’]*(?:\s+[A-Za-z][A-Za-z.'’]*){0,3})/g, tm, joined = lines.join('\n');
    while ((tm = tre.exec(joined))) { var words = tm[1].split(/\s+/), keep = []; for (var w = 0; w < words.length; w++) { if (/^[A-Z][A-Za-z.'’]*$/.test(words[w]) || /^[A-Z.'’]+$/.test(words[w])) keep.push(words[w]); else break; } var c2 = cleanName(keep.join(' ')); if (c2 && c2.length >= 3) add(c2, 'other'); }
    return out;
  };
  /* suggest who the name belongs to: you, one of your trusted contacts, or someone else (a named person). A suggestion only. */
  /* "sure": every word of the shorter name (at least two) is spelled the same in the other. A single word, or a spelling that only nearly matches, is a match to check, never to trust. */
  function exactSame(a, b) {
    var ta = nameTokens(a), tb = nameTokens(b); if (ta.length < 2 || tb.length < 2) return false;
    var sh = ta.length <= tb.length ? ta : tb, lo = ta.length <= tb.length ? tb : ta;
    return sh.every(function (x) { return lo.indexOf(x) > -1; });
  }
  E.guessHolder = function (docName, ownerName, contacts) {
    if (!docName) return { type: 'me', docName: '' };
    if (sameName(docName, ownerName)) return { type: 'me', docName: docName, matched: true, sure: exactSame(docName, ownerName) };
    var best = null, bestN = 0;
    (contacts || []).forEach(function (c) {
      if (!c || c.status === 'revoked' || c.status === 'expired' || !sameName(docName, c.name)) return;
      var n = E.nameMatch(docName, c.name); if (n > bestN) { best = c; bestN = n; }
    });
    if (best) return { type: 'contact', id: E.contactNodeId(best), name: best.name, docName: docName, sure: exactSame(docName, best.name) };
    return { type: 'other', name: titleCase(docName), docName: docName, sure: nameTokens(docName).length >= 2 };
  };
  /* Whose document is it? A suggestion for the review screen, never a decision.
     - An identity card (PAN, National ID, Passport, Driving licence) prints the holder's name: it is read, and compared with you and your trusted contacts.
       When no name can be read, the answer is "unknown" and the person must choose: it is not assumed to be theirs.
     - Other papers are matched only when a labelled holder name is a trusted contact's or the owner's own; a name nobody knows is not suggested from them,
       and with no name at all they are filed under the owner (an unconfirmed default, flagged as such). */
  E.suggestHolder = function (text, slot, ownerName, contacts) {
    var idKind = !!ONE_PER_PERSON[slot], name = '';
    if (idKind) name = E.extractHolder(text, slot);
    else { var ppl = E.peopleIn(text).filter(function (p) { return p.role === 'holder'; }); for (var i = 0; i < ppl.length; i++) { var g0 = E.guessHolder(ppl[i].name, ownerName, contacts); if (g0.type !== 'other') { name = ppl[i].name; break; } } }
    if (!name) return idKind ? { type: 'unknown', docName: '' } : { type: 'me', docName: '', assumed: true };
    var g = E.guessHolder(name, ownerName, contacts);
    /* one word of a name (a surname alone) that matches nobody is not enough to call it someone else's: the person is asked */
    if (idKind && g.type === 'other' && nameTokens(name).length < 2) return { type: 'unknown', docName: '', partial: name };
    return g;
  };
  /* is there already a current document of this kind for this person? Only for the single-document kinds. spec: { slot, holder, number } */
  E.findSame = function (nodes, spec) {
    var slot = spec && spec.slot; if (!slot || !ONE_PER_PERSON[slot]) return null;
    var hk = E.holderKey(spec.holder), num = String(spec.number || ''), best = null, rank = -1, count = 0;
    nodes.forEach(function (n) {
      if (n.type !== 'document' || E.slotOf(n) !== slot || E.holderOf(n) !== hk) return;
      count++;
      var same = !!num && !!n.number && String(n.number) === num, r = (same ? 4 : 0) + (n.sample ? 0 : 2) + (n.id === slot ? 1 : 0);
      if (r > rank) { rank = r; best = { node: n, sample: !!n.sample, same: same }; }
    });
    if (best) best.count = count;
    return best;
  };
  /* ---- where a new document links: by what it is, whose it is and what that person already has (never by a fixed id alone) ---- */
  var CONCEPT = { ac_bank: /bank|saving|current account/i, ac_card: /credit card/i, ac_epf: /provident|epf/i, a_laptop: /laptop/i, a_phone: /phone/i, a_car: /\bcar\b|vehicle/i, a_flat: /apartment|flat|home|house/i };
  function findRecord(nodes, id, hk, skip) {
    var i, n;
    for (i = 0; i < nodes.length; i++) { n = nodes[i]; if (n.id === id && n.id !== skip && (n.type !== 'document' || E.holderOf(n) === hk)) return n; }
    if (id.slice(0, 2) === 'd_') { for (i = 0; i < nodes.length; i++) { n = nodes[i]; if (n.type === 'document' && n.id !== skip && E.holderOf(n) === hk && E.slotOf(n) === id) return n; } return null; }
    if (hk === 'me' && CONCEPT[id]) { var ty = id.slice(0, 3) === 'ac_' ? 'account' : 'asset'; for (i = 0; i < nodes.length; i++) { n = nodes[i]; if (n.type === ty && !n.holder && CONCEPT[id].test((n.label || '') + ' ' + (n.sub || ''))) return n; } }
    return null;
  }
  /* spec: { slot, cat, holder, expires }. Returns { edges, derived, targets, preview } where preview is what the review shows ("You", "Savings account" ...). */
  E.planLinks = function (nodes, spec, newId) {
    newId = newId || '_new';
    var h = spec.holder && spec.holder.type && spec.holder.type !== 'me' ? spec.holder : null, hk = E.holderKey(h), mine = !h, slot = spec.slot || null;
    var out = { edges: [], derived: [], targets: [], preview: [] }, byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    function edge(a, b, rel) { for (var i = 0; i < out.edges.length; i++) if (out.edges[i].a === a && out.edges[i].b === b && out.edges[i].rel === rel) return; out.edges.push({ a: a, b: b, rel: rel }); }
    function target(n, role) { if (n && n.type !== 'deadline' && n.type !== 'event' && !out.targets.some(function (t) { return t.id === n.id; })) out.targets.push({ id: n.id, label: n.label, type: n.type, role: role }); }
    if (byId.me) {
      if (mine) { edge('me', newId, 'holds'); target(byId.me, 'you'); }
      else { edge('me', newId, 'keeps'); target(byId.me, 'keeper'); }
    }
    if (h && h.type === 'contact' && byId[h.id]) { edge(newId, h.id, 'belongs to'); target(byId[h.id], 'owner'); }
    if (mine && slot) (IMPLIES[slot] || []).forEach(function (im) {
      if (findRecord(nodes, im[0], 'me', newId)) return;
      out.derived.push({ id: im[0], type: im[1], label: im[2], sub: im[3], derived: true });
      EDG.forEach(function (e) { if (e[0] === im[0] || e[1] === im[0]) edge(e[0], e[1], e[2]); });
    });
    var pool = nodes.concat(out.derived), recs = 0;
    if (slot) EDG.forEach(function (e) {
      var isA = e[0] === slot, isB = e[1] === slot; if (!isA && !isB) return;
      var other = isA ? e[1] : e[0], rel = e[2], t = null; if (other === slot || other === 'me') return;
      if (mine && other.slice(0, 2) === 'c_') { edge(isA ? newId : other, isA ? other : newId, rel); recs++; target(byId[other], 'record'); return; } /* a trusted contact (kept as before, shown once they exist) */
      if (mine) t = findRecord(pool, other, 'me', newId); else if (other.slice(0, 2) === 'd_') t = findRecord(pool, other, hk, newId); /* another person's papers only join that same person's papers */
      if (!t) return;
      if (isA) edge(newId, t.id, rel); else edge(t.id, newId, rel);
      recs++; target(t, 'record');
    });
    if (mine && !recs) (LINKS[spec.cat] || ['me']).forEach(function (t) { var r = t === 'me' ? byId.me : findRecord(pool, t, 'me', newId); if (r) { edge(newId, r.id, 'filed with'); target(r, 'record'); } });
    out.targets.sort(function (a, b) { var o = { you: 0, keeper: 0, owner: 1, record: 2 }; return o[a.role] - o[b.role]; });
    out.preview = out.targets.map(function (t) { return t.role === 'you' ? 'You' : t.role === 'keeper' ? 'You (keeper)' : t.label; });
    if (spec.expires) out.preview.push('Expiry reminder');
    return out;
  };
  /* adds a classified document to the workspace and wires it in. Returns {node, added:[ids], links:n}.
     info.holder: who it belongs to (omit for the account owner). graphNodes: the workspace plus trusted contacts, so a contact can be linked. */
  E.addDocument = function (ws, info, now, graphNodes) {
    now = now || Date.now();
    var ids = {}; ws.nodes.forEach(function (n) { ids[n.id] = 1; });
    var h = info.holder && info.holder.type && info.holder.type !== 'me' ? info.holder : null, slot = info.slot || null;
    var id = info.id && !ids[info.id] ? info.id : !h && slot && !ids[slot] ? slot : null, k = 2; // info.id: keep a document's own id when it is filed again; another person's paper never takes your slot id
    if (!id) { var baseId = (!h && slot) || 'd_u' + now.toString(36); id = baseId; while (ids[id]) id = baseId + '_' + k++; }
    var node = {
      id: id, type: 'document', label: info.label, sub: E.catLabel(info.cat).split(' ')[0], cat: info.cat, kind: info.kind, issued: info.issued || new Date(now).toISOString(), expires: info.expires || null,
      number: info.number || '', pages: info.pages || 1, kb: info.kb || 1, source: 'Uploaded just now', how: info.how || null, added: new Date(now).toISOString(), uploaded: true, fills: h ? null : info.fills || null, via: info.via || 'rules'
    };
    if (h) { node.holder = E.holderKey(h); node.holderName = h.name || ''; }
    var plan = E.planLinks(graphNodes || ws.nodes, { slot: slot, cat: info.cat, holder: h }, id);
    ws.nodes.push(node); ids[id] = 1;
    var added = [id], links = 0;
    plan.derived.forEach(function (d) { if (!ids[d.id]) { ws.nodes.push(d); ids[d.id] = 1; added.push(d.id); } });
    plan.edges.forEach(function (e) { if (addEdge(ws, e.a, e.b, e.rel)) links++; });
    if (node.expires) {
      var dl = (!h && slot && slot === id && DLMAP[slot]) || ['dl_' + id, node.label + ' expires', 'Added from your document'], dlId = dl[0];
      if (!ids[dlId]) { ws.nodes.push({ id: dlId, type: 'deadline', label: dl[1], sub: dl[2], date: node.expires, derived: true, from: id }); ids[dlId] = 1; added.push(dlId); }
      else { var ex = ws.nodes.filter(function (x) { return x.id === dlId; })[0]; if (ex) { ex.date = node.expires; ex.from = id; } }
      addEdge(ws, id, dlId, 'expires'); links++;
    }
    if (info.fills && !h && ws.have.indexOf(info.fills) < 0) ws.have.push(info.fills);
    return { node: node, added: added, links: links };
  };
  /* a new file takes over a record that is already there (a sample record, or the current one when the person chose "Replace existing"): same node,
     same id, same links; the details come from the new file. The expiry date is set by the caller (the server keeps the renewal reminder in step). */
  E.fillDocument = function (ws, id, info, now, graphNodes) {
    var n = ws.nodes.filter(function (x) { return x.id === id && x.type === 'document'; })[0]; if (!n) return null;
    var h = info.holder !== undefined ? info.holder : E.holderObj(n);
    n.label = info.label; n.cat = info.cat; n.sub = E.catLabel(info.cat).split(' ')[0]; n.kind = info.kind || n.kind; n.issued = info.issued || new Date(now).toISOString();
    n.number = info.number || ''; n.pages = info.pages || 1; n.kb = info.kb || 1; n.how = info.how || null; n.via = info.via || 'rules';
    n.source = 'Uploaded just now'; n.added = new Date(now).toISOString(); n.uploaded = true; delete n.sample; delete n.noThumb;
    if (info.fills && !h && !n.fills) n.fills = info.fills;
    if (n.fills && ws.have.indexOf(n.fills) < 0 && !n.holder) ws.have.push(n.fills);
    var plan = E.planLinks(graphNodes || ws.nodes, { slot: E.slotOf(n) || info.slot || null, cat: info.cat, holder: h }, id), added = [], links = 0, ids = {};
    ws.nodes.forEach(function (x) { ids[x.id] = 1; });
    plan.derived.forEach(function (d) { if (!ids[d.id]) { ws.nodes.push(d); ids[d.id] = 1; added.push(d.id); } });
    plan.edges.forEach(function (e) { if (addEdge(ws, e.a, e.b, e.rel)) links++; });
    return { node: n, added: added, links: links };
  };
  /* files a document that is already in the workspace under a different kind: same node, same file, wired in for the new kind.
     Whatever the old kind created only for it (a renewal date, a derived asset) goes; what the new kind implies is added. */
  /* What the graph shows that a list would not: a few plain observations, most useful first.
     nodes/edges as in E.graph (dates may be Date objects or ISO strings); policy as in E.defaultPolicy. Never more than three. */
  E.insights = function (nodes, edges, policy, now) {
    var DAY = 864e5, by = {}, adj = {}, person = null, out = [];
    function ms(v) { return v instanceof Date ? +v : v ? Date.parse(v) : NaN; }
    nodes.forEach(function (n) { by[n.id] = n; adj[n.id] = []; if (n.type === 'person') person = n.id; });
    edges.forEach(function (e) { if (adj[e.a] && adj[e.b]) { adj[e.a].push(e.b); adj[e.b].push(e.a); } });
    /* what is tied to a record within two steps, not counting the person as a stepping stone (everything links to them) */
    function tied(id) {
      var d = {}, q = [id], r1 = [], r2 = []; d[id] = 0;
      while (q.length) { var x = q.shift(); if (d[x] >= 2) continue; adj[x].forEach(function (y) { if (y === person || d[y] !== undefined) return; d[y] = d[x] + 1; (d[y] === 1 ? r1 : r2).push(y); q.push(y); }); }
      return { r1: r1, r2: r2, all: r1.concat(r2) };
    }
    function names(list, n) { return list.slice(0, n).map(function (x) { return by[x].label; }); }
    function say(list) { return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]; }
    var docs = nodes.filter(function (n) { return n.type === 'document'; });
    function dayOf(v) { var d = new Date(v); d.setHours(0, 0, 0, 0); return +d; } /* same whole-day count the rest of the app shows */
    var soon = docs.filter(function (d) { return d.expires; }).map(function (d) { return { d: d, days: Math.round((dayOf(ms(d.expires)) - dayOf(now)) / DAY) }; }).filter(function (x) { return x.days >= 0 && x.days <= 90; }).sort(function (a, b) { return a.days - b.days; });

    /* 1. something runs out soon, and other records lean on it */
    var best = null;
    soon.forEach(function (x) {
      var t = tied(x.d.id), rest = t.all.filter(function (id) { return by[id].type !== 'deadline' && by[id].type !== 'event'; });
      var score = rest.length * 3 - x.days * 0.4; if (rest.length && (!best || score > best.score)) best = { x: x, rest: rest, score: score };
    });
    if (best) out.push({ id: 'expiring', tone: best.x.days <= 45 ? 'warn' : 'info', icon: 'calendar',
      title: best.x.d.label + ' runs out in ' + best.x.days + (best.x.days === 1 ? ' day' : ' days'),
      text: best.rest.length + (best.rest.length === 1 ? ' other record is' : ' other records are') + ' tied to it, including ' + say(names(best.rest, 2)) + '.',
      href: 'graph.html?focus=' + encodeURIComponent(best.x.d.id), cta: 'See what is tied to it' });

    /* 2. one thing that a lot depends on */
    var hub = null;
    nodes.forEach(function (n) {
      if (n.type !== 'asset' && n.type !== 'account') return;
      var t = tied(n.id); if (t.all.length >= 10 && (!hub || t.all.length > hub.t.all.length)) hub = { n: n, t: t };
    });
    if (hub) {
      var cnt = {}; hub.t.all.forEach(function (id) { cnt[by[id].type] = (cnt[by[id].type] || 0) + 1; });
      var parts = []; if (cnt.account) parts.push(cnt.account + (cnt.account === 1 ? ' account' : ' accounts')); if (cnt.document) parts.push(cnt.document + (cnt.document === 1 ? ' document' : ' documents'));
      out.push({ id: 'hub', tone: 'info', icon: 'link', title: hub.n.label + ' is tied to ' + hub.t.all.length + ' records',
        text: 'If it is lost, ' + (parts.length ? say(parts) : 'a lot') + ' are affected at once. Worth rehearsing while nothing is wrong.',
        href: 'graph.html?focus=' + encodeURIComponent(hub.n.id), cta: 'See what depends on it' });
    }

    /* 3. records nobody but you could open when it matters */
    var roles = ['family', 'doctor', 'representative'], hidden = docs.filter(function (d) {
      var key = E.keyOf(d); return roles.every(function (r) { return E.perm(policy, r, key, 'emergency') === 'hidden'; });
    });
    if (hidden.length) out.push({ id: 'hidden', tone: 'info', icon: 'lock',
      title: hidden.length + (hidden.length === 1 ? ' record stays' : ' records stay') + ' hidden from everyone in an emergency',
      text: 'That includes ' + say(names(hidden, 2)) + '. It may be what you want. Check that the right person can open the ones that matter.',
      href: 'policies.html', cta: 'Review sharing rules' });

    /* 4. several renewals close together */
    if (soon.length >= 3 && soon[2].days - soon[0].days <= 45) out.push({ id: 'cluster', tone: 'info', icon: 'refresh',
      title: soon.length + ' renewals land within ' + (soon[soon.length - 1].days) + ' days',
      text: say(soon.slice(0, 3).map(function (x) { return x.d.label; })) + '. Doing them in one sitting saves trips.',
      href: 'calendar.html', cta: 'Open the calendar' });

    if (!out.length && docs.length) out.push({ id: 'calm', tone: 'ok', icon: 'shield-check', title: 'Nothing runs out in the next 90 days',
      text: 'Every dated record has a deadline and a reminder. Your next renewal is not close.', href: 'calendar.html', cta: 'See the calendar' });
    return out.slice(0, 3);
  };

  /* The family handbook: one sheet a person could hand to the people they trust, built from what is already on file.
     It names things and never carries secrets: no passwords, no document numbers, no file contents. */
  E.handbook = function (o) {
    var nodes = o.nodes || [], edges = o.edges || [], now = o.now || Date.now(), DAY = 864e5, by = {}, adj = {}, person = null, u = o.user || {}, p = u.prefs || {};
    function ms(v) { return v instanceof Date ? +v : v ? Date.parse(v) : NaN; }
    function dayOf(v) { var d = new Date(v); d.setHours(0, 0, 0, 0); return +d; }
    nodes.forEach(function (n) { by[n.id] = n; adj[n.id] = []; if (n.type === 'person') person = n.id; });
    edges.forEach(function (e) { if (adj[e.a] && adj[e.b]) { adj[e.a].push(e.b); adj[e.b].push(e.a); } });
    function tiedCount(id) {
      var d = {}, q = [id], c = 0; d[id] = 0;
      while (q.length) { var x = q.shift(); if (d[x] >= 2) continue; adj[x].forEach(function (y) { if (y === person || d[y] !== undefined) return; d[y] = d[x] + 1; c++; q.push(y); }); }
      return c;
    }
    var people = (o.contacts || []).filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; }).sort(function (a, b) {
      return (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || (a.priority || 99) - (b.priority || 99) || a.name.localeCompare(b.name);
    }).slice(0, 8).map(function (c) { return { name: c.name, relation: c.relation || '', role: c.role, status: c.status, phone: c.phone || '', note: c.note || '' }; });
    var docs = nodes.filter(function (n) { return n.type === 'document'; }), cats = Object.keys(E.CATS).map(function (k) {
      var list = docs.filter(function (d) { return (d.cat || 'other') === k; }).sort(function (a, b) { return a.label.localeCompare(b.label); });
      return { id: k, label: E.CATS[k].label, items: list.map(function (d) { return { label: d.label, expires: d.expires ? ms(d.expires) : null }; }) };
    }).filter(function (c) { return c.items.length; });
    var secure = nodes.filter(function (n) { return n.type === 'account' || n.type === 'asset'; }).map(function (n) { return { label: n.label, type: n.type, tied: tiedCount(n.id) }; })
      .sort(function (a, b) { return b.tied - a.tied || a.label.localeCompare(b.label); }).slice(0, 8);
    var soon = nodes.filter(function (n) { return n.type === 'deadline' && n.date; }).map(function (n) { return { label: n.label, date: ms(n.date), days: Math.round((dayOf(ms(n.date)) - dayOf(now)) / DAY) }; })
      .filter(function (x) { return x.days >= 0 && x.days <= 120; }).sort(function (a, b) { return a.days - b.days; }).slice(0, 8);
    var health = docs.filter(function (d) { return d.cat === 'insurance' && /health|medical|mediclaim|medi/i.test(d.label + ' ' + (d.kind || '')); })[0];
    var acc = o.access || {};
    return {
      title: 'If something happens to ' + (u.name || 'me'), name: u.name || '', prepared: now,
      people: people,
      health: { blood: p.ecBlood || '', allergies: p.ecAllergies || '', meds: p.ecMeds || '', note: p.ecNote || '', cover: health ? health.label : '' },
      where: cats, secure: secure, soon: soon,
      access: { approval: acc.approval !== false, hours: acc.hours || 24 },
      counts: { documents: docs.length, contacts: people.length }
    };
  };

  E.refileDocument = function (ws, id, rule, now) {
    var old = ws.nodes.filter(function (n) { return n.id === id && n.type === 'document'; })[0]; if (!old) return null;
    var keep = { holder: E.holderObj(old), label: old.label, issued: old.issued, expires: old.expires, number: old.number, pages: old.pages, kb: old.kb, added: old.added, source: old.source, hasFile: old.hasFile, noThumb: old.noThumb };
    E.removeDocument(ws, id);
    var res = E.addDocument(ws, { id: id, label: keep.label, cat: rule.cat, kind: rule.kind, slot: rule.slot || null, fills: rule.fills || null, holder: keep.holder, issued: keep.issued, expires: keep.expires, number: keep.number, pages: keep.pages, kb: keep.kb, conf: 100, via: 'you' }, now);
    res.node.added = keep.added; res.node.source = keep.source; if (keep.hasFile) res.node.hasFile = true; if (keep.noThumb) res.node.noThumb = true;
    return res;
  };
  /* removes a document and anything that only existed because of it */
  E.removeDocument = function (ws, id) {
    var gone = { }; gone[id] = 1;
    ws.nodes.forEach(function (n) { if (n.derived && n.from === id) gone[n.id] = 1; });
    var doc = ws.nodes.filter(function (n) { return n.id === id; })[0];
    ws.nodes = ws.nodes.filter(function (n) { return !gone[n.id]; });
    ws.edges = ws.edges.filter(function (e) { return !gone[e.a] && !gone[e.b]; });
    /* an account or asset that NEXUS only inferred from a document ("derived") goes when nothing else on file refers to it any more.
       Records the person added themselves, and anything another document or record still points at, stay. */
    var again = true;
    while (again) {
      again = false;
      ws.nodes.slice().forEach(function (n) {
        if (!n.derived || n.manual || (n.type !== 'account' && n.type !== 'asset') || gone[n.id]) return;
        var held = ws.edges.some(function (e) {
          var o = e.a === n.id ? e.b : e.b === n.id ? e.a : null; if (!o || o === 'me') return false;
          return ws.nodes.some(function (x) { return x.id === o && !x.derived; }); /* a document or a record the person added still points at it */
        });
        if (!held) { gone[n.id] = 1; again = true; }
      });
      if (again) { ws.nodes = ws.nodes.filter(function (n) { return !gone[n.id]; }); ws.edges = ws.edges.filter(function (e) { return !gone[e.a] && !gone[e.b]; }); }
    }
    if (doc && doc.fills) {
      var still = ws.nodes.some(function (n) { return n.fills === doc.fills; });
      if (!still) ws.have = ws.have.filter(function (h) { return h !== doc.fills; });
    }
    return Object.keys(gone);
  };

  /* ================= continuity score (the report's formula, computed from what is actually on file) ================= */
  E.SCORE_CATS = [
    { id: 'identity', label: 'Identity', weight: 25, icon: 'id', items: [
      { id: 'i_passport', label: 'Passport', node: 'd_passport', hint: 'passport.pdf' }, { id: 'i_natid', label: 'National ID', node: 'd_aadhaar', hint: 'national-id.pdf' },
      { id: 'i_pan', label: 'Tax ID (PAN)', node: 'd_pan', hint: 'PAN-card.pdf' }, { id: 'i_dl', label: 'Driving licence', node: 'd_dl', hint: 'driving-licence.pdf' }] },
    { id: 'financial', label: 'Financial', weight: 20, icon: 'bank', items: [
      { id: 'f_acct', label: 'Bank account details', node: 'ac_bank', hint: 'bank-statement.pdf' }, { id: 'f_stmt', label: 'Latest statement', node: 'd_bank_stmt', hint: 'bank-statement.pdf' },
      { id: 'f_card', label: 'Credit card', node: 'ac_card', hint: 'credit-card-statement.pdf' }, { id: 'f_itr', label: 'Income tax return', node: 'd_itr', hint: 'income-tax-return.pdf' }] },
    { id: 'medical', label: 'Medical', weight: 20, icon: 'stethoscope', items: [
      { id: 'm_ins', label: 'Health insurance', node: 'd_health', hint: 'health-insurance-policy.pdf' }, { id: 'm_vacc', label: 'Vaccination record', node: 'd_vacc', hint: 'vaccination-certificate.pdf' },
      { id: 'm_allergy', label: 'Blood group and allergies', hint: 'allergy-card.pdf' }, { id: 'm_rx', label: 'Current prescriptions', hint: 'prescription.pdf' }] },
    { id: 'legal', label: 'Legal', weight: 15, icon: 'scale', items: [
      { id: 'l_rent', label: 'Rental agreement', node: 'd_rent', hint: 'rental-agreement.pdf' }, { id: 'l_will', label: 'Nominee or will details', hint: 'nominee-details.pdf' },
      { id: 'l_poa', label: 'Power of attorney', hint: 'power-of-attorney.pdf' }] },
    { id: 'contacts', label: 'Contacts', weight: 20, icon: 'users', items: [
      { id: 'c_two', label: 'Two emergency contacts', contact: 'two', hint: 'Add two family members or friends' }, { id: 'c_doc', label: 'Family doctor', contact: 'doctor', hint: 'Add your doctor' },
      { id: 'c_rep', label: 'Representative or lawyer', contact: 'representative', hint: 'Add a lawyer or representative' }] }
  ];
  E.score = function (g, contacts, have) {
    var ix = E.index(g), present = 0, total = 0, gaps = [];
    var live = (contacts || []).filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; });
    var fills = {}; (have || []).forEach(function (h) { fills[h] = 1; });
    g.nodes.forEach(function (n) { if (n.fills && !n.holder) fills[n.fills] = 1; });
    var cats = E.SCORE_CATS.map(function (c) {
      var items = c.items.map(function (i) {
        var ok = false;
        if (i.node) ok = ix.has(i.node) && !ix.by[i.node].holder; /* a document that belongs to someone else never fills your own list */
        else if (i.contact === 'two') ok = live.filter(function (x) { return x.role === 'family' || x.role === 'emergency'; }).length >= 2;
        else if (i.contact) ok = live.some(function (x) { return x.role === i.contact; });
        else ok = !!fills[i.id];
        return { id: i.id, label: i.label, hint: i.hint, contact: i.contact || null, have: ok };
      });
      var done = items.filter(function (i) { return i.have; }).length, complete = done === items.length;
      var earned = c.weight * done / items.length; /* partial credit: every record you add moves the score */
      total += c.weight; present += earned; if (!complete) gaps.push(c.label);
      return { id: c.id, label: c.label, weight: c.weight, icon: c.icon, items: items, done: done, total: items.length, complete: complete, earned: Math.round(earned * 10) / 10 };
    });
    return { score: Math.round(100 * present / total), cats: cats, gaps: gaps };
  };

  /* ================= nominee coverage =================
     Which records can name a nominee (insurance policies, and accounts that hold money or cover), and who each one names. It is read from the
     graph's "nominee" relation, so it adds nothing to the score and changes nothing in the formula above. */
  E.canHaveNominee = function (n) {
    if (!n || n.id === 'me') return false;
    if (n.type === 'document') return n.cat === 'insurance' && n.nomineeOk !== false;
    if (n.type === 'account') return /bank|saving|deposit|fund|invest|pension|provident|demat|insur|policy/i.test((n.label || '') + ' ' + (n.sub || ''));
    return false;
  };
  E.nominees = function (g) {
    var by = {}; g.nodes.forEach(function (n) { by[n.id] = n; });
    var rows = g.nodes.filter(E.canHaveNominee).map(function (n) {
      var who = null;
      g.edges.forEach(function (e) { if (!who && e.rel === 'nominee' && e.a === n.id && by[e.b] && by[e.b].type === 'contact') who = by[e.b]; });
      return { node: n, nominee: who };
    });
    return { rows: rows, named: rows.filter(function (r) { return r.nominee; }).length, total: rows.length };
  };

  E.ROLES = {
    family:         { label: 'Family',          blurb: 'Day-to-day visibility of most records' },
    doctor:         { label: 'Doctor',          blurb: 'Medical records only' },
    representative: { label: 'Representative',  blurb: 'Legal and financial paperwork' },
    emergency:      { label: 'Emergency only',  blurb: 'Nothing until an emergency is declared' }
  };
  var PKEYS = [
    ['doc:identity', 'Identity documents', 'id'], ['doc:financial', 'Financial documents', 'bank'], ['doc:medical', 'Medical documents', 'stethoscope'],
    ['doc:legal', 'Legal documents', 'scale'], ['doc:insurance', 'Insurance policies', 'shield'], ['doc:purchases', 'Purchases and warranties', 'receipt'],
    ['doc:travel', 'Travel records', 'plane'], ['asset', 'Assets', 'box'], ['account', 'Accounts', 'wallet'],
    ['contact', 'Contacts', 'users'], ['deadline', 'Deadlines', 'calendar'], ['event', 'Events', 'flag']
  ];
  E.POLICY_KEYS = PKEYS.map(function (k) { return { key: k[0], label: k[1], icon: k[2] }; });
  // V = view, S = summary, H = hidden. order follows PKEYS
  var DEF = {
    day: {
      family:         'S H S S V V V V H V V V',
      doctor:         'H H V H S H H H H S H H',
      representative: 'S S H V S S H S H S V H',
      emergency:      'H H H H H H H H H H H H'
    },
    emergency: {
      family:         'V S V V V V V V S V V V',
      doctor:         'S H V H V H H H H V H H',
      representative: 'V V S V V V S V S V V S',
      emergency:      'S H S H S H S S H V S H'
    }
  };
  var PMAP = { V: 'view', S: 'summary', H: 'hidden' };
  E.defaultPolicy = function () {
    var out = {};
    Object.keys(DEF).forEach(function (mode) {
      out[mode] = {};
      Object.keys(DEF[mode]).forEach(function (role) {
        out[mode][role] = {};
        DEF[mode][role].split(' ').forEach(function (c, i) { out[mode][role][PKEYS[i][0]] = PMAP[c]; });
      });
    });
    return out;
  };
  /* ================= scenarios: simulator + emergency checklist ================= */
  var PHASES = [
    { id: 'secure', label: 'Secure accounts', icon: 'lock' },
    { id: 'replace', label: 'Locate replacement documents', icon: 'file-check' },
    { id: 'notify', label: 'Notify contacts', icon: 'send' },
    { id: 'update', label: 'Update emergency records', icon: 'refresh' }
  ];
  E.PHASES = PHASES;
  E.SCENARIOS = {
    'lost-phone': {
      label: 'Lost phone', icon: 'smartphone', blurb: 'Phone misplaced or left in a cab',
      root: 'a_phone',
      affected: ['a_phone', 'ac_email', 'ac_upi', 'ac_cloud', 'ac_bank', 'ac_card', 'd_phone_inv', 'd_phone_war', 'dl_phonewar', 'c_telco', 'c_bank', 'c_techmart'],
      docs: ['d_aadhaar', 'd_pan', 'd_phone_inv', 'd_phone_war', 'd_dl'],
      contacts: ['c_karthik', 'c_meera', 'c_telco', 'c_bank'],
      risks: [{ sev: 'high', 'if': ['ac_email', 'ac_bank'], text: 'Your email account is the recovery address for your bank and cloud backup. One lost phone can unlock all three.' }],
      toggles: [
        { id: 'lock', label: 'Screen lock was on', hint: 'A passcode or fingerprint was needed to open it.', on: true, off: { sev: 'critical', text: 'No screen lock: saved logins and payment apps are exposed until the phone is wiped.' } },
        { id: 'backup', label: 'Cloud backup was on', hint: 'Photos and files were copied off the phone.', on: true, off: { sev: 'medium', text: 'No recent backup: photos and files stored only on the phone may be lost for good.' } }
      ],
      steps: {
        secure: [
          { id: 'lp1', t: 'Mark the phone lost and lock it', why: 'Cloud backup is signed in on this phone, so wiping it stops anyone reading your files.', n: ['ac_cloud', 'a_phone'], crit: true, eta: '2 min' },
          { id: 'lp2', t: 'Pause UPI and card apps', why: 'Both are signed in on the phone and linked to your savings account.', n: ['ac_upi', 'ac_card', 'ac_bank', 'c_bank'], crit: true, eta: '5 min' },
          { id: 'lp3', t: 'Change your email password', why: 'The email account can reset your bank and cloud logins. Sign out other sessions too.', n: ['ac_email'], eta: '10 min' },
          { id: 'lp4', t: 'Ask your carrier to block the SIM', why: 'Bank OTPs go to this number. Blocking it stops anyone intercepting them. Keep your National ID and PAN ready for the duplicate.', n: ['c_telco', 'd_aadhaar', 'd_pan'], crit: true, eta: '5 min' }
        ],
        update: [
          { id: 'lp5', t: 'Move two-step codes to a new device', why: 'Bank and email both send codes to the old device.', n: ['ac_bank', 'ac_email', 'a_phone'], eta: '15 min' }
        ]
      }
    },
    'stolen-laptop': {
      label: 'Stolen laptop', icon: 'laptop', blurb: 'Laptop taken from a bag or desk',
      root: 'a_laptop',
      affected: ['a_laptop', 'ac_email', 'ac_cloud', 'd_lap_inv', 'd_lap_war', 'dl_lapwar', 'c_techmart', 'ac_bank', 'd_itr'],
      docs: ['d_lap_inv', 'd_lap_war', 'd_aadhaar', 'd_pan'],
      contacts: ['c_karthik', 'c_techmart'],
      risks: [
        { sev: 'high', 'if': ['d_itr', 'ac_cloud'], text: 'Your income tax return is synced to this laptop through Cloud backup.' },
        { sev: 'medium', 'if': ['ac_email'], text: 'Email stays signed in on the laptop until you revoke the session.' }
      ],
      toggles: [
        { id: 'enc', label: 'Disk encryption was on', hint: 'Files could not be read without your password.', on: true, off: { sev: 'critical', text: 'Disk not encrypted: anyone can read local files without your password.' } },
        { id: 'backup', label: 'Cloud backup was on', hint: 'Files were copied off the laptop.', on: true, off: { sev: 'medium', text: 'No recent backup: local files may be gone permanently.' } }
      ],
      steps: {
        secure: [
          { id: 'sl1', t: 'Sign out all sessions and change the email password', why: 'Email is signed in on the laptop and recovers other accounts.', n: ['ac_email'], crit: true, eta: '10 min' },
          { id: 'sl2', t: 'Revoke the laptop from Cloud backup and trigger a remote wipe', why: 'Cloud backup syncs files to this device.', n: ['ac_cloud', 'a_laptop'], crit: true, eta: '5 min' },
          { id: 'sl3', t: 'Watch the bank account and card for unusual activity', why: 'Saved sessions may let a thief reach them.', n: ['ac_bank'], crit: true, eta: '5 min' }
        ],
        replace: [
          { id: 'sl4', t: 'Gather the invoice and warranty for the police report and insurance', why: 'The invoice carries the serial number.', n: ['d_lap_inv', 'd_lap_war'], eta: '3 min' },
          { id: 'sl5', t: 'Keep ID proofs ready for the FIR', why: 'Police ask for identity proof.', n: ['d_aadhaar', 'd_pan'], eta: '3 min' }
        ],
        notify: [
          { id: 'sl6', t: 'Report the theft to the store where you bought it, for serial-number tracking', why: 'The store holds the purchase record.', n: ['c_techmart', 'd_lap_inv'], eta: '5 min' },
          { id: 'sl7', t: 'Let your emergency contacts know, since one of them may hold a backup of your cloud account', why: 'They may be asked to help recover shared accounts.', n: ['contacts:emergency'], eta: '2 min' }
        ],
        update: [
          { id: 'sl8', t: 'Mark the laptop as stolen and close the warranty reminder', why: 'Keeps the deadline list accurate.', n: ['a_laptop', 'dl_lapwar'], eta: '2 min' }
        ]
      }
    },
    'missing-documents': {
      label: 'Missing documents', icon: 'file-x', blurb: 'Passport or ID cannot be found',
      root: 'd_passport',
      affected: ['d_passport', 'dl_passport', 'd_travel_ins', 'd_ticket', 'd_aadhaar', 'd_pan', 'd_dl', 'c_lawyer'],
      docs: ['d_aadhaar', 'd_pan', 'd_dl'],
      contacts: ['c_lawyer', 'c_karthik'],
      risks: [{ sev: 'high', 'if': ['d_passport', 'd_ticket'], text: 'Passport details appear in your travel insurance and flight records, so a missing copy can be misused.' }],
      toggles: [
        { id: 'scan', label: 'A scan exists in the Vault', hint: 'A copy of the page with the number on it is saved.', on: true, off: { sev: 'high', text: 'No scan on file: replacement takes longer without the passport number.' } }
      ],
      steps: {
        secure: [
          { id: 'md1', t: 'Report the loss to the police and get a copy of the report', why: 'Replacement and fraud protection both need it.', n: ['d_passport'], crit: true, eta: '1 hour' },
          { id: 'md2', t: 'Lock any pending travel bookings that use the passport number', why: 'The flight itinerary and travel insurance reference it.', n: ['d_ticket', 'd_travel_ins'], crit: true, eta: '15 min' }
        ],
        replace: [
          { id: 'md3', t: 'Prepare identity proofs for a replacement application', why: 'Agencies accept National ID, PAN and licence together.', n: ['d_aadhaar', 'd_pan', 'd_dl'], eta: '10 min' },
          { id: 'md4', t: 'Use the Vault scan to fill in passport number and issue date', why: 'Saves a visit to the office.', n: ['d_passport'], eta: '5 min' }
        ],
        notify: [
          { id: 'md5', t: 'Ask your lawyer about affidavit requirements', why: 'A lawyer is on file as your representative.', n: ['contact:rep'], eta: '10 min' }
        ],
        update: [
          { id: 'md6', t: 'Replace the passport record once the new one arrives', why: 'The expiry reminder depends on it.', n: ['dl_passport'], eta: '5 min' }
        ]
      }
    },
    'travel-emergency': {
      label: 'Travel emergency', icon: 'plane', blurb: 'Trip disrupted, delayed or cancelled',
      root: 'e_trip',
      affected: ['d_passport', 'd_travel_ins', 'd_ticket', 'd_health', 'c_securelife', 'c_meera', 'ac_card', 'ac_bank', 'a_phone', 'ac_cloud'],
      docs: ['d_passport', 'd_travel_ins', 'd_ticket', 'd_health', 'd_vacc'],
      contacts: ['c_securelife', 'c_meera', 'c_karthik'],
      risks: [{ sev: 'medium', soon: ['dl_passport', 183], text: 'Passport expires in less than 6 months, which some countries treat as invalid for entry.' }],
      toggles: [
        { id: 'ins', label: 'Travel insurance was active', hint: 'The trip was covered for illness and cancellation.', on: true, off: { sev: 'high', text: 'No active travel cover: medical and rebooking costs fall on you.' } }
      ],
      steps: {
        secure: [
          { id: 'te1', t: 'Call your travel insurer and open a claim reference', why: 'Cover starts only after the insurer is told.', n: ['d_travel_ins', 'c_securelife'], crit: true, eta: '10 min' },
          { id: 'te2', t: 'Keep a card with a high limit free for emergency spend', why: 'Your credit card is the fastest source of funds.', n: ['ac_card'], crit: true, eta: '2 min' }
        ],
        replace: [
          { id: 'te3', t: 'Download passport, itinerary and policy to the phone for offline use', why: 'Airline and insurer desks will ask for them.', n: ['d_passport', 'd_ticket', 'd_travel_ins'], eta: '3 min' },
          { id: 'te4', t: 'Carry the vaccination certificate if the new route needs one', why: 'Some countries ask at the border.', n: ['d_vacc'], eta: '2 min' }
        ],
        notify: [
          { id: 'te5', t: 'Share your new itinerary with your emergency contacts', why: 'They will want to know where you are.', n: ['contacts:emergency'], eta: '3 min' }
        ],
        update: [
          { id: 'te6', t: 'Log receipts for the claim in the Vault', why: 'Receipts are needed to be reimbursed.', n: ['e_claim'], eta: '10 min' }
        ]
      }
    },
    'medical-crisis': {
      label: 'Medical crisis', icon: 'heart', blurb: 'Hospital visit or sudden illness',
      root: 'c_doc',
      affected: ['d_health', 'd_lab', 'd_vacc', 'c_doc', 'c_meera', 'c_karthik', 'c_securelife', 'dl_health', 'ac_bank'],
      docs: ['d_health', 'd_lab', 'd_vacc', 'd_aadhaar'],
      contacts: ['c_meera', 'c_karthik', 'c_doc', 'c_securelife'],
      risks: [],
      dynamic: 'medicalGaps',
      toggles: [
        { id: 'cashless', label: 'The hospital takes cashless claims', hint: 'Your insurer pays the hospital directly.', on: true, off: { sev: 'medium', text: 'Non-network hospital: expect to pay first and claim later.' } }
      ],
      steps: {
        secure: [
          { id: 'mc1', t: 'Show the health policy card at admission', why: 'It carries the policy number needed for cashless treatment.', n: ['d_health'], crit: true, eta: '2 min' },
          { id: 'mc2', t: 'Give the doctor the latest lab report and vaccination record', why: 'Avoids repeat tests and helps with treatment choices.', n: ['d_lab', 'd_vacc'], crit: true, eta: '3 min' }
        ],
        replace: [
          { id: 'mc3', t: 'Keep National ID ready for hospital registration', why: 'Hospitals verify identity at admission.', n: ['d_aadhaar'], eta: '2 min' }
        ],
        notify: [
          { id: 'mc4', t: 'Call your emergency contacts', why: 'They are named in your records and may be policy nominees.', n: ['contacts:emergency'], crit: true, eta: '3 min' },
          { id: 'mc5', t: 'Inform your family doctor so they can share medical history with the hospital', why: 'Your doctor holds your history and has medical access during emergencies.', n: ['contact:doctor'], eta: '5 min' },
          { id: 'mc6', t: 'Intimate your health insurer within 24 hours', why: 'Late intimation can delay claims.', n: ['d_health', 'c_securelife'], eta: '10 min' }
        ],
        update: [
          { id: 'mc7', t: 'Upload discharge summary and bills to the Vault', why: 'Needed for reimbursement and your timeline.', n: ['d_health'], eta: '10 min' }
        ]
      }
    }
  };


  /* ================= disclosure policy (role x category x mode). Same function runs in the browser and on the server (NFR4) ================= */
  E.keyOf = function (n) { return n.type === 'document' ? 'doc:' + (n.cat || 'other') : n.type; };
  E.perm = function (policy, role, key, mode) {
    if (role === 'owner') return 'view';
    var p = policy || E.defaultPolicy();
    return ((p[mode || 'day'] || {})[role] || {})[key] || 'hidden';
  };
  E.filter = function (policy, nodes, role, mode) {
    var visible = [], hidden = 0, summary = 0;
    nodes.forEach(function (n) {
      if (n.id === 'me') return;
      var p = E.perm(policy, role, E.keyOf(n), mode);
      if (p === 'view') visible.push({ node: n, perm: 'view' });
      else if (p === 'summary') { visible.push({ node: n, perm: 'summary' }); summary++; }
      else hidden++;
    });
    return { visible: visible, hidden: hidden, summary: summary };
  };
  /* a "summary" permission reveals that the record exists, never its details */
  E.redact = function (n) { return { id: n.id, type: n.type, label: n.label, sub: n.sub, cat: n.cat, summary: true }; };
  E.validPolicy = function (p) {
    if (!p || typeof p !== 'object') return false;
    var modes = ['day', 'emergency'], roles = ['family', 'doctor', 'representative', 'emergency'], perms = { view: 1, summary: 1, hidden: 1 };
    return modes.every(function (m) { return p[m] && roles.every(function (r) { return p[m][r] && E.POLICY_KEYS.every(function (k) { return perms[p[m][r][k.key]]; }); }); });
  };
  E.cleanPolicy = function (p) { // keep only known cells
    var out = {}; ['day', 'emergency'].forEach(function (m) { out[m] = {}; ['family', 'doctor', 'representative', 'emergency'].forEach(function (r) { out[m][r] = {}; E.POLICY_KEYS.forEach(function (k) { out[m][r][k.key] = p[m][r][k.key]; }); }); });
    return out;
  };

  /* ================= scenarios: simulator + emergency checklist ================= */
  function liveContacts(contacts) { return (contacts || []).filter(function (c) { return c.status !== 'revoked' && c.status !== 'expired'; }); }
  function expandRef(ix, contacts, ref) {
    var live = liveContacts(contacts), pick = function (f) { return live.filter(f).map(E.contactNodeId).filter(function (id) { return ix.has(id); }); };
    if (ref === 'contacts:emergency') return pick(function (c) { return c.role === 'family' || c.role === 'emergency'; });
    if (ref === 'contact:doctor') return pick(function (c) { return c.role === 'doctor'; });
    if (ref === 'contact:rep') return pick(function (c) { return c.role === 'representative'; });
    if (ix.has(ref)) return [ref];
    var sel = { c_meera: 'contacts:emergency', c_karthik: 'contacts:emergency', c_doc: 'contact:doctor', c_lawyer: 'contact:rep' }[ref];
    return sel ? expandRef(ix, contacts, sel) : [];
  }
  function uniq(a) { var s = {}; return a.filter(function (x) { return s[x] ? false : (s[x] = 1); }); }
  E.runScenario = function (ctx, id, opts) {
    var sc = E.SCENARIOS[id]; if (!sc) return null; opts = opts || {};
    var ix = E.index(ctx.g), now = ctx.now || Date.now();
    function ex(refs) { var out = []; (refs || []).forEach(function (r) { out = out.concat(expandRef(ix, ctx.contacts, r)); }); return uniq(out); }
    function riskOk(r) {
      if (r['if'] && !r['if'].every(function (x) { return ix.has(x); })) return false;
      if (r.soon) { var n = ix.by[r.soon[0]]; if (!n || E.daysUntil(n.date, now) > r.soon[1]) return false; }
      return true;
    }
    var risks = sc.risks.filter(riskOk).map(function (r) { return { sev: r.sev, text: r.text }; });
    (sc.toggles || []).forEach(function (t) { if (opts[t.id] === false) risks.push(t.off); });
    if (sc.dynamic === 'medicalGaps') {
      var missing = []; E.score(ctx.g, ctx.contacts, ctx.have).cats.forEach(function (c) { if (c.id === 'medical') c.items.forEach(function (i) { if (!i.have) missing.push(i.label.toLowerCase()); }); });
      if (missing.length) risks.push({ sev: 'high', text: 'Missing on file: ' + missing.join(' and ') + '. Doctors will ask for these first.' });
    }
    var phases = E.PHASES.map(function (p) {
      var steps = (sc.steps[p.id] || []).map(function (s) { var n = ex(s.n); return n.length ? Object.assign({}, s, { n: n }) : null; }).filter(Boolean);
      return { id: p.id, label: p.label, icon: p.icon, steps: steps };
    });
    var all = []; phases.forEach(function (p) { all = all.concat(p.steps); });
    var minutes = all.reduce(function (a, s) { return a + (parseInt(s.eta, 10) || 0) * (/hour/.test(s.eta) ? 60 : 1); }, 0);
    var affected = ex(sc.affected);
    return {
      id: id, scenario: sc, affected: affected, docs: ex(sc.docs), contacts: ex(sc.contacts), risks: risks, phases: phases, steps: all,
      critical: all.filter(function (s) { return s.crit; }), minutes: minutes, empty: affected.length === 0
    };
  };

  /* ================= "Simulate losing this": what a loss reaches in the real graph =================
     Walks the graph two steps out from one record (or several), never through the owner because everything links to the owner,
     and writes a plan from what it finds. It reads the graph and writes nothing, and the same graph always gives the same plan. */
  var ACCESS_REL = /signed in on|sends otp|backs up|syncs with|recovers|linked to|paid from|pays rent|kyc for|backup holder|sim from|helpline for/i;
  var MONEY = /bank|saving|card|upi|pay|wallet|demat|loan|invest/i;
  var REPLACE_HINT = {
    identity: 'Ask the office that issued it for a duplicate. Most have an online request.',
    financial: 'Download it again from the bank or the tax portal, or ask for a copy.',
    medical: 'Ask the clinic or the lab to reissue it.',
    legal: 'Ask the lawyer, or the registry that holds the original, for a certified copy.',
    insurance: 'Ask the insurer for a fresh copy of the policy. Quote the policy number.',
    purchases: 'Ask the shop for a copy of the invoice. The warranty follows it.',
    travel: 'Search your email for the booking, or ask the airline or agent to resend it.',
    other: 'Ask whoever gave it to you for another copy.'
  };
  var KIND_ORDER = { account: 0, device: 1, asset: 2, document: 3, contact: 4, date: 5 };
  E.simulateLoss = function (ctx, ids, opts) {
    ids = Array.isArray(ids) ? ids : [ids]; opts = opts || {};
    var g = ctx.g, ix = E.index(g), now = ctx.now || Date.now(), contacts = ctx.contacts || [];
    var person = null; g.nodes.forEach(function (n) { if (n.type === 'person') person = n.id; });
    var roots = uniq(ids.filter(function (id) { return ix.by[id] && ix.by[id].type !== 'person'; }));
    var lab = function (id) { return ix.by[id] ? ix.by[id].label : id; }, names = function (a) { return a.map(lab).join(', '); };
    var live = liveContacts(contacts), roleOf = {}; live.forEach(function (c) { roleOf[E.contactNodeId(c)] = c.role; });
    var circle = Object.keys(roleOf).filter(function (id) { return ix.has(id) && (roleOf[id] === 'family' || roleOf[id] === 'emergency'); });
    var empty = { roots: roots, rootLabel: names(roots), affected: [], counts: {}, depth: {}, risks: [], phases: PHASES.map(function (p) { return { id: p.id, label: p.label, icon: p.icon, steps: [] }; }), steps: [], critical: [], minutes: 0, level: 'Low', empty: true };
    if (!roots.length) return empty;
    /* two steps out, never through the owner */
    var depth = {}, from = {}, edge = {}, q = roots.slice(); roots.forEach(function (r) { depth[r] = 0; });
    while (q.length) {
      var x = q.shift(); if (depth[x] >= 2) continue;
      ix.adj[x].forEach(function (e) { if (e.id === person || depth[e.id] !== undefined) return; depth[e.id] = depth[x] + 1; from[e.id] = x; edge[e.id] = e; q.push(e.id); });
    }
    var isDevice = function (id) { var n = ix.by[id]; return n.type === 'asset' && ix.adj[id].some(function (e) { return ACCESS_REL.test(e.rel) && e.id !== person; }); };
    var kindOf = function (id) { var n = ix.by[id]; return n.type === 'document' ? 'document' : n.type === 'account' ? 'account' : n.type === 'asset' ? (isDevice(id) ? 'device' : 'asset') : n.type === 'contact' ? 'contact' : 'date'; };
    var affected = Object.keys(depth).filter(function (id) { return depth[id] > 0; }).map(function (id) {
      var k = kindOf(id), e = edge[id], direct = depth[id] === 1;
      var crit = k === 'account' && direct && ACCESS_REL.test(e.rel) && (MONEY.test(lab(id)) || ix.adj[id].length >= 4);
      return { id: id, depth: depth[id], via: from[id], rel: e.rel, dir: e.dir, kind: k, crit: crit };
    }).sort(function (a, b) { return a.depth - b.depth || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || lab(a.id).localeCompare(lab(b.id)); });
    var of = function (kind, d) { return affected.filter(function (a) { return a.kind === kind && (d == null || a.depth === d); }).map(function (a) { return a.id; }); };
    var counts = {}; affected.forEach(function (a) { counts[a.kind] = (counts[a.kind] || 0) + 1; });
    var rootKinds = roots.map(kindOf), rk = rootKinds[0], rootDevice = rootKinds.indexOf('device') > -1, rootAccount = rootKinds.indexOf('account') > -1, rootDoc = rootKinds.indexOf('document') > -1, rootContact = rootKinds.indexOf('contact') > -1;
    var rl = names(roots), steps = { secure: [], replace: [], notify: [], update: [] }, sid = 0;
    var add = function (ph, t, why, n, eta, crit) { steps[ph].push({ id: 'sl' + (++sid), t: t, why: why, n: uniq(n).filter(function (i) { return ix.has(i); }), crit: !!crit, eta: eta }); };

    /* secure: the devices and accounts that open other things */
    var accD1 = affected.filter(function (a) { return a.kind === 'account' && a.depth === 1; }), accD2 = of('account', 2);
    if (rootDevice) {
      var syncs = accD1.filter(function (a) { return /backs up|syncs with/i.test(a.rel); }).map(function (a) { return a.id; });
      add('secure', 'Lock or erase ' + rl + ' remotely', 'Anyone holding it can open whatever is signed in on it.' + (syncs.length ? ' ' + names(syncs) + ' reaches your files through it.' : ''), roots.concat(syncs), '2 min', true);
    }
    if (rootAccount) add('secure', 'Change the password on ' + rl + ' and sign out its other sessions', accD1.length ? names(accD1.map(function (a) { return a.id; })) + ' ' + (accD1.length > 1 ? 'are' : 'is') + ' tied to it.' : 'Whoever gets in can use it.', roots, /email/i.test(rl) ? '10 min' : '5 min', true);
    if (accD1.length && accD1.length <= 4) accD1.forEach(function (a) {
      add('secure', (rootAccount ? 'Check ' : 'Sign out of ') + lab(a.id) + (rootAccount ? ' for sign-ins you did not make' : ' and change its password'), lab(a.id) + ' ' + a.rel + ' ' + rl + '.', [a.id], a.crit ? '5 min' : '5 min', a.crit);
    });
    else if (accD1.length) add('secure', 'Secure these ' + accD1.length + ' accounts: ' + names(accD1.slice(0, 4).map(function (a) { return a.id; })) + (accD1.length > 4 ? ' and ' + (accD1.length - 4) + ' more' : ''), 'Each one signs in, recovers or sends codes through ' + rl + '.', accD1.map(function (a) { return a.id; }), '15 min', accD1.some(function (a) { return a.crit; }));
    if (accD2.length) add('secure', 'Look for sign-ins you did not make on ' + names(accD2.slice(0, 3)) + (accD2.length > 3 ? ' and ' + (accD2.length - 3) + ' more' : ''), 'They hang off the accounts above, so they are exposed one step later.', accD2, '10 min', false);

    /* replace: paperwork */
    if (rootDoc) roots.filter(function (r) { return kindOf(r) === 'document'; }).forEach(function (r) {
      var n = ix.by[r]; add('replace', 'Get a duplicate of ' + lab(r), REPLACE_HINT[n.cat || 'other'] || REPLACE_HINT.other, [r], n.cat === 'identity' ? '30 min' : '15 min', n.cat === 'identity');
    });
    var docs1 = of('document', 1), docs2 = of('document', 2);
    if (docs1.length) add('replace', rootDoc ? 'Re-link ' + names(docs1) + ' to the new copy' : 'Keep ' + names(docs1) + ' for the claim or replacement', rootDoc ? 'They were issued with or against it, so they point at the old copy.' : 'They show you own it, and most claims start from them.', docs1, '5 min', false);
    if (docs2.length) add('replace', 'Check ' + names(docs2.slice(0, 3)) + (docs2.length > 3 ? ' and ' + (docs2.length - 3) + ' more' : ''), 'They sit one step further out and may need the same paperwork.', docs2, '5 min', false);

    /* notify: the people who can help, and the people who should know */
    var helpers = affected.filter(function (a) { return a.kind === 'contact'; }), SUPPORT = /helpline|sim from|issued by|bought from|ordered by|drafted/i;
    helpers.filter(function (a) { return SUPPORT.test(a.rel); }).slice(0, 4).forEach(function (a) {
      var h = /helpline|sim from/i.test(a.rel);
      add('notify', 'Call ' + lab(a.id), h ? 'They can block or freeze what is linked to ' + rl + '.' : /issued by/i.test(a.rel) ? 'They issued it and can confirm or reissue it.' : /bought from/i.test(a.rel) ? 'They hold the purchase record.' : 'They have the original.', [a.id], '5 min', h && depth[a.id] === 1);
    });
    if (rootContact) {
      var others = circle.filter(function (c) { return roots.indexOf(c) < 0; });
      add('notify', 'Find another way to reach ' + rl, 'Their number or address may be what others use to find you.', roots, '5 min', false);
      if (others.length) add('notify', 'Tell ' + names(others) + ' how to reach you now', 'The circle should not depend on one person.', others, '3 min', false);
    } else if ((rootDevice || rootAccount) && circle.length) add('notify', 'Tell ' + names(circle) + ' you are safe and how to reach you', 'They may be trying to reach you, and they will see a warning before you do.', circle, '3 min', false);

    /* update: dates and the record itself */
    var dates = of('date');
    if (dates.length) add('update', 'Check the dates tied to this: ' + names(dates.slice(0, 3)) + (dates.length > 3 ? ' and ' + (dates.length - 3) + ' more' : ''), 'A replacement can change when something renews or ends.', dates, '5 min', false);
    if (rootDevice || rootAccount) add('update', 'Turn on two-step sign-in on the replacement', 'Codes were going to ' + rl + '.', accD1.map(function (a) { return a.id; }).concat(roots), '15 min', false);
    add('update', 'Update ' + rl + ' in NEXUS', 'Keeps your Atlas and continuity score accurate.', roots, '2 min', false);

    /* risks */
    var risks = [], inSet = function (id) { return depth[id] !== undefined; };
    if (accD1.length >= 3) risks.push({ sev: 'high', text: accD1.length + ' accounts sign in, recover or send codes through ' + rl + '. One loss can reach all of them.' });
    g.edges.forEach(function (e) { if (/recovers/i.test(e.rel) && inSet(e.a) && inSet(e.b) && e.a !== person && e.b !== person) risks.push({ sev: 'high', text: lab(e.a) + ' can reset ' + lab(e.b) + ', so secure ' + lab(e.a) + ' first.' }); });
    dates.forEach(function (id) {
      var n = ix.by[id], d = n.date ? E.daysUntil(n.date, now) : null;
      if (d != null && d >= 0 && d <= 60) risks.push({ sev: d <= 30 ? 'high' : 'medium', text: lab(id) + ' is due in ' + d + ' day' + (d === 1 ? '' : 's') + ' and is tied to this.' });
    });
    g.edges.forEach(function (e) {
      if (!/nominee/i.test(e.rel)) return;
      if (roots.indexOf(e.a) > -1 || roots.indexOf(e.b) > -1) risks.push({ sev: 'medium', text: lab(e.b) + ' is the nominee on ' + lab(e.a) + '. Naming a new one needs the policy in hand.' });
    });
    if (rootContact) roots.filter(function (r) { return circle.indexOf(r) > -1; }).forEach(function (r) { risks.push({ sev: 'medium', text: lab(r) + ' is in your emergency circle. Add someone else so it keeps at least two people.' }); });
    if (affected.length >= 8 && !risks.length) risks.push({ sev: 'medium', text: affected.length + ' records hang off ' + rl + '. It is one of the busiest things you keep.' });
    var seen = {}; risks = risks.filter(function (r) { return seen[r.text] ? false : (seen[r.text] = 1); });

    var phases = PHASES.map(function (p) { return { id: p.id, label: p.label, icon: p.icon, steps: steps[p.id] }; }), all = []; phases.forEach(function (p) { all = all.concat(p.steps); });
    var critical = all.filter(function (st) { return st.crit; }), minutes = all.reduce(function (a, st) { return a + (parseInt(st.eta, 10) || 0); }, 0);
    var level = critical.length >= 2 || risks.some(function (r) { return r.sev === 'high'; }) ? 'High' : affected.length >= 4 || risks.length ? 'Medium' : 'Low';
    return { roots: roots, rootLabel: rl, rootKind: rk, affected: affected, counts: counts, depth: depth, risks: risks, phases: phases, steps: all, critical: critical, minutes: minutes, level: level, empty: affected.length === 0 };
  };

  /* ================= emergency controls: custom emergency, what opens for whom, escalation, the check-in switch ================= */
  E.ESC_WAIT_MIN = 30;      /* each contact gets this long to answer before the next is told */
  E.DRILL_CAP = 20;         /* saved custom drills */
  /* the demo owner's eight sample recovery codes: public and made up, shown only on the demo account */
  E.DEMO_RECOVERY = ['7k3x9-m2q4a', 'b8d5e-1f6c0', 'c4a1h-9j2n7', 'e6p0t-3w8v5', 'f2m7r-4y1k9', 'g9b3d-6x5s2', 'h5n8c-0z4q1', 'j1v6w-7a3e8'];
  E.LOCATION_KEEP = 10;     /* places kept in the rolling trail */
  var RANK3 = { hidden: 0, summary: 1, view: 2 };
  var ROLE_KEYS = ['family', 'doctor', 'representative', 'emergency'];
  var SHORT = { 'doc:identity': 'identity', 'doc:financial': 'financial', 'doc:medical': 'medical', 'doc:legal': 'legal', 'doc:insurance': 'insurance', 'doc:purchases': 'purchases', 'doc:travel': 'travel', asset: 'assets', account: 'accounts', contact: 'contacts', deadline: 'deadlines', event: 'events' };

  /* a custom emergency: the owner says what is happening, which kinds of record should open, and who is told.
     It never goes past what each person's role already allows in an emergency: see scopedPolicy. */
  E.customEmergency = function (spec, ctx) {
    spec = spec || {};
    var label = String(spec.reason || spec.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (label.length < 3) return { error: 'Say what is happening in a few words.' };
    var valid = {}; E.POLICY_KEYS.forEach(function (k) { valid[k.key] = 1; });
    var keys = uniq((Array.isArray(spec.keys) ? spec.keys : []).map(String).filter(function (k) { return valid[k]; }));
    if (!keys.length) return { error: 'Choose at least one kind of record to open.' };
    var order = E.callOrder((ctx && ctx.contacts) || []), byId = {}; order.forEach(function (c) { byId[c.id] = c; });
    var notify = Array.isArray(spec.notify) ? uniq(spec.notify.map(String).filter(function (id) { return byId[id]; })) : order.filter(function (c) { return c.role === 'family' || c.role === 'emergency'; }).map(function (c) { return c.id; });
    return { label: label, keys: keys, notify: notify, note: String(spec.note || '').slice(0, 400) };
  };
  /* the policy as it stands during a scoped emergency: chosen kinds of record get the role's emergency level (never lower than day to day), everything else stays as it is */
  E.scopedPolicy = function (policy, keys) {
    if (!Array.isArray(keys) || !keys.length) return policy;
    var p = policy || E.defaultPolicy(), out = { day: p.day, emergency: {} };
    ROLE_KEYS.forEach(function (r) {
      out.emergency[r] = {};
      E.POLICY_KEYS.forEach(function (k) {
        var d = ((p.day || {})[r] || {})[k.key] || 'hidden', e = ((p.emergency || {})[r] || {})[k.key] || 'hidden';
        out.emergency[r][k.key] = keys.indexOf(k.key) > -1 && RANK3[e] > RANK3[d] ? e : d;
      });
    });
    return out;
  };
  /* what an emergency opens for one role, in plain words ("Medical and insurance") */
  E.whatOpens = function (policy, role, keys) {
    var p = policy || E.defaultPolicy(), opened = [], allView = true;
    E.POLICY_KEYS.forEach(function (k) {
      if (Array.isArray(keys) && keys.length && keys.indexOf(k.key) < 0) return;
      var d = ((p.day || {})[role] || {})[k.key] || 'hidden', e = ((p.emergency || {})[role] || {})[k.key] || 'hidden';
      if (RANK3[e] > RANK3[d]) opened.push({ key: k.key, label: k.label, from: d, to: e });
      if (d !== 'view') allView = false;
    });
    var names = opened.map(function (o) { return SHORT[o.key] || o.label.toLowerCase(); }), text;
    if (!names.length) text = allView ? 'Everything, as before' : 'Nothing more than usual';
    else if (names.length <= 3) text = names.join(', ').replace(/, ([^,]*)$/, ' and $1');
    else text = names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more kinds';
    text = text.charAt(0).toUpperCase() + text.slice(1);
    return { opened: opened, text: text, none: !opened.length };
  };
  /* the emergency in progress as a scenario-shaped object, whether it is one of the five or a custom one */
  E.emergencyScenario = function (em) {
    if (!em) return { label: 'Emergency', icon: 'siren', blurb: '' };
    if (em.scenario === 'custom') return { label: (em.custom && em.custom.label) || 'Custom emergency', icon: 'siren', blurb: 'Described by you', custom: true };
    return E.SCENARIOS[em.scenario] || { label: em.scenario || 'Emergency', icon: 'siren', blurb: '' };
  };
  E.runEmergency = function (ctx, em) { return em && em.scenario === 'custom' ? E.runScenario(ctx, 'custom', { custom: em.custom || {} }) : E.runScenario(ctx, em ? em.scenario : ''); };
  function customRun(ctx, cu) {
    cu = cu || {}; var ix = E.index(ctx.g), keys = cu.keys || [], docs = [], byCat = {};
    ctx.g.nodes.forEach(function (n) { if (n.type === 'document' && keys.indexOf(E.keyOf(n)) > -1) { docs.push(n.id); (byCat[n.cat || 'other'] = byCat[n.cat || 'other'] || []).push(n.id); } });
    var others = ctx.g.nodes.filter(function (n) { return n.id !== 'me' && n.type !== 'document' && n.type !== 'person' && keys.indexOf(E.keyOf(n)) > -1; }).map(function (n) { return n.id; });
    var byIdC = {}; liveContacts(ctx.contacts).forEach(function (c) { byIdC[c.id] = c; });
    var told = (cu.notify || []).map(function (id) { return byIdC[id]; }).filter(Boolean), tnodes = told.map(E.contactNodeId).filter(function (id) { return ix.has(id); });
    var mk = function (id, t, why, n, eta, crit) { return { id: id, t: t, why: why, n: n, crit: !!crit, eta: eta }; };
    var st = { secure: [], replace: [], notify: [], update: [] };
    st.secure.push(mk('cu1', 'Make sure you or someone with you is safe', 'Everything else can wait for this.', [], '2 min', true));
    if (told.length) st.notify.push(mk('cu2', 'Call ' + told.map(function (c) { return c.name.split(' ')[0]; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + ', in that order', 'They have been told what is happening and can see what you chose to open.', tnodes, '5 min', true));
    Object.keys(byCat).slice(0, 4).forEach(function (cat, i) { st.replace.push(mk('cu' + (3 + i), 'Pull the ' + E.catLabel(cat).toLowerCase() + ' you may need', byCat[cat].length + ' record' + (byCat[cat].length === 1 ? '' : 's') + ' in your Vault.', byCat[cat].slice(0, 6), '5 min', false)); });
    st.update.push(mk('cu8', 'Write down what has been done, for whoever helps next', 'The audit log keeps the rest.', [], '3 min', false));
    var phases = PHASES.map(function (p) { return { id: p.id, label: p.label, icon: p.icon, steps: st[p.id] || [] }; }), all = []; phases.forEach(function (p) { all = all.concat(p.steps); });
    var minutes = all.reduce(function (a, s) { return a + (parseInt(s.eta, 10) || 0); }, 0);
    return { id: 'custom', scenario: { label: cu.label || 'Custom emergency', icon: 'siren', blurb: 'Described by you', custom: true }, affected: uniq(docs.concat(others)), docs: docs, contacts: tnodes, risks: [], phases: phases, steps: all, critical: all.filter(function (s) { return s.crit; }), minutes: minutes, empty: false };
  }
  var runBase = E.runScenario;
  E.runScenario = function (ctx, id, opts) { return id === 'custom' ? customRun(ctx, (opts || {}).custom) : runBase(ctx, id, opts); };

  /* one shape for a drill, whether it is one of the five or a set of records the owner picked */
  var SUBJECT = { 'lost-phone': 'one phone', 'stolen-laptop': 'one laptop', 'missing-documents': 'these documents', 'travel-emergency': 'your trip', 'medical-crisis': 'your health' };
  E.drillOf = function (ctx, spec, opts) {
    var ix = E.index(ctx.g), lab = function (id) { return ix.by[id] ? ix.by[id].label : id; };
    if (spec && spec.ids) {
      var r = E.simulateLoss(ctx, spec.ids), risks = r.risks.map(function (k) { return { sev: k.sev === 'high' ? 'critical' : k.sev, text: k.text }; });
      return { kind: 'custom', id: spec.id || null, label: spec.label || r.rootLabel || 'Custom scenario', subject: r.roots.length > 1 ? 'these ' + r.roots.length + ' records' : (r.rootLabel || 'these records'), depends: r.affected.length, gaps: risks.filter(function (k) { return k.sev === 'critical'; }).length,
        risks: risks, deps: r.affected.map(function (a) { return lab(a.id); }), steps: r.steps, phases: r.phases, minutes: r.minutes, empty: r.empty, toggles: [] };
    }
    var id = spec && spec.s ? spec.s : spec, sr = E.runScenario(ctx, id, opts); if (!sr) return null;
    var risk2 = sr.risks.map(function (k) { return { sev: k.sev, text: k.text }; });
    return { kind: 'scenario', id: id, label: sr.scenario.label, subject: SUBJECT[id] || sr.scenario.label.toLowerCase(), depends: sr.affected.length, gaps: risk2.filter(function (k) { return k.sev === 'critical'; }).length,
      risks: risk2, deps: sr.affected.map(lab), steps: sr.steps, phases: sr.phases, minutes: sr.minutes, empty: sr.empty, toggles: sr.scenario.toggles || [] };
  };

  /* call order: the people who accepted, lowest priority number first, then in the order they were invited */
  E.callOrder = function (contacts) {
    return liveContacts(contacts).filter(function (c) { return !c.status || c.status === 'active'; }).slice().sort(function (a, b) {
      return ((a.priority || 99) - (b.priority || 99)) || ((a.invitedAt || a.invited_at || 0) - (b.invitedAt || b.invited_at || 0)) || String(a.name).localeCompare(String(b.name));
    }).map(function (c) { return { id: c.id, name: c.name, role: c.role, relation: c.relation || '', priority: c.priority || 0 }; });
  };
  /* who is told when. The first at once, each next one a wait later, and no more once somebody has answered. Pure: the server and the page use it alike. */
  E.escalation = function (order, startedAt, now, opts) {
    opts = opts || {}; var wait = (opts.waitMin || E.ESC_WAIT_MIN) * 60000, ackAt = opts.ackedAt || null, next = null, told = [];
    /* an answer stops the calling: either by the moment it came (ackedAt) or, once the server has counted, by how many had been told by then (stopAfter), which a demo skip cannot move */
    var steps = order.map(function (c, i) {
      var at = startedAt + i * wait, state;
      if ((opts.stopAfter != null && i >= opts.stopAfter) || (opts.stopAfter == null && ackAt && at > ackAt)) state = 'stopped'; else if (at <= now) state = 'told'; else if (!next) { state = 'next'; next = { id: c.id, name: c.name, at: at }; } else state = 'later';
      if (state === 'told') told.push(c.id);
      return { id: c.id, name: c.name, role: c.role, index: i, at: at, state: state };
    });
    return { waitMin: wait / 60000, steps: steps, told: told, next: next, minutesToNext: next ? Math.max(1, Math.ceil((next.at - now) / 60000)) : null, stopped: steps.some(function (s) { return s.state === 'stopped'; }), done: !next, ackedAt: ackAt };
  };
  /* the check-in switch as a timeline from the owner's own settings. A preview reads this and sends nothing. */
  E.switchPlan = function (st, order, now, opts) {
    opts = opts || {}; var DAY = 864e5, wait = (opts.waitMin || E.ESC_WAIT_MIN) * 60000;
    var last = st.last, due = last + st.intervalDays * DAY, miss = due + st.graceDays * DAY, esc = miss + 2 * DAY, steps = [];
    steps.push({ id: 'last', kind: 'checkin', at: last, title: 'Your last check-in', text: 'You told NEXUS you were fine.' });
    steps.push({ id: 'due', kind: 'reminder', at: due, title: 'You are reminded', text: 'An app notice and an email ask you to check in. Nothing is shared yet.' });
    if (order.length) order.forEach(function (c, i) { steps.push({ id: 'told-' + c.id, kind: 'told', at: miss + i * wait, title: c.name + ' is told', text: (i === 0 ? 'First in your call order. ' : 'Told after ' + (i * (wait / 60000)) + ' minutes of silence from ' + order[i - 1].name.split(' ')[0] + '. ') + 'By app and email.' }); });
    else steps.push({ id: 'told-none', kind: 'told', at: miss, title: 'Nobody to tell yet', text: 'Invite a family or emergency contact so someone hears when you go quiet.' });
    if (st.autoEmergency) steps.push({ id: 'open', kind: 'open', at: esc, title: 'Emergency access opens', text: 'You chose to let it open by itself. Your circle sees what your rules allow in an emergency.' });
    else steps.push({ id: 'hold', kind: 'hold', at: null, title: 'Nothing opens by itself', text: 'Emergency access stays closed unless someone declares an emergency or you turn on automatic opening.' });
    var nextIdx = -1; steps.forEach(function (s, i) { s.state = s.at == null ? 'later' : s.at <= now ? 'past' : 'later'; if (s.state === 'later' && nextIdx < 0 && s.at != null) nextIdx = i; });
    if (nextIdx > -1) steps[nextIdx].state = 'next';
    return { steps: steps, due: due, miss: miss, escalateAt: st.autoEmergency ? esc : null, waitMin: wait / 60000, daysToMiss: Math.max(0, Math.ceil((miss - now) / DAY)) };
  };

  /* ================= "Find anything": retrieval + deterministic answer. An LLM may rewrite the wording, never the facts ================= */
  var STOP = /^(the|and|where|what|when|how|which|who|are|for|with|have|does|show|find|tell|can|you|about|any|all|that|this|from|there|their|was|will|get|should)$/;
  var INTENTS = [
    { re: /(laptop|computer|thinkpad).*(warrant|guarantee|cover)|warrant.*(laptop|computer)/, ids: ['d_lap_war', 'd_lap_inv', 'a_laptop'] },
    { re: /(phone|mobile).*(warrant)|warrant.*(phone|mobile)/, ids: ['d_phone_war', 'd_phone_inv', 'a_phone'] },
    { re: /passport/, ids: ['d_passport'] },
    { re: /(family )?doctor|physician/, special: 'doctor' },
    { re: /(lost|stolen|missing|lose).*(phone|mobile|laptop)|(phone|laptop).*(lost|stolen|missing)/, special: 'lost' },
    { re: /licen[cs]e|\bdl\b|driving/, ids: ['d_dl'] },
    { re: /registration|\brc\b|(car|vehicle).*(papers|certificate)/, ids: ['d_car_rc'] },
    { re: /\bpan\b(?!.*(tax|itr|return))/, ids: ['d_pan'] },
    { re: /\bcar\b|motor/, ids: ['d_car_ins', 'a_car'] },
    { re: /rent|lease|landlord|flat|apartment/, ids: ['d_rent', 'a_flat'] },
    { re: /health|medical insurance|mediclaim/, ids: ['d_health'] },
    { re: /emergency contact|who.*(call|contact|inform)|next of kin/, special: 'contacts' },
    { re: /tax|itr|\bpan\b/, ids: ['d_itr'] },
    { re: /expir|renew|due|deadline|upcoming/, special: 'due' }
  ];
  E.SUGGESTIONS = ['Where is my laptop warranty?', 'When does my passport expire?', 'Who is my family doctor?', 'What if my phone is lost?', 'Which insurance covers my car?', 'What is due soon?'];
  function B(x) { return '**' + x + '**'; }
  function dayText(d) { return d === 0 ? 'today' : d > 0 ? d + ' days from now' : Math.abs(d) + ' days ago'; }
  function describe(ix, id, now) {
    var n = ix.by[id], s;
    var nb = ix.adj[id].filter(function (x) { return x.id !== 'me' && ix.by[x.id]; });
    var dl = nb.filter(function (x) { return ix.by[x.id].type === 'deadline'; })[0];
    var others = nb.filter(function (x) { return ix.by[x.id].type !== 'deadline'; });
    if (n.type === 'document') {
      s = 'Your ' + B(n.label) + (n.number ? ' (' + n.number + ')' : '') + ' is in the Vault under ' + E.catLabel(n.cat) + '.';
      var exp = n.expires || (dl && ix.by[dl.id].date);
      if (exp) { var d = E.daysUntil(exp, now); s += ' It ' + (d < 0 ? 'expired on ' : 'expires on ') + B(E.fmtDate(exp)) + ' (' + dayText(d) + ').'; }
    } else if (n.type === 'deadline') {
      s = B(n.label) + ' falls on ' + B(E.fmtDate(n.date)) + ' (' + dayText(E.daysUntil(n.date, now)) + ').';
    } else if (n.type === 'contact') {
      s = B(n.label) + (n.sub ? ' (' + n.sub.toLowerCase() + ')' : '') + ' is one of your contacts.';
    } else s = B(n.label) + (n.sub ? ' (' + n.sub + ')' : '') + ' is on file.';
    if (others.length) s += ' It is linked to ' + others.slice(0, 4).map(function (x) { return B(ix.by[x.id].label) + ' (' + x.rel + ')'; }).join(', ') + '.';
    return s;
  }
  /* when the question names the thing it wants (a renewal date, an expiry, the nominee), answer just that, from the record, instead of describing the whole record */
  function inDays(d) { return d === 0 ? 'today' : d > 0 ? 'in ' + d + ' day' + (d === 1 ? '' : 's') : Math.abs(d) + ' day' + (d === -1 ? '' : 's') + ' ago'; }
  function focused(ix, id, now, query) {
    var n = ix.by[id]; if (!n || n.type !== 'document' || !query) return null;
    var wantDate = /\b(renew|renews|renewal|expire|expires|expiry|expiration|valid|due)\b/.test(query), wantNom = /\bnominee\b/.test(query);
    if (!wantDate && !wantNom) return null;
    var nb = ix.adj[id].filter(function (x) { return x.id !== 'me' && ix.by[x.id]; }), parts = [], src = [id], nm = (/^[A-Z][a-z]/.test(n.label) ? n.label.charAt(0).toLowerCase() + n.label.slice(1) : n.label);
    if (wantDate) {
      var ren = /renew/.test(query) ? nb.filter(function (x) { return /renews on/i.test(x.rel) && ix.by[x.id].date; })[0] : null, when = ren ? ix.by[ren.id].date : n.expires;
      if (!when) { var any = nb.filter(function (x) { return ix.by[x.id].type === 'deadline' && ix.by[x.id].date; })[0]; if (any) { ren = any; when = ix.by[any.id].date; } }
      if (when) { var d = E.daysUntil(when, now), verb = ren && /renews on/i.test(ren.rel) ? (d < 0 ? 'renewed' : 'renews') : (d < 0 ? 'expired' : 'expires'); parts.push('Your ' + nm + ' ' + verb + ' on ' + B(E.fmtDate(when)) + ', ' + inDays(d) + '.'); if (ren) src.push(ren.id); }
    }
    if (wantNom) {
      var nom = nb.filter(function (x) { return /nominee/i.test(x.rel) && ix.by[x.id].type === 'contact'; })[0];
      parts.push(nom ? (parts.length ? 'The' : 'The') + ' nominee ' + (parts.length ? 'is ' : 'on your ' + nm + ' is ') + B(ix.by[nom.id].label) + '.' : 'No nominee is recorded on your ' + nm + ' yet.');
      if (nom) src.push(nom.id);
    }
    return parts.length ? { answer: parts.join(' '), sources: uniq(src), trace: uniq(['me'].concat(src)).slice(0, 4) } : null;
  }
  function actionFor(n) { return n.type === 'document' ? { label: 'Open ' + n.label.toLowerCase(), href: 'vault.html?open=' + n.id } : { label: 'Show in graph', href: 'graph.html?focus=' + n.id }; }
  function pack(ix, primary, now, extra) {
    var nb = ix.adj[primary].filter(function (x) { return x.id !== 'me'; }), ids = [primary].concat(nb.map(function (x) { return x.id; }));
    var n = ix.by[primary];
    return Object.assign({ found: true, primary: primary, trace: ids.slice(0, 4), sources: uniq(ids).slice(0, 8), answer: describe(ix, primary, now), actions: [actionFor(n)] }, extra || {});
  }
  E.askLocal = function (ctx, q) {
    var g = ctx.g, ix = E.index(g), now = ctx.now || Date.now(), query = String(q || '').toLowerCase().trim(), i, j;
    var live = liveContacts(ctx.contacts);
    for (i = 0; i < INTENTS.length; i++) {
      var it = INTENTS[i]; if (!it.re.test(query)) continue;
      if (it.ids) { for (j = 0; j < it.ids.length; j++) if (ix.has(it.ids[j])) return pack(ix, it.ids[j], now); continue; }
      if (it.special === 'lost') {
        var sid = /laptop/.test(query) ? 'stolen-laptop' : 'lost-phone', r = E.runScenario(ctx, sid);
        if (r && !r.empty) return { found: true, primary: r.affected[0], trace: r.affected.slice(0, 5), sources: r.affected.slice(0, 8),
          answer: 'For a ' + B(E.SCENARIOS[sid].label.toLowerCase()) + ' I found ' + B(r.affected.length + ' dependent items') + '. Start with ' + r.critical.length + ' critical actions: ' + r.critical.map(function (c) { return c.t.charAt(0).toLowerCase() + c.t.slice(1); }).join('; ') + '.',
          actions: [{ label: 'Run the simulator', href: 'simulator.html?s=' + sid }, { label: 'Declare emergency', href: 'emergency.html?s=' + sid }] };
        continue;
      }
      if (it.special === 'doctor') {
        var doc = live.filter(function (c) { return c.role === 'doctor'; })[0];
        if (doc) return { found: true, primary: E.contactNodeId(doc), trace: [E.contactNodeId(doc), 'me'], sources: [E.contactNodeId(doc)].concat(g.nodes.filter(function (n) { return n.type === 'document' && n.cat === 'medical'; }).map(function (n) { return n.id; }).slice(0, 4)),
          answer: 'Your family doctor is ' + B(doc.name) + '. They have medical-records access day to day and a wider view if you declare an emergency.', actions: [{ label: 'Manage their access', href: 'contacts.html' }] };
        continue;
      }
      if (it.special === 'contacts') {
        var em = live.filter(function (c) { return c.role === 'family' || c.role === 'emergency'; });
        if (em.length) { var others = live.filter(function (c) { return c.role === 'doctor' || c.role === 'representative'; });
          return { found: true, primary: E.contactNodeId(em[0]), trace: ['me'].concat(em.slice(0, 2).map(E.contactNodeId)), sources: live.map(E.contactNodeId),
            answer: 'Your emergency contacts are ' + em.map(function (c) { return B(c.name) + ' (' + c.relation.toLowerCase() + ')'; }).join(' and ') + '.' + (others.length ? ' ' + others.map(function (c) { return B(c.name) + ' is your ' + c.relation.toLowerCase(); }).join(', ') + '.' : ''),
            actions: [{ label: 'Manage contacts', href: 'contacts.html' }] }; }
        continue;
      }
      if (it.special === 'due') {
        var dls = g.nodes.filter(function (n) { return n.type === 'deadline' && n.date; }).sort(function (a, b) { return T(a.date) - T(b.date); }).filter(function (n) { return E.daysUntil(n.date, now) >= -30; }).slice(0, 4);
        if (dls.length) return { found: true, primary: dls[0].id, trace: dls.map(function (x) { return x.id; }), sources: dls.map(function (x) { return x.id; }),
          answer: 'Next up: ' + dls.map(function (x) { return B(x.label.toLowerCase()) + ' on ' + E.fmtDate(x.date) + ' (' + E.daysUntil(x.date, now) + ' days)'; }).join(', ') + '.', actions: [{ label: 'Open calendar', href: 'calendar.html' }] };
        continue;
      }
    }
    var tok = query.split(/[^a-z0-9]+/).filter(function (t) { return t.length > 2 && !STOP.test(t); });
    var best = null, bs = 0, texts = ctx.texts || {};
    g.nodes.forEach(function (n) {
      if (n.id === 'me') return;
      var head = (n.label + ' ' + (n.sub || '') + ' ' + (n.cat || '') + ' ' + (n.kind || '')).toLowerCase(), body = ((n.number || '') + ' ' + (texts[n.id] || '')).toLowerCase(), sc = 0;
      tok.forEach(function (t) { if (head.indexOf(t) > -1) sc += 3; else if (body.indexOf(t) > -1) sc += 1; });
      if (sc > bs) { bs = sc; best = n; }
    });
    if (!best) return { found: false, answer: 'I could not find anything in your records that matches that. Try a document, an asset or a person, for example "laptop warranty".', trace: [], sources: [], actions: [] };
    return pack(ix, best.id, now);
  };
  /* a question that names what it wants gets just that, whichever way the record was found */
  var askBase = E.askLocal;
  E.askLocal = function (ctx, q) {
    var r = askBase(ctx, q);
    if (r && r.found && r.primary && ctx.g) { var f = focused(E.index(ctx.g), r.primary, ctx.now || Date.now(), String(q || '').toLowerCase()); if (f) { r.answer = f.answer; r.sources = f.sources; r.trace = f.trace; } }
    return r;
  };
  /* role-based disclosure always runs after retrieval, never inside it */
  E.disclose = function (res, g, policy, role, mode) {
    var ix = E.index(g);
    res.hops = Math.max(1, (res.trace || []).length - 1);
    var f = E.filter(policy, (res.sources || []).map(function (id) { return ix.by[id]; }).filter(Boolean), role || 'owner', mode || 'day');
    var ok = {}; f.visible.forEach(function (v) { ok[v.node.id] = v.perm; });
    res.withheld = f.hidden; res.summarised = f.summary; res.perms = ok;
    if (role && role !== 'owner') {
      if (res.primary && !ok[res.primary]) {
        return { found: true, blocked: true, withheld: f.hidden, answer: 'That is outside what your access level allows. The owner can share it with you, or it opens automatically if an emergency is declared.', trace: [], sources: [], actions: [], hops: 0, perms: {}, summarised: 0 };
      }
      res.sources = res.sources.filter(function (id) { return ok[id]; });
      res.trace = res.trace.filter(function (id) { return ok[id]; });
      if (res.primary && ok[res.primary] === 'summary') res.answer = 'You can see that ' + B(ix.by[res.primary].label) + ' exists on file, but the details are shared as a summary only.';
    }
    return res;
  };
  /* what a language model is allowed to see: only records the role may open, with details only where permission is "view" */
  E.facts = function (res, g, ids) {
    var ix = E.index(g);
    return ids.map(function (id) {
      var n = ix.by[id]; if (!n) return null;
      var perm = res.perms && res.perms[id], f = { id: id, type: n.type, name: n.label, detail: n.sub || '' };
      if (n.cat) f.category = n.cat;
      if (perm !== 'summary') {
        if (n.number) f.number = n.number; if (n.issued && n.type === 'document') f.issued = String(n.issued).slice(0, 10);
        if (n.expires) f.expires = String(n.expires).slice(0, 10); if (n.date) f.date = String(n.date).slice(0, 10);
        f.links = ix.adj[id].filter(function (x) { return ix.by[x.id] && (!res.perms || res.perms[x.id] || x.id === 'me'); }).slice(0, 6).map(function (x) { return x.rel + ' → ' + ix.by[x.id].label; });
      }
      return f;
    }).filter(Boolean);
  };

  /* ================= timeline derived from what is on file ================= */
  E.KINDS = {
    upload: { label: 'Uploads', icon: 'upload', tone: 'brand' }, renewal: { label: 'Renewals', icon: 'refresh', tone: 'info' },
    purchase: { label: 'Purchases', icon: 'receipt', tone: 'ai' }, claim: { label: 'Claims', icon: 'file-check', tone: 'warn' },
    event: { label: 'Events', icon: 'flag', tone: 'ok' }, access: { label: 'Access', icon: 'eye', tone: 'muted' },
    simulation: { label: 'Drills', icon: 'sparkles', tone: 'ai' }
  };
  E.timeline = function (g, audit) {
    var out = [];
    g.nodes.forEach(function (n) {
      if (n.type === 'document') out.push({ date: n.added || n.issued, kind: 'upload', title: n.label + ' added', detail: n.uploaded ? 'Filed under ' + E.catLabel(n.cat) + ' (' + E.howText(n).toLowerCase() + ')' : 'Filed under ' + E.catLabel(n.cat), node: n.id });
      else if (n.type === 'event') out.push({ date: n.date, kind: /purchas|buy/i.test(n.label + n.id) ? 'purchase' : /claim/i.test(n.label + n.id) ? 'claim' : 'event', title: n.label, detail: n.sub, node: n.id });
      else if (n.type === 'deadline' && n.date) out.push({ date: n.date, kind: 'renewal', title: n.label, detail: 'Due ' + E.fmtDate(n.date), node: n.id });
    });
    (audit || []).forEach(function (e) {
      if (e.action === 'contact.view') out.push({ date: e.ts, kind: 'access', title: e.actor + ' viewed ' + e.target, detail: 'Logged in the audit trail', node: null });
      else if (e.action === 'simulation.run') out.push({ date: e.ts, kind: 'simulation', title: 'Emergency drill: ' + e.target, detail: 'Run from the simulator', node: null });
    });
    return out.filter(function (x) { return x.date; }).sort(function (a, b) { return T(b.date) - T(a.date); });
  };

  /* ================= audit hash chain (same bytes on server and in the browser) ================= */
  E.GENESIS = new Array(65).join('0');
  E.auditBody = function (e) { return JSON.stringify({ action: e.action, actor: e.actor, target: e.target, ts: e.ts }); };
  E.verifyChain = function (list, sha256) {
    var prev = E.GENESIS;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.prev !== prev || sha256(prev + E.auditBody(e)) !== e.hash) return { ok: false, at: e.id, index: i };
      prev = e.hash;
    }
    return { ok: true, count: list.length };
  };

  return E;
});
