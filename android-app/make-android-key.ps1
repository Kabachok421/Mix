# Создаёт ключ подписи для приложения Mix на Android и показывает всё, что нужно вписать в GitHub и Firebase.
# Запуск: правой кнопкой по файлу -> "Выполнить с помощью PowerShell" (или в PowerShell: .\make-android-key.ps1)
# Ключ нужно сделать ОДИН РАЗ. Файл ключа и пароль храните у себя и никому не передавайте:
# если ключ потеряется, новые версии приложения придётся ставить, удалив старую.

$ErrorActionPreference = 'Stop'

try {
    $securePass = Read-Host 'Придумайте пароль для ключа (запомните его, он понадобится в GitHub)' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
    $plainPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    if ($plainPass.Length -lt 6) { throw 'Пароль слишком короткий: нужно не меньше 6 символов.' }

    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Mix, O=Mix Messenger' `
        -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable `
        -NotAfter (Get-Date).AddYears(30) -CertStoreLocation 'Cert:\CurrentUser\My'

    $dir = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
    $pfxPath = Join-Path $dir 'mix-android-key.pfx'
    Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $securePass | Out-Null

    $base64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($pfxPath))
    $sha1 = (($cert.Thumbprint -split '(.{2})') | Where-Object { $_ }) -join ':'
    $sha256Bytes = [Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)
    $sha256 = ([BitConverter]::ToString($sha256Bytes)).Replace('-', ':')

    # Ключ остаётся только в файле, из хранилища Windows убираем
    Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)"

    Set-Clipboard -Value $base64
    $infoPath = Join-Path $dir 'mix-android-key-info.txt'
    @(
        'SHA-1 (для Firebase):',
        $sha1,
        '',
        'SHA-256:',
        $sha256,
        '',
        'Файл ключа: mix-android-key.pfx (хранить у себя, в GitHub не загружать)'
    ) | Set-Content -Path $infoPath -Encoding UTF8

    Write-Host ''
    Write-Host 'Готово.' -ForegroundColor Green
    Write-Host ''
    Write-Host "Файл ключа:  $pfxPath"
    Write-Host "SHA-1:       $sha1"
    Write-Host "SHA-256:     $sha256"
    Write-Host ''
    Write-Host 'Содержимое ключа в виде текста (Base64) уже скопировано в буфер обмена.'
    Write-Host 'Теперь в GitHub: Settings -> Secrets and variables -> Actions -> New repository secret:'
    Write-Host '  1) ANDROID_KEYSTORE_BASE64   = то, что в буфере обмена (Ctrl+V)'
    Write-Host '  2) ANDROID_KEYSTORE_PASSWORD = пароль, который вы только что придумали'
    Write-Host ''
    Write-Host 'SHA-1 выше вставьте в Firebase: Project settings -> Your apps -> Android -> Add fingerprint.'
    Write-Host "Эти значения также записаны в файл: $infoPath"
}
catch {
    Write-Host ''
    Write-Host ('ОШИБКА: ' + $_.Exception.Message) -ForegroundColor Red
}
Write-Host ''
Read-Host 'Нажмите Enter, чтобы закрыть окно'
