$ErrorActionPreference = 'Stop'
$voice=New-Object -ComObject SAPI.SpVoice
$token=New-Object -ComObject SAPI.SpObjectToken
$token.SetId('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_trTR_Tolga')
$voice.Voice=$token
$dir=Join-Path (Split-Path -Parent $PSScriptRoot) 'src-tauri/target'
New-Item -ItemType Directory -Path $dir -Force | Out-Null
foreach($phrase in @('Aşağı kaydır.','Yukarı kaydır.','Sistem bilgilerini göster.','Yeni bir sekme aç.','Ekranda ne görüyorsun.','Önce aşağı kaydır sonra yukarı kaydır.','Dosyayı silme.','Bu mesajı gönderme.','İkinci paragrafı seç.','Pencereyi sağ tarafa taşı.','Bu mesajı gönder.')){
    $stream=New-Object -ComObject SAPI.SpFileStream
    $stream.Format.Type=18
    $name=if ($phrase -eq 'Sistem bilgilerini göster.') {'test-speech.wav'} else {"$phrase.wav"}
    $stream.Open((Join-Path $dir $name),3,$false)
    try {
        $voice.AudioOutputStream=$stream
        $null=$voice.Speak($phrase)
    } finally { $stream.Close() }
}
