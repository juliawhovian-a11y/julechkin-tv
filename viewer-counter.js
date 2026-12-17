(function initJulechkinViewerCounter() {
  "use strict";

  const badge = document.getElementById("viewerCount");
  const number = document.getElementById("viewerCountNumber");
  if (!badge || !number) return;

  const status = document.getElementById("viewerCountStatus");
  badge.dataset.counterStarted = "true";
  let firstCountReceived = false;
  let connectionTimer = null;

  function setStatus(message) {
    if (status) status.textContent = message || "";
    badge.classList.toggle("has-detail", !!message);
  }

  function errorDetails(error) {
    if (!error) return "Неизвестная ошибка";
    const code = error.code ? String(error.code) : "";
    const message = error.message ? String(error.message) : String(error);
    return [code, message].filter(Boolean).join(": ").slice(0, 240);
  }

  function showUnavailable(error) {
    badge.classList.remove("ready");
    badge.classList.add("error");
    number.textContent = "—";
    const details = errorDetails(error);
    badge.title = "Счётчик не подключился. " + details;
    setStatus("Счётчик: " + details);
    if (error) console.warn("Julechkin-TV viewer counter:", error);
  }


  if (!window.firebase || !window.firebase.auth || !window.firebase.database) {
    showUnavailable(new Error("Firebase SDK не загрузился. Проверьте соединение с gstatic.com или блокировщик контента."));
    return;
  }

  const firebaseConfig = {
    apiKey: "AIzaSyBz9KllnlQB72n-tQcVDjagM_vG9EooWVk",
    authDomain: "julechkin-tv.firebaseapp.com",
    databaseURL: "https://julechkin-tv-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "julechkin-tv",
    storageBucket: "julechkin-tv.firebasestorage.app",
    messagingSenderId: "319664640507",
    appId: "1:319664640507:web:8a3a38c8fac67ed1bfbb5e"
  };

  try {
    const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
    const auth = firebase.auth(app);
    const database = firebase.database(app);
    const presenceRef = database.ref("livePresence");
    const connectedRef = database.ref(".info/connected");

    let countListenerStarted = false;
    let connectedListenerUid = null;
    let signInPending = false;

    function startCountListener() {
      if (countListenerStarted) return;
      countListenerStarted = true;

      presenceRef.on("value", function(snapshot) {
        firstCountReceived = true;
        if (connectionTimer) {
          clearTimeout(connectionTimer);
          connectionTimer = null;
        }
        let total = 0;
        snapshot.forEach(function(userSnapshot) {
          total += userSnapshot.numChildren();
        });
        number.textContent = String(total);
        badge.dataset.counterReady = "true";
        badge.classList.remove("error");
        badge.classList.add("ready");
        setStatus("");
        badge.title = "Сейчас открыто подключений к Julechkin-TV: " + total;
      }, function(error) {
        countListenerStarted = false;
        showUnavailable(error);
      });

      connectionTimer = setTimeout(function() {
        if (!firstCountReceived) {
          showUnavailable(new Error("База данных не ответила за 15 секунд. Проверьте URL базы, интернет и опубликованные правила Realtime Database."));
        }
      }, 15000);
    }

    function startPresence(user) {
      if (!user || connectedListenerUid === user.uid) return;
      connectedListenerUid = user.uid;

      const myConnectionsRef = presenceRef.child(user.uid);
      connectedRef.on("value", function(snapshot) {
        if (snapshot.val() !== true) {
          if (!firstCountReceived) setStatus("Ожидаем соединение с Realtime Database…");
          return;
        }

        const thisConnectionRef = myConnectionsRef.push();
        thisConnectionRef.onDisconnect().remove()
          .then(function() {
            return thisConnectionRef.set(true);
          })
          .catch(showUnavailable);
      }, showUnavailable);
    }

    badge.title = "Подключаемся к Firebase…";
    setStatus("Подключаемся к Firebase…");
    auth.onAuthStateChanged(function(user) {
      if (user) {
        signInPending = false;
        startCountListener();
        startPresence(user);
        return;
      }

      if (signInPending) return;
      signInPending = true;
      auth.signInAnonymously().catch(function(error) {
        signInPending = false;
        showUnavailable(error);
      });
    }, showUnavailable);
  } catch (error) {
    showUnavailable(error);
  }
})();