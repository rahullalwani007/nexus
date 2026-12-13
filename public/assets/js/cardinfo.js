/* NEXUS — what goes on the emergency card.
   Built from what NEXUS already knows (name, the health policy in the Vault, the first people in the call order) plus a few details only the owner can
   supply (blood group, allergies, date of birth…), which live in the owner's preferences. The Emergency card tab, the offline packet and the printed
   card all read it from here, so they never disagree.
   NX.cardInfo.data()  → { name, dob, blood, allergies, meds, note, phone, cover, doctor, first, then }   (first/then are contacts or null) */
(function () {
  var NX = window.NX, D = NX.data;
  function data() {
    var u = D.user(), p = u.prefs || {}, ppl = D.contacts().filter(function (c) { return c.status === 'active' && (c.role === 'family' || c.role === 'emergency'); }).sort(function (a, b) { return (a.priority || 99) - (b.priority || 99); });
    var order = D.callOrder().filter(function (c) { return c.role === 'family' || c.role === 'emergency'; }), by = {}; D.contacts().forEach(function (c) { by[c.id] = c; });
    var ord = order.map(function (c) { return by[c.id]; }).filter(Boolean); if (ord.length) ppl = ord;
    var health = D.docs().filter(function (d) { return d.cat === 'insurance' && /health|medical|mediclaim|medi/i.test(d.label + ' ' + (d.kind || '')); })[0];
    var dr = D.contacts().filter(function (c) { return c.role === 'doctor' && c.status === 'active'; })[0];
    return { name: u.name, dob: p.ecDob || '', blood: p.ecBlood || '', allergies: p.ecAllergies || '', meds: p.ecMeds || '', note: p.ecNote || '', phone: p.phone || '', cover: health ? health.label + (health.number ? ' · ' + health.number : '') : '', doctor: dr ? dr.name : '', first: ppl[0] || null, then: ppl[1] || null };
  }
  NX.cardInfo = { data: data };
  NX.card = NX.card || {}; NX.card.data = data;
})();
