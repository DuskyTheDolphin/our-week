/* The same database as the current app (see ../../SETUP-GUIDE.md). These keys
   are safe to publish. The app is named so its offline storage stays apart
   from the current app's, which lives at the same web address. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import * as fs from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const app = initializeApp({
  apiKey: "AIzaSyDOGNa93lAi7lLzt_wpQl26QFQfWysIyvs",
  authDomain: "our-week-bl-55477.firebaseapp.com",
  projectId: "our-week-bl-55477",
  storageBucket: "our-week-bl-55477.firebasestorage.app",
  messagingSenderId: "579975197541",
  appId: "1:579975197541:web:27e82873afb327da48a78c",
}, "mk2");
export { fs };
