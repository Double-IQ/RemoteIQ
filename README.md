# Remote-IQ

Samsung QA55Q60CAK Wi-Fi remote PWA.

## Automatic releases and updates

Every push to `main` runs the GitHub Actions release workflow. It validates the app, creates a versioned ZIP package, calculates a SHA-256 checksum and publishes both as a GitHub Release.

The **Update** button calls the hosted `update.php` endpoint. The PHP updater downloads the latest official release directly from GitHub, verifies its checksum and manifest, backs up the current application files, and installs the update on the cPanel server. It does not require FTP credentials or a GitHub-to-hosting deployment connection.

The updater only replaces the Remote-IQ application files:
`index.html`, `style.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `update.php`, and `VERSION`.

It does not overwrite unrelated hosting files or user data. Rollback copies are kept in the protected `.remoteiq-update-backups` directory.

### One-time hosting setup

Upload `update.php` from this repository into the same cPanel directory as `index.html` (the Remote-IQ web root). Ensure PHP has the cURL and ZIP extensions enabled and write permission for the application files and the protected update-backup directory. After that initial setup, use the in-app Update button for subsequent releases.

## TV connection

Phone and Samsung TV should be on the same Wi-Fi network. Direct browser-to-TV connectivity may be limited by iOS PWA security restrictions and the TV's certificate/authorization behavior.
