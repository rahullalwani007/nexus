/* NEXUS — the Crisis Link controls, shared by the Emergency card tab and the live emergency page.
   NX.crisisUI.create(done)       open the "Create a Crisis Link" dialog; the passcode is shown once, beside the link. done(link) runs when it exists.
   NX.crisisUI.off(btn, done)     ask, then turn the link off. done() runs afterwards.
   NX.crisisUI.copyText(text, ok) copy to the clipboard, with a plain message where the browser will not allow it. */
(function () {
  var NX = window.NX, I = NX.icon, esc = NX.esc, $ = NX.$;
  function copyText(text, ok) { try { navigator.clipboard.writeText(text).then(function () { NX.toast(ok || 'Copied.'); }, function () { NX.toast('Copy is not available in this browser. Select the text and copy it.', { type: 'info' }); }); } catch (e) { NX.toast('Copy is not available in this browser. Select the text and copy it.', { type: 'info' }); } }

  function create(done) {
    var body = '<p class="muted" style="font-size:14px;margin-bottom:14px">A page with your emergency card (blood group, allergies, who to call) for whoever is helping. It opens only with the passcode, and a Crisis Link made during an emergency turns off when it ends.</p>' +
      '<div class="grid g2" style="gap:12px"><div class="field"><label for="cl-h">Works for</label><select class="input" id="cl-h"><option value="1">1 hour</option><option value="24" selected>24 hours</option><option value="168">7 days</option><option value="720">30 days</option></select></div>' +
      '<div class="field"><label for="cl-o">Opens allowed</label><select class="input" id="cl-o"><option>1</option><option>2</option><option selected>5</option><option>10</option></select></div></div>';
    NX.dialog({
      title: 'Create a Crisis Link', size: 'sm', body: body,
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: I('link', 16) + 'Create link', kind: 'primary', onClick: function (api, btn) {
        NX.busy(btn, 'Creating…', function () { return NX.crisis.create({ hours: +$('#cl-h', api.el).value, opens: +$('#cl-o', api.el).value }); }).then(function (res) {
          if (done) done(res.link, res.passcode);
          var pass = res.passcode, spaced = pass.slice(0, 3) + ' ' + pass.slice(3);
          api.el.querySelector('.dlg-head h3').textContent = 'Your Crisis Link';
          api.body.innerHTML = '<p class="muted" style="font-size:14px;margin-bottom:14px">Send the link and the passcode separately: the link in a message, the passcode by phone.</p>' +
            '<div class="eh-cl"><span class="eh-lab">Link</span><div class="eh-copy"><input class="input" readonly value="' + esc(res.link.url) + '" aria-label="Crisis Link address"><button class="btn sm ghost" type="button" data-cp="link">' + I('copy', 14) + 'Copy</button></div>' +
            '<span class="eh-lab">Passcode</span><div class="eh-copy"><b class="eh-pass" aria-label="Passcode ' + pass.split('').join(' ') + '">' + spaced + '</b><button class="btn sm ghost" type="button" data-cp="pass">' + I('copy', 14) + 'Copy</button></div></div>' +
            '<p class="eh-fine" style="margin-top:14px">The passcode is shown only now. If you lose it, turn the link off and make a new one.</p>';
          NX.hydrateIcons(api.body);
          api.el.querySelector('.dlg-foot').innerHTML = '<button type="button" class="btn primary" data-close>Done</button>';
          api.body.querySelectorAll('[data-cp]').forEach(function (b) { b.addEventListener('click', function () { copyText(b.dataset.cp === 'pass' ? pass : res.link.url, b.dataset.cp === 'pass' ? 'Passcode copied.' : 'Link copied.'); }); });
        }, function () {});
        return false;
      } }]
    });
  }
  function off(btn, done) {
    return NX.confirm({ title: 'Turn off the Crisis Link?', text: 'The link stops working straight away, and any printed or saved card with its QR stops opening. You can make a new one with a new passcode.', confirmLabel: 'Turn off', danger: true }).then(function (ok) {
      if (!ok) return false;
      return NX.busy(btn, 'Turning off…', function () { return NX.crisis.revoke(); }).then(function () { if (done) done(); NX.toast('Crisis Link is off.', { type: 'info' }); return true; }, function () { return false; });
    });
  }
  NX.crisisUI = { create: create, off: off, copyText: copyText };
})();
