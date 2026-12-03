import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  type Auth,
} from "firebase/auth";
import { doc, getDocFromServer, getFirestore, type Firestore } from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";
import { VINXA_WEB_FIREBASE_CONFIG } from "./firebaseWebConfig";

const env = ((typeof import.meta !== "undefined" ? (import.meta as any).env : undefined) ||
  {}) as Record<string, string | undefined>;

const firebaseConfig = {
  apiKey: String(env.VITE_FIREBASE_API_KEY || VINXA_WEB_FIREBASE_CONFIG.apiKey).trim(),
  authDomain: String(
    env.VITE_FIREBASE_AUTH_DOMAIN || VINXA_WEB_FIREBASE_CONFIG.authDomain
  ).trim(),
  projectId: String(
    env.VITE_FIREBASE_PROJECT_ID || VINXA_WEB_FIREBASE_CONFIG.projectId
  ).trim(),
  storageBucket: String(
    env.VITE_FIREBASE_STORAGE_BUCKET || VINXA_WEB_FIREBASE_CONFIG.storageBucket
  ).trim(),
  messagingSenderId: String(
    env.VITE_FIREBASE_MESSAGING_SENDER_ID || VINXA_WEB_FIREBASE_CONFIG.messagingSenderId
  ).trim(),
  appId: String(env.VITE_FIREBASE_APP_ID || VINXA_WEB_FIREBASE_CONFIG.appId).trim(),
  measurementId: String(
    env.VITE_FIREBASE_MEASUREMENT_ID || VINXA_WEB_FIREBASE_CONFIG.measurementId
  ).trim(),
};

const REQUIRED_FIELDS = [
  ["apiKey", firebaseConfig.apiKey],
  ["authDomain", firebaseConfig.authDomain],
  ["projectId", firebaseConfig.projectId],
  ["storageBucket", firebaseConfig.storageBucket],
  ["messagingSenderId", firebaseConfig.messagingSenderId],
  ["appId", firebaseConfig.appId],
] as const;

export const missingFirebaseEnvVars: string[] = REQUIRED_FIELDS
  .filter(([, val]) => !val)
  .map(([key]) => key);

export const isFirebaseConfigured = missingFirebaseEnvVars.length === 0;

export const firebaseInitError: string | null = isFirebaseConfigured
  ? null
  : `Missing required Firebase configuration fields: ${missingFirebaseEnvVars.join(", ")}.`;

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;
let googleProviderInstance: GoogleAuthProvider | null = null;
let analyticsInstance: Analytics | null = null;

if (isFirebaseConfigured) {
  appInstance = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  authInstance = getAuth(appInstance);
  dbInstance = getFirestore(appInstance);
  storageInstance = getStorage(appInstance);
  googleProviderInstance = new GoogleAuthProvider();

  setPersistence(authInstance, browserLocalPersistence).catch((err) => {
    console.warn("Unable to set Firebase Auth local persistence:", err);
  });

  if (typeof window !== "undefined" && firebaseConfig.measurementId) {
    isSupported()
      .then((supported) => {
        if (supported && appInstance) {
          analyticsInstance = getAnalytics(appInstance);
        }
      })
      .catch(() => {
        // Analytics unavailable in this browser context
      });
  }

  // Startup Firestore connectivity check
  getDocFromServer(doc(dbInstance, "test", "connection")).catch((error) => {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Firestore connection check failed: client appears offline.");
    }
  });
} else {
  console.error(firebaseInitError);
}

export const app = appInstance;
export const auth = authInstance;
export const db = dbInstance;
export const storage = storageInstance;
export const googleProvider = googleProviderInstance;
export const getFirebaseAnalytics = () => analyticsInstance;

export function requireAuthInstance(): Auth {
  if (!authInstance) {
    throw new Error(
      firebaseInitError || "Firebase Authentication is not configured."
    );
  }
  return authInstance;
}

export function requireFirestoreInstance(): Firestore {
  if (!dbInstance) {
    throw new Error(firebaseInitError || "Firebase Firestore is not configured.");
  }
  return dbInstance;
}

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const user = authInstance?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: user?.uid,
      email: user?.email,
      emailVerified: user?.emailVerified,
      isAnonymous: user?.isAnonymous,
      tenantId: user?.tenantId,
      providerInfo:
        user?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
