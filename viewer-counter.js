// Счётчик зрителей «Сейчас на канале» через Firebase Realtime Database.
// Без авторизации: каждая открытая вкладка пишет одну запись в /presence и сама удаляется при закрытии.
(function () {
  "use strict";
  var badge = document.getElementById("viewerCount");
  var number = document.getElementById("viewerCountNumber");
  var status = document.getElementById("viewerCountStatus");
  if (!badge || !number) return;
  badge.dataset.counterStarted = "true";

  function fail(err) {
    var msg = err ? ((err.code ? err.code + ": " : "") + (err.message || err)) : "неизвестная ошибка";
    badge.classList.remove("ready"); badge.classList.add("error", "has-detail");
    number.textContent = "—";
    if (status) status.textContent = String(msg).slice(0, 200);
    console.warn("Julechkin-TV counter:", err);
  }

  if (!window.firebase || !firebase.database) { fail(new Error("Firebase SDK не загрузился")); return; }

  var cfg = {
    apiKey: "AIzaSyBz9KllnlQB72n-tQcVDjagM_vG9EooWVk",
    authDomain: "julechkin-tv.firebaseapp.com",
    databaseURL: "https://julechkin-tv-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "julechkin-tv",
    appId: "1:319664640507:web:8a3a38c8fac67ed1bfbb5e"
  };

  try {
    var app = firebase.apps.length ? firebase.app() : firebase.initializeApp(cfg);
    var db = firebase.database(app);
    var presence = db.ref("presence");
    var connected = db.ref(".info/connected");
    var mine = null;

    // 1) показываем число
    var timer = setTimeout(function () { fail(new Error("база не ответила за 15 с — проверьте Rules")); }, 15000);
    presence.on("value", function (snap) {
      clearTimeout(timer);
      number.textContent = String(snap.numChildren());
      badge.classList.remove("error", "has-detail"); badge.classList.add("ready");
      if (status) status.textContent = "";
    }, fail);

    // 2) отмечаем себя (и заново при каждом восстановлении связи)
    connected.on("value", function (snap) {
      if (snap.val() !== true) return;
      mine = presence.push();
      mine.onDisconnect().remove().then(function () { return mine.set(firebase.database.ServerValue.TIMESTAMP); }).catch(fail);
    });
  } catch (e) { fail(e); }
})();
