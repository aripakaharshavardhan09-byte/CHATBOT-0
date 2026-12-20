# Free Gmail OTP Relay for Render Free Tier (HTTPS Port 443)

Render's **Free Web Service** tier blocks outbound SMTP ports (`25`, `465`, `587`), so direct `smtp.gmail.com:587` cannot connect from Render.

This 60-second **Google Apps Script** sends real 6-digit OTP emails directly from **your own Gmail account** over **HTTPS (port 443)** — free, no custom domain, and works for **Create Account**, **Forgot Password**, and **Change Password**.

## Step 1: Create the Apps Script
1. Sign in to the Gmail account you want to send OTP emails from (`harshavardhanaripaka06@gmail.com`).
2. Open [script.google.com](https://script.google.com) → **New project**.
3. Delete any existing code in `Code.gs` and paste this exact code:

```javascript
const SHARED_SECRET = "PASTE_ANY_RANDOM_SECRET_HERE"; // Must match GMAIL_SCRIPT_SECRET on Render

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents || "{}");

    if (SHARED_SECRET && data.secret !== SHARED_SECRET) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (!data.to || !data.subject) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: "Missing recipient or subject" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    GmailApp.sendEmail(data.to, data.subject, data.text || "", {
      htmlBody: data.html || undefined,
      name: data.fromName || "CHATBOT +",
    });

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
```

4. Replace `PASTE_ANY_RANDOM_SECRET_HERE` with any random secret string (e.g., 24+ characters).
5. Click **Save** (floppy icon).

## Step 2: Deploy as Web App
1. Click **Deploy → New deployment** (top-right).
2. Click the gear icon next to **Select type** → choose **Web app**.
3. Set:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
4. Click **Deploy** → **Authorize access** → choose your Gmail → if Google shows "Google hasn't verified this app", click **Advanced → Go to (project name) (unsafe) → Allow**.
5. Copy the **Web app URL** (ends with `/exec`).

## Step 3: Add to Render Environment Variables
Open **Render Dashboard → your `CHATBOT-0` service → Environment** and add:

| Key | Value |
| --- | --- |
| `GMAIL_SCRIPT_URL` | *(your copied `https://script.google.com/macros/s/.../exec` URL)* |
| `GMAIL_SCRIPT_SECRET` | *(the exact same `SHARED_SECRET` you put in `Code.gs`)* |

Click **Save Changes** — Render will auto-redeploy. Once live, **Create Account**, **Forgot Password**, and **Change Password** will immediately send real 6-digit OTP codes from your Gmail to **any** email address!
