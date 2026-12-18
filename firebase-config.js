// Optional. Leave as null and the site works fully, with saved views kept in this browser only.
//
// To sync saved views across devices with Google sign-in:
//   1. Firebase console > Project settings > Your apps > Web app > copy the config object below.
//   2. Authentication > Sign-in method > enable Google.
//   3. Authentication > Settings > Authorized domains > add  <your-github-username>.github.io
//   4. Firestore Database > create it, then publish firebase/firestore.rules.
// The apiKey here is not a secret (Firebase web keys identify the project); the Firestore rules protect the data.
window.FIREBASE_CONFIG = null;
/* Example:
window.FIREBASE_CONFIG = {
  apiKey: "...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  appId: "..."
};
*/
