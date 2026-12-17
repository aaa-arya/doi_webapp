import fs from "node:fs";
import path from "node:path";

// Load .env locally if present (Vercel injects env vars directly into process.env)
const envPath = path.resolve(".env");
if (fs.existsSync(envPath)) {
    for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eqIdx = line.indexOf("=");
        if (eqIdx === -1) continue;
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();
        if (!(key in process.env)) {
            process.env[key] = val;
        }
    }
}

const requiredKeys = [
    "FIREBASE_API_KEY",
    "FIREBASE_AUTH_DOMAIN",
    "FIREBASE_DATABASE_URL",
    "FIREBASE_PROJECT_ID",
    "FIREBASE_STORAGE_BUCKET",
    "FIREBASE_MESSAGING_SENDER_ID",
    "FIREBASE_APP_ID"
];

const missing = requiredKeys.filter((k) => !process.env[k]);
if (missing.length > 0) {
    console.error("Missing required environment variables:", missing.join(", "));
    process.exit(1);
}

const configContent = `// Auto-generated at build time from environment variables
export const firebaseConfig = {
    apiKey: ${JSON.stringify(process.env.FIREBASE_API_KEY)},
    authDomain: ${JSON.stringify(process.env.FIREBASE_AUTH_DOMAIN)},
    databaseURL: ${JSON.stringify(process.env.FIREBASE_DATABASE_URL)},
    projectId: ${JSON.stringify(process.env.FIREBASE_PROJECT_ID)},
    storageBucket: ${JSON.stringify(process.env.FIREBASE_STORAGE_BUCKET)},
    messagingSenderId: ${JSON.stringify(process.env.FIREBASE_MESSAGING_SENDER_ID)},
    appId: ${JSON.stringify(process.env.FIREBASE_APP_ID)}
};
`;

fs.writeFileSync(path.resolve("firebase-config.js"), configContent, "utf8");
console.log("Generated firebase-config.js successfully.");
