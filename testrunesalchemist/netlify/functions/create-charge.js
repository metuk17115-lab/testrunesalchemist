// ✅ Netlify Function: Create Omise Charge
// Path: netlify/functions/create-charge.js

const https = require('https');

exports.handler = async (event, context) => {
  // CORS headers
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  // Handle preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  // Only POST allowed
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' })
    };
  }

  try {
    const { token, amount, userId, packageId, modes, userEmail } = JSON.parse(event.body);

    if (!token || !amount || !userId || !packageId || !modes) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing required fields' })
      };
    }

    // Get Omise secret key from environment
    const secretKey = process.env.OMISE_SECRET_KEY;
    if (!secretKey) {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: 'Omise secret key not configured' })
      };
    }

    // ✅ แยก field ตาม token type
    // src_  = PromptPay / TrueMoney → ใช้ field "source"
    // tokn_ = Credit/Debit Card     → ใช้ field "card"
    const isSource = token.startsWith('src_');

    const chargeParams = {
      amount: amount.toString(),
      currency: 'THB',
      [isSource ? 'source' : 'card']: token,
      'metadata[userId]': userId,
      'metadata[packageId]': packageId,
      'metadata[modes]': modes,
      description: `Runes Alchemist - ${packageId} (${modes}) - ${userEmail || userId}`
    };

    const chargeData = new URLSearchParams(chargeParams).toString();

    // Call Omise API
    const charge = await createOmiseCharge(secretKey, chargeData);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        charge: charge
      })
    };

  } catch (err) {
    console.error('Create charge error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: err.message })
    };
  }
};

// Helper: Call Omise API
function createOmiseCharge(secretKey, data) {
  return new Promise((resolve, reject) => {
    const auth = Buffer.from(secretKey + ':').toString('base64');

    const options = {
      hostname: 'api.omise.co',
      port: 443,
      path: '/charges',
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(data)
      }
    };

    const req = https.request(options, (res) => {
      let body = '';

      res.on('data', (chunk) => {
        body += chunk;
      });

      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(parsed.message || 'Omise API error'));
          }
        } catch (err) {
          reject(new Error('Failed to parse Omise response'));
        }
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.write(data);
    req.end();
  });
}
