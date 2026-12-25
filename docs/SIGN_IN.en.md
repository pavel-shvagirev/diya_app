# Signing in: your own Yandex application

Diya contains no Yandex application ID, secret or token. Yandex gives Disk access only to
registered OAuth applications: register your own, once. The app then works
with your own Disk, and you are the owner of the application under the
[API terms](https://yandex.ru/legal/disk_api/).

## 1. Create the application

Official guides: [register an app](https://yandex.com/dev/id/doc/en/register-api) and
[access to the Disk API](https://yandex.ru/dev/yandex-360/disk/rest/en/concepts/quickstart#oauth).

1. Open <https://oauth.yandex.com/client/new/> (<https://oauth.yandex.ru/client/new/> in the Russian
   interface) and sign in with the account whose Disk you want to use.
2. Type: **For API access or debugging**. Name and contact e-mail: yours (the name is only shown to
   you).
3. Permissions (Yandex Disk REST API): `cloud_api:disk.read`, `cloud_api:disk.write`,
   `cloud_api:disk.info`. (`cloud_api:disk.app_folder` is not needed.)
4. Create the app. Yandex shows two values: the **ID** (`ClientID`) and the **password**
   (`Client secret`). You need both for device sign-in. Keep the secret private.

The sign-in screen has an **Open app creation** button and the same steps.

## 2. Sign in

Choose one method under **Setup and token sign-in**:

- **Sign in with Yandex** — enter **Client ID** and **Client secret**, then press **Save**.
  Press **Sign in with Yandex**. Diya displays a code and tries to copy it to the clipboard.
  Paste it on the Yandex page that opens and allow access before the countdown ends.
  If needed, use **Copy code** or **Open the page again**. For `invalid_client`, check that
  both values are correct and belong to the same application.
  See [Yandex device flow](https://yandex.com/dev/id/doc/en/codes/screen-code-oauth).
- **Token sign-in** — if you already have a [manual token](https://yandex.com/dev/id/doc/en/tokens/debug-token),
  you can paste it without entering either value. To obtain one from Diya, save just the
  **Client ID** to enable **Open the token page**. Click it and allow access. Paste the token
  (after `access_token=` up to `&`) or the entire resulting URL into Diya and press
  **Sign in with token**. Keep both the token and the URL private.

Diya uses the OS keystore to encrypt the session (`token.bin`) and the application secret
(`client-secret.bin`). Without a keystore both stay in memory only. Diya sends the secret only
to Yandex OAuth to obtain or refresh tokens. A pasted token cannot be refreshed automatically;
when it expires (`expires_in`), sign in again.

## Revoking and removing

- Revoke the app's access in your Yandex ID settings (applications with access to your account),
  or delete the application at <https://oauth.yandex.com/>.
- **Sign out** in Settings removes the saved token, not the application ID or secret.
  To remove those too, open **Setup and token sign-in** on the sign-in screen and press
  **Reset**. See [where the data lives](../README.en.md#where-the-app-keeps-its-data).

## For developers

`YADISK_CLIENT_ID=<id> npm start` supplies the ID without typing it; `YADISK_CLIENT_SECRET` does the
same for the secret. What you type on the screen wins over the variables. Release builds contain no
ID; see [RELEASING.en.md](RELEASING.en.md).
