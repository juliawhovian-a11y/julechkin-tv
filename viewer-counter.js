(function initJulechkinViewerCounter() {
  "use strict";

  const badge = document.getElementById("viewerCount");
  const number = document.getElementById("viewerCountNumber");
  if (!badge || !number) return;

  function showUnavailable(error) {
    badge.classList.remove("ready");
    badge.classList.add("error");
    number.textContent = "—";
    badge.title = "Счётчик временно недоступен";
    if (error) console.warn("Julechkin-TV viewer counter:", error);
  }

  if (!window.firebase || !window.firebase.auth || !window.firebase.database) {
    showUnavailable(new Error("Firebase SDK не загрузился."));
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
        let total = 0;
        snapshot.forEach(function(userSnapshot) {
          total += userSnapshot.numChildren();
        });
        number.textContent = String(total);
        badge.classList.remove("error");
        badge.classList.add("ready");
        badge.title = "Сейчас открыто подключений к Julechkin-TV: " + total;
      }, function(error) {
        countListenerStarted = false;
        showUnavailable(error);
      });
    }

    function startPresence(user) {
      if (!user || connectedListenerUid === user.uid) return;
      connectedListenerUid = user.uid;

      const myConnectionsRef = presenceRef.child(user.uid);
      connectedRef.on("value", function(snapshot) {
        if (snapshot.val() !== true) return;

        const thisConnectionRef = myConnectionsRef.push();
        thisConnectionRef.onDisconnect().remove()
          .then(function() {
            return thisConnectionRef.set(true);
          })
          .catch(showUnavailable);
      }, showUnavailable);
    }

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