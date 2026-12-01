<?php
declare(strict_types=1);

/*
 * Remote-IQ self-updater.
 * Installs only the signed-by-checksum application package published by
 * Double-IQ/RemoteIQ. User data and unrelated hosting files are untouched.
 */
$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>$isHttps,'httponly'=>true,'samesite'=>'Lax']);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');

const RELEASE_API = 'https://api.github.com/repos/Double-IQ/RemoteIQ/releases/latest';
const RELEASE_PREFIX = 'https://github.com/Double-IQ/RemoteIQ/releases/download/';
const UPDATE_FILES = ['index.html','style.css','app.js','manifest.webmanifest','sw.js','update.php','VERSION'];

function reply(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
function githubGet(string $url, int $limit): string {
    if (!function_exists('curl_init')) throw new RuntimeException('PHP cURL is required for Remote-IQ updates.');
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER=>true, CURLOPT_FOLLOWLOCATION=>true, CURLOPT_MAXREDIRS=>5,
        CURLOPT_CONNECTTIMEOUT=>15, CURLOPT_TIMEOUT=>90, CURLOPT_USERAGENT=>'Remote-IQ-Updater',
        CURLOPT_HTTPHEADER=>['Accept: application/vnd.github+json','X-GitHub-Api-Version: 2022-11-28'],
        CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS=>CURLPROTO_HTTPS
    ]);
    $body = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $effective = (string)curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
    $error = curl_error($ch);
    curl_close($ch);
    $host = strtolower((string)parse_url($effective, PHP_URL_HOST));
    if (!is_string($body) || $code < 200 || $code >= 300) throw new RuntimeException('GitHub request failed (HTTP '.$code.'). '.$error);
    if (strlen($body) > $limit) throw new RuntimeException('GitHub response exceeded the permitted size.');
    if (parse_url($effective, PHP_URL_SCHEME) !== 'https' || !in_array($host, ['api.github.com','github.com','release-assets.githubusercontent.com'], true)) {
        throw new RuntimeException('GitHub returned an unexpected download destination.');
    }
    return $body;
}
function latestRelease(): array {
    $json = json_decode(githubGet(RELEASE_API, 500000), true);
    if (!is_array($json) || empty($json['tag_name']) || !is_array($json['assets'] ?? null)) {
        throw new RuntimeException('No valid published Remote-IQ release was found.');
    }
    $zip = null; $sum = null;
    foreach ($json['assets'] as $asset) {
        if (($asset['name'] ?? '') === 'Remote-IQ.zip') $zip = $asset;
        if (($asset['name'] ?? '') === 'SHA256SUMS.txt') $sum = $asset;
    }
    foreach ([$zip, $sum] as $asset) {
        if (!is_array($asset) || !str_starts_with((string)($asset['browser_download_url'] ?? ''), RELEASE_PREFIX)) {
            throw new RuntimeException('The latest release is missing a required update asset.');
        }
    }
    return [
        'tag'=>(string)$json['tag_name'],
        'name'=>(string)($json['name'] ?? $json['tag_name']),
        'notes'=>(string)($json['body'] ?? ''),
        'published_at'=>(string)($json['published_at'] ?? ''),
        'zip'=>(string)$zip['browser_download_url'],
        'sum'=>(string)$sum['browser_download_url']
    ];
}
function currentVersion(): string {
    $file = __DIR__.'/VERSION';
    return is_file($file) ? trim((string)file_get_contents($file)) : '0.0.0';
}
function normalVersion(string $value): string { return ltrim(trim($value), 'vV'); }

if (!isset($_SESSION['remoteiq_update_csrf'])) $_SESSION['remoteiq_update_csrf'] = bin2hex(random_bytes(32));

