// ✅ Netlify Edge Function: Omise Webhook Handler
// Path: netlify/edge-functions/payment.js

import { createHmac } from "node:crypto";

export default async (request, context) => {
  // CORS headers
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json"
  };

  // Handle preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  // Only POST allowed
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers
    });
  }

  try {
    const rawBody = await request.text();
    const signature = request.headers.get("omise-signature");

    // ✅ Verify webhook signature
    const secret = Netlify.env.get("OMISE_WEBHOOK_SECRET");
    if (!secret) {
      console.error("❌ OMISE_WEBHOOK_SECRET not configured");
      return new Response(JSON.stringify({ error: "Webhook secret not configured" }), {
        status: 500,
        headers
      });
    }

    const expectedSig = createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    if (signature !== expectedSig) {
      console.error("❌ Invalid webhook signature");
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 401,
        headers
      });
    }

    // ✅ Parse event
    const event = JSON.parse(rawBody);
    console.log("📥 Webhook received:", event.key);

    // Only handle charge.complete events
    if (event.key !== "charge.complete") {
      console.log("⏭️  Skipping event:", event.key);
      return new Response(JSON.stringify({ received: true }), { headers });
    }

    const charge = event.data;

    // Check if charge is successful
    if (!charge.paid || charge.status !== "successful") {
      console.log("⚠️  Charge not successful:", charge.id, charge.status);
      return new Response(JSON.stringify({ received: true }), { headers });
    }

    // ✅ Extract metadata
    const { userId, packageId, modes } = charge.metadata || {};
    if (!userId || !packageId || !modes) {
      console.error("❌ Missing metadata in charge:", charge.id);
      return new Response(JSON.stringify({ error: "Missing metadata" }), {
        status: 400,
        headers
      });
    }

    console.log(`✅ Processing payment for user ${userId}, package ${packageId}`);

    // ✅ Update Firestore
    await updateFirestore(userId, packageId, modes, charge);

    return new Response(JSON.stringify({ success: true }), { headers });

  } catch (err) {
    console.error("❌ Webhook error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers
    });
  }
};

// ✅ Firestore update helper
async function updateFirestore(userId, packageId, modes, charge) {
  const FIREBASE_PROJECT_ID = "runesalchemist-24c2a"; // ใส่ project ID ของคุณ
  
  // Get service account from environment
  const serviceAccount = Netlify.env.get("FIREBASE_SERVICE_ACCOUNT");
  if (!serviceAccount) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT not configured");
  }

  const credentials = JSON.parse(serviceAccount);

  // Get OAuth token
  const tokenUrl = "https://oauth2.googleapis.com/token";
  const tokenResponse = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: await createJWT(credentials)
    })
  });

  if (!tokenResponse.ok) {
    throw new Error("Failed to get OAuth token");
  }

  const { access_token } = await tokenResponse.json();

  // Calculate expiry date
  const expiryDate = new Date();
  if (packageId.includes("month")) {
    expiryDate.setMonth(expiryDate.getMonth() + 1);
  } else if (packageId.includes("year")) {
    expiryDate.setFullYear(expiryDate.getFullYear() + 1);
  }

  // Parse modes array
  const modesArray = modes.split(","); // e.g., "anglo" or "anglo,elder"

  // ✅ Update user document
  const userDocUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${userId}`;
  
  const updatePayload = {
    fields: {}
  };

  // Set unlock fields based on modes
  if (modesArray.includes("anglo")) {
    updatePayload.fields.angloUnlocked = { booleanValue: true };
    updatePayload.fields.angloExpiry = { timestampValue: expiryDate.toISOString() };
  }
  if (modesArray.includes("elder")) {
    updatePayload.fields.elderUnlocked = { booleanValue: true };
    updatePayload.fields.elderExpiry = { timestampValue: expiryDate.toISOString() };
  }

  const userResponse = await fetch(`${userDocUrl}?updateMask.fieldPaths=${modesArray.map(m => `${m}Unlocked`).join("&updateMask.fieldPaths=")}&updateMask.fieldPaths=${modesArray.map(m => `${m}Expiry`).join("&updateMask.fieldPaths=")}`, {
    method: "PATCH",
    headers: {
      "Authorization": `Bearer ${access_token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(updatePayload)
  });

  if (!userResponse.ok) {
    const error = await userResponse.text();
    throw new Error(`Failed to update user: ${error}`);
  }

  console.log(`✅ User ${userId} unlocked: ${modes} until ${expiryDate.toISOString()}`);

  // ✅ Create order record
  const orderDocUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/orders`;
  
  const orderPayload = {
    fields: {
      userId: { stringValue: userId },
      chargeId: { stringValue: charge.id },
      packageId: { stringValue: packageId },
      modes: { stringValue: modes },
      amount: { integerValue: charge.amount },
      currency: { stringValue: charge.currency },
      status: { stringValue: "completed" },
      createdAt: { timestampValue: new Date().toISOString() },
      expiryDate: { timestampValue: expiryDate.toISOString() }
    }
  };

  const orderResponse = await fetch(orderDocUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${access_token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(orderPayload)
  });

  if (!orderResponse.ok) {
    const error = await orderResponse.text();
    throw new Error(`Failed to create order: ${error}`);
  }

  console.log(`✅ Order created for charge ${charge.id}`);
}

// ✅ Create JWT for service account
async function createJWT(credentials) {
  const header = btoa(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  
  const now = Math.floor(Date.now() / 1000);
  const payload = btoa(JSON.stringify({
    iss: credentials.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));

  const signatureInput = `${header}.${payload}`;
  
  // Import private key
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(credentials.private_key),
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256"
    },
    false,
    ["sign"]
  );

  // Sign
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signatureInput)
  );

  const signatureBase64 = btoa(String.fromCharCode(...new Uint8Array(signature)));

  return `${signatureInput}.${signatureBase64}`;
}

// Helper: Convert PEM to ArrayBuffer
function pemToArrayBuffer(pem) {
  const b64 = pem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export const config = {
  path: "/api/payment"
};
