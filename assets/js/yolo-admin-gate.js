/* Admin-only pages (3D previews): stay blank until the admin session is confirmed; anyone else is sent to sign in.
   Loaded as a plain script at the top of <head>. The check that matters is on the server (/api/admin?a=me). */
(function () {
  var hide = document.createElement("style");
  hide.textContent = "html{visibility:hidden!important}";
  document.head.appendChild(hide);
  var signIn = function () { location.replace("/yolo-admin#3d"); };
  fetch("/api/admin?a=me", { credentials: "same-origin", cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (d) { if (d && d.admin) hide.remove(); else signIn(); })
    .catch(signIn);
})();