try {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET' && ($_GET['action'] ?? '') === 'check') {
        $release = latestRelease();
        $current = currentVersion();
        reply(200, [
            'ok'=>true, 'current'=>$current, 'latest'=>$release['tag'],
            'available'=>normalVersion($release['tag']) !== normalVersion($current),
            'name'=>$release['name'], 'notes'=>$release['notes'],
            'published_at'=>$release['published_at'], 'csrf'=>$_SESSION['remoteiq_update_csrf']
        ]);
    }
    if ($method !== 'POST' || ($_POST['action'] ?? '') !== 'install') reply(400, ['ok'=>false,'message'=>'Invalid updater request.']);
    if (!isset($_POST['csrf']) || !hash_equals($_SESSION['remoteiq_update_csrf'], (string)$_POST['csrf'])) {
        reply(403, ['ok'=>false,'message'=>'Update session expired. Check for updates again.']);
    }

    $release = latestRelease();
    if (normalVersion($release['tag']) === normalVersion(currentVersion())) {
        reply(200, ['ok'=>true,'message'=>'Remote-IQ is already up to date.','version'=>$release['tag']]);
    }
    if (!class_exists('ZipArchive')) throw new RuntimeException('PHP ZIP extension is required for Remote-IQ updates.');

    $checksumText = githubGet($release['sum'], 100000);
    if (!preg_match('/^([a-f0-9]{64})\s+\*?Remote-IQ\.zip\s*$/mi', $checksumText, $match)) {
        throw new RuntimeException('The release checksum file is invalid.');
    }
    $package = githubGet($release['zip'], 15000000);
    if (!hash_equals(strtolower($match[1]), hash('sha256', $package))) {
        throw new RuntimeException('The update package failed SHA-256 verification.');
    }

    $backupRoot = __DIR__.'/.remoteiq-update-backups';
    if (!is_dir($backupRoot) && !@mkdir($backupRoot, 0750, true)) throw new RuntimeException('Could not create protected update backup storage.');
    if (!is_file($backupRoot.'/.htaccess')) @file_put_contents($backupRoot.'/.htaccess', "Require all denied\n");
    if (!is_file($backupRoot.'/index.html')) @file_put_contents($backupRoot.'/index.html', '');
    $work = $backupRoot.'/update-'.bin2hex(random_bytes(8));
    if (!@mkdir($work, 0700)) throw new RuntimeException('Could not create update workspace.');
    $zipPath = $work.'/package.zip';
    if (@file_put_contents($zipPath, $package, LOCK_EX) === false) throw new RuntimeException('Could not save the update package.');

    $zip = new ZipArchive();
    if ($zip->open($zipPath) !== true) throw new RuntimeException('The downloaded update is not a valid ZIP archive.');
    $staged = [];
    foreach (UPDATE_FILES as $file) {
        $contents = $zip->getFromName($file);
        if (!is_string($contents) || $contents === '') {
            $zip->close();
            throw new RuntimeException('The update package is incomplete: '.$file);
        }
        $stagePath = $work.'/'.$file;
        if (@file_put_contents($stagePath, $contents, LOCK_EX) === false) {
            $zip->close();
            throw new RuntimeException('Could not stage '.$file.'.');
        }
        $staged[$file] = $stagePath;
    }
    $manifestText = $zip->getFromName('manifest.json');
    $zip->close();
    $manifest = is_string($manifestText) ? json_decode($manifestText, true) : null;
    if (!is_array($manifest) || ($manifest['name'] ?? '') !== 'Remote-IQ' || ($manifest['version'] ?? '') !== $release['tag']) {
        throw new RuntimeException('The package manifest does not match the published release.');
    }

    $backup = $work.'/backup';
    if (!@mkdir($backup, 0700)) throw new RuntimeException('Could not create rollback backup.');
    $backedUp = []; $installed = [];
    foreach (UPDATE_FILES as $file) {
        $destination = __DIR__.'/'.$file;
        if (is_file($destination)) {
            if (!@copy($destination, $backup.'/'.$file)) throw new RuntimeException('Could not back up '.$file.'. No application files were changed.');
            $backedUp[] = $file;
        }
    }
    try {
        foreach (UPDATE_FILES as $file) {
            $destination = __DIR__.'/'.$file;
            $mode = is_file($destination) ? (fileperms($destination) & 0777) : 0644;
            $temporary = $destination.'.remoteiq-'.bin2hex(random_bytes(4));
            if (!@copy($staged[$file], $temporary) || !@chmod($temporary, $mode) || !@rename($temporary, $destination)) {
                @unlink($temporary);
                throw new RuntimeException('Could not install '.$file.'.');
            }
            $installed[] = $file;
        }
        $newVersion = trim((string)file_get_contents(__DIR__.'/VERSION'));
        if (normalVersion($newVersion) !== normalVersion($release['tag'])) throw new RuntimeException('Installed version verification failed.');
    } catch (Throwable $error) {
        foreach (array_reverse($installed) as $file) {
            if (in_array($file, $backedUp, true)) @copy($backup.'/'.$file, __DIR__.'/'.$file);
            else @unlink(__DIR__.'/'.$file);
        }
        throw new RuntimeException('Installation failed; the previous application files were restored. '.$error->getMessage());
    }

    reply(200, ['ok'=>true,'message'=>'Remote-IQ update installed successfully.','version'=>$newVersion]);
} catch (Throwable $error) {
    reply(500, ['ok'=>false,'message'=>$error->getMessage()]);
}
