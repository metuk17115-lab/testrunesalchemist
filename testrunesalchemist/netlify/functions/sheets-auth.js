const SHEETS = {
  anglo: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRGe2JrTQga2cBFzAJHvmUPxfkh_WQpjVCe9Zh1S6mwxpJAn0mgd5_B7YyzMELjwROizagPw3VHDxwD/pub?gid=1763190829&single=true&output=csv',
  elder: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRGe2JrTQga2cBFzAJHvmUPxfkh_WQpjVCe9Zh1S6mwxpJAn0mgd5_B7YyzMELjwROizagPw3VHDxwD/pub?gid=1086844812&single=true&output=csv'
};

// ── แยก CSV row รองรับ quotes จาก Google Sheets ──
function parseCSVRow(row) {
  const cols = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (inQuote) {
      if (ch === '"' && row[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuote = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuote = true;
      } else if (ch === ',') {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  cols.push(cur.trim());
  return cols;
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    const { code, type } = JSON.parse(event.body);

    if (!code) {
      return { statusCode: 200, headers, body: JSON.stringify({ success: false, message: 'กรุณาใส่รหัส' }) };
    }

    // เลือก Sheet URL ตาม type
    const sheetUrls = type && SHEETS[type.toLowerCase()]
      ? [SHEETS[type.toLowerCase()]]
      : Object.values(SHEETS);

    const inputCode = code.trim().toUpperCase();

    for (const url of sheetUrls) {
      const response = await fetch(url);
      if (!response.ok) continue;

      const csvText = await response.text();
      const lines = csvText.split('\n').filter(l => l.trim() !== '');
      const rows = lines.slice(1); // skip header

      for (const row of rows) {
        // คอลัมน์: A=code, B=type, C=status, D=note
        const cols = parseCSVRow(row);
        const sheetCode   = (cols[0] || '').trim().toUpperCase();
        const sheetStatus = (cols[2] || '').trim().toLowerCase();

        if (sheetCode === inputCode) {
          if (sheetStatus !== 'active') {
            return { statusCode: 200, headers, body: JSON.stringify({ success: false, message: 'รหัสนี้ถูกใช้งานแล้ว' }) };
          }
          return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'รหัสถูกต้อง' }) };
        }
      }
    }

    return { statusCode: 200, headers, body: JSON.stringify({ success: false, message: 'รหัสไม่ถูกต้อง' }) };

  } catch (error) {
    console.log('sheets-auth error:', error.message);
    return { statusCode: 500, headers, body: JSON.stringify({ success: false, message: 'เกิดข้อผิดพลาด กรุณาลองใหม่' }) };
  }
};
