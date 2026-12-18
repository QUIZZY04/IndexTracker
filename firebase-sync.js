// Optional cloud sync for saved views: Google sign-in + Firestore at users/{uid}/views/{id}.
// Loaded only when firebase-config.js sets window.FIREBASE_CONFIG. Not exercised by the offline tests:
// try it once against your own Firebase project (README, "Firebase setup").
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, collection, addDoc, getDocs, deleteDoc, doc, query, orderBy, limit, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

export async function init(config, onUser) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const viewsRef = () => collection(db, "users", auth.currentUser.uid, "views");

  const store = {
    mode: "cloud",
    async list() {
      const snap = await getDocs(query(viewsRef(), orderBy("createdAt", "desc"), limit(50)));
      return snap.docs.map((d) => ({ id: d.id, name: d.data().name, state: d.data().state }));
    },
    async save(v) {
      await addDoc(viewsRef(), { name: v.name, state: v.state, createdAt: serverTimestamp() });
    },
    async remove(id) {
      await deleteDoc(doc(db, "users", auth.currentUser.uid, "views", id));
    },
  };

  onAuthStateChanged(auth, (user) => onUser(user));
  return {
    store,
    toggle: () => (auth.currentUser ? signOut(auth) : signInWithPopup(auth, new GoogleAuthProvider())),
  };
}
