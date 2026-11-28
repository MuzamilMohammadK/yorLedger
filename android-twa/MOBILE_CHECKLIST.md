# Manual Phone Release Checklist (Android Chrome & iPhone Safari)

Run this checklist on a real Android phone and iPhone after every production deployment:

1. **Install & Update**
   - Open `https://yorledger-fbb71.web.app` in Chrome (Android) / Safari (iPhone).
   - Install to Home Screen (or open the Android TWA app).
   - After deploying a new web build, reopen the app and confirm the **"Update available"** banner appears; tap **Update now** and verify the new version loads.
   - In **Settings → App update**, verify **Check for updates** and **Clear cache and reload** work without signing you out.

2. **Login & Offline**
   - Sign in, close the app completely, reopen it, and confirm session persists.
   - Turn on Airplane mode: confirm the offline banner appears and cached screens remain readable without crashing.

3. **New Bill & Party Picker**
   - Tap **New bill** -> tap a customer in **Who is this bill for?** (Sale), verify it selects immediately, tap **Change** to switch, enter item/qty/rate, and **Save bill**.
   - Repeat for **Purchase** and **Job work**. Confirm iPhone Safari does not auto-zoom when focusing inputs.

4. **PDF View, Download, Share & QR**
   - Open a saved invoice -> tap **View PDF** (opens in system viewer / new tab) and **Share** (opens Android/iOS native share sheet with the PDF file).
   - Tap **Copy link** and scan the printed QR code with a phone camera (not logged in): confirm `https://yorledger-fbb71.web.app/i/<token>` opens, **Open PDF**, **Share**, and **Download** work without login.
   - Test **Regenerate link** (old QR stops working) and **Disable link** (shows `"Link disabled"`).

5. **Uploads & Invoice Designer**
   - In **Settings → Invoice Designer**, upload a watermark logo and signature image from gallery/camera, toggle **Make white background transparent**, **Save**, and tap **Open PDF** / **Download sample PDF** to confirm watermark, signature, and QR appear cleanly without overlap.
